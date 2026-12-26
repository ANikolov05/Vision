"""Дрехи от помощната повърхност на MakeHuman: разширяване в покой, кройка по скаларни полета, плат, яки, качулки, ръбове."""
import numpy as np
import cloth
from body import base, quads, share, NB
from cloth import Ring, tris, edges, normals, cut, compact, loops

SKIN, HAIR, TOP, BOTTOM, SHOE, INNER, GEAR, SCREEN, ACCENT, METAL = range(10)


def subdiv(v, q, *attr):
    """Един път на четири, без изглаждане; attr по върхове."""
    e = edges4(q); n = len(v)
    key = {(a, b): n + k for k, (a, b) in enumerate(e.tolist())}
    m = lambda x: np.concatenate([x, (x[e[:, 0]] + x[e[:, 1]]) / 2, x[q].mean(1)])
    mid = lambda a, b: np.array([key[(min(i, j), max(i, j))] for i, j in zip(a.tolist(), b.tolist())])
    ab, bc, cd, da = (mid(q[:, i], q[:, (i + 1) % 4]) for i in range(4))
    c = n + len(e) + np.arange(len(q))
    Q = np.concatenate([np.c_[q[:, 0], ab, c, da], np.c_[ab, q[:, 1], bc, c], np.c_[c, bc, q[:, 2], cd], np.c_[da, c, cd, q[:, 3]]])
    return (m(v), Q, *[m(a) for a in attr])


def edges4(q):
    e = np.concatenate([q[:, [i, (i + 1) % 4]] for i in range(4)])
    return np.unique(np.sort(e, 1), axis=0)


class Rest:
    """Гъста помощна повърхност с координати за кроене."""

    def __init__(self, person, group='helper-tights', levels=1):
        b = base(); q = quads(group); u, q = compact(q, len(b.v))
        v, W = person.v[u], b.W[u]
        for _ in range(levels): v, q, W = subdiv(v, q, W)
        r = Ring(len(v), edges4(q)); v = r.smooth(v, .5, 3)
        self.v, self.q, self.W, self.ring, self.p = v, q, W, r, person
        self.n = normals(v, tris(q))
        W = r.smooth(W, .5, 4) if group == 'helper-tights' else W
        self.W = W
        arm = share(('shoulder01', 'upperarm', 'lowerarm', 'wrist', 'finger', 'metacarp'), W)
        self.arm = arm
        self.s = np.full(len(v), -1.); self.ang = np.zeros(len(v)); self.rad = np.zeros(len(v))
        for sd, sg in (('L', 1), ('R', -1)):
            a, w = person.j(f'upperarm01.{sd}'), person.j(f'wrist.{sd}'); e_ = person.j(f'lowerarm01.{sd}')
            k = (v[:, 0] * sg > 0)
            ax = (w - a) / np.linalg.norm(w - a); d = v - a; t = d @ ax
            c = np.where((t < (e_ - a) @ ax)[:, None], a + (e_ - a) * (t / ((e_ - a) @ ax))[:, None], e_ + (w - e_) * ((t - (e_ - a) @ ax) / ((w - e_) @ ax))[:, None])
            o = v - c
            up = np.cross(ax, (0, 0, 1)); up *= np.sign(up[1]); up /= np.linalg.norm(up); fw = np.cross(ax, up)
            self.s[k] = (t / np.linalg.norm(w - a))[k]
            self.ang[k] = np.arctan2(o @ fw, o @ up)[k]; self.rad[k] = np.linalg.norm(o, axis=1)[k]
            if sd == 'L': self.axL = (a, c)
        self.isarm = arm > .5
        self.leg = share(('upperleg', 'lowerleg', 'foot', 'toe'), W)
        self.zc = np.interp(v[:, 1], *self.center())
        self.th = np.arctan2(v[:, 0], v[:, 2] - self.zc)

    def center(self):
        v = self.v[~self.isarm]; ys = np.linspace(v[:, 1].min(), v[:, 1].max(), 40)
        zs = []
        for y in ys:
            s = v[abs(v[:, 1] - y) < .03, 2]; zs.append((s.max() + s.min()) / 2 if len(s) else 0)
        return ys, np.array(zs)


class Garment:
    """Парче плат: v в покой, четириъгълници, тегла, регион, координати за шарката."""

    def __init__(self, name, region, v, q, W, coord, chart, goal, **kw):
        self.name, self.region, self.v, self.q, self.W = name, region, v, q, W
        self.coord, self.chart, self.goal = coord, chart, goal
        self.gap, self.grow, self.bend, self.seams = .004, 1.02, .12, None
        self.__dict__.update(kw)

    @classmethod
    def of(cls, name, region, R, v, q, goal, chart, **kw):
        u, q2 = compact(q, len(v))
        co = np.c_[v[u], R.s[u], R.ang[u], R.th[u]]
        return cls(name, region, v[u], q2, R.W[u], co, chart, goal[u], **kw)


def hang(R, v, y0, y1, k, ease):
    """Под гърдите дрехата пада отвесно, вместо да следва талията. y0: височина на гърдите."""
    t = ~R.isarm & (R.arm < .35)
    zc = R.zc; dx, dz = v[:, 0], v[:, 2] - zc
    r = np.hypot(dx, dz); th = np.arctan2(dx, dz)
    bins = np.linspace(-np.pi, np.pi, 49); prof = np.zeros(48)
    near = t & (abs(v[:, 1] - y0) < .05)
    for i in range(48):
        m = near & (th >= bins[i]) & (th < bins[i + 1]); prof[i] = r[m].max() if m.any() else 0
    prof = np.where(prof == 0, np.median(prof[prof > 0]), prof)
    for _ in range(2): prof = (np.roll(prof, 1) + prof * 2 + np.roll(prof, -1)) / 4
    want = np.interp(th, (bins[1:] + bins[:-1]) / 2, prof, period=2 * np.pi)
    f = np.clip((y0 - v[:, 1]) / .12, 0, 1) * k
    nr = np.maximum(r, r + (want - r) * f) + ease * np.clip((y0 - v[:, 1]) / max(y0 - y1, .1), 0, 1.2)
    o = v.copy(); s = np.where(t & (v[:, 1] < y0 + .02), nr / np.maximum(r, 1e-6), 1)
    o[:, 0] = dx * s; o[:, 2] = zc + dz * s
    return o


def neckline(R, kind):
    p = R.p; n = p.j('neck01'); v = R.v
    up = v[:, 1] - n[1]; z = v[:, 2] - n[2]
    front = np.clip(z / .09, 0, 1)
    f = up - .022 + .42 * z
    if kind == 'crew': f += .006 * front
    if kind == 'scoop': f += .055 * front * np.exp(-(v[:, 0] / .085) ** 4)
    if kind == 'v': f += .1 * front * np.clip(1 - abs(v[:, 0]) / .075, 0, 1)
    if kind == 'collar': f -= .004
    if kind == 'open': f += .03 * front
    return np.where(R.arm > .5, -1, f)


def top(R, name, region=TOP, sleeve=.33, hem=-.02, neck='crew', ease=.012, hang_k=.8, flare=.01, sleeve_ease=.02, cuff=0, opening=0, **kw):
    """hem: спрямо ставата на бедрото, нагоре е плюс."""
    p, v0 = R.p, R.v; hip = p.j('upperleg01.L')[1]
    chest = (p.j('upperarm01.L')[1] + 0) - .16 * (p.v[:NB, 1].max() / 1.7)
    y1 = hip + hem
    s = np.clip(R.s, 0, 1)
    e = np.where(R.isarm, ease * .7 + sleeve_ease * np.clip(s / max(sleeve, .05), 0, 1), ease)
    if sleeve > .7 and cuff == 0: e = np.where(R.isarm, ease * .7 + sleeve_ease * np.sin(np.clip(s / sleeve, 0, 1) * np.pi * .85) + .004, e)
    if cuff: e = np.where(R.isarm, (ease * .7 + sleeve_ease * np.clip(s * 2.2, 0, 1)) * (1 - .8 * np.clip((s - sleeve + .1) / .06, 0, 1)), e)
    e = R.ring.smooth(e, .5, 6)
    v = v0 + R.n * e[:, None]
    v = hang(R, v, chest, y1, hang_k, flare)
    v = R.ring.smooth(v, .5, 5)
    fn = neckline(R, neck)
    f = np.maximum(np.where(R.isarm, R.s - sleeve, y1 - v[:, 1]), fn)
    f = np.where((R.leg > .5) & (v[:, 1] < y1 - .03), 1, f)
    v, q, f = cut(v, R.q, f)
    nk = (abs(f) < 1e-9) & (fn > -.03) & ~R.isarm & (v[:, 1] > chest + .02)
    if opening:
        g = np.where((v[:, 2] > R.zc) & ~R.isarm, opening(v) - abs(v[:, 0]), -1)
        v, q, _ = cut(v, q, g)
    goal = np.clip(1 - abs(fn) / .03, 0, 1) * .12 * (~R.isarm)
    if cuff: goal = np.maximum(goal, np.where(R.isarm, np.clip((s - sleeve + .07) / .04, 0, 1) * .15, 0))
    elif sleeve > .7: goal = np.maximum(goal, np.where(R.isarm, np.clip((s - sleeve + .04) / .04, 0, 1) * .05, 0))
    c = R.isarm[q].mean(1) > .5; sg = v[q][:, :, 0].mean(1) > 0
    th = R.th[q]; back = abs(th).mean(1) > np.pi / 2
    chart = np.where(c, np.where(sg, 2, 3), np.where(back, 1, 0))
    a = R.ang[q]; slit = np.where(c, (np.sign(np.sin(a)).mean(1) > 0).astype(int) * (abs(a).mean(1) > 2), 0)
    return Garment.of(name, region, R, v, q, goal, chart, half=np.where(c & (abs(a).mean(1) > np.pi / 2), 1 + slit, 0), chest=chest, hem=y1, sleeve=sleeve, nk=nk[compact(q, len(v))[0]], **kw)


def pants(R, name='pants', length=1., ease=.008, straight=.5, waist=.1, region=BOTTOM, **kw):
    """length: 1 = до глезена; straight: 0 тесен, 1 прав крачол; waist: над ставата на бедрото."""
    p = R.p; hip, knee, ank = (p.j(f'{b}.L') for b in ('upperleg01', 'lowerleg01', 'foot'))
    v = R.v + R.n * ease
    out = np.zeros(len(v)); t = (hip[1] - v[:, 1]) / (hip[1] - ank[1]); kt = (hip[1] - knee[1]) / (hip[1] - ank[1])
    ang = np.zeros(len(v))
    for sd, sg in (('L', 1), ('R', -1)):
        h, k, a = (p.j(f'{b}.{sd}') for b in ('upperleg01', 'lowerleg01', 'foot'))
        m = (v[:, 0] * sg > -.001) & (t > .16)
        c = np.stack([np.interp(-v[:, 1], [-h[1], -k[1], -a[1]], [h[i], k[i], a[i]]) for i in (0, 1, 2)], 1)
        o = v - c; o[:, 1] = 0; r = np.hypot(o[:, 0], o[:, 2])
        kn = m & (abs(t - kt) < .04); rk = np.median(r[kn])
        want = np.where(t > kt - .05, rk * (1.02 + .05 * straight), r)
        f = straight * np.clip((t - kt + .12) / .2, 0, 1)
        nr = np.maximum(r, r + (want - r) * f) + .006 * straight
        s = np.where(m, nr / np.maximum(r, 1e-6), 1)
        v[:, 0] = np.where(m, c[:, 0] + (v[:, 0] - c[:, 0]) * s, v[:, 0]); v[:, 2] = np.where(m, c[:, 2] + (v[:, 2] - c[:, 2]) * s, v[:, 2])
        ang = np.where(m, np.arctan2(o[:, 0] * sg, o[:, 2]), ang)
    v = R.ring.smooth(v, .5, 4)
    # между бедрата крачолите не се застъпват
    m = (t > .13) & (abs(v[:, 0]) < .004); v[m, 0] = np.sign(R.v[m, 0]) * .004
    yw = hip[1] + waist
    f = np.maximum(v[:, 1] - yw - .1 * np.clip(-v[:, 2], 0, .1), (ank[1] - .015 - v[:, 1]) + (1 - length) * (hip[1] - ank[1]))
    f = np.where(R.arm > .4, 1, f)
    v, q, _ = cut(v, R.q, f)
    goal = np.clip((v[:, 1] - yw + .035) / .03, 0, 1) * .35
    goal = np.maximum(goal, np.clip(.1 - t, 0, .1) * .3)
    goal = np.maximum(goal, np.clip((t - .9) / .1, 0, 1) * .04)
    front = v[q][:, :, 2].mean(1) > np.interp(v[q][:, :, 1].mean(1), *R.center())
    left = v[q][:, :, 0].mean(1) > 0
    chart = 4 + left * 2 + front
    G = Garment.of(name, region, R, v, q, goal, chart, waist=yw, **kw)
    G.coord[:, 3] = t[compact(q, len(v))[0]]; G.coord[:, 4] = ang[compact(q, len(v))[0]]
    return G


def skirt(p, name='skirt', region=BOTTOM, length=.62, waist=.11, ease=.006, flare=.0, **kw):
    R = Rest(p, 'helper-skirt', 1)
    hip, ank = p.j('upperleg01.L')[1], p.j('foot.L')[1]
    y0 = hip - length * (hip - ank)
    v = R.v + R.n * ease
    t = np.clip((hip + waist - v[:, 1]) / (hip + waist - y0), 0, 1)
    zc = R.zc; s = 1 + flare * t
    v[:, 0] *= s; v[:, 2] = zc + (v[:, 2] - zc) * s
    f = np.maximum(v[:, 1] - hip - waist, y0 - v[:, 1])
    v, q, _ = cut(v, R.q, f)
    goal = np.clip((v[:, 1] - hip - waist + .03) / .03, 0, 1) * .35
    # полата следва бедрата, не прасците
    chart = 4 + (abs(R.th[q]).mean(1) > np.pi / 2)
    return Garment.of(name, region, R, v, q, goal, chart, waist=hip + waist, hem=y0, **kw)


def simulate(g, P, person, inner=(), seated=False, steps=100, seed=0):
    """Дрехата в позата P; inner: вече сметнати вътрешни дрехи [(v, tris)]."""
    R = Ring(len(g.v), edges4(g.q)); t = tris(g.q)
    x = P.skin(g.v, g.W)
    x = cloth.mush(g.v, x, R, t, 10)
    B = cloth.Body([(P.body, person.t), *inner])
    rng = np.random.default_rng(seed)
    x = x + normals(x, t) * (R.smooth(rng.normal(0, 1, len(x)), .5, 3) * .006)[:, None]
    gap = g.gap
    for _ in range(6): x = R.smooth(B.project(x, B.planes(x, np.full(len(x), gap), .1)), .3, 1)
    x = B.project(x, B.planes(x, np.full(len(x), gap), .1))
    if seated: x = cloth.seat(x)
    limb = np.maximum(share(('upperarm02', 'lowerarm', 'wrist'), g.W), share(('upperleg02', 'lowerleg', 'foot'), g.W) if g.name != 'skirt' else 0)
    leash = .1 - .068 * np.clip(limb, 0, 1)
    x = cloth.relax(x, g.q, g.v, B, (x.copy(), g.goal), gap, steps=steps, grow=g.grow, bend=g.bend, seated=seated, leash=leash)
    return R.smooth(x, .4, 2)

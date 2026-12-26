"""Яки, качулки, ръбове, обувки, очила, шапка, телефон, инструменти: параметрични части върху вече сметнатата поза."""
import numpy as np
import cloth, garments as G
from body import base, share, NB
from pose import norm, frame, rot, V

norm2 = lambda a: a / np.maximum(np.linalg.norm(a, axis=-1, keepdims=True), 1e-9)


class Part:
    """Готова част: общи лица и координати за всички пози, места само за текущата."""

    def __init__(self, name, region, tri, chart, coord, W=None, **kw):
        self.name, self.region, self.tri, self.chart, self.coord, self.W = name, region, tri, chart, coord, W
        self.uv = None; self.density = 1.; self.weight = 1.; self.__dict__.update(kw)


def grid(m, k, closed):
    """m точки по контура, k реда."""
    n = m if closed else m - 1; a = np.arange(n); b = (a + 1) % m; out = []
    for r in range(k - 1):
        p, q = r * m, (r + 1) * m
        out += [np.c_[p + a, p + b, q + b], np.c_[p + a, q + b, q + a]]
    return np.concatenate(out)


class Collar:
    """Лента около деколтето: profile(φ) дава [(навън, нагоре), ...] в метри; φ = 0 отпред, ±π отзад."""

    def __init__(self, g, person, profile, name='collar', gap=0., region=None, back=None):
        self.g, self.name = g, name
        n = person.j('neck01')
        ls = [np.array(l) for l in cloth.loops(g.q)]
        l = max(ls, key=lambda l: g.nk[l].sum())
        d = g.v[l] - V(n[0], 0, n[2] + .01); ph = np.arctan2(d[:, 0], d[:, 2])
        fn = g.nk[l]
        self.closed = bool(fn.mean() > .95 and not gap)
        if self.closed: fn[:] = True
        l, ph = l[fn], ph[fn]; o = np.argsort(ph)
        if not self.closed: o = o[abs(ph[o]) >= gap]; k = np.argmax(np.diff(np.r_[ph[o], ph[o][0] + 2 * np.pi])); o = np.r_[o[k + 1:], o[:k + 1]]
        self.l, self.ph = l[o], ph[o]
        self.pro = np.array([profile(abs(p)) for p in self.ph])    # (m, k, 2)
        m, k, _ = self.pro.shape
        self.tri = grid(m, k, self.closed)[:, ::-1]
        self.back = back
        u = np.cumsum(np.r_[0, np.linalg.norm(np.diff(g.v[self.l], axis=0), axis=1)])
        w = np.cumsum(np.c_[np.zeros(m), np.linalg.norm(np.diff(self.pro, axis=1), axis=2)], 1)
        self.uv = np.stack([np.tile(u[:, None], (1, k)), w], 2).transpose(1, 0, 2).reshape(-1, 2)
        self.phi = np.tile(self.ph, k); self.row = np.repeat(np.linspace(0, 1, k), m)
        self.region = g.region if region is None else region

    def place(self, x, P, tree):
        b = base(); H = P.G[b.idx['spine01']]; N = P.G[b.idx['neck01']]
        U = norm(N @ (P.h[b.idx['neck02']] - P.h[b.idx['neck01']]) * .5 + H @ V(0, .05, 0))
        L = x[self.l]
        for _ in range(3):
            s = (np.roll(L, 1, 0) + L * 2 + np.roll(L, -1, 0)) / 4
            if not self.closed: s[[0, -1]] = L[[0, -1]]
            L = s
        c = L.mean(0); O = L - c; O -= np.outer(O @ U, U); O = norm2(O)
        rows = []
        for k in range(self.pro.shape[1]):
            p = L + O * self.pro[:, k, 0:1] + U * self.pro[:, k, 1:2]
            if self.back: p = p + (H @ V(0, -1, -.25)) * self.back(abs(self.ph), k)[:, None]
            rows.append(p)
        v = np.concatenate(rows)
        # не влиза в дрехата под себе си
        far = np.repeat(np.arange(self.pro.shape[1]), len(L)) > 1
        for i in np.nonzero(far)[0]:
            loc, nor, _, d = tree.find_nearest(v[i].tolist(), .06)
            if loc is None: continue
            s = (v[i] - np.array(loc)) @ np.array(nor)
            if s < .004: v[i] += np.array(nor) * (.004 - s)
        return v


def shirt_collar(big=1.):
    def f(p):
        tip = np.exp(-(p / .5) ** 2)
        return [(-.002, -.014), (-.003, .016), (-.002, .032 * big), (.005, .037 * big), (.012 + .004 * tip, .026 * big), (.019 + .012 * tip, .004 - .012 * tip), (.021 + .018 * tip, -.008 - .03 * tip * big)]
    return f


def band(h=.03, t=.007):
    return lambda p: [(-.002, -.012), (-.002, h * .5), (-.002, h), (t * .5, h + t * .4), (t, h * .95), (t + .001, h * .4), (t * .6, -.008)]


def hood(p):
    b = np.clip((p - .7) / 1.7, 0, 1); b = b * b * (3 - 2 * b)
    return [(-.002, -.014), (-.004, .008 + .016 * b), (.0, .016 + .026 * b), (.01 + .012 * b, .02 + .03 * b), (.02 + .032 * b, .012 + .02 * b),
            (.024 + .052 * b, -.004 - .012 * b), (.022 + .06 * b, -.016 - .05 * b), (.012 + .05 * b, -.02 - .088 * b), (-.002 + .012 * b, -.02 - .108 * b)]


def hem(v, tri, ls, n, turn=.014, inn=.005):
    """Подгънат ръб: даден на крайната форма, за да има плат дебелина, и отвътре да е тъмно."""
    ring = cloth.Ring(len(v), cloth.edges(tri))
    out, faces, src = [], [], []; k = len(v)
    for l in ls:
        l = np.array(l); m = len(l)
        inside = ring.mean(v)[l] - v[l]
        t = np.roll(v[l], -1, 0) - np.roll(v[l], 1, 0); t = norm2(t)
        d = inside - (inside * t).sum(1, keepdims=True) * t; d = norm2(d)
        for _ in range(3): d = norm2(np.roll(d, 1, 0) + 2 * d + np.roll(d, -1, 0))
        out += [v[l] - n[l] * inn * .8, v[l] - n[l] * inn + d * turn]; src += [l, l]
        a = np.arange(m); b = (a + 1) % m
        for r0, r1 in ((l, k + a), (k + a, k + m + a)):
            faces += [np.c_[r0[b], r0[a], r1[a]], np.c_[r0[b], r1[a], r1[b]]]
        k += 2 * m
    return np.concatenate([v, *out]), np.concatenate([tri, *faces]), np.concatenate([np.arange(len(v)), *src])


class Shoes:
    def __init__(self, person, kind='sneaker'):
        b = base(); R = G.Rest(person, 'helper-tights', 1)
        ank = person.j('foot.L')[1]; low = .02 if kind == 'flat' else .045
        W = share(('foot', 'toe', 'lowerleg02'), R.W)
        v = R.ring.smooth(R.v, .6, 6) + R.n * .009
        f = np.where(W > .5, v[:, 1] - ank - low, 1.)
        if kind == 'flat':  # отворена отгоре
            z0 = person.j('foot.L')[2]; f = np.where(W > .5, np.maximum(v[:, 1] - .055 + .02 * np.clip((v[:, 2] - z0 - .03) / .05, 0, 1), f), 1)
        v, q, _ = cloth.cut(v, R.q, f)
        u, q = cloth.compact(q, len(v)); v = v[u]
        y = v[:, 1]; y0 = y.min()
        t = np.clip((y - y0) / .034, 0, 1); v[:, 1] = np.where(y < y0 + .034, -.022 + (.034 + y0 + .022) * t ** 1.6, y)
        n = cloth.normals(v, cloth.tris(q)); hz = n * [1, 0, 1]
        v += hz * (.007 * np.clip((.022 - v[:, 1]) / .01, 0, 1))[:, None]
        self.v, self.q, self.W = v, q, R.W[u]
        self.tri = cloth.tris(q)
        self.sole = np.clip((.012 - v[:, 1]) / .003, 0, 1)
        self.kind = kind


def box(c, size, F=np.eye(3), bev=.15):
    """Кутия със скосени ръбове (24 върха)."""
    s = np.array(size) / 2; b = min(s) * bev * 2; vs, fs = [], []
    for ax in range(3):
        for sg in (-1, 1):
            i, j = [k for k in range(3) if k != ax]; k0 = len(vs)
            for a, c2 in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                p = np.zeros(3); p[ax] = sg * s[ax]; p[i] = a * (s[i] - b); p[j] = c2 * (s[j] - b); vs.append(p)
            f = [(k0, k0 + 1, k0 + 2), (k0, k0 + 2, k0 + 3)]
            if (sg > 0) == (ax == 1): f = [x[::-1] for x in f]
            fs += f
    import bpy, bmesh
    bm = bmesh.new(); [bm.verts.new(p) for p in vs]; r = bmesh.ops.convex_hull(bm, input=bm.verts)
    bm.verts.ensure_lookup_table(); bmesh.ops.triangulate(bm, faces=bm.faces); bm.verts.index_update()
    v = np.array([x.co[:] for x in bm.verts]); t = np.array([[x.index for x in f.verts] for f in bm.faces]); bm.free()
    m = (v[t].mean(1) * np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]])).sum(1) < 0
    t[m] = t[m][:, ::-1]
    return v @ F.T + c, t


def tube(pts, rad, sides=8, caps=True):
    """Тръба по начупена линия; rad: число или списък."""
    p = np.array(pts, float); r = np.broadcast_to(rad, len(p)); vs, fs = [], []
    d = np.gradient(p, axis=0); d = norm2(d); u = norm(np.cross(d[0], (0, 1, 0) if abs(d[0][1]) < .9 else (1, 0, 0)))
    for i in range(len(p)):
        u = norm(u - d[i] * (u @ d[i])); w = np.cross(d[i], u)
        a = np.arange(sides) / sides * 2 * np.pi
        vs.append(p[i] + (np.outer(np.cos(a), u) + np.outer(np.sin(a), w)) * r[i])
    v = np.concatenate(vs); t = grid(sides, len(p), True)
    if caps:
        k = len(v); v = np.concatenate([v, p[:1], p[-1:]]); a = np.arange(sides); b = (a + 1) % sides; e = (len(p) - 1) * sides
        t = np.concatenate([t, np.c_[b, a, np.full(sides, k)], np.c_[e + a, e + b, np.full(sides, k + 1)]])
    return v, t


def disc(c, ax, r, h, sides=20, dome=0.):
    """Цилиндър с ос ax: барабан, чинел, крак."""
    a = norm(np.array(ax, float)); c = np.array(c, float)
    return tube([c - a * h / 2, c - a * h / 2 + a * 1e-4, c + a * h / 2 - a * 1e-4, c + a * (h / 2 + dome)], [r * .97, r, r, r * (.97 if not dome else .3)], sides)


def join(parts):
    v, t, k = [], [], 0
    for a, b in parts: v.append(a); t.append(b + k); k += len(a)
    return np.concatenate(v), np.concatenate(t)

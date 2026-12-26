"""Какво се рисува върху дрехите, косата и обувките: r = втори цвят, b = твърдо/лъскаво, сянка и релеф в метри."""
import numpy as np
from mathutils.kdtree import KDTree
import cloth, face
from face import g, st, noise

PL = 2 * np.pi * .165 / 17   # раето се затваря точно около тялото
line = lambda d, w=.0022: g(d, w)
sq = lambda x, p, duty=.5, e=.12: (lambda f: st(0, e, f) * st(duty + e, duty, f))(np.mod(x / p, 1))


def fabric(p, h):
    h += .0009 * noise(p * [26, 11, 26], 21) + .0005 * noise(p * [60, 32, 60], 22) + .0003 * noise(p * 120, 23)


def folds(u, y, arm, s, an, th, hem, chest, sleeve, k):
    """Гънки в метри: пръстени около лакътя и рамото, теглене от мишниците, набиране над подгъва, меки отвесни вълни по гърба."""
    rid = lambda q, sd: (lambda n: np.sign(n) * abs(n) ** 1.3)(noise(q, sd)) + .45 * noise(q * 2.03, sd + 1)
    L = .55; sl = s * L + .012 * np.sin(an * 1.3 + 1) + .006 * np.sin(an * 3.1)
    a = rid(np.c_[sl * 44, an * .9], 91) * (.35 + 1.1 * g(s - .52, .13) + .8 * g(s - .06, .1) + .9 * g(s - sleeve + .06, .07) * (sleeve > .7))
    au = abs(u); w1 = rid(np.c_[(y - chest + 1.1 * au) * 30, (au - .5 * (y - chest)) * 7], 93) * g(au - .2, .12) * g(y - chest - .02, .13) * 1.25
    w2 = rid(np.c_[(y + .012 * np.sin(u * 14)) * 30, u * 6.5 + 7], 95) * st(.3, .06, y - hem) * .95
    w3 = rid(np.c_[(u + .25 * (y - chest) * np.sign(u)) * 15, y * 4.2], 97) * .62
    return .0028 * k * np.where(arm, a, w1 + w2 + w3)


def crease(h, sh, f):
    return h + f, sh * (1 + np.clip(f * 62, -.24, .13))


def top(part, c, look, person):
    G = part.g; p = c[:, :3]; x, y, z, s, an, th = c[:, :6].T; n = len(c); k = look.get('top', 'tee')
    if part.region == 5: k = 'plain'
    r, w, h = np.zeros(n), np.zeros(n), np.zeros(n); sh = np.ones(n); fabric(p, h)
    arm = s > 0; arm &= (abs(x) > .12); L = .55; body = ~arm; front = body & (abs(th) < 1.571); back = body & ~front
    fl = c[:, 6]
    dh = np.where(arm, (G.sleeve - s) * L, y - G.hem); u = np.where(arm, an * .06, th * .165)
    h, sh = crease(h, sh, folds(u, y, arm, s, an, th, G.hem, G.chest, G.sleeve, dict(hoodie=1.05, knit=.75, stripes=.8, jacket=1.1, bomber=1.05).get(k, 1.)))
    # шевове
    seam = body * line(abs(th) * .165 - 1.571 * .165) + arm * line((np.pi - abs(an)) * .06, .002)
    stitch = line(dh - .021, .0018)
    if k in ('tee', 'print', 'stripes', 'plain', 'floral', 'dots'): h -= .0007 * (seam + stitch); sh *= 1 - .12 * np.clip(seam + stitch, 0, 1)
    if k == 'print':
        X, Y = x, y - (G.chest + .025); q = np.hypot(X, Y); a = np.arctan2(Y, X)
        sun = st(.095, .092, q) * (1 - st(.036, .039, q) * st(.05, .047, q)) * np.where(q > .048, sq(a, np.pi / 6, .5, .1), 1.)
        r = front * (z > 0) * sun
    if k == 'stripes':
        r = np.where(arm, sq(s * L + .012, .056, .36, .05), sq(y, .056, .36, .05)) * (dh > .03)
        rib = (dh < .045); h += rib * .0008 * np.sin(u / .012 * 2 * np.pi); sh *= 1 - .1 * line(dh - .046, .003)
    if k == 'plaid':
        a = sq(u, PL, .42, .06); b = sq(np.where(arm, s * L, y), PL, .42, .06); t2 = sq(u + .013, PL, .06, .03) + sq(np.where(arm, s * L, y) + .013, PL, .06, .03)
        r = np.clip(.46 * a + .46 * b + .3 * t2, 0, 1)
    if k == 'dots':
        U, Y = u / (2 * np.pi * .165 / 30), np.where(arm, s * L, y) / .034; o = np.floor(Y) % 2 * .5; q = np.hypot(np.mod(U + o, 1) - .5, np.mod(Y, 1) - .5); r = st(.27, .2, q)
    if k == 'floral':
        q = np.c_[u, y, z * .4] * 26; f = noise(q, 31) + .6 * noise(q * 2.1, 32); r = st(.22, .42, f); w = np.zeros(n); sh *= 1 - .18 * st(-.55, -.8, f)
    if k in ('shirt', 'plaid', 'dots'):
        pl = front * (z > 0); e = pl * (line(abs(x) - .016, .0018)); h += pl * st(.018, .015, abs(x)) * .0012 - .0008 * e; sh *= 1 - .22 * e
        bt = pl * st(.0066, .005, np.hypot(x, np.mod(y - G.chest, .085) - .0425)); w = np.maximum(w, bt); h += bt * .0015
        if k != 'dots':
            X, Y = x - .085, y - G.chest + .005; d = np.maximum(abs(X) - .048, np.maximum(abs(Y) - .055, -Y - .055 + abs(X) * .35)); e = front * (line(d, .002)); h += front * st(.002, -.002, d) * .0012; sh *= 1 - .2 * e
        yo = back * line(y - G.chest - .085, .002); h -= .0008 * (yo + seam + stitch); sh *= 1 - .16 * np.clip(yo + seam + stitch, 0, 1)
        cuff = arm * (dh < .06) * (G.sleeve > .7); h += cuff * .0012; sh *= 1 - .2 * arm * line(dh - .06, .002) * (G.sleeve > .7)
    if k == 'hoodie':
        Y = y - G.hem; X = abs(x); lim = np.interp(Y, [.055, .13, .215], [.165, .165, .105]); d = np.maximum(X - lim, np.maximum(Y - .215, .055 - Y)); f = front & (z > 0)
        h += f * st(.003, -.003, d) * .003; sh *= 1 - .32 * f * line(d, .003)
        rib = dh < .055; h += rib * .0016 * np.sin(u / .013 * 2 * np.pi); sh *= 1 - .16 * line(dh - .056, .004); sh *= 1 - .08 * rib
        ss = f * (y > G.chest - .03) * st(.0048, .0034, abs(X - .03 - .012 * np.sin(y * 30 + x * 9))); r = np.maximum(r, ss); h += ss * .003
        h -= .0008 * seam; sh *= 1 - .1 * seam
    if k == 'knit':
        h += .0011 * np.sin(u / .0125 * 2 * np.pi); sh *= 1 + .07 * np.sin(u / .0125 * 2 * np.pi)
        e = front * st(.034, .030, abs(x) - .036); sh *= 1 - .12 * line(abs(x) - .068, .003) * front; w = np.maximum(w, front * (x > 0) * st(.0085, .0065, np.hypot(x - .052, np.mod(y - G.chest, .11) - .055)))
        rib = dh < .05; sh *= 1 - .1 * rib
    if k in ('jacket', 'bomber'):
        f = front & (z > 0); e = f * line(abs(x) - .055, .0022); h -= .001 * (e + seam + stitch); sh *= 1 - .22 * np.clip(e + stitch + seam, 0, 1)
        yo = body * line(y - G.chest - .07, .0024); h -= .001 * yo; sh *= 1 - .2 * yo
        for sg in (-1, 1):
            X, Y = x * sg - .112, y - G.chest + .0; d = np.maximum(abs(X) - .05, abs(Y) - .022 - .012 * (1 - abs(X) / .05)); h += f * st(.003, -.002, d) * .0022; sh *= 1 - .28 * f * line(d, .0025)
            X2, Y2 = x * sg - .125, y - G.hem - .13; d = abs(X2 - Y2 * .35); sh *= 1 - .35 * f * line(d, .003) * (abs(Y2) < .065)
        if k == 'bomber':
            rib = dh < .055; r = np.maximum(r, rib * .85); h += rib * .0014 * np.sin(u / .013 * 2 * np.pi); sh *= 1 - .15 * line(dh - .056, .004); w = np.maximum(w, f * st(.004, .002, abs(abs(x) - G.v[:, 0][abs(G.v[:, 0]) > .03].min() - .006)) * .8)
        else: w = np.maximum(w, f * st(.0085, .0065, np.hypot(abs(x) - .046, np.mod(y - G.chest, .1) - .05)) * (x > 0))
    sh = np.where(fl > .02, sh * .62, sh)
    return r, w, sh, h


def lower(part, c, look, person):
    G = part.g; p = c[:, :3]; x, y, z, t, an = c[:, 0], c[:, 1], c[:, 2], c[:, 3], c[:, 4]; n = len(c); k = look.get('pants', 'jeans')
    r, w, h = np.zeros(n), np.zeros(n), np.zeros(n); sh = np.ones(n); fabric(p, h)
    hem = y - G.v[:, 1].min(); fl = c[:, 6]; front = z > .02
    if k == 'floral':
        q = np.c_[c[:, 5] * .165, y, z * .4] * 26; f = noise(q, 31) + .6 * noise(q * 2.1, 32); r = st(.22, .42, f); sh *= 1 - .18 * st(-.55, -.8, f)
    side = line((abs(an) - 1.571) * .08, .0024) * (t > .1)
    if G.name == 'pants':
        q = noise(np.c_[(y + z * .6) * 38 + .8 * np.sin(an * 1.5), an * 1.1, x * 3], 45) + .4 * noise(np.c_[y * 80, an * 2, z * 30], 46)
        h, sh = crease(h, sh, .002 * q * (.3 + 1. * g(t - .52, .09) + .8 * g(t - .1, .1) + .9 * g(t - .95, .06)))
    sh *= 1 - .16 * side - .16 * line(hem - .022, .002); h -= .0008 * side
    if k == 'jeans':
        fade = np.exp(-(an / .75) ** 2) * st(.12, .3, t) * st(.75, .5, t) + .7 * np.exp(-((abs(an) - 3.14) / .7) ** 2) * st(.1, .2, t) * st(.35, .25, t)
        sh *= 1 + .26 * fade + .07 * noise(p * [70, 24, 70], 41) + .05 * noise(p * [160, 60, 160], 42)
        wh = sum(np.exp(-(((y - person.j('upperleg01.L')[1] + .02 + o) - abs(x) * .45 + .06) / .006) ** 2) for o in (0, .028, .056)) * (z > .05) * (abs(x) > .02) * (abs(x) < .15); sh *= 1 + .12 * wh; h += .0012 * wh
        for sg in (-1, 1):  # задни джобове
            X, Y = x * sg - .083, y - person.j('upperleg01.L')[1] - .005; d = np.maximum(abs(X) - .06, np.maximum(Y - .065, -Y - .07 + abs(X) * .3)); e = (z < 0) * line(d, .0024); h += (z < 0) * st(.002, -.002, d) * .0016; sh *= 1 - .28 * e
        kn = st(.42, .5, t) * st(.62, .55, t); h += .0016 * kn * noise(np.c_[an * 1.2, y * 48, z * 5], 43)
    if k == 'slacks': cr = line(an * .08, .003) * (t > .2) * (z > -.4); h += .0016 * cr; sh *= 1 + .07 * cr
    sh = np.where(fl > .02, sh * .6, sh)
    return r, w, sh, h


def shoes(part, c, look, person):
    x, y, z = c[:, :3].T; sole = c[:, 3]; n = len(c); r = st(.4, .6, sole); sh = np.ones(n); h = np.zeros(n); w = np.zeros(n)
    ft = person.j('foot.L'); toe = person.t_[base_idx('foot.L')] if hasattr(person, 't_') else ft + [0.02, -.05, .12]
    ax = np.interp(z, [ft[2], ft[2] + .15], [abs(ft[0]), abs(ft[0]) + .045]); X = abs(x) - ax; Z = z - ft[2]
    if person.shoe != 'flat':
        lace = (abs(X) < .024) * st(.02, .035, Z) * st(.115, .1, Z) * (y > .02); ll = lace * sq(Z, .017, .45, .1); r = np.maximum(r, ll * .85); h += .002 * ll; sh *= 1 - .22 * lace * (1 - ll)
        e = line(Z - .135 + X * X * 14, .003) * (y > .012); sh *= 1 - .25 * e
    sh *= 1 - .35 * line(y - .0125, .003); h += .0005 * noise(c[:, :3] * 60, 51)
    return r, w, sh, h


class Strands:
    """Косми: шум, размазан по посоката на кичурите (LIC). Дълги непрекъснати нишки, без шевове и без номера на кичури."""

    def __init__(s, hair):
        pts, tan, rad, al = [], [], [], []
        for l, r in zip(hair.lines, hair.radii):
            d = np.gradient(l, axis=0); m = len(l); q = np.linspace(0, m - 1, m * 3); f = lambda a: np.stack([np.interp(q, np.arange(m), a[:, k]) for k in range(3)], 1)
            pts.append(f(l)); tan.append(f(d)); al.append(q / (m - 1))
        s.p, s.t, s.a = map(np.concatenate, (pts, tan, al)); s.t /= np.maximum(np.linalg.norm(s.t, axis=1, keepdims=True), 1e-9)
        s.kd = KDTree(len(s.p)); [s.kd.insert(p, k) for k, p in enumerate(s.p.tolist())]; s.kd.balance(); s.cells = {}; s.tree = cloth.bvh(*hair.dense)

    def flow(s, p, C=.006):
        k = np.floor(p / C).astype(int); u, inv = np.unique(k, axis=0, return_inverse=True); out = np.empty((len(u), 4))
        for i, c in enumerate(map(tuple, u.tolist())):
            if c not in s.cells:
                h = s.kd.find_n([(x + .5) * C for x in c], 7); j = [x[1] for x in h]; w = np.array([1 / (x[2] + .004) ** 2 for x in h]); t = (s.t[j] * w[:, None]).sum(0); s.cells[c] = np.r_[t / max(np.linalg.norm(t), 1e-6), (s.a[j] * w).sum() / w.sum()]
            out[i] = s.cells[c]
        return out[inv.ravel()]

    def paint(s, p, n, curly=False):
        F = s.flow(p); al = F[:, 3]; acc = np.zeros((3, len(p))); cnt = 0; fr = (1 / .0032, 1 / .0085, 1 / .021)
        if curly:
            acc = np.stack([noise(p * 230, 63), noise(p * 110, 64), noise(p * 50, 65)])
        else:
            for sg in (-1, 1):
                q = p.copy()
                for k in range(11):
                    f = F if k == 0 else s.flow(q); w = 1 - k / 12
                    if k or sg > 0: acc += w * np.stack([noise(q * a, 61 + i) for i, a in enumerate(fr)]); cnt += w
                    q = q + sg * f[:, :3] * .0045
        fine, mid, lock = [a / max(a.std(), 1e-6) for a in acc]; clip = lambda a: np.clip(a, -2.2, 2.2)
        fine, mid, lock = clip(fine), clip(mid), clip(lock)
        # колко е потънала истинската повърхност под опростената: процепите между кичурите
        dp = np.zeros(len(p))
        for i, (a, b) in enumerate(zip(p.tolist(), n.tolist())):
            h = s.tree.ray_cast([a[k] + b[k] * .012 for k in range(3)], [-x for x in b], .03)
            if h[0] is not None: dp[i] = .012 - h[3]
        dp = np.clip(dp - np.median(dp), -.006, .006)
        sh = (1 + .10 * fine + .06 * mid + .06 * lock) * (1 + 75 * np.minimum(dp, 0) + 14 * np.maximum(dp, 0)) * (.62 + .32 * st(0, .5, al) + .1 * al)
        r = np.clip(.12 + .07 * mid + .06 * lock + .5 * st(.25, 1, al), 0, .75)
        if curly: return r * .5, np.zeros(len(p)), np.clip((1 + .22 * fine + .1 * mid) * (1 + 45 * np.minimum(dp, 0)), .4, 1.6), dp * .35 + .0011 * fine + .0008 * mid
        return r, np.zeros(len(p)), np.clip(sh, .35, 1.6), dp * .8 + .0005 * fine + .00045 * mid + .0006 * lock


def cap(part, c, look, person):
    x, y, z = c[:, :3].T; hc = person.capc; d = c[:, :3] - hc; a = np.arctan2(d[:, 0], d[:, 2]); e = line(np.mod(a + np.pi / 6, np.pi / 3) - np.pi / 6, .02) * (d[:, 1] > .02) * (np.hypot(d[:, 0], d[:, 2]) < .12)
    h = .0004 * noise(c[:, :3] * 90, 71) - .0008 * e; return np.zeros(len(c)), np.zeros(len(c)), 1 - .2 * e, h

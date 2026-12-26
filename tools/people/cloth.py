"""Малък решател на плат по позиции (разтягане, срязване, огъване, сблъсък с тяло и седалка) и помощни операции върху мрежи."""
import numpy as np
from mathutils.bvhtree import BVHTree


def tris(q):
    q = np.asarray(q)
    if q.shape[1] == 3: return q
    a = q[:, [0, 1, 2]]; b = q[:, [0, 2, 3]]
    return np.concatenate([a, b[q[:, 3] >= 0]])


def edges(t):
    e = np.sort(np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]]), 1)
    return np.unique(e, axis=0)


def normals(v, t):
    n = np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]])
    o = np.zeros_like(v)
    for k in range(3):
        for a in range(3): o[:, a] += np.bincount(t[:, k], n[:, a], len(v))
    return o / np.maximum(np.linalg.norm(o, axis=1, keepdims=True), 1e-12)


class Ring:
    """Съседства за бързо изглаждане."""

    def __init__(self, n, e):
        self.n, self.a, self.b = n, np.r_[e[:, 0], e[:, 1]], np.r_[e[:, 1], e[:, 0]]
        self.d = np.maximum(np.bincount(self.a, minlength=n), 1)

    def mean(self, v):
        if v.ndim == 1: return np.bincount(self.a, v[self.b], self.n) / self.d
        return np.stack([np.bincount(self.a, v[self.b, k], self.n) for k in range(v.shape[1])], 1) / self.d[:, None]

    def smooth(self, v, k=.5, it=1, mask=None):
        for _ in range(it):
            d = (self.mean(v) - v) * k
            v = v + (d if mask is None else d * (mask[:, None] if v.ndim > 1 else mask))
        return v


def color(e, n):
    """Разделя ребрата на групи без общ връх."""
    used = [set() for _ in range(n)]; c = np.zeros(len(e), int)
    for k, (a, b) in enumerate(e.tolist()):
        i = 0; ua, ub = used[a], used[b]
        while i in ua or i in ub: i += 1
        ua.add(i); ub.add(i); c[k] = i
    return [np.nonzero(c == i)[0] for i in range(c.max() + 1)]


def bvh(v, t):
    return BVHTree.FromPolygons(v.tolist(), t.tolist())


class Body:
    """Няколко повърхности, от които платът стои на разстояние."""

    def __init__(self, parts):
        self.trees = [bvh(v, t) for v, t in parts]

    def planes(self, p, gap, reach=.07):
        """Най-близката точка и нормала за всеки връх: държат се като равнини до следващото търсене."""
        out = []
        for tree in self.trees:
            f = tree.find_nearest
            hit = [f(q, reach) for q in p.tolist()]
            k = np.array([i for i, h in enumerate(hit) if h[0] is not None], int)
            if len(k): out.append((k, np.array([hit[i][0][:] for i in k]), np.array([hit[i][1][:] for i in k]), gap[k]))
        return out

    @staticmethod
    def project(p, planes, x=None, mu=0.):
        for k, loc, nor, g in planes:
            s = ((p[k] - loc) * nor).sum(1); m = s < g
            i, n = k[m], nor[m]
            p[i] += n * (g[m] - s[m])[:, None]
            if mu:
                d = p[i] - x[i]; p[i] -= (d - (d * n).sum(1, keepdims=True) * n) * mu
        return p


def seat(p):
    """Седалка и облегалка."""
    on = (p[:, 2] < .23) & (p[:, 1] < .468) & (p[:, 1] > .30) & (abs(p[:, 0]) < .27)
    p[on, 1] = np.maximum(p[on, 1], .462)
    back = (p[:, 2] < -.187) & (p[:, 1] < .93)
    p[back, 2] = -.187
    return p


def relax(v0, q, rest, body, goal=None, gap=.004, steps=110, it=12, grow=1.015, bend=.12, g=4., mu=.45, seated=False, damp=.95, compress=.75, leash=None, dt=1 / 60):
    """v0: начало (вече в позата), rest: дължините идват от тази форма; goal: (места, тегло 0..1)."""
    t = tris(q); n = len(v0); e = edges(t)
    if q.shape[1] == 4:
        ok = q[:, 3] >= 0
        e = np.unique(np.concatenate([e, np.sort(q[ok][:, [1, 3]], 1)]), axis=0)
    # огъване: отсрещните върхове на съседни триъгълници
    he = np.concatenate([np.c_[np.sort(t[:, [a, b]], 1), t[:, c]] for a, b, c in ((0, 1, 2), (1, 2, 0), (2, 0, 1))])
    he = he[np.lexsort((he[:, 1], he[:, 0]))]
    same = (he[1:, :2] == he[:-1, :2]).all(1)
    be = np.sort(np.c_[he[:-1][same][:, 2], he[1:][same][:, 2]], 1); be = np.unique(be[be[:, 0] != be[:, 1]], axis=0)
    ln = lambda e: np.linalg.norm(rest[e[:, 0]] - rest[e[:, 1]], axis=1)
    groups = []
    for ee, k, gr in ((e, 1., grow), (be, bend, 1.)):
        L = ln(ee) * gr
        for c in color(ee, n): groups.append((ee[c, 0], ee[c, 1], L[c], k))
    gap = np.broadcast_to(np.asarray(gap, float), n)
    x = v0.copy(); vel = np.zeros_like(x)
    if goal is not None: gp, gw = goal; gi = gw > 0
    for s in range(steps):
        vel *= damp; vel[:, 1] -= g * dt
        sp = np.linalg.norm(vel, axis=1, keepdims=True); vel *= np.minimum(1, .8 / np.maximum(sp, 1e-9))
        p = x + vel * dt
        pl = body.planes(p, gap)
        for i in range(it):
            for a, b, L, k in groups:
                d = p[b] - p[a]; l = np.sqrt((d * d).sum(1)) + 1e-9
                c = (l - L) / l * .5
                c = np.where(c < 0, c * compress, c) * k
                d *= c[:, None]; p[a] += d; p[b] -= d
            if goal is not None: p[gi] += (gp[gi] - p[gi]) * gw[gi, None]
            if i == it // 2: pl = body.planes(p, gap)
            p = body.project(p, pl, x, mu if i % 3 == 2 else 0)
            if seated: p = seat(p)
            p[:, 1] = np.maximum(p[:, 1], .012)
            if leash is not None:  # да не премине през тънък крайник
                d = p - v0; l = np.sqrt((d * d).sum(1)); m = l > leash; p[m] = v0[m] + d[m] * (leash[m] / l[m])[:, None]
        d = p - x; l = np.linalg.norm(d, axis=1, keepdims=True); d *= np.minimum(1, .02 / np.maximum(l, 1e-9))
        vel = d / dt; x = x + d
    return x


def mush(rest, posed, ring, t, it=12, mask=None):
    """Изглажда лошите прегъвания и връща детайла на формата в покой (delta mush)."""
    def frames(v):
        n = normals(v, t); u = v[ring.first] - v
        u -= n * (u * n).sum(1, keepdims=True); u /= np.maximum(np.linalg.norm(u, axis=1, keepdims=True), 1e-9)
        return np.stack([n, u, np.cross(n, u)], 2)
    if not hasattr(ring, 'first'):
        ring.first = np.zeros(ring.n, int); ring.first[ring.a] = ring.b
    a = ring.smooth(rest, .6, it); d = np.einsum('nji,nj->ni', frames(a), rest - a)
    b = ring.smooth(posed, .6, it)
    o = b + np.einsum('nij,nj->ni', frames(b), d)
    if mask is None: return o
    return posed + (o - posed) * mask[:, None]


def cut(v, q, f, snap=True):
    """Маха лицата с f > 0; върховете до границата се плъзгат точно върху нея. Връща v, лица, f."""
    v, f = v.copy(), f.copy(); e = edges(tris(q))
    for _ in range(4 if snap else 0):
        fa, fb = f[e[:, 0]], f[e[:, 1]]
        x = np.nonzero(fa * fb < 0)[0]
        if not len(x): break
        w = np.minimum(abs(fa[x]), abs(fb[x])) / (abs(fa[x]) + abs(fb[x]))
        done = np.zeros(len(v), bool); v0 = v.copy(); f0 = f.copy()
        for k in x[np.argsort(w)]:
            a, b = e[k]
            if abs(f0[a]) > abs(f0[b]): a, b = b, a
            if done[a]: continue
            s = f0[a] / (f0[a] - f0[b])
            v[a] = v0[a] + (v0[b] - v0[a]) * s; f[a] = 0; done[a] = True
    keep = (np.where(q >= 0, f[q], -1) <= 1e-9).all(1)
    return v, q[keep], f


def compact(q, n):
    """Нови номера само за ползваните върхове."""
    u = np.unique(q[q >= 0]); m = np.full(n, -1); m[u] = np.arange(len(u))
    return u, np.where(q >= 0, m[q], -1)


def loops(q):
    """Граничните контури като подредени списъци (по посоката на лицата)."""
    nx = {}; cnt = {}
    for f in q.tolist():
        f = [i for i in f if i >= 0]
        for a, b in zip(f, f[1:] + f[:1]): cnt[(a, b)] = 1
    for a, b in cnt:
        if (b, a) not in cnt: nx.setdefault(a, []).append(b)
    out = []
    while nx:
        s = next(iter(nx)); l = [s]; c = s
        while True:
            o = nx.get(c)
            if not o: break
            c = o.pop()
            if not nx.get(l[-1]): nx.pop(l[-1], None)
            if c == s: break
            l.append(c)
        out.append(l)
    return out

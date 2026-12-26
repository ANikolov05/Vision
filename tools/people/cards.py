"""Кичури за близо: тесни ленти по посоката на косата, които чупят силуета. Тук са само водещите им точки в покой;
лентата се обръща към камерата във върховия шейдър. Наредени са така, че първите N покриват главата равномерно:
по-грубата подробност и лекият комплект просто рисуват по-малко. cards.py f1 ... -> $PPL_WORK/cards/*.npz"""
import os, sys
import bpy  # дава mathutils
import numpy as np
sys.path.insert(0, __file__.rsplit('/', 1)[0])
import cloth, face
import raster as rs
from body import base, NB
from cast import CAST, WEAR
from character import WORK
from pose import norm

LOCK, SPLIT, WISP, CURL = range(4)      # колони в плочката с косми (atlas.locks)
# seg: отсечки; len: дължина; half: половин ширина; lift: колко стърчи в корена, по средата и на върха (мм); n: брой; bend: извивка на върха навън
S = lambda n, len, half, lift, seg=3, **k: dict(n=n, len=len, half=half, lift=lift, seg=seg, **k)
PLAN = {
    'crop': dict(flow=S(235, .040, 7.5, (0, 1, 3), 2), wisp=S(40, .03, 6, (0, 3, 6), 1)),
    'part': dict(flow=S(225, .055, 8.5, (0, 1, 2), 2), wisp=S(40, .05, 8, (0, 3, 6), 1)),
    'pixie': dict(flow=S(170, .065, 9, (1, 1.5, 2.5), 2), tips=S(70, .045, 7, (1, 2, 5), 2, out=.014), wisp=S(40, .05, 8, (0, 4, 8), 1)),
    'messy': dict(flow=S(170, .07, 9.5, (1, 2, 3.5), 2), tips=S(80, .05, 7.5, (1, 3, 7), 2, out=.018), wisp=S(40, .06, 9, (0, 6, 11), 1)),
    'shaggy': dict(flow=S(110, .075, 9, (1, 1.5, 2.5), 2), tips=S(80, .055, 7.5, (1, 2, 5), 2, out=.02), wisp=S(30, .06, 8, (0, 4, 8), 1)),
    'long': dict(top=S(112, .13, 11.5, (1.2, 2, 2), 3), tips=S(52, .10, 10, (1, 2, 4), 3, out=.035), wisp=S(45, .10, 11, (0, 5, 10), 2)),
    'bob': dict(top=S(130, .10, 10.5, (1, 1.6, 1.6), 3), tips=S(55, .065, 9, (1, 1.6, 2), 2, out=.010), wisp=S(45, .08, 10, (0, 4, 9), 2)),
    'pony': dict(top=S(130, .08, 7.5, (1, 1, .6), 2), tail=S(36, .11, 9, (1, 4, 4), 3), tips=S(22, .08, 8, (1, 3, 6), 3, out=.032), wisp=S(34, .06, 8, (0, 4, 8), 2)),
    'bun': dict(top=S(135, .08, 7.5, (1, 1, .6), 2), tail=S(50, .05, 6.5, (1, 3, 3), 3), wisp=S(44, .055, 8, (0, 4, 8), 2)),
    'afro': dict(curl=S(540, .034, 14, (-3, 5, 15), 1)),
}
EDGE = S(56, .03, 5.5, (0, .8, .8), 2)     # през ръба на косата към кожата, за всички без шапка и къдрици
HEM = S(26, .036, 7.5, (0, 1, 1.5), 2)     # през долния и предния ръб на дългата коса, който иначе е отрязан като с ножица
KIND = dict(hem=(SPLIT, WISP, LOCK), top=(LOCK, SPLIT), flow=(LOCK, SPLIT, LOCK), tips=(SPLIT, LOCK), tail=(LOCK, SPLIT), wisp=(WISP,), edge=(SPLIT, WISP), curl=(CURL,))


norm_ = lambda a: a / np.maximum(np.linalg.norm(a, axis=-1, keepdims=True), 1e-9)


def along(l):
    d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(l, axis=0), axis=1))]; return d, lambda x: np.stack([np.interp(x, d, l[:, k]) for k in range(3)], -1)


def spread(p, n, start, pull=None):
    """Най-далечната следваща точка: всяко начало на списъка е равномерно."""
    n = min(n, len(p)); d = np.full(len(p), 9.); out = [int(start)]
    for _ in range(n - 1): d = np.minimum(d, np.linalg.norm(p - p[out[-1]], axis=1)); d[out[-1]] = -1; out.append(int(np.argmax(d if pull is None else d * pull)))
    return out


class Shell:
    def __init__(s, v, t):
        _, i, inv = np.unique(np.round(v * 1e5).astype(int), axis=0, return_index=True, return_inverse=True); v, t = v[i], inv.ravel()[t]; t = t[(t[:, 0] != t[:, 1]) & (t[:, 1] != t[:, 2]) & (t[:, 0] != t[:, 2])]   # без шевовете на развивката
        s.T = cloth.bvh(v, t); s.n = cloth.normals(v, t); s.v, s.t = v, t; l = cloth.loops(t); s.rim = v[np.unique(np.concatenate([np.array(x) for x in l]))] if l else v[:0]

    def scatter(s, rng, n):
        a = s.v[s.t]; ar = np.linalg.norm(np.cross(a[:, 1] - a[:, 0], a[:, 2] - a[:, 0]), axis=1); f = rng.choice(len(a), n, p=ar / ar.sum()); u = rng.random((n, 2)); m = u.sum(1) > 1; u[m] = 1 - u[m]; return a[f, 0] + (a[f, 1] - a[f, 0]) * u[:, :1] + (a[f, 2] - a[f, 0]) * u[:, 1:]

    def near(s, p):
        """Място, изгладена нормала, разстояние и близо ли е до ръба."""
        loc, no, f, d = s.T.find_nearest(p.tolist()); loc = np.array(loc); q = s.t[f]; w = 1 / (np.linalg.norm(s.v[q] - loc, axis=1) + 1e-4); n = norm((s.n[q] * w[:, None]).sum(0))
        return loc, n, d, len(s.rim) and np.linalg.norm(s.rim - loc, axis=1).min() < .006


class Tie:
    """Точки, вързани за най-близкия триъгълник: отместване от първия му връх в осите (ребро, нормала x ребро, нормала)."""

    def __init__(s, rest, t, p):
        B = cloth.bvh(rest, t); s.f = np.array([B.find_nearest(x)[2] for x in p.tolist()], int); s.t = t; a, X = s.axes(rest); s.o = np.einsum('ikj,ij->ik', X, p - a)

    def axes(s, v):
        a, b, e = (v[s.t[s.f, k]] for k in range(3)); u = lambda x: x / np.maximum(np.linalg.norm(x, axis=1, keepdims=True), 1e-9); x = u(b - a); z = u(np.cross(b - a, e - a)); return a, np.stack([x, np.cross(z, x), z], 1)

    def at(s, v): a, X = s.axes(v); return a + np.einsum('ikj,ik->ij', X, s.o)


def pierced(d, names, P, seg, over, gap=-.001):
    """Кичури, които в някоя поза минават под дреха или шапка: оттам би стърчал само върхът им. over: косата може да лежи върху дрехата; gap: колко далеч от нея поне."""
    skip = [names.index(x) for x in ('skin', 'hair', 'glasses') if x in names]; t = d['lod0']; c = t[~np.isin(d['part'][t[:, 0]], skip)]; q = np.concatenate([p[:s + 1] for p, s in zip(P, seg)]); own = np.repeat(np.arange(len(P)), seg + 1); T = Tie(d['rest'], t, q); bad = np.zeros(len(P), bool)
    for v in d['pos']:
        B = cloth.bvh(v, c); q = T.at(v); ax = v[d['part'] == names.index('hair')]; ax = (ax.min(0) + ax.max(0)) / 2; out = norm_((q - ax) * [1, .25, 1])
        for i, x in enumerate(q.tolist()):
            if bad[own[i]]: continue
            loc, n, _, _ = B.find_nearest(x, .03)
            if loc is not None and (np.array(x) - np.array(loc)) @ np.array(n) < gap: bad[own[i]] = True
            if B.ray_cast(x, out[i].tolist(), .03)[0] is not None or not over and B.ray_cast(x, (-out[i]).tolist(), .03)[0] is not None: bad[own[i]] = True
    return bad


def glow(d, T):
    """Светлината на косата под всяка точка (сянка и по-светли кичури, осреднени на ~1,5 см): кичурът я взима и не личи като петно."""
    from atlas import mip
    t, m = d['tile'].astype(float), d['mask']; q = T.t[T.f]; a, X = T.axes(d['rest']); e1, e2 = d['rest'][q[:, 1]] - a, d['rest'][q[:, 2]] - a; det = lambda x: np.einsum('ij,ij->i', x, X[:, 1])
    v = np.clip(T.o[:, 1] / np.maximum(det(e2), 1e-9), 0, 1); u = np.clip((T.o[:, 0] - v * np.einsum('ij,ij->i', e2, X[:, 0])) / np.maximum(np.einsum('ij,ij->i', e1, X[:, 0]), 1e-9), 0, 1 - v); w = d['uv'][q]; w = w[:, 0] + (w[:, 1] - w[:, 0]) * u[:, None] + (w[:, 2] - w[:, 0]) * v[:, None]
    t = np.stack([t[..., 2] * (1 + .6 * t[..., 3])] * 6, -1)
    for _ in range(3): t, m = mip(t, m)
    n = len(t); return np.clip(rs.fill(t, m)[((1 - w[:, 1]) * n).astype(int).clip(0, n - 1), (w[:, 0] * n).astype(int).clip(0, n - 1), 0], .32, 1.65)



def ribbon(sh, pts, lift, free=0):
    """Точките лягат върху косата с дадената височина; последните free остават във въздуха."""
    k = len(pts); h = np.interp(np.linspace(0, 1, k), [0, .5, 1], lift) * .001 + (np.linalg.norm(pts[1] - pts[0]) ** 2 / .7 + .0006)   # правата отсечка не бива да реже изпъкналата глава
    out = []; far = 0; n = np.zeros(3)
    for i, p in enumerate(pts):
        if i >= k - free: out.append(p + n * h[i]); continue
        loc, n, d, _ = sh.near(p); far = max(far, d); out.append(loc + n * h[i])
    return np.array(out), far


def build(name):
    w = WEAR[name]; d = np.load(f'{WORK}/char/{name}.npz'); rng = np.random.default_rng(sum(map(ord, name)) * 7); names = d['names'].tolist(); rest = d['rest']; P = {}
    sk = d['part'] == names.index('skin'); lod = d['lod0']; skin = Shell(rest, lod[sk[lod].all(1)]); coord = d['coord']
    add = lambda kind, p, pl, col=None, **k: P.setdefault(kind, []).append(dict(p=p, col=rng.choice(KIND[kind]) if col is None else col, half=pl['half'] * rng.uniform(.8, 1.2) * .001, seed=rng.random(), seg=len(p) - 1, **k))
    if w.get('hair'):
        plan = {**PLAN[w['hair']], **({} if w.get('cap') or w['hair'] == 'afro' else dict(edge=EDGE)), **(dict(hem=HEM) if w['hair'] in ('long', 'bob') else {})}; hair = d['part'] == names.index('hair'); sh = Shell(rest, lod[hair[lod].all(1)]); curly = w['hair'] == 'afro'
        L = np.split(d['lines'], np.cumsum(d['line_n'])[:-1]); own = d['line_own']; head = [l for l, o in zip(L, own) if not o]; tail = [l for l, o in zip(L, own) if o]; G = np.concatenate([l[:-1] for l in head]); F = np.concatenate([norm_(np.diff(l, axis=0)) for l in head])
        for kind, pl in plan.items():
            if w.get('cap'): pl = {**pl, 'n': pl['n'] * 3}   # повечето са под шапката и отпадат в pierced
            cand = []
            if kind in ('top', 'tail', 'wisp'):
                for l in (tail if kind == 'tail' else head + tail if kind == 'wisp' else head):
                    D, f = along(l); want = pl['len'] * rng.uniform(.8, 1.2); m = max(1, int(np.ceil((D[-1] - want) / (want * .55))) + 1) if D[-1] > want else 1
                    for a in (np.linspace(0, max(D[-1] - want, 0), m) + (rng.uniform(-.1, .1, m) * want if m > 1 else 0)).clip(0):
                        b = min(a + want, D[-1])
                        if b - a < .5 * min(want, D[-1]): continue
                        p, far = ribbon(sh, f(np.linspace(a, b, pl['seg'] + 1)), pl['lift'])
                        if far < .02 and np.linalg.norm(np.diff(p, axis=0), axis=1).sum() > .6 * (b - a): cand.append(p)
            if kind == 'tips':
                for l in head + tail:
                    D, f = along(l); a = max(D[-1] - pl['len'] + pl['out'], 0); k = pl['seg'] + 1; free = max(1, round(pl['out'] / pl['len'] * pl['seg'])); q = f(np.linspace(a, D[-1], k - free)); loc, n, dd, rim = sh.near(q[-1])
                    if dd > .02: continue
                    t = norm(q[-1] - q[0]); e = [q[-1]]
                    for _ in range(free): t = norm(t + n * rng.normal(.1, .22) + rng.normal(0, .12, 3) + [0, -.12, 0]); e.append(e[-1] + t * pl['out'] / free * rng.uniform(.6, 1.3))
                    p, far = ribbon(sh, np.concatenate([q, e[1:]]), pl['lift'], free)
                    if far < .02: cand.append(p)
            if kind == 'curl':
                for p0 in sh.scatter(rng, 6000):
                    _, n, _, rim = sh.near(p0); t = norm(n * rng.uniform(.2, 1) + rng.normal(0, .55, 3)); L_ = pl['len'] * rng.uniform(.7, 1.25)
                    if t @ n < .1: continue
                    cand.append(np.array([p0 + n * pl['lift'][0] * .001, p0 + n * pl['lift'][0] * .001 + t * L_]))
            if kind == 'flow':   # къса коса: по течението на близките кичури, по-дълго от самите тях, за да покрие главата
                for p0 in sh.scatter(rng, 2500):
                    L_ = pl['len'] * rng.uniform(.75, 1.25); m = pl['seg'] * 3; way = []
                    for sg in (-1, 1):
                        p = p0; q = []
                        for _ in range(m // 2):
                            _, n, _, _ = sh.near(p); t = F[np.argsort(((G - p) ** 2).sum(1))[:10]].sum(0); t = norm(t - n * (t @ n)); p = p + sg * t * L_ / m; q.append(p); p = sh.near(p)[0]
                        way += q[::-1] + [p0] if sg < 0 else q
                    cand.append(ribbon(sh, np.array(way)[::3], pl['lift'], int(np.linalg.norm(way[-1] - sh.near(way[-1])[0]) > .002))[0])
            if kind == 'hem':
                for p0 in sh.rim[rng.permutation(len(sh.rim))]:
                    t = norm(F[np.argsort(((G - p0) ** 2).sum(1))[:8]].sum(0) + rng.normal(0, .8, 3)); p, far = ribbon(sh, p0 + t * np.linspace(-.65, .35, 3)[:, None] * pl['len'] * rng.uniform(.7, 1.3), pl['lift'], 1); a, n, _, _ = skin.near(p[-1])
                    if far < .006 and (p[-1] - a) @ n > .001: cand.append(p)
            if kind == 'edge':   # където косата излиза от главата или свършва по нея: четвърт от кичура е върху кожата
                tied = w['hair'] in ('pony', 'bun'); r = sh.rim[rng.permutation(len(sh.rim))]; r = np.concatenate([r, r + rng.normal(0, .003, r.shape)])
                for p0 in r:
                    a, n, dd, _ = skin.near(p0)
                    if dd > .014 or face.scalp_field(coord[sk][np.argmin(((rest[sk] - a) ** 2).sum(1))][None])[0] < -.019 or a[1] < rest[sk][coord[sk][:, 1] > .64][:, 1].min(): continue
                    t = norm(F[np.argsort(((G - p0) ** 2).sum(1))[:8]].sum(0)); t = norm(t - n * (t @ n) + rng.normal(0, .12, 3)); L_ = pl['len'] * rng.uniform(.8, 1.3); q = p0 + t * (np.linspace(0, 1, 3) - (.22 if tied else .78))[:, None] * L_; p = []
                    for x, h in zip(q, pl['lift']):
                        a, na, da, _ = sh.near(x); b, nb, db, _ = skin.near(x); a, na = (a, na) if da < .004 or (x - b) @ nb > .003 and da < db else (b, nb); p.append(a + na * h * .001)
                    cand.append(np.array(p))
            cand = [p for p in cand if np.linalg.norm(np.diff(p, axis=0), axis=1).min() > .003]   # слята отсечка няма посока
            if not cand: continue
            if kind in ('flow', 'top', 'wisp', 'edge') and w['hair'] != 'long': cand = [p for p in cand if sh.near(p[-1])[2] < (.016 if kind == 'wisp' else .008)]   # да не виси кичур върху яката
            mid = np.array([p.mean(0) for p in cand]) if kind != 'tips' else np.array([p[-1] for p in cand])
            for i in spread(mid, pl['n'], np.argmax(mid[:, 1])): add(kind, cand[i], pl)
    # редуване на видовете: всяко начало на списъка има от всичко
    q = sorted(((i + .5) / len(v), k, i) for k, v in P.items() for i in range(len(v))); out = [P[k][i] for _, k, i in q]
    if not out: return None
    os.makedirs(f'{WORK}/cards', exist_ok=True); m = 4; pts = np.zeros((len(out), m, 3))
    for i, c in enumerate(out): pts[i, :c['seg'] + 1] = c['p']
    seg = np.array([c['seg'] for c in out]); bad = pierced(d, names, pts, seg, w['hair'] in ('long', 'pony'), .0025 if w.get('cap') else -.001); pts = pts[~bad]; out = [c for c, b in zip(out, bad) if not b]; print(name, 'под дрехи', bad.sum())
    lum = np.ones((len(out), m)); at = np.cumsum([0] + [c['seg'] + 1 for c in out]); g = glow(d, Tie(rest, lod, np.concatenate([q[:c['seg'] + 1] for q, c in zip(pts, out)])))
    for i, c in enumerate(out): lum[i, :c['seg'] + 1] = g[at[i]:at[i + 1]] * (.9 + .2 * c['seed'])
    np.savez_compressed(f'{WORK}/cards/{name}.npz', p=pts, lum=lum, seg=[c['seg'] for c in out], col=[c['col'] for c in out], half=[c['half'] for c in out], seed=[c['seed'] for c in out])
    print(name, 'кичури', {k: len(v) for k, v in P.items()}, 'триъгълници', 2 * sum(c['seg'] for c in out), flush=True)


if __name__ == '__main__':
    for n in sys.argv[1:] or CAST: build(n)

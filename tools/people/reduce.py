"""Опростяване със сгъване на ребра към съществуващ връх, с грешка, събрана по всички пози, и запазени шевове на развивката.
Ниските нива са подмножества от върховете на по-високите: сменя се само индексният списък."""
import heapq
import numpy as np


def quadrics(pos, tri, border=6., crease=()):
    """(пози, върхове, 10) симетрични квадрики, претеглени по площ."""
    K, n = pos.shape[:2]; Q = np.zeros((n, K, 10))
    e = {}
    for f, (a, b, c) in enumerate(tri.tolist()):
        for x, y in ((a, b), (b, c), (c, a)): e.setdefault((min(x, y), max(x, y)), []).append((f, x, y))
    be = [(l[0]) for l in e.values() if len(l) == 1]
    def add(idx, n_, p, w):
        d = -(n_ * p).sum(-1); v = np.concatenate([n_, d[..., None]], -1)
        q = np.stack([v[..., i] * v[..., j] for i, j in PAIRS], -1) * w[..., None]
        for k in range(K): np.add.at(Q[:, k], idx, q[k])
    A, B, C = pos[:, tri[:, 0]], pos[:, tri[:, 1]], pos[:, tri[:, 2]]
    m = np.cross(B - A, C - A); l = np.linalg.norm(m, axis=-1, keepdims=True); nn = m / np.maximum(l, 1e-12); area = l[..., 0] / 2
    for k in range(3): add(tri[:, k], nn, A, area / 3)
    for x, y in crease:
        l = e.get((min(x, y), max(x, y)))
        if l and len(l) == 2: be += l
    if be:
        f, x, y = np.array(be).T
        ed = pos[:, y] - pos[:, x]; L = np.linalg.norm(ed, axis=-1, keepdims=True)
        bn = np.cross(ed / np.maximum(L, 1e-9), nn[:, f])
        for v in (x, y): add(v, bn, pos[:, x], (L[..., 0] ** 2) * border * .5)
    return Q


PAIRS = [(0, 0), (0, 1), (0, 2), (0, 3), (1, 1), (1, 2), (1, 3), (2, 2), (2, 3), (3, 3)]
_i = np.array([p[0] for p in PAIRS]); _j = np.array([p[1] for p in PAIRS]); _m = np.where(_i == _j, 1., 2.)


def reduce(pos, tri, wv, targets, crease=(), nor=None, uv=None, strict=None, lock=None):
    """pos: (пози, върхове, 3); tri: (лица, 3) към клинове; wv: клин -> връх; weight: важност по върхове.
    targets: списък от речници (n, drop, loose, weight, border, minlen) от по-голям към по-малък; всяко ниво тръгва от предишното с нови тежести. drop е по начални лица. Връща триъгълници (клинове) за всяко ниво."""
    K, n = pos.shape[:2]
    T = [list(t) for t in tri.tolist()]; alive = np.ones(len(T), bool); count = len(T)
    wv = wv.tolist()
    VF = [set() for _ in range(n)]
    for f, t in enumerate(T):
        for w in t: VF[wv[w]].add(f)
    H = np.concatenate([pos, np.ones((K, n, 1))], 2).transpose(1, 0, 2)          # (n,K,4)
    M = H[:, :, _i] * H[:, :, _j] * _m                                          # (n,K,10)
    P = pos.transpose(1, 0, 2)                                                    # (n,K,3)
    ver = [0] * n; heap = []
    probe = np.unique(np.linspace(0, K - 1, min(K, 4)).astype(int)); PP = P[:, probe]
    if nor is not None: NN = nor.transpose(1, 0, 2)[:, probe]
    if uv is not None: uv = uv.tolist()

    def neigh(u):
        s = set()
        for f in VF[u]:
            for w in T[f]: s.add(wv[w])
        s.discard(u); return s

    def push(u):
        if lock is not None and lock[u]: return
        nb = list(neigh(u))
        if not nb: return
        q = Q[u][None] + Q[nb] * .0
        c = (q * M[nb]).sum(2).max(1) + ((P[nb] - P[u]) ** 2).sum(2).mean(1) * minlen * weight[u]
        k = int(np.argmin(c)); o = np.argsort(c)[:None if every else 4]
        for i in o: heapq.heappush(heap, (float(c[i]), u, nb[i], ver[u], ver[nb[i]]))

    out = []; every = False
    for tg in targets:
        target, drop, loose, weight, minlen = tg['n'], tg.get('drop'), tg.get('loose', False), tg['weight'], tg.get('minlen', 2e-7)
        every = every or loose; again = set(); bad_v = tg.get('bad')
        for f in np.nonzero(alive)[0]:
            if drop is not None and drop[f]:
                alive[f] = False; count -= 1
                for w in T[f]: VF[wv[w]].discard(f)
        live = np.array([[wv[w] for w in T[f]] for f in np.nonzero(alive)[0]])
        Q = quadrics(pos, live, tg.get('border', 6.), crease) * weight[:, None, None]
        if tg.get('soft') is not None: SS = tg['soft'].transpose(1, 0, 2)[:, probe]
        heap = []; stall = 0
        for u in range(n):
            if VF[u]: push(u)
        while count > target:
            if not heap:   # свършиха евтините ходове: пак, вече с всички съседи
                if stall == count: break
                stall = count; every = True
                for u in range(n):
                    if VF[u]: push(u)
                continue
            c, u, w, vu, vw = heapq.heappop(heap)
            if ver[u] != vu or ver[w] != vw or not VF[u]: continue
            fu = VF[u]; gone = [f for f in fu if any(wv[x] == w for x in T[f])]
            if not gone: continue
            if bad_v is not None and bad_v[w] and not bad_v[u]: continue   # лицето не бива да увисне на връх от подгъва: нормалата му гледа навътре
            mp = {}; bad = False
            for f in gone:
                a = b = None
                for x in T[f]:
                    if wv[x] == u: a = x
                    elif wv[x] == w: b = x
                if mp.setdefault(a, b) != b: bad = True
            stay = [f for f in fu if f not in gone]
            if not stay and weight[u] >= 3: continue   # глава, коса, шапка не изчезват цели
            if not loose:
                if bad or any(x not in mp for f in stay for x in T[f] if wv[x] == u): continue
            else:
                alt = next(iter(mp.values()))
                for f in stay:
                    for x in T[f]:
                        if wv[x] == u: mp.setdefault(x, alt)
            if len(neigh(u) & neigh(w)) > len(gone): continue
            if stay:
                ids = np.array([[wv[x] for x in T[f]] for f in stay]); new = np.where(ids == u, w, ids)
                a, b = PP[ids], PP[new]
                n0 = np.cross(a[:, 1] - a[:, 0], a[:, 2] - a[:, 0]); n1 = np.cross(b[:, 1] - b[:, 0], b[:, 2] - b[:, 0])
                l0 = np.sqrt((n0 ** 2).sum(-1)); l1 = np.sqrt((n1 ** 2).sum(-1)); d = (n0 * n1).sum(-1)
                if (d < .25 * l0 * l1).any() or (l1 < 1e-9).any(): continue
                # грубите нива: обръщането спрямо гъстата повърхност е разрешено, но скъпо
                if tg.get('soft') is not None and (u, w) not in again and (((n1[:, None] * SS[new]).sum(-1) < .15 * l1[:, None])).any():
                    again.add((u, w)); heapq.heappush(heap, (c * 12 + tg['fine'], u, w, vu, vw)); continue
                # без прегъване: лицето гледа накъдето гледа гъстата повърхност под него, и в развивката не се обръща
                if nor is not None and not loose and (((n1[:, None] * NN[new]).sum(-1) < -.1 * l1[:, None]) & ((n0[:, None] * NN[ids]).sum(-1) > 0)).any(): continue
                if uv is not None and strict[w] and not loose:
                    flip = False
                    for f in stay:
                        (x0, y0), (x1, y1), (x2, y2) = (uv[mp.get(x, x)] for x in T[f])
                        if (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0) <= 0:
                            (x0, y0), (x1, y1), (x2, y2) = (uv[x] for x in T[f])
                            if (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0) > 0: flip = True; break
                    if flip: continue
            for f in gone:
                alive[f] = False; count -= 1
                for x in T[f]: VF[wv[x]].discard(f)
            for f in stay:
                T[f] = [mp.get(x, x) for x in T[f]]; VF[w].add(f)
            VF[u] = set(); Q[w] += Q[u]; ver[u] += 1; ver[w] += 1
            nb = neigh(w); push(w)
            for x in nb:
                ver[x] += 1
            for x in nb: push(x)
        out.append(np.array([T[f] for f in np.nonzero(alive)[0]]))
    return out

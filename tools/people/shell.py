"""Средната и далечната подробност: слива всички видими слоеве в една затворена повърхност (в покой), връзва я за гъстата мрежа,
за да следва позите, и я опростява с най-добро място на върха за всяка поза. Слоевете един под друг иначе се прорязват при малко триъгълници."""
import heapq
import bpy
import numpy as np
import cloth, hair, uvs

STEP = .008


def _spread(m):
    o = m.copy(); o[1:] |= m[:-1]; o[:-1] |= m[1:]; o[:, 1:] |= m[:, :-1]; o[:, :-1] |= m[:, 1:]; o[:, :, 1:] |= m[:, :, :-1]; o[:, :, :-1] |= m[:, :, 1:]; return o


def fuse(v, t, body_v, body_t, neck, close=2):
    """Външната повърхност на всичко заедно; процепи до ~close*2*STEP се затварят. Около врата (neck: от, до по y) само половината:
    иначе яката, вратът и косата стават един конус."""
    g = STEP; lo = v.min(0) - (close + 3) * g; n = np.ceil((v.max(0) + (close + 3) * g - lo) / g).astype(int); S = np.zeros(n, bool)
    for a, b in ((v, t), (body_v, body_t)):
        P = a[b]; L = np.sqrt(np.maximum.reduce([((P[:, i] - P[:, (i + 1) % 3]) ** 2).sum(1) for i in range(3)])); m = np.ceil(L / (g * .6)).astype(int).clip(1, 40)
        for k in np.unique(m):
            q = P[m == k]; i, j = np.mgrid[0:k + 1, 0:k + 1]; s = i + j <= k; B = np.stack([i[s], j[s], k - i[s] - j[s]], 1) / k; x = np.floor((np.einsum('bk,mkd->mbd', B, q).reshape(-1, 3) - lo) / g).astype(int); S[tuple(x.T)] = True
    D = S; y = lo[1] + (np.arange(n[1]) + .5) * g; rim = ((y > neck[0]) & (y < neck[1]))[None, :, None]
    for i in range(close): D = _spread(D) if i < close // 2 else np.where(rim, D, _spread(D))
    ext = np.zeros(n, bool); ext[0] = ext[-1] = True; ext[:, 0] = ext[:, -1] = True; ext[:, :, 0] = ext[:, :, -1] = True; ext &= ~D; c = -1
    while ext.sum() != c: c = ext.sum(); ext = _spread(_spread(ext) & ~D) & ~D
    for i in range(close): ext = _spread(ext) if i < close // 2 else np.where(rim, ext, _spread(ext))
    solid = ~ext; vs, qs, k = [], [], 0
    for ax in range(3):
        for sg in (0, 1):
            o = np.roll(solid, 1 if sg == 0 else -1, ax); f = np.argwhere(solid & ~o); b, c_ = [(1, 2), (2, 0), (0, 1)][ax]; e1, e2 = np.eye(3, dtype=int)[b], np.eye(3, dtype=int)[c_]; p = f + np.eye(3, dtype=int)[ax] * sg
            q = np.stack([p, p + e1, p + e1 + e2, p + e2], 1); q = q if sg else q[:, ::-1]; vs.append(q.reshape(-1, 3)); qs.append(np.arange(len(q) * 4).reshape(-1, 4) + k); k += len(q) * 4
    vs = np.concatenate(vs); u, inv = np.unique(vs, axis=0, return_inverse=True); q = inv.ravel()[np.concatenate(qs)]
    x, q = hair.remesh(u * g + lo, cloth.tris(q), g); tri = cloth.tris(q)
    # най-голямото парче, изгладено и залепено за истинската повърхност
    isl = uvs.islands(tri); tri = tri[isl == np.bincount(isl).argmax()]; u, tri = cloth.compact(tri, len(x)); x = x[u]
    r = cloth.Ring(len(x), cloth.edges(tri)); x = r.smooth(x, .5, 6); T = cloth.bvh(v, t)
    for it in (3, 1):
        d = np.zeros_like(x); nx = cloth.normals(x, tri)
        for i, p in enumerate(x.tolist()):
            loc, no, _, l = T.find_nearest(p, .03)
            if loc is not None and np.array(no) @ nx[i] > .1: d[i] = np.array(loc) - p
        x = x + r.smooth(d, .5, it)
    return x, tri


def bind(x, n, v, t):
    """Триъгълник, барицентрични тегла и отместване по нормалата спрямо гъстата мрежа."""
    T = cloth.bvh(v, t); F = np.zeros(len(x), int); L = np.zeros((len(x), 3)); fn = np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]]); fn /= np.maximum(np.linalg.norm(fn, axis=1, keepdims=True), 1e-12)
    for i, p in enumerate(x.tolist()):
        best = None; r = .012
        while best is None:
            for loc, no, f, d in T.find_nearest_range(p, r):
                c = d + (.02 if fn[f] @ n[i] < .2 else 0)
                if best is None or c < best[0]: best = (c, f, loc)
            r *= 2
        F[i] = best[1]; L[i] = best[2]
    a, b, c = (v[t[F, k]] for k in range(3)); e1, e2, q = b - a, c - a, L - a; d11, d12, d22 = (e1 * e1).sum(1), (e1 * e2).sum(1), (e2 * e2).sum(1); g1, g2 = (q * e1).sum(1), (q * e2).sum(1); det = np.maximum(d11 * d22 - d12 ** 2, 1e-18)
    y, z = (d22 * g1 - d12 * g2) / det, (d11 * g2 - d12 * g1) / det; B = np.clip(np.stack([1 - y - z, y, z], 1), 0, 1); B /= B.sum(1, keepdims=True)
    return F, B, np.clip(((x - L) * fn[F]).sum(1), -.004, .004)


def follow(F, B, off, v, t):
    n = np.cross(v[t[F, 1]] - v[t[F, 0]], v[t[F, 2]] - v[t[F, 0]]); n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
    return (v[t[F]] * B[..., None]).sum(1) + n * off[:, None]


def tidy(tri, lab, n, it=4):
    """Области по лица: мнозинството от съседите, за да са гладки границите."""
    e = {}
    for f, (a, b, c) in enumerate(tri.tolist()):
        for x, y in ((a, b), (b, c), (c, a)): e.setdefault((min(x, y), max(x, y)), []).append(f)
    nb = np.array([[l[0], l[1]] for l in e.values() if len(l) == 2]); K = lab.max() + 1
    for _ in range(it):
        c = np.zeros((len(tri), K)); c[np.arange(len(tri)), lab] += 1.5
        np.add.at(c, nb[:, 0], np.eye(K)[lab[nb[:, 1]]]); np.add.at(c, nb[:, 1], np.eye(K)[lab[nb[:, 0]]]); lab = c.argmax(1)
    return lab


def collapse(pos, tri, lab, weight, targets, border=2.):
    """pos: (пози, върхове, 3); всяка поза си има свои квадрики и свое място на слетия връх. Връща (pos, tri, lab) за всяка цел."""
    K, n = pos.shape[:2]; P = pos.transpose(1, 0, 2).copy(); Q = np.zeros((n, K, 4, 4)); T = tri.tolist(); alive = [True] * len(T); lab = lab.tolist()
    A, B, C = (P[tri[:, k]] for k in range(3)); m = np.cross(B - A, C - A); l = np.linalg.norm(m, axis=2, keepdims=True); m = m / np.maximum(l, 1e-12); pl = np.concatenate([m, -(m * A).sum(2, keepdims=True)], 2); q = pl[..., None] * pl[..., None, :] * (l[..., None] / 6)
    for k in range(3): np.add.at(Q, tri[:, k], q)
    e = {}
    for f, (a, b, c) in enumerate(T):
        for x, y in ((a, b), (b, c), (c, a)): e.setdefault((min(x, y), max(x, y)), []).append(f)
    edge = np.zeros(n, bool)
    for (x, y), fs in e.items():
        if len(fs) == 2 and lab[fs[0]] == lab[fs[1]]: continue
        for f in fs:   # границата между две дрехи: равнина през реброто, отвесна на лицето
            d = P[y] - P[x]; L = np.linalg.norm(d, axis=1, keepdims=True); b = np.cross(d / np.maximum(L, 1e-9), m[f]); p = np.concatenate([b, -(b * P[x]).sum(1, keepdims=True)], 1); z = p[..., None] * p[:, None] * (L[..., None] ** 2) * border * .5; Q[x] += z; Q[y] += z
        edge[x] = edge[y] = True
    Q *= weight[:, None, None, None]; VF = [set() for _ in range(n)]
    for f, t in enumerate(T):
        for x in t: VF[x].add(f)
    ver = [0] * n; heap = []; I = np.eye(3)
    def neigh(u): s = {x for f in VF[u] for x in T[f]}; s.discard(u); return s
    def push(u, vs):
        vs = list(vs)
        if not vs: return
        q = Q[u][None] + Q[vs]; mid = (P[vs] + P[u]) / 2; a = q[..., :3, :3]; tr = np.trace(a, axis1=2, axis2=3)[..., None, None] * 3e-3 + 1e-10
        x = np.linalg.solve(a + tr * I, -q[..., :3, 3:] + tr * mid[..., None])[..., 0]; far = np.linalg.norm(x - mid, axis=2) > np.linalg.norm(P[vs] - P[u], axis=2) * 1.2 + .002; x = np.where(far[..., None], mid, x)
        h = np.concatenate([x, np.ones((*x.shape[:2], 1))], 2); c = np.einsum('vki,vkij,vkj->vk', h, q, h); c = c.mean(1) + .5 * c.max(1) + ((P[vs] - P[u]) ** 2).sum(2).mean(1) * minlen
        for i, w in enumerate(vs): heapq.heappush(heap, (float(c[i]), u, w, ver[u], ver[w], x[i].tobytes()))
    out = []; count = len(T)
    for tg in targets:
        minlen = tg['minlen']; gain = tg.get('gain')
        if gain is not None: Q *= gain[:, None, None, None]
        # първо само хубавите ходове; ако не стигнат, условията се отпускат, вместо да се смачка главата
        for turn, thin, cap in ((.3, .014, 1.5e-6), (.1, .006, 4e-6), (-.2, .002, 1e-4), (-1.1, 0, 9e9)):
            if count <= tg['n']: break
            heap.clear()
            for u in range(n):
                if VF[u]: push(u, [w for w in neigh(u) if w > u])
            while count > tg['n'] and heap and heap[0][0] < cap:
                c, u, w, vu, vw, x = heapq.heappop(heap)
                if ver[u] != vu or ver[w] != vw or not VF[u] or not VF[w]: continue
                x = np.frombuffer(x).reshape(K, 3); gone = VF[u] & VF[w]
                if len(neigh(u) & neigh(w)) != 2 or len(gone) != 2: continue
                stay = list((VF[u] | VF[w]) - gone); ids = np.array([T[f] for f in stay]); a = P[ids]; b = a.copy(); b[(ids == u) | (ids == w)] = x
                n0, n1 = (np.cross(z[:, 1] - z[:, 0], z[:, 2] - z[:, 0]) for z in (a, b)); l0, l1 = np.linalg.norm(n0, axis=2), np.linalg.norm(n1, axis=2)
                if ((n0 * n1).sum(2) < turn * l0 * l1).any(): continue
                per = sum(np.linalg.norm(b[:, i] - b[:, (i + 1) % 3], axis=2) for i in range(3))
                if (l1[:, 0] < thin * per[:, 0] ** 2).any(): continue   # без игли
                for f in gone:
                    alive[f] = False; count -= 1
                    for y in T[f]: VF[y].discard(f)
                for f in list(VF[u]): T[f] = [w if y == u else y for y in T[f]]; VF[w].add(f)
                VF[u] = set(); P[w] = x; Q[w] += Q[u]; ver[u] += 1; ver[w] += 1; push(w, neigh(w))
        k = [f for f in range(len(T)) if alive[f]]; t = np.array([T[f] for f in k]); u, t = cloth.compact(t, n); out.append((P[u].transpose(1, 0, 2).copy(), t, np.array(lab)[k]))
    return out


def fair(x, tri, it, k=.5):
    """Изглаждане без свиване (Taubin)."""
    r = cloth.Ring(len(x), cloth.edges(tri))
    for _ in range(it): x = r.smooth(x, k, 1); x = r.smooth(x, -k * 1.04, 1)
    return x


def borders(reg, T, F, t, n): return tidy(t, np.array([np.bincount(l).argmax() for l in reg[T[F, 0]][t]]), n, 8)


def rope(x, t, lab, it=10, stick=True):
    """Изправя назъбените граници между областите: върховете по тях се плъзгат по повърхността."""
    e = {}
    for f, (a, b, c) in enumerate(t.tolist()):
        for p, q in ((a, b), (b, c), (c, a)): e.setdefault((min(p, q), max(p, q)), []).append(f)
    b = np.array([k for k, f in e.items() if len(f) == 2 and lab[f[0]] != lab[f[1]]])
    if not len(b): return x
    r = cloth.Ring(len(x), b); on = np.zeros(len(x), bool); on[b.ravel()] = True; two = on & (r.d <= 2 if stick else True); T = cloth.bvh(x, t) if stick else None; y = r.smooth(x, .5, it, two * 1.)
    if not len(np.nonzero(two)[0]): return x
    if stick: y[two] = [T.find_nearest(p)[0][:] for p in y[two].tolist()]
    d = y - x; full = cloth.Ring(len(x), cloth.edges(t))
    for _ in range(4): z = full.mean(d); d = np.where(on[:, None], d, d * .3 + z * .7)
    return x + d


class Shell:
    """Слятата повърхност с местата ѝ във всяка поза; поза 0 е покоят."""

    def __init__(s, rest, V, T, reg, body, neck, coarse=7000):
        x, t = fuse(rest, T, *body, neck); d = hair.thin(x, t, coarse * 3); x, t = d; n = cloth.normals(x, t)
        s.F, s.B, s.off = bind(x, n, rest, T); lab = borders(reg, T, s.F, t, len(x)); x = rope(x, t, lab); s.lab = lab
        s.F, s.B, s.off = bind(x, cloth.normals(x, t), rest, T); s.t, s.t_ = t, T; s.x = np.array([x] + [follow(s.F, s.B, s.off, v, T) for v in V]); r = cloth.Ring(len(x), cloth.edges(t))
        s.x[1:] = [fair(rope(r.smooth(p, .5, 1), t, lab, 5, False), t, 2) for p in s.x[1:]]
        s.n = np.array([r.smooth(cloth.normals(p, t), .6, 2) for p in s.x]); s.n /= np.maximum(np.linalg.norm(s.n, axis=2, keepdims=True), 1e-9)

    def lods(s, weight, targets): return collapse(s.x, s.t, s.lab, weight, targets)


def charts(x, n, t, limb):
    """Развивка на грубите нива: глава, торс и крайници, всяко отпред и отзад. limb: част на тялото по върхове."""
    fn = np.cross(x[t[:, 1]] - x[t[:, 0]], x[t[:, 2]] - x[t[:, 0]]); fn /= np.maximum(np.linalg.norm(fn, axis=1, keepdims=True), 1e-12)
    l = np.array([np.bincount(q).argmax() for q in limb[t]]); return tidy(t, l * 2 + (fn[:, 2] + .25 * n[t][:, :, 2].mean(1) < 0), len(x), 6)


def collar(c, first, cols, rows, rest, V, N, T, W, region):
    """Яката като отделна лента върху слятата повърхност: стъпалото ѝ към врата е по-тънко от решетката на fuse и там се губи."""
    m = len(c.l); k = np.unique(np.round(np.linspace(0, m, cols + 1)).astype(int)) if c.closed else np.unique(np.round(np.linspace(0, m - 1, cols + 1)).astype(int)); n = len(k) - (1 if c.closed else 0)
    at = (np.array(rows)[:, None] * m + k[:n] % m).ravel(); i = np.arange(len(k) - 1); j = (i + 1) % n; t, uv, ch = [], [], []; L = c.uv[:, 0].max() * m / (m - 1); u = np.r_[c.uv[k[:n], 0], L] if c.closed else c.uv[k, 0]; w = c.uv[:, 1].reshape(-1, m).mean(1)
    for r in range(len(rows) - 1):
        a, b, e, f = r * n + i, r * n + j, (r + 1) * n + j, (r + 1) * n + i; y0, y1 = np.full(len(i), w[rows[r]]), np.full(len(i), w[rows[r + 1]]); A, B, E_, F = (np.stack(z, 1) for z in ((u[i], y0), (u[i + 1], y0), (u[i + 1], y1), (u[i], y1)))
        t += [np.c_[a, e, b], np.c_[a, f, e]]; uv += [np.stack([A, E_, B], 1), np.stack([A, F, E_], 1)]; ch += [i >= len(i) // 2] * 2
    t, uv, ch, v = np.concatenate(t), np.concatenate(uv), np.concatenate(ch).astype(int), at + first; no = np.array([cloth.normals(rest, T)[v]] + [x[v] for x in N])
    if (np.cross(rest[v][t[:, 1]] - rest[v][t[:, 0]], rest[v][t[:, 2]] - rest[v][t[:, 0]]) * no[0][t].mean(1)).sum() < 0: t, uv = t[:, ::-1], uv[:, ::-1]
    return dict(pos=np.array([rest[v]] + [x[v] for x in V]), nor=no, t=t, lab=np.full(len(t), region), chart=ch, uv=uvs.metric(rest[v], t, uv, ch)[0] * 1.3, anim=W[v])


def join(a, b):
    n = a['pos'].shape[1]; o = {k: np.concatenate([a[k], b[k]], 1 if k in ('pos', 'nor') else 0) for k in ('pos', 'nor', 'lab', 'uv', 'anim')}
    return dict(o, t=np.concatenate([a['t'], b['t'] + n]), chart=np.concatenate([a['chart'], b['chart'] + a['chart'].max() + 1]))


def surface(S, lod, limb, dens, W):
    """Клинове, развивка в единична плочка, нормали и тегла за едно ниво."""
    pos, t, lab = lod; x = pos[0]; T = cloth.bvh(S.x[0], S.t); q = [T.find_nearest(p) for p in x.tolist()]; F = np.array([h[2] for h in q]); a = S.x[0][S.t[F]]
    near = S.t[F][np.arange(len(x)), ((a - x[:, None]) ** 2).sum(2).argmin(1)]; nor = S.n[:, near]; w = (W[S.t_[S.F[near]]] * S.B[near][..., None]).sum(1); part = limb[near]
    ch = charts(x, nor[0], t, part); uv = uvs.unwrap(x, t, ch) * dens(x[t].mean(1), ch // 2)[:, None, None]
    return dict(pos=pos, nor=nor, t=t, lab=lab, chart=ch, uv=uv, anim=w)


def paint(L, uv, size, pad, rest, V, N, T, uT, reg, gear, maps, tap):
    """Текстурата на грубото ниво: лъч от повърхността му към гъстата, в покой. maps: 1024-картите на близкия човек."""
    import raster as rs
    s2 = size * 2; px = np.stack([uv[..., 0] * s2, (1 - uv[..., 1]) * s2], 2).reshape(-1, 2); t = L['t']; idx, bar, _ = rs.raster(px, np.arange(len(px)).reshape(-1, 3), s2, s2); m = idx >= 0; ti, bc = idx[m], bar[m][..., None]
    x = (L['pos'][0][t[ti]] * bc).sum(1); n = (L['nor'][0][t[ti]] * bc).sum(1); n /= np.linalg.norm(n, axis=1, keepdims=True); want = L['lab'][ti]; F = np.zeros(len(ti), int); H = np.zeros((len(ti), 3)); gl = np.zeros(len(ti), bool); rt = reg[T[:, 0]]
    G = cloth.bvh(rest, T[gear]) if gear.any() else None
    for r in np.unique(want):
        k = np.nonzero((rt == r) & ~gear)[0]; tree = cloth.bvh(rest, T[k])
        for i in np.nonzero(want == r)[0].tolist():
            p, d = x[i], n[i]; h = tree.ray_cast((p + d * .025).tolist(), (-d).tolist(), .05)
            if h[0] is None: h = tree.find_nearest(p.tolist())
            H[i] = h[0]; F[i] = k[h[2]]
            if G and r == 0: gl[i] = G.ray_cast((p + d * .03).tolist(), (-d).tolist(), .04)[0] is not None
    a, b, c = (rest[T[F, k]] for k in range(3)); e1, e2, q = b - a, c - a, H - a; d11, d12, d22 = (e1 * e1).sum(1), (e1 * e2).sum(1), (e2 * e2).sum(1); g1, g2 = (q * e1).sum(1), (q * e2).sum(1); det = np.maximum(d11 * d22 - d12 ** 2, 1e-18)
    y, z = (d22 * g1 - d12 * g2) / det, (d11 * g2 - d12 * g1) / det; B = np.clip(np.stack([1 - y - z, y, z], 1), 0, 1); B /= B.sum(1, keepdims=True)
    o = tap(maps, (uT[F] * B[..., None]).sum(1)); Hh, col = o[:, 0], o[:, 1:]
    # наклонът на гъстата повърхност спрямо грубата, средно за позите
    u3 = uv[ti]; d1, d2 = u3[:, 1] - u3[:, 0], u3[:, 2] - u3[:, 0]; det = np.sign(d1[:, 0] * d2[:, 1] - d2[:, 0] * d1[:, 1])[:, None]; nx = ny = 0; K = len(V)
    for j in range(K):
        nd = (N[j][T[F]] * B[..., None]).sum(1); nd /= np.maximum(np.linalg.norm(nd, axis=1, keepdims=True), 1e-9); nl = (L['nor'][j + 1][t[ti]] * bc).sum(1); nl /= np.maximum(np.linalg.norm(nl, axis=1, keepdims=True), 1e-9)
        a, b, c = (L['pos'][j + 1][t[ti, k]] for k in range(3)); tg = ((b - a) * d2[:, 1:] - (c - a) * d1[:, 1:]) * det; tg = tg - nl * (tg * nl).sum(1, keepdims=True); tg /= np.maximum(np.linalg.norm(tg, axis=1, keepdims=True), 1e-9)
        X, Y = (nd * tg).sum(1), (nd * np.cross(nl, tg)).sum(1); l = np.hypot(X, Y); k = np.where((nd * nl).sum(1) < .2, 0, np.minimum(1, .6 / np.maximum(l, 1e-6))); nx = nx + X * k / K; ny = ny + Y * k / K
    img = lambda a: (lambda o: (o.__setitem__(m, a), o)[1])(np.zeros((s2, s2)))
    h = rs.dilate(img(Hh), m, 2); x0 = L['pos'][0][t]; mpp = np.sqrt(uvs.area3(L['pos'][0], t) / np.maximum(abs(uvs.area2(uv)), 1e-12))[ti] / s2; gy, gx = np.gradient(h); nx = nx - gx[m] / mpp; ny = ny + gy[m] / mpp
    l = np.hypot(nx, ny); k = np.minimum(1, .75 / np.maximum(l, 1e-6)); col[gl] = [.22, 0, 0, 0]
    return np.stack([img(nx * k), img(ny * k)] + [img(col[:, i]) for i in range(4)], 2), m

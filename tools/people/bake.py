"""От гъстата мрежа към готов човек: развивка, опростяване, текстура, засенчване. bake.py f1 f2 ... -> $PPL_WORK/char/*.npz"""
import os, sys, time
import bpy
import numpy as np
sys.path.insert(0, __file__.rsplit('/', 1)[0])
import body, cloth, face, props, raster as rs, shell, textures as tx, uvs
from body import NB, share, base
from cast import CAST, poses_of
from character import Char, WORK, rays
from reduce import reduce

TILE = 1024          # рисува се в двоен размер
NEAR, LITE, MID, LOW = 3600, 2300, 900, 400
SMALL = {1: (256, 6 / 256), 2: (128, 4 / 128)}   # плочките на грубите нива и празното между парчетата им


def anim(W):
    s = lambda *n: share(n, W); H = np.clip(s('head', 'jaw', 'oris', 'oculi', 'orbic', 'levator', 'tongue', 'special', 'temporal', 'risor', 'eye') + .75 * s('neck03') + .45 * s('neck02') + .2 * s('neck01'), 0, 1)
    out = [H]
    b = base(); limbs = np.zeros(len(W))
    for sd in 'LR':
        k = [i for i, n in enumerate(b.order) if n.endswith('.' + sd) and n.startswith(('upperarm', 'lowerarm', 'wrist', 'finger', 'metacarp'))]; q = [b.idx[f'shoulder01.{sd}']]
        a = np.clip(W[:, k].sum(1) + .35 * W[:, q].sum(1), 0, 1); out.append(a); limbs += a
    leg = s('upperleg', 'lowerleg', 'foot', 'toe', 'pelvis', 'root')
    t = 1 - leg - .82 * s('spine05') - .6 * s('spine04') - .38 * s('spine03') - .16 * s('spine02')
    return np.stack([out[0], np.clip(t, 0, 1), out[1], out[2]], 1)


class Fit:
    """Опростената мрежа минава през гъстата средно, а не само през върховете ѝ: иначе всяка извивка се свива, ръбовете
    личат по силуета, а нормалата от ъгълчето на окото засенчва цялата буза."""
    def __init__(s, lv, lt, T, ti, bc, lm, q, lb):
        s.k = k = np.nonzero(lm)[0][::3]; s.u, s.inv = np.unique(lv, return_inverse=True); s.I = s.inv[lt[q[k]]]; s.B = lb[k]; s.t = T[ti[k]]; s.bc = bc[k]
        n = len(s.u); s.A = np.zeros((n, n))
        for a in range(3):
            for b in range(3): np.add.at(s.A, (s.I[:, a], s.I[:, b]), s.B[:, a] * s.B[:, b])

    def solve(s, V, V0, lam, top):
        """V: стойности по гъстите върхове, V0: начални по върховете u; lam: колко се държи за началните."""
        n = len(s.u); A = s.A.copy(); A[np.arange(n), np.arange(n)] += lam; R = np.zeros((len(V), n, 3))
        for j, v in enumerate(V):
            x = (v[s.t] * s.bc[..., None]).sum(1) - (V0[j][s.I] * s.B[..., None]).sum(1)
            for a in range(3): np.add.at(R[j], s.I[:, a], x * s.B[:, a:a + 1])
        d = np.linalg.solve(A, R.transpose(1, 0, 2).reshape(n, -1)).reshape(n, len(V), 3).transpose(1, 0, 2); l = np.linalg.norm(d, axis=2, keepdims=True)
        return V0 + d * np.minimum(1, top / np.maximum(l, 1e-9))


def tuck(VL, NL, lv, lt, V, T, part_of, vpart, ps):
    """Покритото от горна дреха се прибира малко навътре, за да не се пресичат двете по подгъва."""
    cloth_ = [i for i, p in enumerate(ps) if hasattr(p, 'g')]; pl = vpart[lv]; u, inv = np.unique(lv, return_inverse=True); first = np.zeros(len(u), int); first[inv] = np.arange(len(lv))
    for j in range(len(V)):
        d = np.zeros(len(u))
        for i in cloth_:
            f = T[part_of == i]
            if not len(f): continue
            B = cloth.bvh(V[j], f)
            for k in np.nonzero((pl[first] < i) & np.isin(pl[first], [0, *cloth_]))[0]:
                n = NL[j][first[k]]; p = VL[j][first[k]]
                if B.ray_cast((p - n * .012).tolist(), n.tolist(), .045)[0] is not None: d[k] = .009
        VL[j] -= NL[j] * d[inv][:, None]


def coarse(name, ch, ps, V, N, T, uv, hc, reg, vpart, part_of, W, pose, ext, maps, t0):
    """Средно и далечно ниво от слятата повърхност, със свои плочки."""
    rest = np.concatenate([p.v for p in ps]); keep = np.array([p.name != 'glasses' and (not p.name.startswith('collar') or p.name == 'collar_hood') for p in ps])[part_of]; bv, bt = ch.P.v[:NB], ch.P.t
    for g in ch.gs:   # полата отдолу се затваря, иначе кухината между краката излиза отгоре при седнал човек
        if g.name == 'skirt': l = min(cloth.loops(g.q), key=lambda l: g.v[l][:, 1].mean()); k = len(bv); bv = np.concatenate([bv, g.v[l], g.v[l].mean(0)[None]]); a_ = np.arange(len(l)); bt = np.concatenate([bt, np.c_[k + a_, k + (a_ + 1) % len(l), np.full(len(l), k + len(l))]])
    sy = ch.P.j('upperarm01.L')[1]; S = shell.Shell(rest, V, T[keep], reg, (bv, bt), (sy, ch.P.j('head')[1] + .03))
    A = anim(W); b = base(); sh = lambda n, sd='': W[:, [i for i, x in enumerate(b.order) if x.startswith(n) and x.endswith(sd)]].sum(1)
    part = np.stack([np.full(len(W), .3), sh(('head', 'jaw', 'oris', 'oculi', 'orbic', 'levator', 'tongue', 'special', 'temporal', 'risor', 'eye', 'neck02', 'neck03')), *(sh(('upperarm', 'lowerarm', 'wrist', 'finger', 'metacarp'), '.' + d) for d in 'LR'), *(sh(('upperleg', 'lowerleg', 'foot', 'toe'), '.' + d) * .7 for d in 'LR')], 1).argmax(1)
    limb = part[S.t_[S.F]][np.arange(len(S.F)), S.B.argmax(1)]; r = reg[S.t_[S.F, 0]]; y = S.x[0][:, 1]; hy = ch.P.j('head')[1]
    wt = np.select([limb == 1, limb >= 4], [np.where(y > hy - .04, 13., 4.), .8], 1.6); wt = np.where((limb < 1) & (y > ch.P.j('upperarm01.L')[1] - .1), 3., wt); wt = np.where((limb > 1) & (limb < 4) & (r == 0), 2.2, wt)
    # яката на горната дреха: колони и редове от профила ѝ за всяко ниво
    first = np.cumsum([0] + [len(p.v) for p in ps]); C = [(c, first[[p.name == 'collar_' + c.name and p.index == k for p in ps].index(True)]) for k, (g, c) in enumerate(ch.collars) if g is ch.outer and c.name != 'hood']; R = {'shirt': ((1, 3, 5, 6), (1, 3, 6)), 'jacket': ((1, 3, 5, 6), (1, 3, 6))}
    CO = [[shell.collar(c, f, (14, 7)[l], R.get(c.name, ((1, 3, 6), (1, 3)))[l], rest, V, N, T, A, c.region) for c, f in C] for l in (0, 1)]; less = [sum(len(x['t']) for x in q) for q in CO]
    L = S.lods(wt, [dict(n=MID - less[0], minlen=2e-6), dict(n=LOW - less[1], minlen=4e-6, gain=np.where((limb == 1) & (y > hy - .02), 6., 1.))]); print(name, 'обвивка', len(S.t), [len(x[1]) for x in L], round(time.time() - t0, 1), flush=True); o = {}
    c = ch.P.j('head'); fz = lambda q, l: np.where(l == 1, np.where((q[:, 2] > c[2] + .02) & (q[:, 1] > c[1] - .06), 2.1, 1.15), np.where(l >= 4, .62, np.where(l >= 2, .9, 1.)))
    tap = lambda im, u: rs.tap(rs.half(im), u)
    for l, x in zip((1, 2), L):
        q = shell.surface(S, x, limb, fz, A)
        for x in CO[l - 1]: q = shell.join(q, x)
        size, pad = SMALL[l]; u, k = uvs.pack(q['pos'][0], q['t'], q['uv'], q['chart'], pad)
        # клин = връх + точка в развивката + област; косата носи и координатите по косъма
        h = np.zeros((len(q['t']), 3, 2)); m = q['lab'] == 1
        if m.any() and ch.hair: h[m] = strand_of(q['pos'][0], q['t'][m], hc, rest, T, part_of == [p.name for p in ps].index('hair'))
        w, wv, wuv = uvs.wedges(q['t'], u, q['lab'] + 100 * (h[..., 0].max(1) > 1)); wh = np.zeros((len(wv), 2)); wh[w.ravel()] = h.reshape(-1, 2); wr = np.zeros(len(wv), int); wr[w.ravel()] = np.repeat(q['lab'], 3)
        ao = np.zeros((len(pose), len(wv)))
        for i, p in enumerate(pose):
            v, t = q['pos'][i + 1], q['t']; n = len(v)
            if p[0] == 's': v = np.concatenate([v, ext]); t = np.concatenate([t, np.array([[0, 1, 2], [0, 2, 3], [4, 5, 6], [4, 6, 7]]) + n])
            a = rays(v[:n] + q['nor'][i + 1] * .004, q['nor'][i + 1], cloth.bvh(v, t), 40, .45, i, .7); ao[i] = np.maximum(a[wv], .28)
        fl = np.where(wr == 1, .4, np.where(wr == 0, .4, .28)); ao = fl + (1 - fl) * ao
        gear = np.array([p.name == 'glasses' for p in ps])[part_of]; tile, m = shell.paint(q, u, size, pad, rest, V, N, T, uv, reg, gear, maps, tap)
        P_ = q['pos'][1:, wv]; P_ = puff(P_, q['nor'][1:, wv], wr) if l == 1 else P_
        o.update({f's{l}_pos': P_, f's{l}_nor': q['nor'][1:, wv], f's{l}_ao': ao, f's{l}_uv': wuv, f's{l}_region': wr, f's{l}_strand': wh, f's{l}_anim': q['anim'][wv], f's{l}_tri': w, f's{l}_tile': tile.astype(np.float32), f's{l}_mask': m})
        print(name, 'ниво', l, len(w), 'върхове', len(wv), 'px/m', round(k * size), round(time.time() - t0, 1), flush=True)
    return o


def puff(pos, nor, lab, by=.003):
    """Грубата коса е вписана в истинската и по-малка от нея: кичурите биха висели отделно. Издува се, без върховете по ръба ѝ."""
    _, k = np.unique(np.round(pos[0] * 1e5).astype(int), axis=0, return_inverse=True); k = k.ravel(); other = np.zeros(k.max() + 1, bool); np.logical_or.at(other, k, lab != 1); n = np.zeros((len(pos), k.max() + 1, 3))
    for j in range(len(pos)): np.add.at(n[j], k, nor[j])
    n /= np.maximum(np.linalg.norm(n, axis=2, keepdims=True), 1e-9); return pos + n[:, k] * (by * ~other[k])[None, :, None]


def strand_of(x, t, hc, rest, T, hair):
    """Координатите по косъма от най-близкото място на гъстата коса; кръгът се разгъва за всяко лице."""
    F = np.nonzero(hair)[0]; B = cloth.bvh(rest, T[F]); u = np.unique(t); o = np.zeros((len(x), 2))
    for i in u.tolist():
        loc, _, f, _ = B.find_nearest(x[i].tolist()); f = F[f]; k = np.linalg.norm(rest[T[f]] - np.array(loc), axis=1).argmin(); o[i] = hc[f, k]
    h = o[t]; a = h[..., 0] % 1; h[..., 0] = np.where((np.ptp(a, axis=1) > .5)[:, None] & (a < .5), a + 1, a); return h


def build(name):
    t0 = time.time(); ch = Char(name); ps = ch.parts(); pose = poses_of(name); P = ch.P
    P.shoe = ch.shoes.kind
    if ch.hair: P.capc = ch.hair.c + np.array([0, .012, 0]) * ch.hair.s
    pos = [ch.place(p) for p in pose]
    # лица, които не се виждат в нито една поза, не хабят триъгълници и пиксели
    vis = 0; k0 = np.cumsum([0] + [len(p.v) for p in ps]); at = np.concatenate([p.t + k0[i] for i, p in enumerate(ps)])
    for x in pos: v = np.concatenate(x); vis = np.maximum(vis, rays(v, cloth.normals(v, at), cloth.bvh(v, at), 20, .7, 3))
    for i, p in enumerate(ps):
        k = (vis[p.t + k0[i]] > .05).any(1)
        if p.name == 'skin': m = p.coord[p.t].mean(1); k |= (face.scalp_field(m) > -.035) & (m[:, 1] > .71) | (p.coord[p.t][:, :, 3].max(1) > 0)
        if p.name == 'hair': k = (vis[p.t + k0[i]] > .03).any(1)
        if p.name not in ('hair', 'glasses', 'cap', 'shoes') and k.any():   # и дребните остатъци
            q = np.nonzero(k)[0]; isl = uvs.islands(p.t[q]); ar = np.bincount(isl, uvs.area3(p.v, p.t[q])); k[q[ar[isl] < .0009]] = False
        p.t, p.chart, p.dens = p.t[k], p.chart[k], p.dens[k]; p.uv = p.uv[k] if p.uv is not None else None
        if hasattr(p, 'hc'): p.hc = p.hc[k]
    # развивка по части
    o = 0; T, C, U, D, part_of, vpart, W, wgt, drop, reg, first = [], [], [], [], [], [], [], [], [], [], []; cc = 0
    for i, p in enumerate(ps):
        uv = uvs.metric(p.v, p.t, p.uv, p.chart)[0] if p.uv is not None else uvs.unwrap(p.v, p.t, p.chart, p.seams)
        if p.name == 'skin':   # лицето: цилиндрично, без изненади от развивката
            f = p.chart == 0; x = p.bv[p.t[f]]; uv[f] = np.stack([np.arctan2(x[..., 0], x[..., 2] - .035) * .098, x[..., 1]], 2) * np.sqrt(uvs.area3(p.v, p.t[f]).sum() / uvs.area3(p.bv, p.t[f]).sum())
        T.append(p.t + o); C.append(p.chart + cc); U.append(uv * p.dens[:, None, None]); D.append(p.dens); part_of.append(np.full(len(p.t), i)); vpart.append(np.full(len(p.v), i))
        W.append(p.W); wgt.append(p.weight); drop.append(np.where((p.coord[:, 6] > 0) if hasattr(p, 'g') else p.name in ('collar_band', 'collar_rib'), 2, p.drop) * np.ones(len(p.v), int)); reg.append(np.full(len(p.v), p.region)); first.append(o); o += len(p.v); cc += p.chart.max() + 1
    T, C, U, D, part_of, vpart, W, wgt, drop, reg = map(np.concatenate, (T, C, U, D, part_of, vpart, W, wgt, drop, reg))
    V = np.array([np.concatenate(x) for x in pos]); nv = o
    uv, scale = uvs.pack(np.concatenate([p.v for p in ps]), T, U, C, 5 / 512)
    crease = [(a + first[i], b + first[i]) for i, p in enumerate(ps) if hasattr(p, 'crease') for a, b in p.crease]
    print(name, 'uv', len(T), 'px/m', round(scale * 512), round(time.time() - t0, 1), flush=True)
    N = np.array([cloth.normals(v, T) for v in V])
    # нормалите по върхове са изгладени, а остротата я носи текстурата: иначе по лицето личат триъгълниците
    rg = cloth.Ring(nv, cloth.edges(T)); q = ps[0].coord; soft = np.full(nv, .35); soft[:len(q)] = np.where((q[:, 1] > .6) & (abs(q[:, 0]) < .072), 1., .35); L = N.copy()
    for j in range(len(L)): L[j] = rg.smooth(L[j], .7, 7, soft); L[j] /= np.maximum(np.linalg.norm(L[j], axis=1, keepdims=True), 1e-9)
    w, wv, wuv = uvs.wedges(T, uv, C); wfirst = np.empty(len(wv), int); wfirst[w.ravel()[::-1]] = np.arange(w.size)[::-1]
    co_face = np.zeros(nv, bool); q = ps[0].coord; co_face[:len(q)] = (q[:, 2] > .078) & (q[:, 1] > .612) & (q[:, 1] < .81)
    hr = reg == 1; L[:, hr] = N[:, hr]   # косата вече е изгладена и опростена: не се пипа
    drop2 = drop == 2; lite = np.where(co_face, 4., np.where(reg == 0, 1.2, wgt)); q = ps[0].coord
    if not ch.hair: lite[:len(q)] = np.where(face.scalp_field(q) > .012, 9., lite[:len(q)])   # голото теме е целият силует
    tri = reduce(V, w, wv, [dict(n=NEAR, weight=wgt, bad=drop2), dict(n=LITE, drop=(drop == 1)[T].any(1), weight=lite, bad=drop2)], crease=crease, nor=np.where((reg == 0)[None, :, None], L, 0), uv=wuv, strict=reg != 1, lock=hr)
    print(name, 'tri', [len(x) for x in tri], round(time.time() - t0, 1), flush=True)
    # върховете на по-леката близка подробност са в началото
    order, seen = [], set()
    for t in tri[::-1]:
        for k in t.ravel().tolist():
            if k not in seen: seen.add(k); order.append(k)
    order = np.array(order); new = np.full(len(wv), -1); new[order] = np.arange(len(order)); lod = [new[t] for t in tri]; lv = wv[order]
    # засенчване по върхове за всяка поза; лицето и косата имат под, иначе клепачите стават черни
    ao = np.zeros((len(pose), len(order)))
    ext = [[-.24, .455, -.2], [.24, .455, -.2], [.24, .455, .2], [-.24, .455, .2], [-.23, .47, -.2], [.23, .47, -.2], [.23, .84, -.225], [-.23, .84, -.225]]
    for k, p in enumerate(pose):
        v, t = V[k], T
        if p[0] == 's': v = np.concatenate([v, ext]); t = np.concatenate([T, np.array([[0, 1, 2], [0, 2, 3], [4, 5, 6], [4, 6, 7]]) + nv])
        u, inv = np.unique(lv, return_inverse=True); ao[k] = rays(V[k][u], N[k][u], cloth.bvh(v, t), 40, .45, k, .7)[inv]
        fl = np.where(reg[lv] == 0, np.where(co_face[lv], .62, .3), np.where(reg[lv] == 1, .4, .28)); fl = np.where(reg[lv] == 1, .5, fl); ao[k] = fl + (1 - fl) * ao[k]
    print(name, 'ao', round(time.time() - t0, 1), flush=True)
    # текстура: гъстата и рядката повърхност в една и съща развивка
    px = np.stack([uv[..., 0] * TILE, (1 - uv[..., 1]) * TILE], 2).reshape(-1, 2); ct = np.arange(len(px)).reshape(-1, 3)
    hz = np.zeros(nv); k = [i for i, p in enumerate(ps) if p.name == 'hair']
    if k: s = vpart == k[0]; hz[s] = np.linalg.norm(ps[k[0]].v - ch.hair.c, axis=1)   # при застъпване в развивката печели външната коса
    idx, bar, _ = rs.raster(px, ct, TILE, TILE, hz[T].ravel()); m = idx >= 0; ti, bc = idx[m], bar[m]
    hi = lambda a: (a[T[ti]] * bc[..., None]).sum(1)
    pt = part_of[ti]
    lt = lod[0]; lpx = np.stack([wuv[order][:, 0] * TILE, (1 - wuv[order][:, 1]) * TILE], 1)
    li, lb, _ = rs.raster(lpx, lt, TILE, TILE); lm = li[m] >= 0; q = np.where(lm, li[m], 0); lb = lb[m]
    F = Fit(lv, lt, T, ti, bc, lm, q, lb); u = F.u; dg = np.maximum(np.diag(F.A), 1)
    lam = .02 * dg + .5; lam[reg[u] >= 6] = 1e6; VL = F.solve(V, V[:, u], lam, .012)[:, F.inv]
    lam = .03 * dg + .5; lam[(reg[u] >= 6) | (reg[u] == 1)] = 1e6; NL = F.solve(N, L[:, u], lam, 2.)[:, F.inv]; NL /= np.maximum(np.linalg.norm(NL, axis=2, keepdims=True), 1e-9)
    tuck(VL, NL, lv, lt, V, T, part_of, vpart, ps)
    ua, ub, uc = (wuv[order][lt[:, i]] for i in range(3)); d1, d2 = ub - ua, uc - ua; det = d1[:, 0] * d2[:, 1] - d2[:, 0] * d1[:, 1]
    nx = ny = 0
    for j in range(len(pose)):   # средното за позите: гънките от една поза да не стоят странно в друга
        nj = hi(N[j]); nj /= np.linalg.norm(nj, axis=1, keepdims=True)
        nl = (NL[j][lt[q]] * lb[..., None]).sum(1); nl = np.where(lm[:, None], nl, nj); nl /= np.maximum(np.linalg.norm(nl, axis=1, keepdims=True), 1e-9)
        a, b_, c = (VL[j][lt[:, i]] for i in range(3)); e1, e2 = b_ - a, c - a
        Tn = (e1 * d2[:, 1:] - e2 * d1[:, 1:]) * np.sign(det)[:, None]
        tg = Tn[q]; tg = tg - nl * (tg * nl).sum(1, keepdims=True); tg /= np.maximum(np.linalg.norm(tg, axis=1, keepdims=True), 1e-9); bt = np.cross(nl, tg)
        x, y = (nj * tg).sum(1), (nj * bt).sum(1); k = np.minimum(1, .75 / np.maximum(np.hypot(x, y), 1e-6)); nx = nx + x * k * lm / len(pose); ny = ny + y * k * lm / len(pose)
    # рисуване
    R, Gc, B, S, H = (np.zeros(len(ti)) for _ in range(5)); S += 1
    for i, p in enumerate(ps):
        s = pt == i
        if not s.any(): continue
        lc = T[ti[s]] - first[i]; cc_ = p.coord[lc].copy()
        if p.name.startswith(('tee', 'shirt', 'jacket', 'hoodie', 'blouse', 'cardigan', 'pants', 'skirt')):   # ъгълът около тялото се брои от едната страна на шева
            for j in (4, 5): z = cc_[:, :, j]; z[(np.ptp(z, axis=1) > np.pi)[:, None] & (z < 0)] += 2 * np.pi
        co = (cc_ * bc[s][..., None]).sum(1); vv = (p.v[lc] * bc[s][..., None]).sum(1); f = {}
        if p.name == 'skin' and not ch.hair: k = 1 - np.clip(face.scalp_field(co) / .015, 0, 1); nx[s] *= k; ny[s] *= k   # темето е гладко: разликата в нормалите е само грешка и личи по шева на развивката
        if p.name == 'skin': R[s], Gc[s], B[s], S[s], H[s] = face.paint(co, ch.cfg['sex'], ch.cfg['age'], ch.look)
        elif p.name in ('pants', 'skirt'): R[s], B[s], S[s], H[s] = tx.lower(p, co, ch.look, P)
        elif hasattr(p, 'g'): R[s], B[s], S[s], H[s] = tx.top(p, co, ch.look, P)
        elif p.name == 'shoes': R[s], B[s], S[s], H[s] = tx.shoes(p, co, ch.look, P)
        elif p.name == 'hair':
            n = (cloth.normals(p.v, p.t)[lc] * bc[s][..., None]).sum(1); n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9); R[s], B[s], S[s], H[s] = tx.Strands(ch.hair).paint(vv, n, ch.wear['hair'] == 'afro')
        elif p.name == 'cap': R[s], B[s], S[s], H[s] = tx.cap(p, co, ch.look, P)
        elif p.name.startswith('collar_'):
            rib = p.name in ('collar_band', 'collar_rib'); H[s] = .0004 * tx.noise(vv * 70, 81) + (.0009 * np.sin(co[:, 3] * .07 / .012 * 2 * np.pi) if rib else 0)
            if p.name == 'collar_shirt' or p.name == 'collar_jacket': S[s] = 1 - .16 * tx.line(co[:, 4] - .9, .02)
            if ch.look.get('top') == 'plaid' and p.region == 2: a_ = tx.sq(co[:, 3] * .08, tx.PL, .42, .06); R[s] = .46 * a_ + .2
            if ch.look.get('top') == 'bomber' and p.region == 2: R[s] = .85
            if ch.look.get('top') == 'floral' and p.region == 2: R[s] = .1
    # координати по косъма: ъгъл около темето и метри, по клинове
    hc = np.zeros((len(T), 3, 2)); k = [i for i, p in enumerate(ps) if p.name == 'hair']
    if k: hc[part_of == k[0]] = ps[k[0]].hc
    # местно засенчване от гънките и косата
    lo = np.max([rays(V[j], N[j], cloth.bvh(V[j], T), 16, .045, 9, 1.) for j in range(len(pose))], 0); lo = lo / np.quantile(lo[lo > 0], .9)
    lo = cloth.Ring(nv, cloth.edges(T)).smooth(lo, .5, 1); la = np.clip(hi(lo[:, None])[:, 0], 0, 1.05); f = np.where(hi(co_face[:, None] * 1.)[:, 0] > .5, .72, np.where(reg[T[ti[:]]][:, 0] == 1, .5, .35))
    S *= f + (1 - f) * la; S = np.where(reg[T[ti]][:, 0] == 1, np.maximum(S, .42), S)
    img = lambda a: (lambda o: (o.__setitem__(m, a), o)[1])(np.zeros((TILE, TILE)))
    h = rs.dilate(img(H), m, 2); mpp = 1 / (scale * TILE) / D[idx.clip(0)]
    gy, gx = np.gradient(h); amp = 1.; nx -= (gx / mpp)[m] * amp; ny += (gy / mpp)[m] * amp
    l = np.sqrt(nx ** 2 + ny ** 2); k = np.minimum(1, .8 / np.maximum(l, 1e-6)); nx *= k; ny *= k
    tile = np.stack([img(nx), img(ny), img(S), img(R), img(Gc), img(B)], 2)
    sm = coarse(name, ch, ps, V, N, T, uv, hc, reg, vpart, part_of, W, pose, ext, np.stack([rs.dilate(img(x), m, 4) for x in (H, S, R, Gc, B)], 2), t0)
    strand = hc.reshape(-1, 2)[wfirst][order]
    b = base(); pr = {}
    for k, p in enumerate(pose):
        d = props.build(P.pose(p, sum(map(ord, name + p)) % 97), p, (V[k], T), rays)
        if d: pr.update({f'prop{k}_{x}': y for x, y in d.items()}); print(name, p, 'предмети', len(d['t']))
    bones = ['neck01', 'head', 'spine05', 'upperarm01.L', 'upperarm01.R', 'lowerarm01.L', 'lowerarm01.R', 'wrist.L', 'wrist.R', 'eye.L', 'eye.R']
    piv = np.array([[ch.sim(p)['P']['P'][b.idx[x]] for x in bones] for p in pose])
    os.makedirs(f'{WORK}/char', exist_ok=True)
    # за cards.py: покоят на близката мрежа, кожата в базови координати, линиите на кичурите
    rest = np.concatenate([p.v for p in ps])[lv]; co = np.zeros((nv, 3)); co[:len(ps[0].coord)] = ps[0].coord[:, :3]; H = ch.hair; ln = H.lines if H else []; ho = H.c + H.st.at * H.s if H and hasattr(H.st, 'at') else np.zeros(3)
    pr.update(rest=rest, coord=co[lv], lines=np.concatenate(ln) if ln else np.zeros((0, 3)), line_n=[len(l) for l in ln], line_own=[any(l is x for x in H.st.own) for l in ln] if ln else [], pole=ho)
    np.savez_compressed(f'{WORK}/char/{name}.npz', poses=pose, pos=VL, nor=NL, ao=ao, uv=wuv[order], region=reg[lv], part=vpart[lv], names=[p.name for p in ps], anim=anim(W[lv]),
                        lod0=lod[0], lod0l=lod[1], strand=strand, **sm, tile=tile.astype(np.float32), mask=m, piv=piv, bones=bones, **pr)
    print(name, 'готово', [len(np.unique(x)) for x in lod], [sm[f's{i}_pos'].shape[1] for i in (1, 2)], round(time.time() - t0, 1), flush=True)


if __name__ == '__main__':
    for n in sys.argv[1:] or CAST: build(n)

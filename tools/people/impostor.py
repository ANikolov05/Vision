"""Фигури отдалеч: 21 варианта x 16 погледа. people-far: тегла кожа/коса/горе + алфа; people-far-shade: нормала спрямо погледа и сянка."""
import json, os, sys
import bpy  # дава mathutils
import numpy as np
sys.path.insert(0, __file__.rsplit('/', 1)[0])
import garments as G, locks, raster as rs
from atlas import save
from cards import Tie
from pack import WORK

SEAT = [('f1', 's-relaxed'), ('m1', 's-forward'), ('f2', 's-clap'), ('m2', 's-relaxed'), ('f3', 's-lap'), ('m3', 's-lap'), ('f4', 's-relaxed'), ('m4', 's-cheer'), ('f5', 's-phone'), ('m5', 's-forward'), ('f6', 's-clap'), ('m6', 's-lap'), ('f1', 's-cheer'), ('m5', 's-phone')]
STAND = [('f1', 't-phone'), ('f2', 't-cheer'), ('m1', 't-cheer'), ('m2', 't-relaxed'), ('m5', 't-clap'), ('f6', 't-clap'), ('m6', 't-hang')]
COLUMNS = SEAT + STAND
CW, CH, SS, PAD = 96, 128, 4, 3
VIEWS = 8
ELEV = (0., 35.)


def basis(d, el):
    """Дясно, горе и посока към камерата за погледа (в координатите на човека)."""
    a, e = d * 2 * np.pi / VIEWS, np.radians(el)
    b = np.array([np.sin(a) * np.cos(e), np.sin(e), np.cos(a) * np.cos(e)]); r = np.array([np.cos(a), 0, -np.sin(a)]); return r, np.cross(b, r), b


def gather(c, p):
    d = np.load(f'{WORK}/char/{c}.npz'); k = [str(x) for x in d['poses']].index(p); g = f'prop{k}_'
    v, n, ao, r, uv, t = d['pos'][k], d['nor'][k], d['ao'][k], d['region'], d['uv'], d['lod0']; tile = rs.half(rs.fill(d['tile'], d['mask']))
    if g + 'v' in d: o = len(v); t = np.concatenate([t, d[g + 't'] + o]); v, n, ao, r = (np.concatenate(x) for x in ((v, d[g + 'v']), (n, d[g + 'n']), (ao, d[g + 'ao']), (r, d[g + 'r']))); uv = np.concatenate([uv, np.full((len(v) - o, 2), -1.)])
    return v, n, ao, r, uv, t, tile


def tufts(c, p, step=3):
    """Кичурите в тази поза като отделни косми: места по средната линия, посока, отстояние встрани, нормала, светлина."""
    f = f'{WORK}/cards/{c}.npz'
    if not os.path.exists(f): return None
    d = np.load(f'{WORK}/char/{c}.npz'); q = np.load(f); k = [str(x) for x in d['poses']].index(p); t, v, n = d['lod0'], d['pos'][k], d['nor'][k]; rng = np.random.default_rng(4); lib = [locks.paths(rng, i, 18) for i in range(locks.COLS)]; u = lambda x: x / np.maximum(np.linalg.norm(x, axis=-1, keepdims=True), 1e-9)
    T = Tie(d['rest'], t, np.concatenate([p_[:s + 1] for p_, s in zip(q['p'], q['seg'])])); at = np.cumsum(np.r_[0, q['seg'] + 1]); A, NA = T.at(v), u(n[t[T.f]].mean(1))
    out = []; w = np.linspace(0, 1, 40)
    for i, (s, col, half, seed, lum) in enumerate(zip(q['seg'], q['col'], q['half'], q['seed'], q['lum'])):
        P, N = A[at[i]:at[i + 1]], NA[at[i]:at[i + 1]]; r = np.linspace(0, 1, s + 1)
        for x, y, _, val in lib[col][int(seed * step)::step]:
            y = np.interp(w, np.linspace(0, 1, len(y)), y); x = np.interp(w, np.linspace(0, 1, len(x)), x); C = np.stack([np.interp(y, r, P[:, i]) for i in range(3)], 1); NN = np.stack([np.interp(y, r, N[:, i]) for i in range(3)], 1)
            out.append(np.c_[C, np.gradient(C, axis=0), (x - .5) * 2 * half, NN, val * np.interp(y, r, lum[:s + 1]) * (.8 + .25 * np.clip(y / .35, 0, 1))])
    return np.concatenate(out)


def frame(v):
    """Височина на клетката и център, еднакви за всички погледи на варианта."""
    best = None; V = [(basis(d, el), el) for el in ELEV for d in range(VIEWS)]; q = np.unique(np.round(v, 2), axis=0)
    X = [((q @ r).max(), (q @ r).min(), (q @ u).max(), (q @ u).min(), r, u) for (r, u, _), _ in V]
    for yc in np.arange(.4, 1.3, .02):
        for zc in np.arange(0, .3, .02):
            c = np.array([0, yc, zc]); h = max(max(2 * max(U - c @ u, c @ u - u0), 2 * max(R - c @ r, c @ r - r0) * CH / CW) for R, r0, U, u0, r, u in X)
            if best is None or h < best[0] - 1e-6: best = (h, yc, zc)
    return (best[0] + .012) * CH / (CH - 2 * PAD), np.array([0, *best[1:]])


def shot(M, h, c, d, el, hair=None):
    v, n, ao, r, uv, t, tile = M; R, U, B = basis(d, el); s = CH * SS / h; q = v - c
    f = np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]]) @ B > 0; t = t[f]
    xy = np.stack([q @ R * s + CW * SS / 2, CH * SS / 2 - q @ U * s], 1); idx, bar, dep = rs.raster(xy, t, CW * SS, CH * SS, q @ B)
    m = idx >= 0; ti, b = t[idx[m]], bar[m][..., None]; g = lambda a: (a[ti] * b).sum(1)
    N = g(n); N /= np.linalg.norm(N, axis=1, keepdims=True); w = g(uv); tx = rs.tap(tile, np.clip(w, 0, 1)); tx[uv[ti][:, 0, 0] < 0] = [0, 0, 1, 0, 0, 0]
    # допирателна база от развивката на триъгълника
    d1, d2 = uv[t[:, 1]] - uv[t[:, 0]], uv[t[:, 2]] - uv[t[:, 0]]; e1, e2 = v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]]
    T = (e1 * d2[:, 1:] - e2 * d1[:, 1:]) * np.sign(d1[:, :1] * d2[:, 1:] - d2[:, :1] * d1[:, 1:]); T = T[idx[m]]; T = T - N * (T * N).sum(1, keepdims=True); T /= np.maximum(np.linalg.norm(T, axis=1, keepdims=True), 1e-9)
    nx, ny = tx[:, :1], tx[:, 1:2]; N = T * nx + np.cross(N, T) * ny + N * np.sqrt(np.maximum(1 - nx * nx - ny * ny, .05)); N /= np.linalg.norm(N, axis=1, keepdims=True)
    reg = r[ti[:, 0]]; W = np.zeros((len(reg), 3)); sh = tx[:, 2] * (.35 + .65 * g(ao[:, None])[:, 0]); c2, wh = tx[:, 3], tx[:, 5]
    sk = reg == G.SKIN; W[sk, 0] = 1 - c2[sk]; W[sk, 1] = c2[sk]; sh = np.where(sk, sh * (1 - .35 * tx[:, 4]) * (1 + .5 * wh), sh)
    W[reg == G.HAIR, 1] = 1; W[(reg == G.TOP), 2] = 1; sh = np.where(reg == G.TOP, sh * (1 - .38 * c2), sh)
    W[reg == G.INNER, 2] = .45; sh = np.where(reg == G.SHOE, sh * .8, sh); sh = np.where((reg == G.GEAR), .12, sh); sh = np.where(reg == G.SCREEN, 1.6, sh)
    out = np.zeros((CH * SS, CW * SS, 7)); out[m] = np.c_[W, N @ R, N @ U, np.clip(sh, 0, 2), np.ones(len(W))]
    if hair is not None:   # косъм по косъм, с проверка за дълбочина
        s_ = np.cross(hair[:, 3:6], B); s_ /= np.maximum(np.linalg.norm(s_, axis=1, keepdims=True), 1e-9); N = hair[:, 7:10]; x = hair[:, :3] + s_ * hair[:, 6:7] * (.5 + .5 * abs(N @ B))[:, None] - c; z = x @ B; px = np.floor(x @ R * s + CW * SS / 2).astype(int); py = np.floor(CH * SS / 2 - x @ U * s).astype(int)
        k = (px >= 0) & (px < CW * SS) & (py >= 0) & (py < CH * SS); k[k] = z[k] > dep[py[k], px[k]]; k = np.nonzero(k)[0]; k = k[np.argsort(z[k], kind='stable')]; N = N[k] + s_[k] * (np.sign(hair[k, 6]) * .4)[:, None]; N /= np.linalg.norm(N, axis=1, keepdims=True)
        out[py[k], px[k]] = np.c_[np.zeros(len(k)), np.ones(len(k)), np.zeros(len(k)), N @ R, N @ U, hair[k, 10], np.ones(len(k))]
    out = out.reshape(CH, SS, CW, SS, 7).mean((1, 3)); a = out[..., 6]; o = out[..., :6] / np.maximum(a, 1e-6)[..., None]
    # усредняването замива лицата и ръбовете на дрехите: лека острота, само вътре във фигурата
    w = np.pad(a, 1); q = np.pad(o * a[..., None], ((1, 1), (1, 1), (0, 0))); k = [(i, j) for i in range(3) for j in range(3)]; bl = sum(q[i:i + CH, j:j + CW] for i, j in k) / np.maximum(sum(w[i:i + CH, j:j + CW] for i, j in k), 1e-6)[..., None]
    z = o + .8 * (o - bl) * (a > .05)[..., None]; o[..., :3] = np.clip(z[..., :3], 0, 1); o[..., :3] /= np.maximum(o[..., :3].sum(-1, keepdims=True), 1); o[..., 3:5] = z[..., 3:5]; o[..., 5] = np.clip(z[..., 5], 0, 2)
    l = np.linalg.norm(o[..., 3:5], axis=-1); o[..., 3:5] /= np.maximum(l, 1)[..., None]
    return o, a


def spread(o, a):
    """Цвят и под ръба: истинският силует разлят до края на клетката."""
    k = a > .3; return rs.fill(rs.dilate(o, k, 6), rs.dilate(k * 1., k, 6) > 0)


def shrink(o, a):
    w = a[..., None]; b = rs.half(a); return rs.half(o * w) / np.maximum(rs.half(w), 1e-6), b


if __name__ == '__main__':
    n = len(COLUMNS); big = [np.zeros((2048, 2048, 4)), np.zeros((2048, 2048, 3))]; small = [np.zeros((1024, 1024, 4)), np.zeros((1024, 1024, 3))]
    for A in (big, small): A[0][..., 2] = 0; A[1][:] = .5
    meta = []
    for i, (c, p) in enumerate(COLUMNS):
        M = gather(c, p); tf = tufts(c, p); h, ce = frame(M[0] if tf is None else np.concatenate([M[0], tf[:, :3]])); meta.append(dict(who=c, pose=p[2:], kind='seat' if p[0] == 's' else 'stand', height=round(float(h), 4), centre=[round(float(x), 3) for x in ce]))
        for j in range(2 * VIEWS):
            o, a = shot(M, h, ce, j % VIEWS, ELEV[j // VIEWS], tf)
            for A, w, hh, (oo, aa) in ((big, CW, CH, (o, a)), (small, CW // 2, CH // 2, shrink(o, a))):
                s = spread(oo, aa); y, x = j * hh, i * w
                A[0][y:y + hh, x:x + w] = np.dstack([s[..., :3], aa]); A[1][y:y + hh, x:x + w] = np.stack([s[..., 3] * .5 + .5, s[..., 5] * .5, s[..., 4] * .5 + .5], -1)
        print(c, p, round(h, 3), ce.round(2), flush=True)
    for A, suf, q in ((big, '', (54, 50)), (small, '-lite', (44, 40))):
        np.save(f'{WORK}/far{suf}.npy', np.concatenate(A, 2).astype(np.float32))
        save('people-far' + suf, A[0], q[0], exact=True, alpha_quality=15)
        if suf: save('people-far-shade' + suf, A[1], q[1])   # релефът отдалеч не личи: и пълният комплект взима лекия
    json.dump(meta, open(f'{WORK}/far.json', 'w'))

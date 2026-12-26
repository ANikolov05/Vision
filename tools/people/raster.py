"""Растеризация с numpy: в развивката (запичане) и в кадър (фигури отдалеч)."""
import numpy as np


def raster(xy, tri, w, h, z=None, chunk=60000):
    """xy: (върхове|ъгли, 2) в пиксели; връща индекс на триъгълник и барицентрични координати (h, w)."""
    P = xy[tri]                                    # (m,3,2)
    idx = np.full(h * w, -1, np.int64); bar = np.zeros((h * w, 3)); depth = np.full(h * w, -np.inf)
    lo = np.floor(P.min(1) - .5).astype(int).clip(0); hi = np.ceil(P.max(1) + .5).astype(int)
    hi = np.minimum(hi, [w, h]); size = hi - lo
    d = (P[:, 1, 0] - P[:, 0, 0]) * (P[:, 2, 1] - P[:, 0, 1]) - (P[:, 2, 0] - P[:, 0, 0]) * (P[:, 1, 1] - P[:, 0, 1])
    good = (size > 0).all(1) & (abs(d) > 1e-9)
    side = size.max(1)
    for a, b in ((0, 2), (2, 4), (4, 8), (8, 16), (16, 32), (32, 64), (64, 4096)):
        ks = np.nonzero(good & (side > a) & (side <= b))[0]
        if not len(ks): continue
        step = max(1, chunk * 8 // (min(b, max(w, h)) ** 2))
        for q in range(0, len(ks), step):
            k = ks[q:q + step]; n = side[k].max()
            oy, ox = np.mgrid[0:n, 0:n]; ox, oy = ox.ravel(), oy.ravel()
            X = lo[k, 0:1] + ox; Y = lo[k, 1:2] + oy
            px, py = X + .5, Y + .5; p = P[k]
            l1 = ((px - p[:, 0:1, 0]) * (p[:, 2:3, 1] - p[:, 0:1, 1]) - (p[:, 2:3, 0] - p[:, 0:1, 0]) * (py - p[:, 0:1, 1])) / d[k, None]
            l2 = ((p[:, 1:2, 0] - p[:, 0:1, 0]) * (py - p[:, 0:1, 1]) - (px - p[:, 0:1, 0]) * (p[:, 1:2, 1] - p[:, 0:1, 1])) / d[k, None]
            l0 = 1 - l1 - l2
            m = (l0 >= -1e-6) & (l1 >= -1e-6) & (l2 >= -1e-6) & (X < w) & (Y < h)
            r, c = np.nonzero(m); L = np.stack([l0[r, c], l1[r, c], l2[r, c]], 1); pix = Y[r, c] * w + X[r, c]; tk = k[r]
            zz = np.zeros(len(r)) if z is None else (z[tri[tk]] * L).sum(1)
            o = np.argsort(zz, kind='stable'); pix, tk, L, zz = pix[o], tk[o], L[o], zz[o]
            # при повторен пиксел печели последният, тоест най-близкият
            last = np.full(h * w, -1); last[pix] = np.arange(len(pix)); s = last[last >= 0]
            s = s[zz[s] > depth[pix[s]]]
            idx[pix[s]] = tk[s]; bar[pix[s]] = L[s]; depth[pix[s]] = zz[s]
    return idx.reshape(h, w), bar.reshape(h, w, 3), depth.reshape(h, w)


def sample(attr, tri, idx, bar):
    """Стойност по върхове/ъгли към пиксели; празните са 0."""
    m = idx >= 0; o = np.zeros(idx.shape + attr.shape[1:])
    a = attr[tri[idx[m]]]; b = bar[m]
    o[m] = (a * (b[..., None] if a.ndim == 3 else b)).sum(1)
    return o


def dilate(img, mask, it=8):
    """Разлива стойностите извън маската, за да не прозира фонът в по-дребните нива."""
    img, m = img.astype(float).copy(), mask.copy()
    if img.ndim == 2: img = img[..., None]
    for _ in range(it):
        if m.all(): break
        s = np.zeros_like(img); c = np.zeros(m.shape)
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0), (1, 1), (1, -1), (-1, 1), (-1, -1)):
            a = np.roll(img * m[..., None], (dy, dx), (0, 1)); b = np.roll(m, (dy, dx), (0, 1)).astype(float)
            if dy == 1: a[0] = 0; b[0] = 0
            if dy == -1: a[-1] = 0; b[-1] = 0
            if dx == 1: a[:, 0] = 0; b[:, 0] = 0
            if dx == -1: a[:, -1] = 0; b[:, -1] = 0
            s += a; c += b
        k = ~m & (c > 0); img[k] = s[k] / c[k][:, None]; m |= k
    return img if img.shape[2] > 1 else img[..., 0]


def fill(img, mask):
    """Пирамидно запълване на всичко празно."""
    img = img.astype(float); m = mask.astype(float)
    if img.ndim == 2: img = img[..., None]; sq = True
    else: sq = False
    levels = [(img * m[..., None], m)]
    while min(levels[-1][1].shape) > 1:
        a, b = levels[-1]; h, w = b.shape
        if h % 2 or w % 2: a = np.pad(a, ((0, h % 2), (0, w % 2), (0, 0))); b = np.pad(b, ((0, h % 2), (0, w % 2))); h, w = b.shape
        a = a.reshape(h // 2, 2, w // 2, 2, -1).sum((1, 3)); b = b.reshape(h // 2, 2, w // 2, 2).sum((1, 3))
        levels.append((a, b))
    a, b = levels[-1]; up = a / np.maximum(b, 1e-9)[..., None]
    for a, b in levels[-2::-1]:
        u = up.repeat(2, 0).repeat(2, 1)[:b.shape[0], :b.shape[1]]
        up = np.where(b[..., None] > 0, a / np.maximum(b, 1e-9)[..., None], u)
    return up[..., 0] if sq else up


def half(img):
    h, w = img.shape[:2]; return img.reshape(h // 2, 2, w // 2, 2, *img.shape[2:]).mean((1, 3))


def tap(img, uv):
    """Билинейно вземане; uv в 0..1, v нагоре."""
    h, w = img.shape[:2]; x = uv[:, 0] * w - .5; y = (1 - uv[:, 1]) * h - .5
    x0, y0 = np.floor(x).astype(int), np.floor(y).astype(int); fx, fy = (x - x0)[:, None], (y - y0)[:, None]
    g = lambda i, j: img[np.clip(j, 0, h - 1), np.clip(i, 0, w - 1)]
    return (g(x0, y0) * (1 - fx) + g(x0 + 1, y0) * fx) * (1 - fy) + (g(x0, y0 + 1) * (1 - fx) + g(x0 + 1, y0 + 1) * fx) * fy

"""Атлас: плочки по човек за трите подробности (pack.spot). people-shade: nx, сянка, ny; people-mask: втори цвят, руменина, бяло."""
import os, sys
import numpy as np
from PIL import Image
sys.path.insert(0, __file__.rsplit('/', 1)[0])
import raster as rs
from cast import CAST
import locks
from pack import ATLAS, LOCKS, WORK, OUT, spot


def save(name, a, q, **kw):
    im = Image.fromarray((np.clip(a, 0, 1) * 255 + .5).astype(np.uint8)); f = f'{OUT}/{name}.webp'
    im.save(f, 'WEBP', quality=q, method=6, **{'use_sharp_yuv': True, **kw}); print(name, im.size, im.mode, os.path.getsize(f)); return f


def encode(t):
    """nx, ny, сянка, r, g, b -> двете текстури."""
    return np.stack([t[..., 0] * .5 + .5, t[..., 2] * .5, t[..., 1] * .5 + .5], -1), t[..., 3:6]


def mip(t, m):
    """Наполовина, като празните пиксели не участват."""
    w = m.astype(float); a = rs.half(t * w[..., None]); b = rs.half(w); return a / np.maximum(b, 1e-9)[..., None], b > 0


if __name__ == '__main__':
    for size, suf, q in ((ATLAS, '', (70, 64)), (ATLAS // 2, '-lite', (70, 62))):
        A, B = np.zeros((size, size, 3)), np.zeros((size, size, 3)); A[..., ::2] = .5; A[..., 1] = .5
        for i, c in enumerate(CAST):
            d = np.load(f'{WORK}/char/{c}.npz')
            for l in range(3):
                x, y, w = (k * size // ATLAS for k in spot(l, i)); t, m = (d['tile'], d['mask']) if l == 0 else (d[f's{l}_tile'], d[f's{l}_mask']); t = t.astype(float)
                while t.shape[0] > w: t, m = mip(t, m)
                # правата страна на по-груб триъгълник излиза извън извития ръб на парчето. Там е цветът от ръба, но само при голо теме:
                # другаде шевът не се вижда, а за всички струва 90 KB
                if l == 0 and not len(d['line_n']): k = rs.dilate(m * 1., m, 8) > 0; t = rs.dilate(t, m, 8); m = k
                a, b = encode(rs.fill(t, m)); A[y:y + w, x:x + w] = a; B[y:y + w, x:x + w] = b
        # космите на кичурите: сиво, за да не ги размаже намалената цветност на WebP; светлината е разлята под празното
        x, y, w = (k * size // ATLAS for k in LOCKS); a, v = locks.draw(w); m = np.isfinite(v); A[y:y + w, x:x + w] = (rs.fill(np.nan_to_num(v), m) * .5)[..., None]; B[y:y + w, x:x + w] = a[..., None]
        save('people-shade' + suf, A, q[0]); save('people-mask' + suf, B, q[1])

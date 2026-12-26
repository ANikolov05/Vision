"""Рисува src/engine/textures/detail.webp: повтарящи се детайли за повърхностите в залата.

    python3 tools/textures/detail.py      (иска numpy и Pillow)

R: ситно зърно с пори (бетон, мазилка, гума), G: едри петна от износване,
B: дълги влакна по U (дърво, шлифован метал). Средната стойност на всеки канал е 0,5,
затова материалът запазва цвета си. Резултатът зависи само от SEED.
"""

from pathlib import Path

import numpy as np
from PIL import Image

SIZE = 512
SEED = 8
QUALITY = 80  # файлът е три пъти по-лек от точния, а каналите съвпадат на над 0,95
OUT = Path(__file__).resolve().parents[2] / "src/engine/textures/detail.webp"

rng = np.random.default_rng(SEED)
fy, fx = np.meshgrid(np.fft.fftfreq(SIZE) * SIZE, np.fft.fftfreq(SIZE) * SIZE, indexing="ij")


def noise(gain):
    """Шум с дадена сила по честоти. Спектърът е периодичен, значи и плочката се повтаря без шев."""
    n = np.fft.ifft2(np.fft.fft2(rng.standard_normal((SIZE, SIZE))) * gain).real
    return (n - n.mean()) / n.std()


def band(r, lo, hi):
    """Плавна лента от честоти, в трептения на плочка."""
    return np.exp(-((lo / np.maximum(r, 1e-6)) ** 2)) * np.exp(-((r / hi) ** 2))


r = np.hypot(fx, fy)
grain = 0.8 * noise(band(r, 20, 110)) + 0.55 * noise(band(r, 5, 26) / np.maximum(r, 1) ** 0.6)
pores = np.clip(noise(band(r, 24, 70)) - 2.1, 0, 1.2)
blotch = noise(band(r, 1.2, 40) / np.maximum(r, 1) ** 1.7)
fibre = noise(band(np.hypot(fx * 22, fy), 6, 120) / np.maximum(np.hypot(fx * 22, fy), 1) ** 0.5)
fibre += 0.6 * noise(band(np.hypot(fx * 9, fy), 2, 14))


def channel(a, spread):
    a = np.clip((a - a.mean()) / a.std(), -2.6, 2.6)
    a = 0.5 + a * spread
    a += 0.5 - a.mean()
    return np.round(np.clip(a, 0, 1) * 255).astype(np.uint8)


image = np.dstack([channel(grain - 1.6 * pores, 0.17), channel(blotch, 0.19), channel(fibre, 0.18)])
OUT.parent.mkdir(parents=True, exist_ok=True)
Image.fromarray(image).save(OUT, quality=QUALITY, method=6, use_sharp_yuv=True)
print(OUT, OUT.stat().st_size, "B", "mean", image.reshape(-1, 3).mean(0).round(1))

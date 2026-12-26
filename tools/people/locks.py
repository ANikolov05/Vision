"""Плочката с косми за кичурите: четири колони (гъст, раздвоен, рехав, къдрав), коренът горе. Покритие и светлина на всеки косъм."""
import numpy as np

COLS, SIDE = 4, 256


def paths(rng, col, n):
    """Косми като криви (x, y) в 0..1 от колоната, с дебелина и светлина."""
    out = []
    for i in range(n):
        t = np.linspace(0, 1, 60); x0 = (i + rng.uniform(.15, .85)) / n; depth = rng.random()
        if col == 3:   # пружинки: редица примки, които се стесняват към края
            cx = .5 + (x0 - .5) * .6; r = rng.uniform(.10, .19); turns = rng.uniform(1.6, 3.2); a = rng.random() * 6.28 + t * turns * 6.28; y1 = rng.uniform(.55, .97)
            x = cx + (x0 - .5) * .4 * t + r * np.cos(a) * (.35 + .65 * np.minimum(1, t * 3)); y = .02 + (y1 - .12) * t + .085 * np.sin(a) * np.minimum(1, t * 3)
            out.append((x, y, np.full(60, rng.uniform(.045, .07)) * (1 - .45 * t), .72 + .56 * depth)); continue
        edge = abs(x0 - .5) * 2   # средните косми са по-дълги: краищата на кичура изтъняват, вместо да са отрязани
        a0 = rng.uniform(0, .16) + .14 * edge ** 2 + (.22 * rng.random() if rng.random() < .4 else 0); a1 = .98 - .34 * edge ** 1.5 * rng.uniform(.5, 1) - (.25 * rng.random() if rng.random() < .4 else .04 * rng.random())
        if col == 0: x = .5 + (x0 - .5) * (.86 - .42 * t ** 2) + .03 * np.sin(t * 5 + 2) + rng.normal(0, .03) * t * t
        elif col == 1: k = -1 if x0 < .4 else 1 if x0 > .68 else .15; c = .5 + k * .2; x = .5 + (x0 - .5) * .82; x = x + (c + (x - c) * .4 - x) * t ** 1.4 + .045 * np.sin(t * 4 + k) * t + rng.normal(0, .02) * t
        else: x = .5 + (x0 - .5) * .8 + rng.normal(0, .15) * t ** 1.5 + .05 * np.sin(t * rng.uniform(2, 6) + rng.random() * 6)
        w = (.044 if col < 2 else .032) * rng.uniform(.6, 1.35) * np.minimum(1, .45 + t * 4) * (1 - .6 * t ** 3); out.append((x, a0 + (a1 - a0) * t, w, .72 + .56 * depth))
    return sorted(out, key=lambda p: p[3])


def draw(side=SIDE, ss=4, seed=3):
    """Покритие и светлина, side x side."""
    rng = np.random.default_rng(seed); S = side * ss; W = S // COLS; A = np.zeros((S, S)); V = np.full((S, S), .9)
    for c, n in enumerate((24, 20, 7, 11)):
        for x, y, w, v in paths(rng, c, n):
            q = np.linspace(0, 59, S * 3); f = lambda a: np.interp(q, np.arange(60), a); X, Y, R = f(x) * W, f(y) * S, f(w) * W / 2; k = int(np.ceil(R.max()))
            for o in range(-k, k + 1):
                m = abs(o) <= R; i = np.round(X + o).astype(int); m &= (i > W * .04) & (i < W * .96) & (Y > S * .01) & (Y < S * .985); A[Y[m].astype(int), c * W + i[m]] = 1; V[Y[m].astype(int), c * W + i[m]] = v * (1 - .22 * (abs(o) / (R[m] + 1)) ** 2)
    h = lambda a: a.reshape(side, ss, side, ss).mean((1, 3)); a = h(A); return a, np.where(a > .02, h(V * A) / np.maximum(a, 1e-6), np.nan)

"""Лицето и кожата: маски и релеф, рисувани в координатите на базовата мрежа (общи за всички хора)."""
import numpy as np
from hair import scalp

g = lambda x, s: np.exp(-(x / s) ** 2)
st = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))


def noise(p, seed=0):
    """Стойностен шум по 2D/3D точки, -1..1."""
    i = np.floor(p).astype(np.int64); f = p - i; f = f * f * (3 - 2 * f); D = p.shape[1]; o = 0
    for c in range(2 ** D):
        w = 1.; h = np.full(len(p), seed * 7919 + 13, np.int64)
        for d in range(D):
            b = (c >> d) & 1; w = w * (f[:, d] if b else 1 - f[:, d]); h = (h * 374761393 + (i[:, d] + b) * (668265263 + d * 1274126177)) & 0xffffffff; h ^= h >> 13
        h = (h * 1103515245) & 0xffffffff; h ^= h >> 16
        o = o + w * ((h & 0xffff) / 32767.5 - 1)
    return o


EYE = (.0308, .7284, .0138)   # център x, y и радиус на ябълката в базовата мрежа


def beard(b):
    """Плътност на брадата 0..1."""
    x, y, z = abs(b[:, 0]), b[:, 1], b[:, 2]
    top = np.interp(x, [0, .02, .03, .05, .062, .075], [.678, .674, .668, .676, .69, .715])
    low = np.interp(z, [.02, .06, .1, .14], [.655, .635, .612, .60])
    f = st(-.002, .010, top - y) * st(-.008, .010, y - low) * st(.046, .066, z)
    lip = ((x / .026) ** 2 + ((y - .660) / .0085) ** 2)
    chin = st(.9, 1.25, lip)
    return f * chin * (y < .73)


def paint(b, sex, age, look, seed=0):
    """b: базови координати на пикселите. Връща r (косми, ириси), g (зачервяване), w (бяло на окото), shade, h (релеф, м)."""
    flag = b[:, 3]; b = b[:, :3]; n = len(b); x, y, z = b[:, 0], b[:, 1], b[:, 2]; ax = abs(x)
    head = (y > .6) & (ax < .1)
    r, red, w = np.zeros(n), np.zeros(n), np.zeros(n); sh = np.ones(n); h = np.zeros(n)
    fr = head & (z > .06)
    # вежди: мъжките са по-дебели и по-ниски
    m = sex
    t = np.clip((ax - .0115) / (.052 - .0115), 0, 1); on = st(.0095, .015, ax) * st(.056, .048, ax)
    yc = .7435 + .002 * (1 - m) + (.0075 + .002 * (1 - m)) * np.sin(np.clip(t * 1.05, 0, 1) * np.pi * .72) - .004 * t ** 3
    th = (.0036 + .0012 * m) * (1 - .62 * t)
    hairs = .78 + .22 * noise(np.c_[x * 900 + y * 500, y * 260], 3)
    r = np.maximum(r, fr * (z > .1) * on * np.clip(1.25 - ((y - yc) / th) ** 2, 0, 1) * hairs * .95)
    # мигли и сянка на клепача
    e = np.sqrt(((ax - .0330) / .0135) ** 2 + ((y - .7288) / .0058) ** 2)
    lid = fr * (z > .1) * g(e - 1.02, .17)
    r = np.maximum(r, lid * np.where(y > .7275, .95, .42) * (.75 + .25 * (1 - m)))
    sh *= 1 - .22 * fr * (z > .1) * g(e - 1.35, .45) * np.where(y > .7288, 1.2, .8)
    # устни
    up = y > .6605
    tp = .0072 * (1 - (ax / .0275) ** 2) * (1 - .16 * g(ax, .0035)); bt = .0098 * (1 - (ax / .025) ** 2)
    k = np.where(up, (y - .6605) / np.maximum(tp, 1e-5), (.6605 - y) / np.maximum(bt, 1e-5))
    lips = fr * (z > .12) * st(1.25, .8, k) * (ax < .0272)
    red = np.maximum(red, lips * (.95 - .4 * m)); sh *= 1 - .16 * lips * np.where(up, 1.2, .4)
    sh *= 1 - .45 * fr * (z > .12) * g(y - .6605, .0011) * (ax < .0265)
    # руменина, нос, уши
    red = np.maximum(red, fr * .26 * g(ax - .045, .016) * g(y - .698, .014)); red = np.maximum(red, fr * .24 * g(ax, .012) * g(y - .697, .01) * (z > .14))
    red = np.maximum(red, head * .22 * (ax > .071) * (z < .07) * (y > .675) * (y < .74))
    sh *= 1 - .5 * fr * g(ax - .0072, .0036) * g(y - .6868, .0022) * (z > .14)
    # възраст: бръчки и сенки под очите
    old = np.clip((age - .6) / .3, 0, 1)
    if old:
        nl = .0245 + (.7 - y) * .34
        cr = fr * g(ax - nl, .0014) * st(.655, .665, y) * st(.703, .694, y)
        fw = fr * sum(g(y - yy - .003 * np.cos(x * 50), .0009) for yy in (.768, .778, .788)) * (ax < .042) * .8
        cf = fr * sum(g(y - .7288 - (ax - .045) * s, .0008) for s in (-.5, 0, .5)) * st(.048, .052, ax) * st(.064, .058, ax)
        bag = fr * g(e - 1.75, .16) * (y < .7288)
        c = (cr * .6 + fw * .8 + cf + bag * .7) * old; h -= .0011 * c; sh *= 1 - .3 * np.clip(c, 0, 1)
    # косми по кожата
    if look.get('beard'):
        k = look['beard']; bd = beard(b) * head
        mu = fr * g(y - .6735, .0042) * (ax < .028) * (z > .13); bd = np.maximum(bd, mu)
        nn = .5 + .5 * noise(np.c_[x * 700, y * 700, z * 300], 7)
        r = np.maximum(r, bd * np.clip(k * (.62 + .5 * nn), 0, 1) * (.97 if k > .6 else .8)); h += bd * nn * .0014 * k
    sc = scalp_field(b)
    if look.get('hair') or look.get('cap'):
        ed = noise(np.c_[(x + z) * 420, y * 130], 15) * .5 + noise(np.c_[(x + z) * 900, y * 260], 16) * .5; r = np.maximum(r, st(-.014, .012, sc + .009 * ed) * .97)   # рехави косми около ръба
    elif look.get('buzz'):
        nn = .5 + .5 * noise(b * 900, 5); low = st(.76, .69, y) * st(.06, .03, z); r = np.maximum(r, st(-.012, .012, sc + .005 * noise(b * 260, 17)) * (.9 - .42 * low) * (.86 + .14 * nn)); h += .0006 * nn * (sc > 0)
    elif m > .5:  # обръсната глава с набола коса
        nn = .5 + .5 * noise(b * 900, 5); top_ = st(.752, .79, y + .25 * np.minimum(z - .03, .0) + .006 * noise(b * 60, 18)); r = np.maximum(r, st(-.012, .016, sc + .005 * noise(b * 260, 17)) * (.52 * (1 - top_) + .07) * (.75 + .5 * nn))   # венец отстрани и отзад, голо теме
    # тон: леки петна, по-тъмни стави, нокти
    sh *= 1 + .035 * noise(b * 90, 11) + .025 * noise(b * 260, 12)
    e_ = (flag > .4) & (flag < 1.2)
    if e_.any():
        q = np.c_[(ax[e_] - EYE[0]) * np.where(x[e_] > 0, 1, -1) / EYE[2], (y[e_] - EYE[1]) / EYE[2]]; r[e_], w[e_], sh[e_] = eye(q); red[e_] = 0; h[e_] = 0
    m_ = flag > 1.2   # x: наляво-надясно, y: 0 долна устна, 1 горна
    if m_.any(): t_ = st(.62, .72, y[m_]) * st(.024, .02, ax[m_]); r[m_] = 0; red[m_] = 1; w[m_] = t_ * .9; sh[m_] = np.where(t_ > .5, .5, .16); h[m_] = 0
    return r, red, w, sh, h


_f = {}


def scalp_field(b):
    """Същата линия на косата като в hair.scalp, но за произволни точки."""
    x, y, z = abs(b[:, 0]), b[:, 1], b[:, 2]
    lim = np.interp(y, [.60, .648, .66, .675, .692, .700, .72, .74, .76, .78, .795, .808, .82], [-.2, -.03, .0, .012, .022, .056, .064, .07, .084, .106, .124, .137, .2])
    f = lim - z; ear = (x > .0705) & (y > .672) & (y < .742) & (z > .018) & (z < .066)
    return np.where(ear | (y < .63), -.02, f)


def eye(d):
    """d: (десктоп x, y) от центъра на зеницата в радиуси на ябълката. Връща r, w, shade."""
    q = np.hypot(d[:, 0], d[:, 1]); iris = st(.50, .455, q); pup = st(.2, .15, q)
    ring = g(q - .46, .05); ray = .5 + .5 * noise(np.c_[np.arctan2(d[:, 1], d[:, 0]) * 7, q * 3], 4)
    r = iris * np.clip(.72 + .28 * pup + .2 * ring - .22 * ray * (1 - pup), 0, 1)
    glint = np.exp(-(((d[:, 0] + .13) / .075) ** 2 + ((d[:, 1] - .16) / .075) ** 2))
    r = r * (1 - glint); w = np.maximum((1 - iris), glint)
    sh = (1 - iris * (1 - glint) * (.5 + .4 * pup)) * 1.05 - .3 * st(.12, .55, d[:, 1]) - .14 * st(.55, .95, q)
    return r, w, sh * .9

"""Позите: числата са в метри и градуси за човек 1.70, целите на ръцете се смятат спрямо тялото му."""
import numpy as np
from pose import Posed, V, norm, euler, rot

SEAT = .46
SOLE = .022


def posed(base, v, name, seed=0, mirror=False):
    f = POSES[name]
    p = Posed(base, v)
    k = (v[:13380, 1].max()) / 1.7
    r = np.random.default_rng(seed)
    f(p, k, lambda a, b: r.uniform(a, b))
    return p


def spine(total, yaw=0, roll=0, w=(.26, .24, .2, .17, .13)):
    return [(yaw * x, total * x, roll * x) for x in w]


def sit(p, k, chest, tilt, yaw=0, roll=0, head=(0, 0, 0), eyes=(0, 0), feet=((.12, .4, 6), (.13, .33, -4)), jaw=0, back=-.165, spread=None):
    """chest: наклон на гърдите напред; tilt: наклон на таза; feet: (x, z спрямо таза, въртене) за L и R."""
    ank = p.head('foot.L')[1] if hasattr(p, 'set') else p.h[p.i('foot.L')][1]
    hipw = p.h[p.i('upperleg01.L')][0]
    spec = {'root': {'rot': (yaw * .3, tilt, 0), 'pos': V(0, .6, 0)}, 'spine': spine(chest - tilt, yaw * .7, roll), 'head': head, 'eyes': eyes, 'jaw': jaw}
    legs = [n for n in p.b.order if n.startswith(('upperleg01', 'upperleg02', 'pelvis')) or n == 'root']
    sel = (p.b.W[:13380][:, [p.i(n) for n in legs]].sum(1) > .6).nonzero()[0]
    trunk = (p.b.W[:13380][:, [p.i(n) for n in ('spine05', 'spine04', 'spine03', 'spine02', 'spine01', 'root', 'pelvis.L', 'pelvis.R')]].sum(1) > .5).nonzero()[0]
    for _ in range(4):
        spec['legs'] = {}
        for s, sg, (x, z, yw) in (('L', 1, feet[0]), ('R', -1, feet[1])):
            hz = p.head(f'upperleg01.{s}')[2] if hasattr(p, 'set') else 0
            spec['legs'][s] = {'foot': V(sg * (hipw + (x - .1) * k), ank + SOLE, hz + z * k), 'knee': V(sg * (.12 if spread is None else spread), .5, .85), 'rot': (sg * yw, 0, 0)}
        p.build(spec)
        q = p.skin(p.v[:13380], p.b.W[:13380])
        a = q[sel]; low = a[(a[:, 2] < p.head('upperleg01.L')[2] + .22)][:, 1]
        spec['root']['pos'] = spec['root']['pos'] + V(0, SEAT - .012 - np.quantile(low, .03), 0)
        b = q[trunk]
        spec['root']['pos'][2] += back - b[:, 2].min()
    p.build(spec)
    return spec


def stand(p, k, chest=0, tilt=0, yaw=0, roll=0, head=(0, 0, 0), eyes=(0, 0), shift=.03, feet=((.12, .03, 12), (.11, -.05, -14)), jaw=0, hip=4):
    """shift: тежестта към левия крак."""
    f0 = p.h[p.i('foot.L')]; r = p.h[p.i('root')]
    spec = {'root': {'rot': (yaw * .25, tilt, hip), 'pos': V(shift, r[1] - .018, r[2] - f0[2] - .05)}, 'spine': spine(chest - tilt, yaw * .75, roll - hip * 1.1), 'head': head, 'eyes': eyes, 'jaw': jaw}
    spec['legs'] = {s: {'foot': V(sg * x * k, f0[1] + SOLE, z * k - .05), 'knee': V(sg * .25, 0, 1), 'rot': (yw, 0, 0)}
                    for s, sg, (x, z, yw) in (('L', 1, feet[0]), ('R', -1, feet[1]))}
    for _ in range(4):
        p.build(spec)
        gap = []
        for s in 'LR':
            d = np.linalg.norm(spec['legs'][s]['foot'] - p.head(f'upperleg01.{s}'))
            L = sum(np.linalg.norm(p.h[p.i(b)] - p.h[p.i(a)]) for a, b in ((f'upperleg01.{s}', f'lowerleg01.{s}'), (f'lowerleg01.{s}', f'foot.{s}')))
            gap.append(d - L * .993)
        spec['root']['pos'][1] -= max(gap)
    p.build(spec)
    return spec


class Body:
    """Опорни точки на вече сложения торс."""

    def __init__(self, p, k):
        self.p, self.k = p, k
        self.sh = {s: p.head(f'upperarm01.{s}') for s in 'LR'}
        self.hip = {s: p.head(f'upperleg01.{s}') for s in 'LR'}
        self.knee = {s: p.head(f'lowerleg01.{s}') for s in 'LR'}
        self.C = p.G[p.i('spine02')]
        self.chest = (self.sh['L'] + self.sh['R']) / 2
        self.eye = (p.head('eye.L') + p.head('eye.R')) / 2
        self.H = p.G[p.i('head')]
        # дебелината на бедрото и корема решава къде лягат ръцете
        q = p.skin(p.v[:13380], p.b.W[:13380])
        self.q = q

    def at(self, x, y, z):
        """Спрямо средата между раменете, в осите на гръдния кош."""
        return self.chest + self.C @ (V(x, y, z) * self.k)

    def thigh(self, s, f, x=0):
        c = self.hip[s] + (self.knee[s] - self.hip[s]) * f
        c = c + V(x, 0, 0)
        near = self.q[(abs(self.q[:, 0] - c[0]) < .025) & (abs(self.q[:, 2] - c[2]) < .03) & (self.q[:, 1] < c[1] + .13)]
        top = near[:, 1].max() if len(near) else c[1] + .07
        return V(c[0], top, c[2])


def finish(p, spec, arms):
    spec['arms'] = arms
    p.build(spec)
    p.spec = spec


def s_relaxed(p, k, r):
    spec = sit(p, k, chest=r(-4, 2), tilt=-14, yaw=r(-6, 6), roll=r(-3, 3), head=(r(-14, 14), r(0, 6), r(-5, 5)), eyes=(0, 4),
               feet=((r(.1, .16), r(.4, .5), 8), (r(.1, .17), r(.27, .36), 10)))
    b = Body(p, k)
    L, R = b.thigh('L', .62, -.02), b.thigh('R', .5, .02)
    finish(p, spec, {
        'L': {'hand': L + V(.005, .042, -.03), 'elbow': V(.5, -.5, -.8), 'fingers': V(-.35, -.18, 1), 'palm': V(-.25, -1, -.2), 'curl': 'relaxed'},
        'R': {'hand': R + V(.0, .045, -.03), 'elbow': V(-.5, -.5, -.8), 'fingers': V(.75, -.2, .9), 'palm': V(.25, -1, -.1), 'curl': 'relaxed'}})


def s_lap(p, k, r):
    spec = sit(p, k, chest=r(-2, 4), tilt=-12, yaw=r(-4, 4), roll=r(-2, 2), head=(r(-12, 12), r(-1, 6), r(-6, 6)), eyes=(0, 4),
               feet=((r(.08, .11), r(.32, .4), 3), (r(.08, .11), r(.3, .42), 3)), spread=.05)
    b = Body(p, k)
    y = max(b.thigh('L', .42, -.03)[1], b.thigh('R', .42, .03)[1]) + .05
    z = b.hip['L'][2] + .2 * k
    belly = b.q[(abs(b.q[:, 0]) < .06) & (b.q[:, 1] > y - .02) & (b.q[:, 1] < y + .1), 2].max()
    z = max(z, belly + .035)
    finish(p, spec, {
        'L': {'hand': V(.085, y + .015, z), 'elbow': V(.6, -.3, -.8), 'fingers': V(-1, -.12, .55), 'palm': V(-.2, -1, -.25), 'curl': 'relaxed'},
        'R': {'hand': V(-.075, y - .018, z + .015), 'elbow': V(-.6, -.3, -.8), 'fingers': V(1, -.05, .5), 'palm': V(.1, -.6, -1), 'curl': 'relaxed'}})


def s_forward(p, k, r):
    spec = sit(p, k, chest=r(30, 36), tilt=8, yaw=r(-5, 5), roll=r(-3, 3), head=(r(-10, 10), r(2, 8), r(-4, 4)), eyes=(0, 0), back=-.13,
               feet=((r(.15, .2), r(.33, .4), 12), (r(.15, .2), r(.27, .36), 12)), spread=.3)
    b = Body(p, k)
    kn = (b.knee['L'] + b.knee['R']) / 2
    finish(p, spec, {
        'L': {'hand': kn + V(.05, .075, .045), 'elbow': V(.55, -1, -.1), 'fingers': V(-.75, -.45, .6), 'palm': V(-.6, -.6, -.5), 'curl': 'relaxed'},
        'R': {'hand': kn + V(-.055, .045, .06), 'elbow': V(-.55, -1, -.1), 'fingers': V(.75, -.35, .65), 'palm': V(.55, -.3, -.8), 'curl': 'press'}})


def clap(b, r, gap=.05, hi=0., out=0.):
    m = b.at(r(-.02, .02), -.17 + hi, .31 + out)
    L, R = m + V(.055 + gap / 2, -.05, -.075), m + V(-.055 - gap / 2, -.03, -.085)
    return {'L': {'hand': L, 'elbow': V(.35, -1, -.35), 'fingers': V(-.28, .75, .75), 'palm': V(-1, .1, -.25), 'curl': 'flat', 'shrug': (2, 4)},
            'R': {'hand': R, 'elbow': V(-.35, -1, -.35), 'fingers': V(.42, .55, .85), 'palm': V(1, -.12, -.3), 'curl': 'flat', 'shrug': (2, 4)}}


def s_clap(p, k, r):
    spec = sit(p, k, chest=r(4, 9), tilt=-6, yaw=r(-5, 5), roll=r(-2, 2), head=(r(-10, 10), r(-3, 3), r(-5, 5)), eyes=(0, 3),
               feet=((r(.1, .14), r(.34, .42), 6), (r(.1, .14), r(.3, .4), 6)))
    finish(p, spec, clap(Body(p, k), r, gap=r(.05, .1)))


def cheer(b, r, fist='R'):
    a = {}
    for s, sg in (('L', 1), ('R', -1)):
        f = s == fist
        a[s] = {'hand': b.at(sg * r(.24, .3), r(.34, .4) if f else r(.42, .47), r(.0, .1)), 'elbow': V(sg * .9, -.3, .55),
                'fingers': V(sg * r(-.05, .25), 1, r(-.12, .12)), 'palm': V(sg * -.35, .05, 1), 'curl': 'fist' if f else 'open', 'shrug': (30, 0)}
    return a


def s_cheer(p, k, r):
    spec = sit(p, k, chest=r(2, 7), tilt=-5, yaw=r(-6, 6), roll=r(-4, 4), head=(r(-8, 8), r(-9, -3), r(-6, 6)), eyes=(0, 6), jaw=9,
               feet=((r(.11, .15), r(.3, .4), 8), (r(.11, .15), r(.25, .38), 8)))
    finish(p, spec, cheer(Body(p, k), r))


def phone(p, b, r, s='R', two=True):
    """Телефонът е изправен пред очите; хваща се отдолу, екранът гледа към лицето."""
    sg = 1 if s == 'L' else -1
    o = 'R' if s == 'L' else 'L'
    c = b.eye + b.H @ V(sg * .035, r(.0, .05), .36 * b.k)
    a = {s: {'hand': c + V(sg * .05, -.125, -.05), 'elbow': V(sg * .45, -1, -.1), 'fingers': V(-sg * .22, 1, .3), 'palm': V(-sg * .85, .1, -.35), 'curl': 'phone', 'shrug': (6, 6)}}
    if two:
        a[o] = {'hand': c + V(-sg * .06, -.15, -.055), 'elbow': V(-sg * .45, -1, -.1), 'fingers': V(sg * .35, 1, .28), 'palm': V(sg * .8, .15, -.4), 'curl': 'phone', 'shrug': (4, 6)}
    p.phone = (c, b.H)
    return a


def s_phone(p, k, r):
    spec = sit(p, k, chest=r(-3, 3), tilt=-12, yaw=r(-4, 4), roll=r(-2, 2), head=(r(-6, 6), r(-2, 3), r(-3, 3)), eyes=(0, 0),
               feet=((r(.1, .14), r(.36, .44), 6), (r(.1, .14), r(.3, .4), 6)))
    b = Body(p, k)
    finish(p, spec, phone(p, b, r, two=True))


def t_relaxed(p, k, r):
    spec = stand(p, k, chest=r(-1, 3), yaw=r(-6, 6), roll=r(-1, 1), head=(r(-12, 12), r(0, 5), r(-4, 4)), eyes=(0, 2), shift=.035 * k)
    b = Body(p, k)
    # едната ръка виси, другата хваща китката ѝ отпред
    finish(p, spec, {
        'L': {'hand': b.at(.09, -.5, .17), 'elbow': V(.7, -.1, -.7), 'fingers': V(-.55, -1, .15), 'palm': V(-.5, .1, -1), 'curl': 'relaxed'},
        'R': {'hand': b.at(-.075, -.475, .195), 'elbow': V(-.7, -.1, -.7), 'fingers': V(.95, -.55, .1), 'palm': V(.1, .1, -1), 'curl': 'grip'}})


def t_hang(p, k, r):
    spec = stand(p, k, chest=r(-1, 2), yaw=r(-6, 6), head=(r(-12, 12), r(0, 5), r(-4, 4)), eyes=(0, 2), shift=-.03 * k, hip=-4)
    b = Body(p, k)
    finish(p, spec, {
        'L': {'hand': b.at(.25, -.545, .06), 'elbow': V(.4, .1, -1), 'fingers': V(-.05, -1, .22), 'palm': V(-1, 0, -.25), 'curl': 'relaxed'},
        'R': {'hand': b.at(-.255, -.535, .09), 'elbow': V(-.4, .1, -1), 'fingers': V(.05, -1, .3), 'palm': V(1, 0, -.3), 'curl': 'relaxed'}})


def t_clap(p, k, r):
    spec = stand(p, k, chest=r(1, 5), yaw=r(-5, 5), head=(r(-8, 8), r(-3, 3), r(-5, 5)), eyes=(0, 3), shift=.02 * k)
    finish(p, spec, clap(Body(p, k), r, gap=r(.06, .12), hi=.04))


def t_cheer(p, k, r):
    spec = stand(p, k, chest=r(-3, 1), yaw=r(-6, 6), head=(r(-8, 8), r(-10, -3), r(-6, 6)), eyes=(0, 6), jaw=9, shift=.0)
    finish(p, spec, cheer(Body(p, k), r, 'L'))


def t_phone(p, k, r):
    spec = stand(p, k, chest=r(-2, 1), yaw=r(-5, 5), head=(r(-5, 5), r(-3, 2), r(-3, 3)), shift=.025 * k)
    b = Body(p, k)
    a = phone(p, b, r, two=False)
    a['L'] = {'hand': b.at(.245, -.53, .07), 'elbow': V(.4, .1, -1), 'fingers': V(-.05, -1, .25), 'palm': V(-1, 0, -.25), 'curl': 'relaxed'}
    finish(p, spec, a)


def p_singer(p, k, r):
    spec = stand(p, k, chest=8, tilt=2, yaw=8, roll=4, head=(4, -4, 6), eyes=(0, 5), jaw=11, shift=.05 * k, feet=((.17, .1, 18), (.16, -.09, -26)))
    b = Body(p, k)
    mouth = b.eye + b.H @ V(0, -.07, .035)
    m = mouth + b.H @ V(-.012, -.018, .028)          # главата на микрофона
    ax = norm(b.H @ V(-.22, -.62, .72))              # оста на дръжката, от устата надолу
    p.mic = (m, ax)
    finish(p, spec, {
        'R': {'hand': m + ax * .135 + V(-.045, -.045, -.05), 'elbow': V(-.75, -.75, .15), 'fingers': V(.8, .5, .35), 'palm': V(.55, -.35, -.75), 'curl': 'grip', 'shrug': (5, 8)},
        'L': {'hand': b.at(.4, -.2, .34), 'elbow': V(.6, -.8, -.3), 'fingers': V(.45, .25, .85), 'palm': V(-.3, .85, .2), 'curl': 'open', 'shrug': (4, 4)}})


def p_guitar(p, k, r):
    spec = stand(p, k, chest=9, tilt=2, yaw=-8, roll=-3, head=(12, 16, 5), eyes=(0, 10), shift=-.03 * k, hip=-3, feet=((.18, .1, 16), (.15, -.08, -22)))
    b = Body(p, k)
    c = b.at(-.04, -.4, .2); ax = norm(V(.93, .36, .12)); p.guitar = (c, ax, b.C)
    neck = c + ax * .47 * k
    finish(p, spec, {
        'L': {'hand': neck + V(.015, -.055, -.02), 'elbow': V(.6, -1, .1), 'fingers': V(-.15, .75, .65), 'palm': V(-.55, .45, -.75), 'curl': 'press', 'shrug': (2, 4)},
        'R': {'hand': c + V(-.1, .085, .055), 'elbow': V(-.9, -.25, -.4), 'fingers': V(.8, -.55, .1), 'palm': V(.05, -.15, -1), 'curl': 'relaxed', 'shrug': (2, 2)}})


def p_keys(p, k, r):
    spec = stand(p, k, chest=14, tilt=4, yaw=5, head=(-14, 14, -5), eyes=(0, 8), shift=.02 * k)
    b = Body(p, k)
    y = .98; p.keys = y
    finish(p, spec, {
        'L': {'hand': V(.2, y + .075, .36), 'elbow': V(.7, -.7, -.4), 'fingers': V(-.12, -.18, 1), 'palm': V(0, -1, -.1), 'curl': 'keys'},
        'R': {'hand': V(-.24, y + .07, .37), 'elbow': V(-.7, -.7, -.4), 'fingers': V(.1, -.16, 1), 'palm': V(0, -1, -.1), 'curl': 'keys'}})


def p_drums(p, k, r):
    spec = sit(p, k, chest=10, tilt=0, yaw=-6, roll=3, head=(10, 2, 4), eyes=(0, 4), back=-.14, spread=.5,
               feet=((.27, .4, 20), (.24, .47, 16)))
    b = Body(p, k)
    p.sticks = {}
    finish(p, spec, {
        'L': {'hand': b.at(.2, -.24, .36), 'elbow': V(.8, -.8, -.2), 'fingers': V(-.3, -.12, .95), 'palm': V(-.55, -.8, 0), 'curl': 'grip'},
        'R': {'hand': b.at(-.27, -.04, .36), 'elbow': V(-.9, -.6, -.1), 'fingers': V(.12, .3, .95), 'palm': V(.45, -.75, .3), 'curl': 'grip', 'shrug': (6, 2)}})


POSES = {
    's-relaxed': s_relaxed, 's-lap': s_lap, 's-forward': s_forward, 's-clap': s_clap, 's-cheer': s_cheer, 's-phone': s_phone,
    't-relaxed': t_relaxed, 't-hang': t_hang, 't-clap': t_clap, 't-cheer': t_cheer, 't-phone': t_phone,
    'p-singer': p_singer, 'p-guitar': p_guitar, 'p-keys': p_keys, 'p-drums': p_drums,
}


def p_bass(p, k, r):
    p_guitar(p, k, r)


POSES['p-bass'] = p_bass

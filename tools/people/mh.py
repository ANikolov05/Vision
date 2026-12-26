"""Чете базовата мрежа, морф целите, ставите и теглата на MakeHuman (данните са CC0). Само numpy."""
import json, os
from functools import lru_cache
import numpy as np

DATA = os.environ.get('MH_DATA', '')


class Base:
    """Базовата мрежа в метри, y нагоре, лице към +z (дециметри в оригинала)."""

    def __init__(self):
        v, vt, self.faces, self.groups = [], [], [], {}
        g = None
        with open(f'{DATA}/3dobjs/base.obj') as f:
            for line in f:
                k, *r = line.split() or ['']
                if k == 'v': v.append([float(x) for x in r])
                elif k == 'vt': vt.append([float(x) for x in r[:2]])
                elif k == 'g': g = r[0]
                elif k == 'f':
                    c = [[int(x or 0) - 1 for x in p.split('/')[:2]] for p in r]
                    self.groups.setdefault(g, []).append(len(self.faces))
                    self.faces.append(c)
        self.v = np.array(v) * .1
        self.vt = np.array(vt)
        rig = json.load(open(f'{DATA}/rigs/default.mhskel'))
        self.bones, self.joints = rig['bones'], rig['joints']
        self.planes = rig['planes']
        w = json.load(open(f'{DATA}/rigs/default_weights.mhw'))['weights']
        self.order = []
        todo = list(self.bones)
        while todo:
            for b in list(todo):
                p = self.bones[b]['parent']
                if p is None or p in self.order:
                    self.order.append(b); todo.remove(b)
        self.idx = {b: i for i, b in enumerate(self.order)}
        self.parent = [self.idx.get(self.bones[b]['parent'], -1) for b in self.order]
        W = np.zeros((len(self.v), len(self.order)), np.float32)
        for b, l in w.items():
            a = np.array(l)
            W[a[:, 0].astype(int), self.idx[b]] += a[:, 1]
        s = W.sum(1, keepdims=True)
        W[s[:, 0] == 0, self.idx['root']] = 1
        self.W = W / np.maximum(W.sum(1, keepdims=True), 1e-9)

    def verts(self, group):
        return np.unique([c[0] for f in self.groups[group] for c in self.faces[f]])

    def heads(self, v):
        """Начала и краища на костите за дадена форма."""
        j = {k: v[i].mean(0) for k, i in self.joints.items()}
        h = np.array([j[self.bones[b]['head']] for b in self.order])
        t = np.array([j[self.bones[b]['tail']] for b in self.order])
        return h, t


@lru_cache(None)
def target(path):
    p = f'{DATA}/targets/{path}.target'
    a = np.array([[float(x) for x in l.split()] for l in open(p) if l.strip() and l[0] != '#']).reshape(-1, 4)
    return a[:, 0].astype(int), a[:, 1:] * .1


def _lerp3(x, names):
    """x в 0..1 към тегла на min/average/max."""
    return {names[0]: max(0, 1 - 2 * x), names[1]: 1 - abs(2 * x - 1), names[2]: max(0, 2 * x - 1)}


def shape(base, sex, age, muscle, weight, height, race, extra=None, prop=.5, bust=.5, firm=.5):
    """age: 0.5 = 25 г., 1 = 90 г.; останалите 0..1 със средно 0.5; race: {african, asian, caucasian}; extra: {цел: тегло}."""
    d = np.zeros_like(base.v)

    def add(path, w):
        if abs(w) < 1e-4: return
        try: i, o = target(path)
        except FileNotFoundError: return
        d[i] += o * w

    old = max(0, (age - .5) * 2)
    ages = {'young': 1 - old, 'old': old}
    sexes = {'female': 1 - sex, 'male': sex}
    M = _lerp3(muscle, ('minmuscle', 'averagemuscle', 'maxmuscle'))
    W = _lerp3(weight, ('minweight', 'averageweight', 'maxweight'))
    H = _lerp3(height, ('minheight', '', 'maxheight'))
    P = _lerp3(prop, ('uncommonproportions', '', 'idealproportions'))
    B = _lerp3(bust, ('mincup', 'averagecup', 'maxcup'))
    F = _lerp3(firm, ('minfirmness', 'averagefirmness', 'maxfirmness'))
    for s, ws in sexes.items():
        for a, wa in ages.items():
            for r, wr in race.items(): add(f'macrodetails/{r}-{s}-{a}', ws * wa * wr)
            for m, wm in M.items():
                for w, ww in W.items():
                    k = ws * wa * wm * ww
                    add(f'macrodetails/universal-{s}-{a}-{m}-{w}', k)
                    for h, wh in H.items():
                        if h: add(f'macrodetails/height/{s}-{a}-{m}-{w}-{h}', k * wh)
                    for p, wp in P.items():
                        if p: add(f'macrodetails/proportions/{s}-{a}-{m}-{w}-{p}', k * wp)
                    if s == 'female':
                        for c, wc in B.items():
                            for f, wf in F.items(): add(f'breast/female-{a}-{m}-{w}-{c}-{f}', k * wc * wf)
    for p, w in (extra or {}).items():
        names = [p.replace('*', s) for s in 'lr'] if '*' in p else [p]
        for n in names:
            if not os.path.exists(f'{DATA}/targets/{n}.target'): raise FileNotFoundError(n)
            add(n, w)
    v = base.v + d
    g = v[base.verts('joint-ground')].mean(0)
    v[:, 1] -= g[1]
    return v

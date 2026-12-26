"""Тялото на един човек: форма в покой, поза, изгладени стави, седнало бедро."""
import numpy as np
import mh, poses, cloth
from cast import CAST

NB = 13380
_base = None


def base():
    global _base
    if _base is None: _base = mh.Base()
    return _base


def quads(group):
    b = base()
    return np.array([[c[0] for c in b.faces[f]] + [-1] * (4 - len(b.faces[f])) for f in b.groups[group]])


def share(names, W):
    b = base(); return W[:, [k for k, n in enumerate(b.order) if n.startswith(names)]].sum(1)


class Person:
    def __init__(self, name):
        b = base(); self.name = name
        self.v = mh.shape(b, **{k: v for k, v in CAST[name].items() if k not in ('wear', 'hair', 'look')})
        self.q = quads('body'); self.t = cloth.tris(self.q)
        self.ring = cloth.Ring(NB, cloth.edges(self.t))
        W = b.W[:NB]
        m = 1 - np.clip(share(('head', 'jaw', 'oris', 'oculi', 'orbic', 'levator', 'tongue', 'special', 'temporal', 'risor', 'eye', 'finger', 'metacarp', 'wrist', 'foot', 'toe', 'neck03', 'lowerarm02', 'breast'), W) * 1.6, 0, 1)
        self.mask = self.ring.smooth(m, .5, 6)
        self.h, _ = b.heads(self.v)

    def j(self, n): return self.h[base().idx[n]]

    def pose(self, name, seed=0):
        p = poses.posed(base(), self.v, name, seed)
        x = p.skin(self.v, base().W)
        q = cloth.mush(self.v[:NB], x[:NB], self.ring, self.t, 14, self.mask)
        if name.startswith(('s-', 'p-drums')):
            low = (q[:, 1] < .5) & (q[:, 1] > .38) & (q[:, 2] < .24) & (self.mask > .5)
            hip = share(('upperleg', 'pelvis', 'root'), base().W[:NB]) > .5
            k = low & hip
            y = q[k, 1]; q[k, 1] = np.where(y < .47, .462 + (y - .43).clip(0) * .2, y)
            q[:, 2] = np.where((q[:, 2] < -.18) & (q[:, 1] < .95), -.18 + (q[:, 2] + .18) * .3, q[:, 2])
        p.body = q; p.all = x; p.all[:NB] = q
        return p

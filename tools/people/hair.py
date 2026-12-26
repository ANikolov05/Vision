"""Коса: кичури, тръгнали от скалпа и паднали върху главата, слети в един обем (воксели), с бразди за запичане."""
import bpy
import numpy as np
import cloth, extras
from body import base, quads, NB
from pose import norm, V, rot

n2 = lambda a: a / np.maximum(np.linalg.norm(a, axis=-1, keepdims=True), 1e-9)


def scalp(recede=0.):
    """> 0 вътре в косата; върху формата в покой на базовата мрежа, еднаква топология за всички."""
    v = base().v[:NB]; y, z, x = v[:, 1], v[:, 2], abs(v[:, 0])
    lim = np.interp(y, [.60, .648, .66, .675, .692, .700, .72, .74, .76, .78, .795, .808, .82], [-.2, -.03, .0, .012, .022, .056, .064, .07, .084, .106, .124, .137, .2])
    lim = lim - recede * np.clip((y - .75) / .03, 0, 1) * (.012 + .035 * np.exp(-((x - .045) / .018) ** 2))
    f = lim - z
    ear = (x > .0705) & (y > .672) & (y < .742) & (z > .018) & (z < .066)
    f = np.where(ear, -.02, f)
    return np.where(y < .63, -1, f)


class Style:
    """Настройки на прическа; len(m, r) връща дължина, flow(p, t) предпочитана посока."""
    n = 340; r = .0075; tip = .45; voxel = .0036; stiff = .35; grav = .35; curl = 0.; freq = 60; lift = .008; layers = .012; recede = 0.; noise = .25; hug = 1.; nape = 0.; ear = 25; smooth = 9; faces = 620; pad = .0055; close = .006; even = 10; fall = 0.; axis = None


def strands(P, st, seed):
    """P: човек; корените са общи за главата, посоките се въртят по стила."""
    rng = np.random.default_rng(seed)
    v = P.v[:NB]; t = P.t; f = np.minimum(scalp(st.recede), base().v[:NB, 1] - st.nape)
    ok = (f[t] > .0).all(1)
    T = t[ok]; a = np.linalg.norm(np.cross(v[T[:, 1]] - v[T[:, 0]], v[T[:, 2]] - v[T[:, 0]]), axis=1)
    # равномерни корени: много проби и прореждане по разстояние
    k = rng.choice(len(T), 6000, p=a / a.sum()); u = rng.random((6000, 2)); m = u.sum(1) > 1; u[m] = 1 - u[m]
    pts = v[T[k, 0]] + (v[T[k, 1]] - v[T[k, 0]]) * u[:, :1] + (v[T[k, 2]] - v[T[k, 0]]) * u[:, 1:]
    nor = cloth.normals(v, t)[T[k, 0]]; fr = f[T[k, 0]]
    d = np.sqrt(a.sum() / 2 / st.n) * .82; keep = []
    for i in range(len(pts)):
        if all(((pts[i] - pts[j]) ** 2).sum() > d * d for j in keep): keep.append(i)
    root, nor, fr = pts[keep], nor[keep], fr[keep]
    c = (P.j('head') + P.v[:NB][np.argmax(v[:, 1])]) / 2; c[0] = 0
    s = (v[:, 1].max() - P.j('head')[1]) / .2
    e = base().v[:NB]; ear = ((abs(e[:, 0]) > .066) & (e[:, 1] > .665) & (e[:, 1] < .75) & (e[:, 2] > .0) & (e[:, 2] < .08)).astype(float)
    tree = cloth.bvh(P.ring.smooth(v, .6, st.ear, P.ring.smooth(ear, .5, 2)), t)
    lines, radii = [], []
    N = st.__dict__.get('seg', getattr(st, 'seg', 12))
    for i, (r, n) in enumerate(zip(root, nor)):
        q = (r - c) / s
        L = st.len(q, rng) * s * (1 + rng.normal(0, .1))
        h = L / N; p = r - n * .004; line = [p.copy()]
        lay = st.lift + st.layers * rng.random()
        w = norm(rng.normal(0, 1, 3)); ph = rng.random() * 6.28; dirn = norm(n * st.stiff + st.flow(q, 0, rng) + w * st.noise * .5)
        for k in range(N):
            x = (k + 1) / N; pp = (p - c) / s
            pref = norm(st.flow(pp, x, rng) + V(0, -st.grav * x, 0) + w * st.noise * .3)
            dirn = norm(dirn * .55 + pref * .45)
            if st.curl:
                e1 = norm(np.cross(dirn, w)); e2 = np.cross(dirn, e1); an = ph + k * h * st.freq
                step = dirn + (e1 * np.cos(an) + e2 * np.sin(an)) * st.curl
            else: step = dirn
            p = p + step * h
            loc, no, _, dd = tree.find_nearest(p.tolist(), .06)
            if loc is not None:
                no = np.array(no); sg = (p - np.array(loc)) @ no; want = min(lay, .002 + lay * (k + 1) / 3)
                if sg < want: p = p + no * (want - sg)
                elif x < .9 or st.hug >= 1: p = p - no * min(sg - want, .02) * .6 * st.hug
            if st.fall and x > .45 and line[-1][1] - p[1] < st.fall * h: break   # кичур, легнал върху рамото, стърчи като шип
            line.append(p.copy())
        lines.append(np.array(line)); tt = np.linspace(0, 1, len(line))
        radii.append(st.r * s * rng.uniform(.8, 1.2) * (1 - (1 - st.tip) * tt ** 1.5) * np.minimum(1, .75 + tt * 2))
    return lines, radii, c, s


def volume(parts, voxel, smooth=1, close=0.):
    """Слива тръби и топки в една повърхност; close: запълва процепите между кичурите (раздуване и връщане)."""
    v, q = remesh(*extras.join(parts), voxel)
    ring = lambda: cloth.Ring(len(v), cloth.edges(cloth.tris(q)))
    if close:
        v = ring().smooth(v, .5, 3); v = v + cloth.normals(v, cloth.tris(q)) * close; v, q = remesh(v, cloth.tris(q), voxel); r = ring()
        v = r.smooth(v, .5, 3); n = r.smooth(cloth.normals(v, cloth.tris(q)), .5, 6); v = v - n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9) * close
    return ring().smooth(v, .5, smooth) if smooth else v, q


def remesh(v, t, voxel):
    me = bpy.data.meshes.new('hv'); me.from_pydata(v.tolist(), [], t.tolist()); me.update()
    o = bpy.data.objects.new('hv', me); bpy.context.scene.collection.objects.link(o)
    bpy.context.view_layer.objects.active = o; o.select_set(True)
    me.remesh_voxel_size = voxel; me.use_remesh_fix_poles = False
    bpy.ops.object.voxel_remesh()
    me = o.data; n = len(me.vertices)
    v = np.empty(n * 3); me.vertices.foreach_get('co', v); v = v.reshape(-1, 3)
    q = np.empty(len(me.loops), int); me.loops.foreach_get('vertex_index', q); q = q.reshape(-1, 4)
    bpy.data.objects.remove(o); bpy.data.meshes.remove(me)
    return v, q


def thin(v, t, faces):
    """Прорежда гъстата воксели мрежа до faces триъгълника."""
    if len(t) <= faces: return v, t
    me = bpy.data.meshes.new('d'); me.from_pydata(v.tolist(), [], t.tolist()); me.update()
    o = bpy.data.objects.new('d', me); bpy.context.scene.collection.objects.link(o)
    m = o.modifiers.new('d', 'DECIMATE'); m.ratio = faces / len(t); m.use_collapse_triangulate = True
    e = o.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    v = np.array([x.co[:] for x in e.vertices]); t = np.array([p.vertices[:] for p in e.polygons])
    bpy.data.objects.remove(o); bpy.data.meshes.remove(me)
    return v, t


def outer(P, v, q, deep=-.003):
    """Маха стената откъм черепа."""
    e = base().v[:NB]; ear = ((abs(e[:, 0]) > .066) & (e[:, 1] > .665) & (e[:, 1] < .75) & (e[:, 2] > .0) & (e[:, 2] < .08)).astype(float)
    tree = cloth.bvh(P.ring.smooth(P.v[:NB], .6, 40, P.ring.smooth(ear, .5, 2)), P.t); ins = np.zeros(len(v), bool)
    real = cloth.bvh(P.v[:NB], P.t); neck = P.j('head')[1] - .05   # по гърба косата лежи свободно и не се реже
    for i, p in enumerate(v.tolist()):
        loc, no, _, d = tree.find_nearest(p, .05)
        if loc is not None: ins[i] = (np.array(p) - np.array(loc)) @ np.array(no) < (deep if p[1] > neck else -.02)
        loc, no, f, d = real.find_nearest(p, .02)   # в ушната мида коса няма
        if loc is not None and ear[P.t[f]].min() > 0 and (np.array(p) - np.array(loc)) @ np.array(no) < .005: ins[i] = True
    q = q[~ins[q].all(1)]
    # само голямото парче
    lab = np.arange(len(v)); e = cloth.edges(cloth.tris(q))
    while True:
        m = np.minimum(lab[e[:, 0]], lab[e[:, 1]]); o = lab.copy()
        np.minimum.at(lab, e[:, 0], m); np.minimum.at(lab, e[:, 1], m); lab = lab[lab]
        if (lab == o).all(): break
    cnt = np.bincount(lab[q[:, 0]], minlength=len(v)); q = q[cnt[lab[q[:, 0]]] > max(60, .02 * len(q))]
    u, q = cloth.compact(q, len(v))
    return v[u], q


def sinus(v, c, axis=None):
    """Синусоидална развивка около полюса, от който тръгва косата (темето или мястото на връзване); под екватора - цилиндър.
    Връща ъгъл, дължина по косъма и мащаб на ъгъла. Шевът е отпред, а при вързана коса - на тила."""
    d = v - c; R = .095
    if axis is not None: a = norm(np.array(axis, float)); d = np.stack([d[:, 0], d[:, 1:] @ a[1:], d[:, 1] * a[2] - d[:, 2] * a[1]], 1); d[:, 2] *= -1
    r = np.hypot(d[:, 0], d[:, 2])
    ph = np.arctan2(d[:, 0], -d[:, 2]); el = np.where(d[:, 1] > 0, np.arctan2(d[:, 1], r), d[:, 1] / R)
    k = np.cos(np.clip(el, 0, 1.57)) * .92 + .08
    return ph, el * R, k * R


def cap(P, st, s):
    """Плътна подложка върху скалпа: между кичурите не остават дупки."""
    v = P.v[:NB]; f = np.minimum(scalp(st.recede), base().v[:NB, 1] - st.nape); t = P.t[(f[P.t] > .001).all(1)]
    n = cloth.normals(P.ring.smooth(v, .6, 10), P.t); u, q = cloth.compact(t, NB); m = len(u)
    o = v[u] + n[u] * (np.clip(f[u] / .02, 0, 1) * (st.pad + .002) - .002)[:, None] * s; i = v[u] - n[u] * .009
    e = {}
    for a, b, c in q.tolist():
        for x, y in ((a, b), (b, c), (c, a)): e[(x, y)] = 1
    rim = np.array([k for k in e if (k[1], k[0]) not in e])
    return np.concatenate([o, i]), np.concatenate([q, q[:, ::-1] + m, np.c_[rim[:, 1], rim[:, 0], rim[:, 0] + m], np.c_[rim[:, 1], rim[:, 0] + m, rim[:, 1] + m]])


class Hair:
    """Готова коса в покой: v, лица, тегла и развивка по ъгли."""

    def __init__(self, P, st, seed=1):
        self.lines, self.radii, c, s = strands(P, st, seed)
        st.tailpath = None; st.own = []
        parts = [extras.tube(l, r, 6) for l, r in zip(self.lines, self.radii)] + st.more(P, c, s) + [cap(P, st, s)]
        for l in st.own: self.lines.append(l); self.radii.append(np.full(len(l), .008 * s))
        v, q = volume(parts, st.voxel * s, st.smooth, st.close * s)
        v, q = outer(P, v, q); self.dense = v, cloth.tris(q)
        v = cloth.Ring(len(v), cloth.edges(cloth.tris(q))).smooth(v, .5, st.even)
        v, q = thin(v, cloth.tris(q), st.faces)
        self.v, self.q, self.c, self.s = v, q, c, s
        self.st = st; self.develop()
        b = base(); W = np.zeros((len(v), len(b.order)))
        a = np.clip((P.j('head')[1] + .01 - v[:, 1]) / .17, 0, 1); a = a * a * (3 - 2 * a)
        i, j, k3 = (b.idx[x] for x in ('head', 'neck01', 'spine01'))
        W[:, i] = 1 - a; W[:, j] = 2 * a * (1 - a); W[:, k3] = a * a; W /= W.sum(1, keepdims=True)
        self.W = W

    def trim(self, f):
        """Маха косата с f > 0 по гладка линия (под шапка)."""
        self.v, q, _ = cloth.cut(self.v, self.tri, f); self.q = q; self.develop()

    def develop(self):
        st, v, q, c = self.st, self.v, self.q, self.c
        t = cloth.tris(q); ph, y, k = sinus(v, c, st.axis); self.chart = np.zeros(len(t), int)
        if st.tailpath is not None:   # опашката е отделно парче, навито около средната си линия
            L = st.tailpath; dd = ((v[:, None] - L[None]) ** 2).sum(2); i = dd.argmin(1); far_ = i[t].min(1) > 1; self.chart = far_ * 1
            o = v - L[i]; pt = np.arctan2(o[:, 0], -o[:, 2]); yt = -i * np.linalg.norm(L[1] - L[0]); kt = np.full(len(v), .02)
        def corner(ph, y, k):
            p = ph[t]; w = np.ptp(p, axis=1) > np.pi; p = np.where(w[:, None] & (p < 0), p + 2 * np.pi, p); return np.stack([p * k[t], y[t]], 2), np.stack([p / (2 * np.pi) + .5, np.clip(.16 - y[t], .006, .64)], 2)
        self.tri = t; self.uv, self.hc = corner(ph, y, k)
        if self.chart.any(): u, h = corner(pt, yt.astype(float), kt); m = self.chart == 1; self.uv[m], self.hc[m] = u[m], h[m]
        # ъгъл 0..1 около полюса (целият кръг е един период) и метри по косъма
        self.hc[..., 0] = np.where((self.hc[..., 0].max(1) > 1 + 1e-6)[:, None], self.hc[..., 0] - np.floor(self.hc[..., 0].min(1))[:, None], self.hc[..., 0])
        if st.curl > .5: self.hc[:] = 0      # къдриците нямат посока


def up(q): return q / max(np.linalg.norm(q), 1e-6)


class Base(Style):
    def more(self, P, c, s): return []


class Crop(Base):
    """Къса мъжка."""
    n = 620; r = .0095; grav = .1; stiff = .35; noise = .4; lift = .005; layers = .007; seg = 6; voxel = .003; tip = .5; smooth = 14; nape = .672
    def len(self, q, r): t = np.clip((q[1] + .0) / .07, 0, 1); return .013 + .026 * t
    def flow(self, q, t, r): return V(q[0] * 3, .15 if q[1] > .05 else -.8, .75 if q[1] > .02 else -.5)


class SidePart(Base):
    """Сресана настрани, прошарена."""
    n = 460; r = .0085; grav = .12; stiff = .15; noise = .14; lift = .004; layers = .008; recede = .8; seg = 8; voxel = .0032; smooth = 14; nape = .668
    def len(self, q, r): t = np.clip((q[1] + .01) / .06, 0, 1); return .024 + .05 * t
    def flow(self, q, t, r):
        if q[1] < .045: return V(q[0] * 1.5, -.75, -.7)
        return V(-1.1 if q[0] < .038 else .9, .0, -.35)


class Pixie(Base):
    n = 420; r = .0105; grav = .25; stiff = .35; noise = .26; lift = .008; layers = .014; seg = 8; voxel = .0036; smooth = 12
    def len(self, q, r): return .045 + .03 * np.clip(q[1] / .07, 0, 1)
    def flow(self, q, t, r):
        if q[2] > .05 and q[1] > .03: return V(.8 + q[0] * 4, -.2, .35)
        return V(q[0] * 5, -.6, -.55 if q[2] < .04 else .1)


class Long(Base):
    n = 330; r = .0135; grav = 1.1; stiff = .15; noise = .1; lift = .008; layers = .016; seg = 26; tip = .45; curl = .22; freq = 30; voxel = .0045; hug = .3; smooth = 14; faces = 900; fall = .5; close = .009
    def len(self, q, r): return .34 + .12 * r.random() - .5 * max(0, q[2] - .02)
    def flow(self, q, t, r):
        s = np.sign(q[0] - .018) or 1
        front = np.clip((q[2] + .035) / .06, 0, 1)
        out = np.clip(1.25 - t * 6, 0, 1) * (.25 + .75 * front)
        side = np.clip(abs(q[0]) / .05, 0, 1)
        back = -.6 if t < .3 else -.02
        return V(s * (.95 * out + .05 * side) - q[0] * .5 * (t > .35), -.45 - .8 * (1 - out), back * (1 if q[2] < .085 else .9))


class Bob(Base):
    n = 330; r = .0125; grav = 1.; stiff = .15; noise = .09; lift = .008; layers = .015; seg = 16; tip = .7; voxel = .004; hug = .5; smooth = 14
    def len(self, q, r): return .19 + .012 * r.random() + .45 * np.clip(q[1], 0, .1) - 1.9 * np.clip(-q[1], 0, .05)
    def flow(self, q, t, r):
        s = np.sign(q[0] + .02) or 1; front = np.clip((q[2] + .035) / .06, 0, 1)
        out = np.clip(1.2 - t * 3.2, 0, 1) * (.25 + .75 * front)
        inn = np.clip((t - .6) * 2.5, 0, 1)
        d = V(s * .95 * out, -.35 - .8 * (1 - out), -.5 if q[2] < .07 else -.55)
        return d - V(q[0], 0, q[2]) * 9 * inn


class Tied(Base):
    """Опъната назад към точка: опашка или кок."""
    n = 380; r = .0082; grav = 0.; stiff = .02; noise = .05; lift = .004; layers = .004; seg = 14; voxel = .0034; tip = .8; smooth = 5
    at = V(0, .035, -.11); axis = at
    def len(self, q, r): return np.linalg.norm(self.at - q) * 1.12
    def flow(self, q, t, r): return up(self.at - q)
    tail = 'pony'
    def more(self, P, c, s):
        rng = np.random.default_rng(5); o = c + self.at * s; out = []
        if self.tail == 'pony':
            for i in range(34):
                a = rng.random() * 6.28; R = .017 * np.sqrt(rng.random()); d0 = V(np.cos(a) * R, np.sin(a) * R, 0); p = o + d0 * .6 * s; L = .29 + .05 * rng.random()
                pts = [p]; d = norm(V(d0[0] * 9, .25 + d0[1] * 9, -1)); w = rng.normal(0, .06, 3)
                for k in range(16):
                    x = k / 16; d = norm(d * .74 + V(d0[0] * 5 * (1 - 1.6 * x), -1, -.13 + .3 * x) * .26 + w * .3); pts.append(pts[-1] + d * L * s / 16)
                out.append(extras.tube(pts, .0088 * s * np.linspace(1, .45, 17), 6)); self.own.append(np.array(pts))
            self.tailpath = np.mean(self.own, 0)
            out.append(extras.disc(o + V(0, .004, -.004), (0, .25, -1), .017 * s, .014 * s, 12))
        else:
            for i in range(26):   # навити кичури върху топка
                ax = norm(rng.normal(0, 1, 3) + V(0, .3, -1.2)); e1 = norm(np.cross(ax, V(1, .2, 0))); e2 = np.cross(ax, e1); h = rng.uniform(-.85, .85); R = .036
                a = np.linspace(0, 4.4, 14) + rng.random() * 6.28; rr = R * np.sqrt(1 - h * h)
                cc = o + V(0, .012, -.022) * s
                pts = [cc + (ax * h * R + (e1 * np.cos(x) + e2 * np.sin(x)) * rr) * s for x in a]; self.own.append(np.array(pts)); out.append(extras.tube(pts, .0078 * s, 6))
            out.append(extras.disc(o + V(0, .012, -.022) * s, (0, 0, 1), .022 * s, .04 * s, 12))
        return out


class Bun(Tied):
    at = V(0, .055, -.092); axis = at; tail = 'bun'


class Afro(Base):
    n = 520; r = .016; grav = .0; stiff = 1.; noise = .3; curl = .7; freq = 260; lift = .01; layers = .03; seg = 14; tip = 1.; voxel = .0045; hug = 0.; smooth = 10; faces = 820; close = .014; even = 40
    def len(self, q, r): return .07 + .022 * r.random() - .03 * np.clip((q[2] - .05) / .03, 0, 1) - .045 * np.clip(-q[1] / .05, 0, 1)
    def flow(self, q, t, r): return up(q * V(1, 1.05, 1) + V(0, .012, -.01)) * 1.4


class Messy(Base):
    """Средна дължина с бретон."""
    n = 400; r = .0108; grav = .55; stiff = .3; noise = .3; lift = .007; layers = .016; seg = 10; tip = .35; voxel = .0038; hug = .7; smooth = 12
    def len(self, q, r): return .072 + .035 * r.random() - .8 * np.clip(.01 - q[1], 0, .05)
    def flow(self, q, t, r):
        if q[2] > .02 and q[1] > .02: return V(-.45 + q[0] * 5, -.1, .85)
        return V(q[0] * 5, -.55, -.5)


class Shaggy(Base):
    """До врата, под шапка."""
    n = 340; r = .0105; grav = .9; stiff = .1; noise = .2; lift = .005; layers = .01; seg = 12; tip = .4; voxel = .0038; recede = .3; hug = .8; smooth = 12
    def len(self, q, r): return .1 + .03 * r.random() + .05 * np.clip(q[1] / .07, 0, 1) - 1.4 * np.clip(.01 - q[1], 0, .05)
    def flow(self, q, t, r):
        if q[1] > .03: return V(q[0] * 8, -.2, -.5)
        return V(q[0] * 3, -.8, -.45 + .5 * (t > .6))


STYLES = dict(crop=Crop, part=SidePart, pixie=Pixie, long=Long, bob=Bob, pony=Tied, bun=Bun, afro=Afro, messy=Messy, shaggy=Shaggy)

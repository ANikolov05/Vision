"""Поза: права и обратна кинематика върху ригa, после смесване с двойни кватерниони (пази обема в ставите)."""
import numpy as np

norm = lambda a: a / max(np.linalg.norm(a), 1e-9)
V = lambda *a: np.array(a, float)


def rot(axis, deg):
    a, x = np.radians(deg), norm(np.asarray(axis, float))
    K = np.array([[0, -x[2], x[1]], [x[2], 0, -x[0]], [-x[1], x[0], 0]])
    return np.eye(3) + np.sin(a) * K + (1 - np.cos(a)) * K @ K


def euler(yaw=0, pitch=0, roll=0):
    """yaw наляво (+y), pitch напред (+x), roll към дясното рамо (+z)."""
    return rot((0, 1, 0), yaw) @ rot((1, 0, 0), pitch) @ rot((0, 0, 1), roll)


def frame(d, n):
    d = norm(d); n = norm(n - d * (n @ d))
    return np.stack([d, n, np.cross(d, n)], 1)


def swing(a, b):
    a, b = norm(a), norm(b); c = np.cross(a, b); s = np.linalg.norm(c)
    if s < 1e-6: return np.eye(3)
    return rot(c, np.degrees(np.arctan2(s, a @ b)))


def twist_of(R, axis):
    """Ъгълът на завъртането на R около axis, в градуси."""
    axis = norm(axis)
    p = norm(np.cross(axis, (1, 0, 0) if abs(axis[0]) < .8 else (0, 1, 0)))
    q = swing(R @ axis, axis) @ R @ p
    return np.degrees(np.arctan2(np.cross(p, q) @ axis, p @ q))


def quat(R):
    t = np.trace(R)
    if t > 0:
        s = np.sqrt(t + 1) * 2
        return V(s / 4, (R[2, 1] - R[1, 2]) / s, (R[0, 2] - R[2, 0]) / s, (R[1, 0] - R[0, 1]) / s)
    i = int(np.argmax(np.diag(R))); j, k = (i + 1) % 3, (i + 2) % 3
    s = np.sqrt(max(1 + R[i, i] - R[j, j] - R[k, k], 1e-12)) * 2
    q = np.zeros(4); q[0] = (R[k, j] - R[j, k]) / s; q[1 + i] = s / 4
    q[1 + j] = (R[j, i] + R[i, j]) / s; q[1 + k] = (R[k, i] + R[i, k]) / s
    return q


def qmul(a, b):
    w, x, y, z = np.moveaxis(a, -1, 0); W, X, Y, Z = np.moveaxis(b, -1, 0)
    return np.stack([w * W - x * X - y * Y - z * Z, w * X + x * W + y * Z - z * Y,
                     w * Y - x * Z + y * W + z * X, w * Z + x * Y - y * X + z * W], -1)


class Posed:
    def __init__(self, base, v):
        self.b, self.v = base, v
        self.h, self.t = base.heads(v)
        n = len(base.order)
        self.G = [np.eye(3)] * n
        self.P = self.h.copy()
        self.warn = []

    def i(self, b): return self.b.idx[b]

    def update(self, fixed=()):
        """Наследява въртенето от родителя за костите без собствена стойност."""
        for k, b in enumerate(self.b.order):
            p = self.b.parent[k]
            if p < 0: continue
            if k not in self.set: self.G[k] = self.G[p]
            self.P[k] = self.P[p] + self.G[p] @ (self.h[k] - self.h[p])

    def put(self, b, R):
        self.G[self.i(b)] = R; self.set.add(self.i(b)); self.update()

    def head(self, b): return self.P[self.i(b)]

    def tail(self, b):
        k = self.i(b); return self.P[k] + self.G[k] @ (self.t[k] - self.h[k])

    def limb(self, first, mid, end, target, pole, names, hinge_sign):
        """Две кости с шарнир: names = [горна1, горна2, долна1]; връща рамката на долната част."""
        a, m, e = self.h[self.i(first)], self.h[self.i(mid)], self.h[self.i(end)]
        l1, l2 = np.linalg.norm(m - a), np.linalg.norm(e - m)
        A = self.head(first)
        d = target - A; L = np.linalg.norm(d)
        if L > (l1 + l2) * .997:
            self.warn.append(f'{end}: не стига с {L - l1 - l2:.3f} м'); L = (l1 + l2) * .997
        L = max(L, abs(l1 - l2) + .02)
        u = norm(d); p = norm(pole - u * (pole @ u))
        c = np.clip((l1 * l1 + L * L - l2 * l2) / (2 * l1 * L), -1, 1)
        M = A + u * l1 * c + p * l1 * np.sqrt(1 - c * c); E = A + u * L
        r0 = np.cross(m - a, e - m); r0 = norm(r0) if np.linalg.norm(r0) > 1e-5 else V(hinge_sign, 0, 0)
        if hinge_sign: r0 = norm(V(hinge_sign, 0, 0) - norm(m - a) * (V(hinge_sign, 0, 0) @ norm(m - a)))
        n1 = norm(np.cross(M - A, E - M))
        full = frame(M - A, n1) @ frame(m - a, r0).T
        par = self.G[self.b.parent[self.i(names[0])]]
        sw = swing(par @ (m - a), M - A) @ par
        ax = norm(M - A); tw = twist_of(full @ sw.T, ax)
        if abs(tw) > 95: self.warn.append(f'{first}: усукване {tw:.0f}')
        self.put(names[0], rot(ax, tw * .45) @ sw); self.put(names[1], full)
        low = frame(E - M, n1) @ frame(e - m, r0).T
        self.put(names[2], low)
        return low

    def build(self, spec):
        """spec: виж poses.py."""
        self.set = set(); self.warn = []
        r = spec.get('root', {})
        self.set.add(self.i('root'))
        self.G[self.i('root')] = euler(*r.get('rot', (0, 0, 0)))
        self.P[self.i('root')] = np.array(r.get('pos', self.h[self.i('root')]), float)
        self.update()
        acc = self.G[self.i('root')]
        for b, e in zip(('spine05', 'spine04', 'spine03', 'spine02', 'spine01'), spec.get('spine', [(0, 0, 0)] * 5)):
            acc = acc @ euler(*e); self.put(b, acc)
        ny, np_, nr = spec.get('neck', (0, 0, 0))
        hy, hp, hr = spec.get('head', (0, 0, 0))
        for b, k in (('neck01', .3), ('neck02', .6), ('neck03', 1.)):
            self.put(b, acc @ euler(ny * k, np_ * k, nr * k))
        # главата е зададена спрямо света: зрителят гледа към сцената, а не накъдето е гръдният кош
        self.put('head', euler(hy, hp, hr))
        for b in ('neck02', 'neck03'):
            k = {'neck02': .3, 'neck03': .62}[b]
            self.put(b, slerp(self.G[self.i('neck01')], self.G[self.i('head')], k))
        self.put('head', euler(hy, hp, hr))
        if spec.get('jaw'): self.put('jaw', self.G[self.i('head')] @ rot((1, 0, 0), spec['jaw']))
        ey, ep = spec.get('eyes', (0, 0))
        for s in 'LR': self.put(f'eye.{s}', euler(ey, ep, 0))
        for s, l in (spec.get('legs') or {}).items(): self.leg(s, l)
        for s, a in (spec.get('arms') or {}).items(): self.arm(s, a)
        return self

    def leg(self, s, l):
        low = self.limb(f'upperleg01.{s}', f'lowerleg01.{s}', f'foot.{s}', np.array(l['foot'], float), np.array(l.get('knee', (0, .3, 1)), float),
                        [f'upperleg01.{s}', f'upperleg02.{s}', f'lowerleg01.{s}'], 1)
        F = euler(*l.get('rot', (0, 0, 0)))
        ax = norm(self.head(f'foot.{s}') - self.head(f'lowerleg01.{s}'))
        tw = twist_of(F @ low.T, ax)
        self.put(f'lowerleg02.{s}', rot(ax, tw * .4) @ low)
        self.put(f'foot.{s}', F)
        if l.get('toe'):
            for b in self.b.order:
                if b.startswith('toe') and b.endswith(f'-1.{s}'): self.put(b, F @ rot((1, 0, 0), -l['toe']))

    def arm(self, s, a):
        sg = 1 if s == 'L' else -1
        up = a.get('shrug', (0, 0))  # (нагоре, напред) в градуси
        par = self.G[self.i('spine01')]
        self.put(f'clavicle.{s}', par @ rot((0, 0, 1), sg * up[0]) @ rot((0, 1, 0), -sg * up[1]))
        target = np.array(a['hand'], float)
        pole = np.array(a.get('elbow', (sg * .5, -1, -.3)), float)
        m0 = self.h[self.i(f'lowerarm01.{s}')] - self.h[self.i(f'upperarm01.{s}')]
        # раменният мускул поема част от въртенето, за да не се чупи подмишницата
        for _ in range(2):
            A = self.head(f'upperarm01.{s}')
            self.put(f'shoulder01.{s}', self.G[self.i(f'clavicle.{s}')])
            d = target - A; c = self.G[self.i(f'clavicle.{s}')]
            guess = norm(norm(d) + .6 * norm(pole))
            self.put(f'shoulder01.{s}', slerp(np.eye(3), swing(c @ m0, guess), .3) @ c)
        low = self.limb(f'upperarm01.{s}', f'lowerarm01.{s}', f'wrist.{s}', target, pole,
                        [f'upperarm01.{s}', f'upperarm02.{s}', f'lowerarm01.{s}'], 0)
        ax = norm(self.head(f'wrist.{s}') - self.head(f'lowerarm01.{s}'))
        f0, p0 = self.palm(s)
        if 'fingers' in a:
            H = frame(np.array(a['fingers'], float), np.array(a['palm'], float)) @ frame(f0, p0).T
        else: H = low
        tw = twist_of(H @ low.T, ax)
        bend = np.degrees(np.arccos(np.clip(norm(H @ (self.h[self.i(f'finger3-1.{s}')] - self.h[self.i(f'wrist.{s}')])) @ ax, -1, 1)))
        if abs(tw) > 90 or bend > 75: self.warn.append(f'wrist.{s}: усукване {tw:.0f}, сгъване {bend:.0f}')
        self.put(f'lowerarm01.{s}', rot(ax, tw * .18) @ low)
        self.put(f'lowerarm02.{s}', rot(ax, tw * .68) @ low)
        self.put(f'wrist.{s}', H)
        self.fingers(s, H, a.get('curl', 'relaxed'))

    def palm(self, s):
        """Посока на пръстите и нормала на дланта (навън от дланта) в покой."""
        w, i, l, m = (self.h[self.i(f'{b}.{s}')] for b in ('wrist', 'finger2-1', 'finger5-1', 'finger3-1'))
        f = norm(m - w); n = np.cross(i - w, l - w) * (-1 if s == 'L' else 1)
        return f, norm(n - f * (n @ f))

    CURL = {  # показалец..кутре: ъгли на трите стави; палец: (към дланта, сгъване)
        'relaxed': ([(12, 22, 12), (18, 26, 14), (23, 30, 16), (28, 33, 18)], (10, 14)),
        'flat': ([(2, 5, 3), (2, 5, 3), (3, 6, 3), (5, 8, 4)], (2, 6)),
        'open': ([(-6, 6, 4), (-3, 7, 4), (-3, 8, 5), (-4, 9, 5)], (-14, 4)),
        'fist': ([(72, 92, 55), (76, 95, 55), (78, 95, 55), (80, 92, 55)], (38, 45)),
        'grip': ([(48, 62, 38), (54, 66, 40), (58, 68, 42), (60, 68, 42)], (30, 32)),
        'phone': ([(24, 34, 20), (36, 50, 28), (42, 54, 30), (46, 56, 30)], (4, 22)),
        'press': ([(38, 48, 32), (42, 52, 34), (44, 54, 34), (40, 48, 32)], (16, 20)),
        'keys': ([(20, 34, 22), (22, 36, 22), (24, 36, 22), (24, 34, 22)], (0, 12)),
        'point': ([(3, 6, 3), (74, 92, 50), (78, 92, 50), (80, 90, 50)], (34, 40)),
    }

    def fingers(self, s, H, curl):
        rows, th = self.CURL[curl] if isinstance(curl, str) else curl
        f0, p0 = self.palm(s)
        for k, ang in enumerate(rows):
            G = H
            spread = (-1.5 + k) * (-1 if s == 'L' else 1) * (3 if curl != 'open' else 7)
            if curl in ('flat',): spread *= .2
            for j, a in enumerate(ang):
                b = f'finger{k + 2}-{j + 1}.{s}'
                d = norm(self.t[self.i(b)] - self.h[self.i(b)])
                ax = norm(np.cross(d, p0))
                G = G @ (rot(p0, spread) if j == 0 else np.eye(3)) @ rot(ax, a)
                self.put(b, G)
        i2, w = self.h[self.i(f'finger2-1.{s}')], self.h[self.i(f'finger1-1.{s}')]
        d = norm(self.t[self.i(f'finger1-3.{s}')] - w)
        side = norm(i2 - self.h[self.i(f'finger5-1.{s}')])
        G = H @ rot(np.cross(d, p0), th[0]) @ rot(np.cross(d, -side), th[0] * .5)
        self.put(f'finger1-1.{s}', G)
        for j in (2, 3):
            G = G @ rot(np.cross(d, norm(p0 - side)), th[1]); self.put(f'finger1-{j}.{s}', G)

    def skin(self, v=None, W=None):
        v = self.v if v is None else v; W = self.b.W if W is None else W
        q = np.array([quat(g) for g in self.G])
        root = q[self.i('spine03')]
        q[(q @ root) < 0] *= -1
        for k, p in enumerate(self.b.parent):  # съседните кости в едно полукълбо
            if p >= 0 and q[k] @ q[p] < 0: q[k] *= -1
        T = self.P - np.einsum('nij,nj->ni', np.array(self.G), self.h)
        dq = .5 * qmul(np.c_[np.zeros(len(T)), T], q)
        r, d = W @ q, W @ dq
        l = np.linalg.norm(r, axis=1, keepdims=True); r /= l; d /= l
        conj = r * [1, -1, -1, -1]
        p = qmul(qmul(r, np.c_[np.zeros(len(v)), v]), conj)[:, 1:]
        return p + 2 * qmul(d, conj)[:, 1:]


def slerp(A, B, k):
    D = B @ A.T; a = np.degrees(np.arccos(np.clip((np.trace(D) - 1) / 2, -1, 1)))
    if a < 1e-3: return A
    ax = V(D[2, 1] - D[1, 2], D[0, 2] - D[2, 0], D[1, 0] - D[0, 1])
    if np.linalg.norm(ax) < 1e-6: return A
    return rot(ax, a * k) @ A

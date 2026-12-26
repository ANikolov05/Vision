"""Предмети в ръцете и на сцената: телефон, микрофон, китара, бас, клавир, барабани. Без марки и надписи."""
import numpy as np
import cloth, extras as E, garments as G
from pose import norm, V, rot, frame

L_, R_, T_ = (0, 1, 1, 0), (0, 1, 0, 1), (0, 1, 0, 0)     # тегла (глава, торс, лява, дясна ръка)
ST = (0, 0, 0, 0)


def flat(v, t):
    """Отделни върхове за всяко лице: остри ръбове."""
    return v[t].reshape(-1, 3), np.arange(t.size).reshape(-1, 3)


def cube(c, size, F=np.eye(3)):
    s = np.array(size) / 2; v, t = [], []
    for ax in range(3):
        for sg in (-1, 1):
            i, j = (ax + 1) % 3, (ax + 2) % 3; k = len(v)
            for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                p = np.zeros(3); p[ax] = sg * s[ax]; p[i] = a * s[i]; p[j] = b * s[j]; v.append(p)
            t += [(k, k + 1, k + 2), (k, k + 2, k + 3)] if sg > 0 else [(k, k + 2, k + 1), (k, k + 3, k + 2)]
    return np.array(v) @ np.asarray(F).T + c, np.array(t)


def drum(c, ax, r, h, n=20):
    """Обръч, стена и кожа с остри ръбове."""
    a = norm(np.array(ax, float)); c = np.array(c, float); u = norm(np.cross(a, (0, 0, 1) if abs(a[2]) < .8 else (0, 1, 0))); w = np.cross(a, u)
    an = np.arange(n) / n * 2 * np.pi; ring = np.outer(np.cos(an), u) + np.outer(np.sin(an), w); i = np.arange(n); j = (i + 1) % n; shell = [], []
    side = (np.concatenate([c - a * h / 2 + ring * r, c + a * h / 2 + ring * r]), np.concatenate([np.c_[i, j, n + j], np.c_[i, n + j, n + i]]))
    cap = lambda s: (np.concatenate([c + a * s * (h / 2 - .008) + ring * r, [c + a * s * (h / 2 - .008)]]), np.c_[i, j, np.full(n, n)] if s > 0 else np.c_[j, i, np.full(n, n)])
    hoop = lambda s: (np.concatenate([c + a * (s * h / 2 + o) + ring * (r + e) for o, e in ((-.012, .008), (.012, .008), (.012, -.004))]), E.grid(n, 3, True))
    return side, E.join([cap(1), cap(-1)]), E.join([hoop(1), hoop(-1)])


def cymbal(c, ax, r, n=20):
    a = norm(np.array(ax, float)); c = np.array(c, float); u = norm(np.cross(a, (0, 0, 1))); w = np.cross(a, u); an = np.arange(n) / n * 2 * np.pi; ring = np.outer(np.cos(an), u) + np.outer(np.sin(an), w)
    v = np.concatenate([c + ring * r - a * .014, c + ring * r * .22, [c + a * .018]]); i = np.arange(n); j = (i + 1) % n
    t = np.concatenate([np.c_[i, j, n + j], np.c_[i, n + j, n + i], np.c_[n + i, n + j, np.full(n, 2 * n)]]); return np.concatenate([v, v - a * .004]), np.concatenate([t, t[:, ::-1] + len(v)])


def extrude(out, z0, z1, F, c):
    """Плоско тяло по контур с леко скосен ръб."""
    m = len(out); o = np.array(out); cen = o.mean(0); inn = cen + (o - cen) * .93
    P = lambda q, z: np.c_[q, np.full(m, z)]
    v = np.concatenate([P(inn, z1), P(o, z1 - .008), P(o, z0 + .008), P(inn, z0)]); i = np.arange(m); j = (i + 1) % m; t = []
    for k in range(3): a, b = k * m, (k + 1) * m; t += [np.c_[a + i, b + i, b + j], np.c_[a + i, b + j, a + j]]
    t += [np.c_[np.zeros(m - 2, int), i[1:-1], i[2:]], np.c_[np.full(m - 2, 3 * m), 3 * m + i[2:], 3 * m + i[1:-1]]]
    return v @ F.T + c, np.concatenate(t)


GUITAR = [(.0, .0), (.03, .055), (.09, .115), (.02 + .13, .14), (.22, .135), (.29, .10), (.335, .098), (.385, .125), (.425, .135), (.44, .115), (.415, .085), (.40, .055), (.405, .02),
          (.405, -.02), (.40, -.05), (.415, -.075), (.445, -.10), (.43, -.122), (.39, -.12), (.34, -.10), (.29, -.105), (.22, -.145), (.13, -.16), (.06, -.13), (.015, -.07)]


def of(P, pose, body, k=1.):
    """Списък (v, t, регион, тегла) за позата; body: (v, t) на облечения човек."""
    out = []; add = lambda m, r, w=ST: out.append((*m, r, w)); PH, MC, GT, KY = (getattr(P, k, None) for k in ("phone", "mic", "guitar", "keys"))
    if PH is not None:
        c, H = PH; F = H @ rot((1, 0, 0), 4); side = R_
        v, t = cube(c, (.074, .152, .008), F); add((v, t), G.GEAR, side); q = cube(c - F @ V(0, 0, .0046), (.068, .142, .0004), F); n = np.cross(q[0][q[1][:, 1]] - q[0][q[1][:, 0]], q[0][q[1][:, 2]] - q[0][q[1][:, 0]]) @ (F @ V(0, 0, -1))
        f = n > .5 * n.max(); u = np.unique(q[1][f]); add((q[0][u], np.searchsorted(u, q[1][f])), G.SCREEN, side)
    if MC is not None:
        m, ax = MC; add(E.tube([m + ax * .02, m + ax * .045, m + ax * .2], [.0215, .0165, .011], 8), G.GEAR, R_)
        r = .024; add(E.tube([m + ax * (r * np.cos(a)) for a in np.linspace(np.pi, 0, 6)], [max(r * np.sin(a), .002) for a in np.linspace(np.pi, 0, 6)], 8, False), G.METAL, R_)
    if GT is not None:
        c, ax, C = GT; bass = pose == 'p-bass'; up = norm(np.cross(np.cross(ax, V(0, 1, .0)), ax)); fr = np.cross(ax, up); fr = fr if fr[2] > 0 else -fr
        F = np.stack([ax, up, np.cross(ax, up)], 1); s = 1.08 if bass else 1.; o = np.array(GUITAR) * s - [.2 * s, 0]
        z = 1 if np.cross(ax, up)[2] > 0 else -1
        c = c + V(0, 0, .035); add(extrude(o if z > 0 else o, -.02, .022, F, c), G.ACCENT, T_)
        L = .84 if bass else .64; a0 = .17 * s; mid = (a0 + L) / 2
        add(E.box(c + F @ V(mid, 0, .027 * z), (L - a0, .046, .02), F, .2), G.GEAR, T_); add(E.box(c + F @ V(L + .075, .012, .018 * z), (.17, .07, .016), F, .2), G.ACCENT, T_)
        for x, h in ((-.02, .05), (.075, .05)): add(cube(c + F @ V(x * s, 0, .024 * z), (.034, .078, .012), F), G.GEAR, T_)
        add(cube(c + F @ V(-.1 * s, 0, .026 * z), (.03, .07, .014), F), G.METAL, T_)
        # колан през лявото рамо
        tree = cloth.bvh(*body); sh = P.P[P.i('upperarm01.L')]; nk = P.P[P.i('neck01')]; a, b = c + F @ V(-.2 * s, .02, 0), c + F @ V(.23 * s, .1 * s, 0); top = sh * .45 + nk * .55 + V(0, .0, -.01)
        cen = P.P[P.i('spine02')] * 1.; nrm = norm(np.cross(a - top, b - top)); e1 = norm(top - cen - nrm * ((top - cen) @ nrm)); e2 = np.cross(nrm, e1); pts = []
        for w in np.linspace(0, 2 * np.pi, 26)[:-1]:
            d = e1 * np.cos(w) + e2 * np.sin(w); h = tree.ray_cast((cen + d * .5).tolist(), (-d).tolist(), .5); pts.append(np.array(h[0]) + d * .008 if h[0] is not None else cen + d * .15)
        pts = np.array(pts)
        for _ in range(2): pts = (np.roll(pts, 1, 0) + 2 * pts + np.roll(pts, -1, 0)) / 4
        kp = (np.linalg.norm(pts - c, axis=1) > .1) ; pts = pts[np.roll(np.arange(len(pts)), -int(np.argmin(np.linalg.norm(pts - c, axis=1))))]; pts = np.array([p for p in pts if np.linalg.norm(p - c) > .13])
        n = E.norm2(pts - cen); q = np.concatenate([pts - nrm * .025 + n * .002, pts + nrm * .025 + n * .002]); m = len(pts); t = E.grid(m, 2, False)
        nn = np.cross(q[t[:, 1]] - q[t[:, 0]], q[t[:, 2]] - q[t[:, 0]]); t = t if (nn * n[t[:, 0] % m]).sum() > 0 else t[:, ::-1]
        add((q, t), G.GEAR, T_)
    if KY is not None:
        y = KY; z = .47; add(E.box(V(0, y - .045, z), (1.24, .09, .3), np.eye(3), .15), G.GEAR); add(cube(V(0, y + .004, z - .075), (1.12, .012, .13)), G.METAL)
        ks = [cube(V(-.545 + (i + 1) * .0229 * 1., y + .015, z - .05), (.012, .014, .08)) for i in range(47) if i % 7 not in (2, 6)]; add(E.join(ks), G.GEAR)
        add(cube(V(0, y + .003, z + .07), (.24, .008, .07)), G.SCREEN)
        for sg in (-1, 1):
            for x in (-.42, .42): add(E.tube([V(x, y - .09, z + sg * .14), V(x, .02, z - sg * .2)], .014, 6), G.METAL)
        for q in (-.2, .2): add(E.tube([V(-.46, .02, z + q), V(.46, .02, z + q)], .014, 6), G.METAL)
    if pose == 'p-drums':
        for c, ax, r, h in ((V(0, .29, .92), (0, 0, 1), .28, .42), (V(.24, .60, .50), (0, 1, -.08), .18, .15), (V(.17, .80, .84), (0, 1, -.35), .15, .2), (V(-.17, .80, .84), (0, 1, -.35), .165, .22), (V(-.47, .46, .52), (0, 1, 0), .2, .38)):
            s, hd, ho = drum(c, ax, r, h); add(s, G.ACCENT); add(hd, G.METAL); add(ho, G.GEAR)
        for c, ax, r in ((V(.55, .92, .52), (0, 1, 0), .18), (V(.5, 1.22, .98), (.15, 1, -.25), .22), (V(-.64, 1.14, .9), (-.15, 1, -.25), .25)):
            add(cymbal(c, ax, r), G.METAL); add(E.tube([c, V(c[0] * 1.05, .02, c[2] + .05)], .011, 6), G.GEAR)
            f = V(c[0] * 1.05, .02, c[2] + .05); add(E.join([E.tube([f + V(0, .22, 0), f + V(np.cos(a) * .2, -.01, np.sin(a) * .2)], .008, 4) for a in (0, 2.1, 4.2)]), G.GEAR)
        add(drum(V(0, .42, -.0), (0, 1, 0), .17, .07)[0], G.GEAR); add(E.tube([V(0, .4, 0), V(0, .02, 0)], .02, 6), G.GEAR); add(E.join([E.tube([V(0, .18, 0), V(np.cos(a) * .24, .01, np.sin(a) * .24)], .01, 4) for a in (.5, 2.6, 4.7)]), G.GEAR)
        add(E.join([E.tube([V(x, .02, .78), V(x * 1.5, .3, .9)], .009, 4) for x in (-.24, .24)]), G.GEAR)
        for s, w in (('L', L_), ('R', R_)):
            i = P.i(f'finger3-1.{s}'); H = P.G[P.i(f'wrist.{s}')]; hnd = P.P[i]; f = norm(P.P[i] - P.P[P.i(f'wrist.{s}')]); pl = H @ P.palm(s)[1]
            d = norm(f * .55 + V(-.25 if s == 'L' else .1, -.35 if s == 'L' else .25, .5)); o = hnd + pl * .025; add(E.tube([o - d * .11, o + d * .24, o + d * .27], [.0075, .006, .004], 5), G.METAL, w)
    return out


def shard(v, t, ang=38):
    """Върховете се делят по остри ръбове: връща v, n, t."""
    f = np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]]); a = np.linalg.norm(f, axis=1); k = a > 1e-10; t, f, a = t[k], f[k], a[k]; u = f / a[:, None]; cs = np.cos(np.radians(ang))
    at = {}
    for i, q in enumerate(t.tolist()):
        for j, x in enumerate(q): at.setdefault(x, []).append((i, j))
    V_, N_, T_ = [], [], np.zeros_like(t)
    for x, l in at.items():
        done = {}
        for i, j in l:
            n = sum(f[k] for k, _ in l if u[k] @ u[i] > cs); n = n / np.linalg.norm(n); key = tuple(np.round(n, 2))
            if key not in done: done[key] = len(V_); V_.append(v[x]); N_.append(n)
            T_[i, j] = done[key]
    return np.array(V_), np.array(N_), T_


def build(P, pose, body, rays):
    """Готови предмети за позата: v, n, t, регион, тегла, засенчване. None, ако няма."""
    L = of(P, pose, body)
    if not L: return None
    v, n, t, r, w = [], [], [], [], []; o = 0
    for a, b, reg, wt in L:
        x, y, z = shard(np.asarray(a, float), np.asarray(b)); v.append(x); n.append(y); t.append(z + o); o += len(x); r += [reg] * len(x); w += [wt] * len(x)
    v, n, t = map(np.concatenate, (v, n, t)); tr = cloth.bvh(np.concatenate([v, body[0]]), np.concatenate([t, body[1] + len(v)]))
    return dict(v=v, n=n, t=t, r=np.array(r), w=np.array(w, float), ao=.3 + .7 * rays(v, n, tr, 24, .35, 4, .7))

"""Един човек с дрехи и коса: симулации по пози (в кеш) и общата гъста мрежа за всички пози."""
import os, pickle
import bpy
import numpy as np
import body, cloth, extras as E, garments as G, hair as hairs, face, uvs
from body import base, NB, share
from cast import CAST, WEAR
from pose import norm, V, rot

WORK = os.environ.get('PPL_WORK', '/tmp/people')


class Fill:
    """Затваря отвора на окото с парче от очната ябълка и устата с тъмен джоб: лицето е една повърхност и се опростява без дупки."""

    def __init__(s, P, t):
        b = base(); bv = b.v[:NB]; s.items = []; ring = cloth.loops(t); n = NB; T = []; co = []; W = []
        H = np.zeros(len(b.order)); H[b.idx['head']] = 1
        for kind, c in (('l', (.033, .729)), ('r', (-.033, .729)), ('m', (0, .661))):
            q = bv[:, :2] - np.array(c); R = .028 if kind == 'm' else .019
            l = [np.array(l) for l in ring if (np.linalg.norm(q[l], axis=1) < R * 1.25).all() and bv[l][:, 2].min() > .08]
            l = max(l, key=len); m = len(l); a = np.arange(m); e = (a + 1) % m
            if kind != 'm':
                rs = (.93, .62, .3); rows = [l] + [n + k * m + a for k in range(len(rs))]; cen = n + len(rs) * m
                s.items.append((kind, l, rs, None)); cnt = len(rs) * m + 1
                y = s.eye(bv, b.v[b.verts(f'helper-{kind}-eye')], l, rs); co.append(np.c_[y, np.ones(len(y))]); W.append(np.repeat(H[None], cnt, 0))
            else:
                s.items.append((kind, l, None, bv[l][:, 1] > np.median(bv[l][:, 1]))); cnt = m + 1; rows = [l, n + a]; cen = n + m
                up = bv[l][:, 1] > .6605; co.append(np.c_[np.r_[bv[l][:, 0], 0], np.r_[up * 1., .5], np.zeros(m + 1), np.full(m + 1, 2.)]); wl = b.W[l]; W.append(np.concatenate([wl, wl.mean(0)[None]]))
            for r0, r1 in zip(rows, rows[1:]): T += [np.c_[r0[e], r0[a], r1[a]], np.c_[r0[e], r1[a], r1[e]]]
            T.append(np.c_[rows[-1][e], rows[-1][a], np.full(m, cen)]); n += cnt
        s.t = np.concatenate(T); s.coord = np.concatenate(co); s.W = np.concatenate(W); s.n = n - NB

    @staticmethod
    def eye(v, ball, l, rs):
        c = (ball.max(0) + ball.min(0)) / 2; r = np.ptp(ball[:, 0]) / 2; L = v[l]; m = L.mean(0); out = []
        for k in rs + (0,):
            p = m + (L - m) * k if k else m[None]; d = p[:, :2] - c[:2]; z = c[2] + np.sqrt(np.maximum(r * r - (d ** 2).sum(1), 0)) - .0004
            out.append(np.c_[p[:, :2], z * (1 - max(0, (k - .7) / .3) * .5) + L[:, 2][:len(p)].mean() * 0 + (L[:, 2] if k else z) * max(0, (k - .7) / .3) * .5])
        return np.concatenate(out)

    def rest(s, P):
        b = base(); return s.at(P.v[:NB], lambda k: s.eye(P.v[:NB], P.v[b.verts(f'helper-{k}-eye')], [i for i in s.items if i[0] == k][0][1], (.93, .62, .3)), np.eye(3))

    def at(s, body, eyes, H):
        out = []
        for kind, l, rs, up in s.items:
            if kind != 'm': out.append(eyes(kind)); continue
            L = body[l]; c = L.mean(0); p = c + (L - c) * .96 + H @ V(0, 0, -.011); out += [p, (c + H @ V(0, 0, -.022))[None]]
        return np.concatenate(out)

    def posed(s, P, body, o):
        i = base().idx['head']; G, h, x = o['P']['G'][i], P.h[i], o['P']['P'][i]; T = lambda v: (v - h) @ G.T + x
        L = {k: l for k, l, _, _ in s.items}; b = base()
        return s.at(body, lambda k: T(s.eye(P.v[:NB], P.v[b.verts(f'helper-{k}-eye')], L[k], (.93, .62, .3))), G)


class Part:
    def __init__(s, name, region, v, t, chart, coord, W, **k):
        s.name, s.region, s.v, s.t, s.chart, s.coord, s.W = name, region, v, t, chart, coord, W
        s.uv = None; s.seams = None; s.dens = np.full(len(t), 1.); s.weight = np.ones(len(v)); s.drop = 0; s.__dict__.update(k)


def covered(v, gv, gt, margin, reach=.085, out=.001):
    """Връх от вътрешен слой, който дрехата закрива и е далеч от ръба ѝ."""
    b = np.unique(np.concatenate([np.array(l) for l in cloth.loops(gt)])); B = gv[b]
    T = cloth.bvh(gv, gt); o = np.zeros(len(v), bool)
    for i, p in enumerate(v.tolist()):
        loc, no, _, d = T.find_nearest(p, reach)
        if loc is None: continue
        loc = np.array(loc)
        if (np.array(p) - loc) @ np.array(no) < out and ((B - loc) ** 2).sum(1).min() > margin ** 2: o[i] = True
    return o


def rays(v, n, tree, count, dist, seed=0, power=1.):
    """Засенчване: дял на небето над всеки връх, видим до dist."""
    rng = np.random.default_rng(seed); z = (np.arange(count) + .5) / count; ph = np.arange(count) * 2.399963
    d = np.c_[np.sqrt(z) * np.cos(ph), np.sqrt(z) * np.sin(ph), np.sqrt(1 - z)]
    n = np.where(np.isfinite(n), n, 0) + 1e-9; n = n / np.linalg.norm(n, axis=1, keepdims=True); a = np.where(abs(n[:, :1]) < .8, [[1., 0, 0]], [[0, 1., 0]]); u = np.cross(n, a); u /= np.linalg.norm(u, axis=1, keepdims=True); w = np.cross(n, u)
    o = np.zeros(len(v)); f = tree.ray_cast
    P = v + n * .0025
    for i in range(len(v)):
        D = d[:, :1] * u[i] + d[:, 1:2] * w[i] + d[:, 2:] * n[i]; s = 0.; p = P[i].tolist()
        for q in D.tolist():
            h = f(p, q, dist)
            s += 1 if h[0] is None else min(1, (h[3] / dist) ** power) * .85
        o[i] = s / count
    return o


class Char:
    def __init__(s, name):
        s.name = name; s.cfg = CAST[name]; s.wear = w = WEAR[name]
        s.look = dict(w['look'], hair=w.get('hair'), cap=w.get('cap'), buzz=w.get('buzz'), beard=w.get('beard'))
        P = s.P = body.Person(name)
        b = base().v[:NB]
        # брадата и набола коса имат дебелина
        n = cloth.normals(P.v[:NB], P.t)
        if w.get('beard', 0) > .5: P.v[:NB] += n * (face.beard(b) * .0075 * w['beard'] * (.8 + .4 * face.noise(b * 160, 2)))[:, None]
        if w.get('buzz'): P.v[:NB] += n * (face.st(0, .01, hairs.scalp()) * .003)[:, None]
        s.R = G.Rest(P); s.shoes = E.Shoes(P, w.get('shoes', 'sneaker'))
        s.gs = []
        if 'pants' in w: s.gs.append(G.pants(s.R, **w['pants']))
        if 'skirt' in w: s.gs.append(G.skirt(P, **{**w['skirt'], 'region': w['skirt'].get('region', G.BOTTOM)}))
        for t in w['tops']:
            t = dict(t); k = t.pop('k'); o = t.pop('opening', None)
            if o: t['opening'] = lambda v, o=o: np.full(len(v), o)
            g = G.top(s.R, k, **t); s.gs.append(g)
        if w.get('tuck'): s.gs[0], s.gs[1] = s.gs[1], s.gs[0]      # пъхната в колана: горната дреха е отдолу
        s.collars = []
        c = w.get('collar'); outer = max((g for g in s.gs if g.name not in ('pants', 'skirt')), key=lambda g: g.v[:, 0].max() + (g.region == G.TOP))
        s.outer = outer
        for g in s.gs:
            if g.name in ('pants', 'skirt'): continue
            if g is outer and c:
                pro, gap = {'hood': (E.hood, 0), 'shirt': (E.shirt_collar(), .1), 'jacket': (E.shirt_collar(1.15), 0), 'band': (E.band(.012, .005), 0), 'rib': (E.band(.02, .006), 0)}[c]
                s.collars.append((g, E.Collar(g, P, pro, name=c, gap=gap)))
            else: s.collars.append((g, E.Collar(g, P, E.band(.008, .004), name='band')))
        s.hair = hairs.Hair(P, hairs.STYLES[w['hair']]()) if w.get('hair') else None
        s.rigid = {}
        if w.get('glasses'): s.rigid['glasses'] = s.glasses()
        if w.get('cap'): s.rigid['cap'] = s.cap()

    # --- твърди неща по главата
    def glasses(s):
        P = s.P; e = {k: P.v[base().verts(f'helper-{k}-eye')].mean(0) for k in 'lr'}; parts = []
        fw = max(P.v[base().verts('helper-l-eye')][:, 2]) + .0125
        for k, sg in (('l', 1), ('r', -1)):
            c = V(e[k][0] + sg * .002, e[k][1] - .004, fw); a = np.linspace(0, 2 * np.pi, 13)[:-1]
            ring = np.array([c + V(np.sign(np.cos(x)) * abs(np.cos(x)) ** .7 * .0255, np.sign(np.sin(x)) * abs(np.sin(x)) ** .7 * .019, -abs(np.cos(x)) ** 2 * .004 * (np.cos(x) * sg > 0)) for x in a])
            m = len(ring); o = ring - c; out = c + o * 1.16; back = c + o * 1.12 - V(0, 0, .003)
            v = np.concatenate([ring, out, back]); parts.append((v, np.concatenate([E.grid(m, 2, True)[:, ::-1], np.concatenate([np.c_[m + (np.arange(m) + 1) % m, m + np.arange(m), 2 * m + (np.arange(m) + 1) % m], np.c_[2 * m + (np.arange(m) + 1) % m, m + np.arange(m), 2 * m + np.arange(m)]])])))
            side = c + V(sg * .0285, .006, -.004); earz = P.v[:NB][(base().v[:NB][:, 0] * sg > .074) & (base().v[:NB][:, 1] > .72) & (base().v[:NB][:, 1] < .74)].mean(0)
            hx = P.v[:NB][(base().v[:NB][:, 0] * sg > .06) & (abs(base().v[:NB][:, 1] - .74) < .01) & (base().v[:NB][:, 2] < .09) & (base().v[:NB][:, 2] > .05), 0]
            mid = V(sg * (abs(hx).max() + .003), (side[1] + earz[1]) / 2 + .002, .5 * side[2] + .5 * earz[2])
            parts.append(E.tube([side, mid, V(mid[0], earz[1] + .004, earz[2])], .0018, 4, False))
        parts.append(E.tube([e['l'] * [0, 1, 0] + V(.0085, 0, fw), e['l'] * [0, 1, 0] + V(0, .003, fw + .002), e['l'] * [0, 1, 0] + V(-.0085, 0, fw)], .0016, 4, False))
        return (*E.join(parts), G.GEAR)

    def cap(s):
        P = s.P; h = s.hair; c = h.c + V(0, .012, 0) * h.s; pts = np.concatenate([h.v, P.v[:NB][P.v[:NB][:, 1] > P.j('head')[1]]])
        A, Z = 28, 7; hd = np.arange(len(pts)) >= len(h.v)
        d = pts - c; r = np.linalg.norm(d, axis=1); d /= r[:, None]; tilt = .10
        dirs = np.array([[np.array([np.sin(a) * np.cos(e), np.sin(e), np.cos(a) * np.cos(e)]) for a in np.arange(A) / A * 2 * np.pi] for e in np.linspace(.06, np.pi / 2 - .12, Z)])
        R = np.zeros((Z, A))
        for i in range(Z):
            for j in range(A): z = r[hd & ((d @ dirs[i, j]) > .96)].max() + .007; w = max(0, 1 - i / 2.5); R[i, j] = max(z, np.quantile(r[(d @ dirs[i, j]) > .96], .8) * w + z * (1 - w))
        for _ in range(3): R = (np.roll(R, 1, 1) + R * 2 + np.roll(R, -1, 1)) / 4
        R[-1] = R[-1].mean()
        v = [c + dirs[i] * R[i][:, None] for i in range(Z)]
        base_ring = v[0]; a_ = np.arange(A) / A * 2 * np.pi; low = .016 + .016 * (1 - np.cos(a_)) / 2; v0 = c + (base_ring - c) * [1.01, 1, 1.01] - np.c_[a_ * 0, low, a_ * 0]
        v = np.concatenate([v0, *v, [c + V(0, R[-1].mean() + .0005, 0)]]); t = E.grid(A, Z + 1, True); k = len(v) - 1; a = np.arange(A) + Z * A
        t = np.concatenate([t, np.c_[a, Z * A + (np.arange(A) + 1) % A, np.full(A, k)]])
        # козирка
        an = np.linspace(-1.05, 1.05, 13); f = np.array([np.sin(an), np.zeros(13), np.cos(an)]).T; rb = np.array([np.interp(x % (2 * np.pi), np.arange(A + 1) / A * 2 * np.pi, np.r_[R[0], R[0][0]]) for x in an])
        in_ = c + f * rb[:, None] * 1.01 - np.c_[an * 0, .013 + .016 * (1 - np.cos(an)) / 2, an * 0]; L = .074 * np.cos(an / 1.05 * np.pi / 2) ** .55
        mid = in_ + V(0, 0, 1) * L[:, None] * .55 + V(0, -.004, 0) - np.c_[an * 0, .012 * an ** 2, an * 0]; out = in_ + V(0, 0, 1) * L[:, None] - V(0, .014, 0) - np.c_[an * 0, .016 * an ** 2, an * 0]
        bv = np.concatenate([out, mid, in_, in_ - V(0, .003, 0), mid - V(0, .005, 0), out - V(0, .003, 0)]); bt = E.grid(13, 6, False)
        nn = np.cross(bv[bt[:, 1]] - bv[bt[:, 0]], bv[bt[:, 2]] - bv[bt[:, 0]])[:12, 1].sum(); bt = bt if nn < 0 else bt[:, ::-1]
        # косата под шапката: отрязана над ръба и прибрана, за да не го пробожда
        q = h.v - c; back = (1 - np.cos(np.arctan2(q[:, 0], q[:, 2]))) / 2; edge = -.010 - .016 * back; h.trim(np.minimum(q[:, 1] - edge - .014, 1)); q = h.v - c; back = (1 - np.cos(np.arctan2(q[:, 0], q[:, 2]))) / 2
        k = np.clip((q[:, 1] + .010 + .016 * back + .014) / .016, 0, 1); r_ = np.maximum(np.hypot(q[:, 0], q[:, 2]), 1e-6); h.v[:, [0, 2]] -= q[:, [0, 2]] / r_[:, None] * (.009 * k)[:, None]
        return (*E.join([(v, t), (bv, bt[:, ::-1])]), G.TOP + 100)

    # --- поза
    def sim(s, pose):
        f = f'{WORK}/sim/{s.name}_{pose}.pkl'
        if os.path.exists(f): return pickle.load(open(f, 'rb'))
        P = s.P.pose(pose, sum(map(ord, s.name + pose)) % 97); seated = pose[0] == 's' or pose == 'p-drums'
        sh = P.skin(s.shoes.v, s.shoes.W); inner = [(sh, s.shoes.tri)]; X = {}
        for i, g in enumerate(s.gs):
            x = G.simulate(g, P, s.P, inner, seated, seed=i); X[g.name] = x; inner.append((x, cloth.tris(g.q)))
            if g.name == 'pants' and s.wear.get('tuck'): pass
        o = {'P': dict(G=np.array(P.G), P=P.P, h=P.h, warn=P.warn, mic=getattr(P, 'mic', None), guitar=getattr(P, 'guitar', None), keys=getattr(P, 'keys', None), phone=getattr(P, 'phone', None)),
             'skin': P.body, 'all': P.all, 'shoes': sh, 'cloth': X, 'collar': []}
        trees = {g.name: cloth.bvh(X[g.name], cloth.tris(g.q)) for g in s.gs}
        cols = [(X[g.name], cloth.tris(g.q)) for g in s.gs]
        for g, c in s.collars:
            v = c.place(X[g.name], P, trees[g.name]); o['collar'].append(v); cols.append((v, c.tri))
        os.makedirs(f'{WORK}/sim', exist_ok=True); pickle.dump(o, open(f, 'wb'))
        return o

    def head(s, pose, o):
        """Косата и нещата по главата: извън кеша, за да се пипат без нова симулация."""
        if 'head' in o: return o
        P = s.P.pose(pose, sum(map(ord, s.name + pose)) % 97); o['skin'], o['all'] = P.body, P.all
        if s.hair:
            h = s.hair; cols = [(o['cloth'][g.name], cloth.tris(g.q)) for g in s.gs if g.name not in ('pants', 'skirt')] + [(v, c.tri) for v, (g, c) in zip(o['collar'], s.collars)]
            v = P.skin(h.v, h.W); low = h.W[:, base().idx['head']] < .97; R = cloth.Ring(len(v), cloth.edges(h.tri))
            if s.wear['hair'] in ('long', 'bob', 'shaggy', 'pony'):
                m = R.smooth(low.astype(float), .5, 4); B = cloth.Body(cols); v0 = v.copy()
                for _ in range(6):
                    q = v.copy(); q = B.project(q, B.planes(q, np.full(len(q), .013), .09)); d = (q - v) * low[:, None]
                    sm = R.smooth(d, .6, 5); v = v + np.where(np.linalg.norm(sm, axis=1, keepdims=True) > np.linalg.norm(d, axis=1, keepdims=True), sm, d)
                d = R.smooth(v - v0, .5, 3); v = v0 + d * m[:, None]
            o['hair'] = v
        i = base().idx['head']; T = lambda v: (v - P.h[i]) @ P.G[i].T + P.P[i]
        for k, (v, t, r) in s.rigid.items(): o[k] = T(v)
        o['head'] = 1; return o

    # --- обща мрежа
    def parts(s):
        if hasattr(s, '_parts'): return s._parts
        P = s.P; b = base(); out = []; bv = b.v
        hide = np.zeros(NB, bool)
        for g in s.gs: hide |= covered(P.v[:NB], g.v, cloth.tris(g.q), .055 if g.name not in ('skirt',) else .09)
        hide |= covered(P.v[:NB], s.shoes.v, s.shoes.tri, .02 if s.shoes.kind == 'flat' else .016)
        # вътрешността на очните кухини и устата се маха: видимо е само каквото се вижда отпред
        q = bv[:NB]; ax = abs(q[:, 0]); box = ((np.hypot((ax - .033) / 1.3, q[:, 1] - .729) < .0165) | ((ax < .03) & (abs(q[:, 1] - .661) < .013))) & (q[:, 2] > .02)
        inner = (ax < .05) & (q[:, 1] > .62) & (q[:, 1] < .76) & (q[:, 2] < .118) & (q[:, 2] > .03) & (cloth.normals(q, P.t)[:, 2] < .9); nq = cloth.normals(q, P.t)
        tr = cloth.bvh(q, P.t); dead = np.zeros(NB, bool)
        for i in np.nonzero(box | inner)[0]:
            hit = [tr.ray_cast((q[i] + np.array(d) * .0009).tolist(), d, .25)[0] is not None for d in ((0, 0, 1), (.25 * np.sign(q[i, 0]), -.05, .96))] + [box[i] or tr.ray_cast((q[i] + nq[i] * .0009).tolist(), nq[i].tolist(), .06)[0] is not None]
            dead[i] = all(hit)
        t = P.t; t = t[~hide[t].all(1) & ~dead[t].any(1)]
        isl = uvs.islands(t); cnt = np.bincount(isl); t = t[cnt[isl] > 40]
        s.fill = F = Fill(P, t); t = np.concatenate([t, F.t]); bv = np.concatenate([bv[:NB], F.coord[:, :3]]); flag = np.r_[np.zeros(NB), F.coord[:, 3]]
        mouth = (flag > 1.5)[t].any(1); bv[NB:][F.coord[:, 3] > 1.5] = [0, .661, .14]
        # лицето е отделен остров с повече пиксели
        c = bv[t].mean(1); fc = (c[:, 2] > .078) & (c[:, 1] > .612) & (c[:, 1] < .812) & (abs(c[:, 0]) < .072)
        head = c[:, 1] > .575
        chart = np.where(fc, 0, np.where(head & (abs(c[:, 0]) < .1), 1, np.where(c[:, 0] > 0, 2, 3)))
        limb = share(('lowerleg', 'upperleg', 'foot', 'toe'), b.W[:NB]) > .5; limb = np.r_[limb, np.zeros(F.n, bool)]; chart = np.where(limb[t].all(1), chart + 2, chart); chart = np.where(mouth, 6, chart); fc &= ~mouth
        seams = {}
        for f in b.groups['body']:
            cc = b.faces[f]
            for i in range(len(cc)):
                p, q = cc[i], cc[(i + 1) % len(cc)]; k = (min(p[0], q[0]), max(p[0], q[0])); e = tuple(sorted((p[1], q[1])))
                seams.setdefault(k, set()).add(e)
        sm = np.array([k for k, e in seams.items() if len(e) > 1])
        hand = np.r_[share(('wrist', 'finger', 'metacarp'), b.W[:NB]), np.zeros(F.n)]
        hd = hand[t].mean(1) > .5; chart = np.where(hd, np.where(c[:, 0] > 0, 8, 9), chart)
        if s.hair: chart = np.where((face.scalp_field(c) > .014) & ~mouth & (chart < 2), 7, chart)
        dens = np.array([2.4, .95, .6, .6, .45, .45, 1.2, .3, 1., 1.])[chart]
        wgt = np.where((bv[:, 2] > .078) & (bv[:, 1] > .612) & (bv[:, 1] < .81), 9., np.where(bv[:, 1] > .6, 2.4, 1.)); wgt = np.where(hand > .4, 2.4, wgt); wgt = np.where((abs(bv[:, 0]) > .066) & (bv[:, 1] > .66) & (bv[:, 1] < .755) & (bv[:, 2] < .085), 5., wgt)
        fx = abs(bv[:, 0]); wgt = np.where((np.hypot((fx - .033) / 1.3, bv[:, 1] - .729) < .018) & (bv[:, 2] > .08), 60., wgt); wgt = np.where(((fx < .031) & (abs(bv[:, 1] - .661) < .013) | (fx < .02) & (abs(bv[:, 1] - .69) < .016)) & (bv[:, 2] > .12), 45., wgt); wgt[flag > 1.5] = 6
        wgt = np.where(face.scalp_field(bv) > .012, 1.1 if s.hair else 30., wgt); wgt = np.where(limb, .5, wgt)
        co = np.c_[bv, flag]; co[NB:][F.coord[:, 3] > 1.5, :3] = F.coord[F.coord[:, 3] > 1.5, :3]
        out.append(Part('skin', G.SKIN, np.concatenate([P.v[:NB], F.rest(P)]), t, chart, co, np.concatenate([b.W[:NB], F.W]), seams=sm, dens=dens, weight=wgt, bv=bv, hand=hand))
        for g in s.gs:
            t = cloth.tris(g.q); ls = cloth.loops(g.q); n = cloth.normals(g.v, t); v, t2, src = E.hem(g.v, t, ls, n)
            hid = np.zeros(len(g.v), bool)
            for o in s.gs[s.gs.index(g) + 1:]: hid |= covered(g.v, o.v, cloth.tris(o.q), *((.075,) if not s.wear.get('tuck') or o.name not in ('pants', 'skirt') else (.032, .085, .03)))
            f0 = np.concatenate([np.arange(len(g.q)), np.nonzero(g.q[:, 3] >= 0)[0]]); fc_ = np.zeros(len(t2), int); fc_[:len(t)] = g.chart[f0]
            last = np.zeros(len(g.v), int); last[t] = g.chart[f0][:, None]; fc_[len(t):] = last[src[t2[len(t):]]].max(1)
            keep = ~hid[src[t2]].all(1); sm = None
            if hasattr(g, 'half'):
                hv = np.zeros((len(g.v), 3), bool)
                for k in (1, 2): hv[g.q[g.half == k].ravel(), k] = True
                e = cloth.edges(t2); se = src[e]; m = hv[se[:, 0], 1] & hv[se[:, 0], 2] & hv[se[:, 1], 1] & hv[se[:, 1], 2]; sm = e[m]
            low = g.name in ('pants', 'skirt'); dn = np.full(len(t2), .5 if low else 1.05); wg = np.full(len(v), .5 if low else 1.)
            if not low: wg = 1 + 1.6 * np.clip((v[:, 1] - g.chest) / .06, 0, 1) * (1 if g is s.outer else 0)   # раменете са силуетът пред зрителя
            wg[len(g.v):] = .5
            co = g.coord[src]; co = np.c_[co, np.r_[np.zeros(len(g.v)), np.ones(len(v) - len(g.v))]]
            out.append(Part(g.name, g.region, v, t2[keep], fc_[keep], co, g.W[src], seams=sm, dens=dn[keep], weight=wg, src=src, loops=ls, g=g, crease=[(a, b) for l in ls for a, b in zip(l, l[1:] + l[:1])]))
        for k, (g, c) in enumerate(s.collars):
            m = len(c.l); t = c.tri; v = c.place(g.v, _Rest(P), cloth.bvh(g.v, cloth.tris(g.q))); uv = c.uv[t].copy()
            if c.closed:
                L = c.uv[:, 0].max() * m / (m - 1); w = (t % m == 0); big = (t % m).max(1) > m / 2; uv[..., 0] += (w & big[:, None]) * L
            if g is not s.outer and s.outer.name in ('jacket', 'cardigan'): pass
            W = g.W[np.tile(c.l, c.pro.shape[1])]
            out.append(Part('collar_' + c.name, c.region, v, t, np.zeros(len(t), int), np.c_[v, c.phi, c.row, np.zeros(len(v))], W, uv=uv, dens=np.full(len(t), .95), weight=np.full(len(v), 6. if g is s.outer else 1.5), index=k))
        sh = s.shoes; n = cloth.normals(sh.v, sh.tri); ch = (n[sh.tri][:, :, 1].mean(1) < -.6) * 1
        out.append(Part('shoes', G.SHOE, sh.v, sh.tri, ch, np.c_[sh.v, sh.sole], sh.W, dens=np.where(ch, .25, .7), weight=np.full(len(sh.v), 1.1)))
        if s.hair:
            h = s.hair; t = h.tri; uv = h.uv; hc = h.hc; hch = h.chart
            out.append(Part('hair', G.HAIR, h.v, t, hch, h.v, h.W, uv=uv, hc=hc, dens=np.full(len(t), 1.2), weight=np.full(len(h.v), 1.7)))
        H = np.zeros((1, len(b.order))); H[0, b.idx['head']] = 1
        for k, (v, t, r) in s.rigid.items():
            cap = r >= 100
            if cap: ch = np.zeros(len(t), int)
            else: ch = np.zeros(len(t), int)
            p = Part(k, G.BOTTOM if cap else r, v, t, ch, v, np.repeat(H, len(v), 0), dens=np.full(len(t), .8 if cap else .3), weight=np.full(len(v), 30. if cap else 400.), drop=0 if cap else 1)
            if not cap: p.uv = np.stack([v[t][:, :, 0] + v[t][:, :, 2] * .5, v[t][:, :, 1]], 2)
            out.append(p)
        s._parts = out
        return out

    def under(s):
        """Колко да се прибере всеки връх от кожата и вътрешните дрехи под горния слой."""
        if hasattr(s, '_under'): return s._under
        o = {}; n = s.P.v[:NB]; a = np.zeros(NB)
        for g in s.gs: a = np.maximum(a, covered(n, g.v, cloth.tris(g.q), .012) * .006)
        a = np.maximum(a, covered(n, s.shoes.v, s.shoes.tri, .008) * .006); o['skin'] = s.P.ring.smooth(a, .5, 2)
        for i, g in enumerate(s.gs):
            a = np.zeros(len(g.v))
            for k in s.gs[i + 1:]: a = np.maximum(a, covered(g.v, k.v, cloth.tris(k.q), .012) * .005)
            o[g.name] = a
        s._under = o; return o

    def place(s, pose):
        """Места на всички части в позата, наред с parts()."""
        U = s.under(); s.parts()
        o = s.head(pose, s.sim(pose)); r = []
        for p in s.parts():
            if p.name == 'skin': q = o['skin'] - cloth.normals(o['skin'], s.P.t) * U['skin'][:, None]; r.append(np.concatenate([q, s.fill.posed(s.P, q, o)]))
            elif p.name in o['cloth']:
                x = o['cloth'][p.name]; t = cloth.tris(p.g.q); x = x - cloth.normals(x, t) * U[p.name][:, None]; r.append(E.hem(x, t, p.loops, cloth.normals(x, t))[0])
            elif p.name.startswith('collar_'): r.append(o['collar'][p.index])
            else: r.append(o[p.name])
        return r


class _Rest:
    """Поза „в покой“ за частите, които се поставят спрямо костите."""

    def __init__(s, P):
        b = base(); s.h = P.h; s.P = P.h; s.G = [np.eye(3)] * len(b.order)

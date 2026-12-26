"""Изпечените хора -> двоичен файл за браузъра. Описание на формата: src/engine/people/format.ts."""
import json, os, struct, sys, zlib
import bpy  # дава mathutils
import numpy as np
sys.path.insert(0, __file__.rsplit('/', 1)[0])
from cast import CAST, BAND

WORK = os.environ.get('PPL_WORK', '/tmp/people')
OUT = os.environ.get('PPL_OUT') or os.path.abspath(os.path.join(os.path.dirname(__file__), '../../src/engine/people'))
STEP = .0005
COARSE = (2, 4, 8)      # точност на местата по нива, в STEP
COLS, ROWS = 4, 3
ATLAS = 2048


def spot(lod, i):
    """Плочка на човек i в атласа (x, y, страна) в пиксели: горе 4 x 3 близки, отдолу 8 x 2 средни; последните четири клетки са по четири далечни."""
    if lod == 0: return i % 4 * 512, i // 4 * 512, 512
    if lod == 1: return i % 8 * 256, 1536 + i // 8 * 256, 256
    return (4 + i // 4) * 256 + i % 2 * 128, 1792 + i % 4 // 2 * 128, 128
# Свободният ъгъл е за космите на кичурите (locks.py)
LOCKS = (1792, 1792, 256)
KIND = {'s': 'seat', 't': 'stand', 'p': 'band'}


def order_tris(t):
    """Съседните триъгълници един след друг: по-добра компресия и по-малко работа за видеокартата."""
    t = t.tolist(); at = {}
    for i, q in enumerate(t):
        for x in q: at.setdefault(x, []).append(i)
    left = set(range(len(t))); out = []; recent = []; nxt = 0
    while left:
        best = None
        for x in recent[::-1]:
            c = [i for i in at[x] if i in left]
            if c: best = max(c, key=lambda i: (sum(y in recent[-12:] for y in t[i]), -sum(k in left for y in t[i] for k in at[y]))); break
        if best is None:
            while nxt not in left: nxt += 1
            best = nxt
        left.discard(best); q = t[best]
        # завъртане: новият връх накрая
        seen = [y in recent for y in q]
        if sum(seen) == 2: k = seen.index(False); q = q[k + 1:] + q[:k + 1]
        out.append(q); recent = [y for y in recent if y not in q][-20:] + q
    return np.array(out)


def renumber(lods):
    lods = [order_tris(l) for l in lods]; n = max(l.max() for l in lods) + 1; new = np.full(n, -1); k = 0; cnt = []
    for l in lods[::-1]:
        for x in l.ravel().tolist():
            if new[x] < 0: new[x] = k; k += 1
        cnt.append(k)
    old = np.empty(k, int); old[new[new >= 0]] = np.nonzero(new >= 0)[0]
    return [new[l] for l in lods], cnt[::-1], old


zig = lambda d: np.where(d >= 0, d * 2, -d * 2 - 1).astype(np.int64)


class Out:
    def __init__(s): s.b = []; s.log = {}
    def u8(s, a, tag): b = (np.asarray(a).astype(np.int64) & 255).astype(np.uint8).tobytes(); s.b.append(b); s.log.setdefault(tag, []).append(b)
    def u16(s, a, tag): a = np.asarray(a).astype(np.int64); assert a.max(initial=0) < 65536 and a.min(initial=0) >= 0, tag; s.u8(a & 255, tag); s.u8(a >> 8, tag)


def earlier(lods, cnt, twin):
    """За всеки връх: съседите му с по-малък номер. От тях се предсказва."""
    nb = [[] for _ in range(cnt[0])]; lo = 0
    for l, c in zip(lods[::-1], cnt[::-1]):
        for q in l.tolist():
            for i in q:
                if i >= lo:
                    for j in q:
                        if j < i and j not in nb[i]: nb[i].append(j)
        lo = c
    return nb


def predict(a, nb, twin):
    """Остатъци спрямо средното на вече известните съседи (целочислено, еднакво тук и в браузъра)."""
    a = np.asarray(a).astype(np.int64); r = np.empty_like(a); L = a.tolist(); w = a.shape[1]
    for i in range(len(L)):
        n = nb[i]
        if n: m = len(n); p = [(2 * sum(L[j][k] for j in n) + m) // (2 * m) for k in range(w)]
        else: p = L[i - 1] if i else [0] * w
        r[i] = [L[i][k] - p[k] for k in range(w)]
    return r


def octa(n):
    n = n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9); p = n[:, :2] / abs(n).sum(1, keepdims=True); s = np.where(p >= 0, 1, -1)
    return np.round(np.where(n[:, 2:] < 0, (1 - abs(p[:, ::-1])) * s, p) * 63).astype(int)


def topo(o, tri, n, region, anim, uv, strand, twin, nb):
    hw = 0; code = []
    for x in tri.ravel().tolist():
        if x == hw: hw += 1; code.append(0)
        else: code.append(hw - x)
    o.u16(code, 'индекси'); o.u16(np.where(twin >= 0, twin + 1, 0), 'двойници')
    o.u8(np.diff(region, prepend=0), 'област')
    r = predict(anim, nb, twin); [o.u8(r[:, k], 'тегла') for k in range(4)]
    if uv is not None: r = zig(predict(uv, nb, twin)); [o.u16(r[:, k], 'развивка') for k in range(2)]
    if strand is not None: r = predict(strand, nb, twin); [o.u8(r[:, k], 'косми') for k in range(2)]


def stream(o, pos, nor, ao, nb, twin, q=1, tag=''):
    k = twin < 0
    r = zig(predict(np.round(pos / STEP / q), nb, twin)); [o.u16(r[k, j], 'места' + tag) for j in range(3)]
    r = predict(octa(nor), nb, twin); [o.u8(r[k, j], 'нормали' + tag) for j in range(2)]
    o.u8(predict(np.round(np.clip(ao, 0, 1)[:, None] * 63), nb, twin)[k, 0], 'сянка' + tag)


FINE = .0007     # точност на кичурите спрямо повърхността


def cards(o, c, t, rest, most, part):
    """Кичурите се връзват за триъгълници на близката мрежа: следват я във всяка поза, а се пазят веднъж."""
    from cards import Tie
    d = np.load(f'{WORK}/cards/{c}.npz'); n = int((np.cumsum(d['seg']) * 2 <= most).sum()); seg = d['seg'][:n]; p = np.concatenate([q[:s + 1] for q, s in zip(d['p'], seg)])
    T = Tie(rest, t, p); q, f = T.o, T.f
    o.u8(d['col'][:n] * 4 + seg + 16 * (d['seed'][:n] > .5), 'кичури'); o.u8(np.round(d['half'][:n] * 1e4).clip(1, 255), 'кичури'); o.u16(f, 'кичури')
    lum = [np.round(q[:s + 1] * 24).astype(int).clip(1, 48) for q, s in zip(d['lum'], seg)]; o.u8(np.concatenate([np.diff(q, prepend=24) for q in lum]), 'кичури')
    r = np.round(q / FINE).astype(int); assert (abs(r) > 127).mean() < .01, abs(r).max(); r = r.clip(-127, 127); [o.u8(zig(r[:, k]), 'кичури') for k in range(3)]
    count = lambda m: int(seg[np.cumsum(seg) * 2 <= m].sum() * 6); return dict(n=n, draw=[count(most), count(part)])


def twins(P, N, A, q=1):
    """По-ранен връх със същите място, нормала и сянка във всички пози (двете страни на шев в развивката)."""
    q_ = q; seen = {}; t = np.full(P.shape[1], -1); q = np.concatenate([np.concatenate([np.round(p / STEP / q_), octa(n), np.round(np.clip(a, 0, 1)[:, None] * 63)], 1) for p, n, a in zip(P, N, A)], 1).astype(np.int64)
    for i, x in enumerate(q):
        j = seen.setdefault(x.tobytes(), i); t[i] = j if j != i else -1
    return t


def build(path, pick, near='lod0', bare=lambda p: False, most=(1200, 360)):
    """pick(who, pose): влиза ли мрежата във файла; near: кое е близкото ниво; bare: позата е без близко ниво; most: триъгълници в кичури за близко и средно."""
    o = Out(); T, M = [], []; names = list(CAST)
    for i, c in enumerate(names):
        d = np.load(f'{WORK}/char/{c}.npz'); ks = [k for k, p in enumerate(d['poses']) if pick(c, str(p))]
        if not ks: continue
        L = []; lit = [not bare(str(d['poses'][k])) for k in ks]
        own = None
        for l in range(3):
            g = (lambda n: d[n]) if l == 0 else (lambda n, l=l: d[f's{l}_{n}']); (t,), (cnt,), old = renumber([d[near] if l == 0 else g('tri')])
            P, N, A = g('pos')[ks][:, old], g('nor')[ks][:, old], g('ao')[ks][:, old]; on = lit if l == 0 else [True] * len(ks); tw = twins(P[on], N[on], A[on], COARSE[l]); nb = earlier([t], [cnt], tw)
            x, y, w = spot(l, i); uv = g('uv')[old]; u = np.stack([x + uv[:, 0] * w, y + (1 - uv[:, 1]) * w], 1) / ATLAS
            h = g('strand')[old] * [255 / 1.25, 255 / .64] * (g('region')[old] == 1)[:, None] if l < 2 else None
            topo(o, t, cnt, g('region')[old], np.round(g('anim')[old] * 255).astype(int), np.round(u * 4096).astype(int), None if h is None else np.round(h.clip(0, 255)).astype(int), tw, nb); L.append((t, cnt, P, N, A, tw, nb))
            if l == 0 and any(lit) and os.path.exists(f'{WORK}/cards/{c}.npz'): own = t, d['rest'][old]
        if own: own = cards(o, c, *own, *most)
        ti = len(T); T.append(dict(who=c, tris=[len(x[0]) for x in L], verts=[x[1] for x in L], cards=own))
        for j, k in enumerate(ks):
            p = str(d['poses'][k]); m = dict(topo=ti, who=c, pose=p[2:], kind=KIND[p[0]], pivots=np.round(d['piv'][k], 3).tolist(), first=0 if lit[j] else 1, prop=-1)
            for l, (t, cnt, P, N, A, tw, nb) in enumerate(L):
                if l or lit[j]: stream(o, P[j], N[j], A[j], nb, tw, COARSE[l], f' {l}')
            if f'prop{k}_v' in d:
                g = lambda x: d[f'prop{k}_{x}']
                (l,), (cn,), od = renumber([g('t')]); V_ = g('v')[od][None]; tq = twins(V_, g('n')[od][None], g('ao')[od][None]); nq = earlier([l], [cn], tq); m['prop'] = len(T)
                T.append(dict(who='', tris=[len(l)], verts=[cn])); topo(o, l, cn, g('r')[od], np.round(g('w')[od] * 255).astype(int), None, None, tq, nq); stream(o, V_[0], g('n')[od], g('ao')[od], nq, tq, 1, ' предмети')
            M.append(m)
    far = json.load(open(f'{WORK}/far.json'))
    head = json.dumps(dict(step=STEP, coarse=COARSE, topos=T, meshes=M, far=far), separators=(',', ':')).encode(); head += b' ' * (-len(head) % 4)
    raw = b'PPL4' + struct.pack('<I', len(head)) + head + b''.join(o.b); co = zlib.compressobj(9, zlib.DEFLATED, 15, 9); z = co.compress(raw) + co.flush()
    open(path, 'wb').write(z)
    print(os.path.basename(path), 'мрежи', len(M), 'сурово', len(raw), 'свито', len(z), {k: len(zlib.compress(b''.join(v), 9)) for k, v in o.log.items()})


# За телефон: по една седнала поза на човек, пет прави и оркестърът.
LITE_SEAT = {'f1': 's-relaxed', 'f2': 's-clap', 'f3': 's-lap', 'f4': 's-relaxed', 'f5': 's-phone', 'f6': 's-relaxed', 'm1': 's-cheer', 'm2': 's-clap', 'm3': 's-lap', 'm4': 's-cheer', 'm5': 's-forward', 'm6': 's-forward'}
LITE_STAND = {'f1': 't-phone', 'f2': 't-cheer', 'f6': 't-clap', 'm1': 't-cheer', 'm3': 't-hang', 'f3': 't-relaxed'}

if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    build(f'{OUT}/people.bin', lambda c, p: True)
    build(f'{OUT}/people-lite.bin', lambda c, p: p in (LITE_SEAT[c], LITE_STAND.get(c)) or p[0] == 'p', 'lod0l', lambda p: p[0] == 'p', (500, 200))

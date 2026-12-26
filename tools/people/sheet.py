"""Контролни картинки от готовите файлове (не от междинните): sheet.py папка [имена]. Мрежите минават през decode.ts (dump.ts)."""
import json, os, subprocess, sys
import bpy
import numpy as np
from PIL import Image
sys.path.insert(0, __file__.rsplit('/', 1)[0])
import extras as E, look, view
from impostor import CW, CH, ELEV, basis
from pack import OUT, WORK
from pose import rot


class Set:
    def __init__(s, suf=''):
        s.suf = suf; d = f'{WORK}/dump/{suf or "full"}'
        print(subprocess.run(['node', '--experimental-transform-types', '--no-warnings', f'{os.path.dirname(os.path.abspath(__file__))}/dump.ts', f'{OUT}/people{suf}.bin', d], check=True, capture_output=True, text=True).stdout)
        s.i = json.load(open(f'{d}/index.json')); s.d = d; s.far = s.i['far']; s.mat = None

    def raw(s, n, t, w): return np.fromfile(f'{s.d}/{n}', t).reshape(-1, w)
    def find(s, who, pose, kind): L = [(m['pose'] == pose, -k) for k, m in enumerate(s.i['meshes']) if (m['who'], m['kind']) == (who, kind)]; return -max(L)[1] if L else 0   # в лекия комплект не всички пози ги има
    def img(s, n): return np.asarray(Image.open(f'{OUT}/{n}{s.suf}.webp')).astype(float) / 255

    def relief(s): return np.asarray(Image.open(f'{OUT}/people-far-shade-lite.webp')).astype(float) / 255   # един за двата комплекта

    def put(s, k, T=np.eye(3), o=(0, 0, 0), lod=0, seed=0, who=True):
        m = s.i['meshes'][k]; pal = look.palette(seed, m['who'] if who else None); lod = lod if m['lods'][lod] >= 0 else 1
        def load(t, l):
            P = s.raw(f'm{k}p{l}', np.int16, 4).astype(float); return P[:, :3] * s.i['step'] @ T.T + o, s.raw(f'm{k}n{l}', np.int8, 4)[:, :3] / 127. @ T.T, P[:, 3] / 255, s.raw(f't{t}i', np.uint16, 3).astype(int), s.raw(f't{t}tag', np.uint8, 4)
        x, n, a, tri, tag = load(m['lods'][lod], lod); uv = s.raw(f"t{m['lods'][lod]}uv", np.uint16, 2) / 65535.; uv[:, 1] = 1 - uv[:, 1]
        if s.mat is None: s.mat = look.material('m' + s.suf, s.img('people-shade'), s.img('people-mask'))
        look.person('p', x, n, tri, uv, tag[:, 0], a, s.mat, pal, strand=tag[:, 1:3] / 255 * [1, .64] if lod == 0 else None)
        if m['prop'] >= 0:
            x, n, a, tri, tag = load(m['prop'], 3); c = np.array([[1, 1, 1]] * 6 + [[.05, .05, .055], [.6, .75, 1], [.5, .1, .07], [.7, .7, .7]])[tag[:, 0]]; view.mesh('q', x, tri, c * (.35 + .65 * a[:, None]), normals=n, mat=view.vcol())

    def card(s, i, o, yaw, eye, seed=0):
        """Далечна фигура с избора на поглед, описан във format.ts."""
        f = s.far[i]; w, h = (CW, CH) if not s.suf else (CW // 2, CH // 2); T = rot((0, 1, 0), yaw); o = np.array(o, float); ce = o + T @ f['centre']
        c = T.T @ (np.array(eye) - ce); d = int(np.round(np.arctan2(c[0], c[2]) / (np.pi / 4))) % 8; e = int(np.degrees(np.arctan2(c[1], np.hypot(c[0], c[2]))) > 17); y, x = (d + 8 * e) * h, i * w
        W, N = s.img('people-far')[y:y + h, x:x + w], s.relief()[(y0 := (d + 8 * e) * CH // 2):y0 + CH // 2, (x0 := i * CW // 2):x0 + CW // 2].repeat(h // (CH // 2), 0).repeat(w // (CW // 2), 1); A = look.palette(seed, f['who'])[0]
        col = (W[..., :1] * A[0] + W[..., 1:2] * A[1] + W[..., 2:3] * A[2] + np.clip(1 - W[..., :3].sum(-1, keepdims=True), 0, 1) * A[3]) * N[..., 1:2] * 2
        c = np.array(eye) - ce; hz = np.array([c[0], 0, c[2]]); hz /= np.linalg.norm(hz); r = np.array([hz[2], 0, -hz[0]]); a = np.radians(ELEV[e]); u = np.array([0, np.cos(a), 0]) - hz * np.sin(a); H = f['height']
        v = np.array([ce + r * sx * H * .375 + u * sy * H * .5 for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]); n = np.cross(r, u)
        m = bpy.data.materials.new('c'); m.use_nodes = True; nd, l = m.node_tree.nodes, m.node_tree.links; bs = nd['Principled BSDF']; bs.inputs['Roughness'].default_value = .7
        def tex(a):
            im = bpy.data.images.new('c', w, h, alpha=True, float_buffer=True); im.colorspace_settings.name = 'Non-Color'; im.pixels.foreach_set(a[::-1].astype(np.float32).ravel()); q = nd.new('ShaderNodeTexImage'); q.image = im; return q
        t = tex(np.dstack([col, np.ones((h, w))])); l.new(t.outputs[0], bs.inputs['Base Color']); z = np.sqrt(np.clip(1 - (N[..., 0] * 2 - 1) ** 2 - (N[..., 2] * 2 - 1) ** 2, 0, 1)) * .5 + .5
        q = tex(np.dstack([N[..., 0], N[..., 2], z, np.ones((h, w))])); nm = nd.new('ShaderNodeNormalMap'); nm.uv_map = 'uv'; l.new(q.outputs[0], nm.inputs['Color']); l.new(nm.outputs[0], bs.inputs['Normal'])
        k = tex(np.dstack([W[..., 3]] * 3 + [np.ones((h, w))])); g = nd.new('ShaderNodeMath'); g.operation = 'GREATER_THAN'; g.inputs[1].default_value = .5; l.new(k.outputs[0], g.inputs[0]); l.new(g.outputs[0], bs.inputs['Alpha'])
        view.mesh('card', v, np.array([[0, 1, 2], [0, 2, 3]]), uv=np.array([[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]], float), mat=m, normals=np.repeat(n[None], 4, 0))


def chair(o):
    c = np.array([.05, .055, .07]); I = np.eye(3)
    for q, z in (((0, .43, .0), (.46, .06, .42)), ((0, .68, -.235), (.45, .44, .05)), ((0, .2, -.1), (.06, .42, .2))): v, t = E.box(np.array(q) + o, z, I, .3); view.mesh('ch', v, t, np.tile(c, (len(v), 1)))


def floor(y, z0, z1, x=8, c=(.2, .2, .21)): view.mesh('fl', np.array([[-x, y, z0], [-x, y, z1], [x, y, z1], [x, y, z0]]), np.array([[0, 1, 2], [0, 2, 3]]), np.tile(c, (4, 1)))


SEATS = [('f1', 'relaxed'), ('m1', 'forward'), ('f2', 'clap'), ('m2', 'relaxed'), ('f3', 'lap'), ('m3', 'lap'), ('f4', 'relaxed'), ('m4', 'cheer'), ('f5', 'phone'), ('m5', 'forward'), ('f6', 'relaxed'), ('m6', 'lap')]


def faces(S, out):
    """Два реда лица; телата под тях се режат от кадъра."""
    im = []
    for r in range(2):
        view.reset(); view.studio(); S.mat = None
        for k, (w, p) in enumerate(SEATS[r * 6:r * 6 + 6]):
            i = S.find(w, p, 'seat'); pv = S.i['meshes'][i]['pivots']; e = (np.array(pv['eyeL']) + pv['eyeR']) / 2; T = rot((0, 1, 0), [-18, 14, 22, -10][k % 4]); S.put(i, T, np.array([k * .5, 0, 0]) - T @ e, seed=k + r * 6 + 3)
        view.shoot(f'{WORK}/t.png', [1.25, -.07, 30], [1.25, -.07, 0], 2000, 330 * 2 - 40, ortho=3.); im.append(Image.open(f'{WORK}/t.png').convert('RGB'))
    o = Image.new('RGB', (2000, 1240)); [o.paste(x, (0, 620 * i)) for i, x in enumerate(im)]; o.save(out)


def backs(S, out, yaw=0., lod=0, back=1.5):
    """Гърбове от реда отзад: камера на очите на зрител, на back метра зад всеки; yaw 60 = полупрофил на съседа."""
    im = []
    for r in range(3):
        for c in range(4):
            k = r * 4 + c; w, p = SEATS[k]; view.reset(); view.studio(); S.mat = None; T = rot((0, 1, 0), 180 + yaw + [-9, 5, 12, -4][c]); S.put(S.find(w, p, 'seat'), T, (0, 0, 0), lod=lod, seed=k + 3); h = 1.12
            if lod < 2 and not yaw: view.mesh('ch', *(lambda v, t: (v @ T.T, t, np.tile((.05, .055, .07), (len(v), 1))))(*E.box(np.array((0, .68, -.235)), (.45, .44, .05), np.eye(3), .3)))
            view.shoot(f'{WORK}/t.png', [0, h + .38, back], [0, h - .06, 0], 500, 520, 40 * 1.5 / back if back < 3 else 40 * 1.5 / back); im.append(Image.open(f'{WORK}/t.png').convert('RGB'))
    o = Image.new('RGB', (2000, 1560)); [o.paste(x, (500 * (i % 4), 520 * (i // 4))) for i, x in enumerate(im)]; o.save(out)


def sides(S, out): backs(S, out, yaw=100., back=1.1)


def seated(S, out):
    for k, (w, p) in enumerate(SEATS):
        for j, a in enumerate((25, 90, 180 - 20)): S.put(S.find(w, p, 'seat'), rot((0, 1, 0), a), [k * .95, -j * 1.75, 0], seed=k + 3)
    view.shoot(out, [5.2, -.95, 30], [5.2, -.95, 0], 2400, 1130, ortho=11.4)


def block(S, out, lod=0):
    r = np.random.default_rng(4); ms = [i for i, m in enumerate(S.i['meshes']) if m['kind'] == 'seat']; r.shuffle(ms); calm = [i for i in ms if S.i['meshes'][i]['pose'] not in ('cheer',)]
    for row in range(4):
        y, z = -row * .3, row * .85
        floor(y, z - .45, z + .4); view.mesh('st', np.array([[-8, y - .3, z + .4], [8, y - .3, z + .4], [8, y, z + .4], [-8, y, z + .4]]), np.array([[0, 1, 2], [0, 2, 3]]), np.tile((.12, .12, .13), (4, 1)))
        for c in range(-4, 5):
            o = np.array([c * .5, y, z]); chair(o); k = (row * 9 + c + 4); i = (calm if row < 1 else ms)[k % len(calm if row < 1 else ms)]; S.put(i, rot((0, 1, 0), r.uniform(-6, 6)), o + [r.uniform(-.02, .02), 0, 0], lod=lod, seed=k, who=False if k % 3 else True)
    floor(-1.4, 2.95, 30, 20); view.shoot(out, [.27, 1.62, -.95], [.2, .25, 3.2], 2000, 1200, 62)


def lods(S, out):
    for k, (w, p) in enumerate((('f1', 'relaxed'), ('m2', 'relaxed'), ('f2', 'clap'))):
        for l in range(3): S.put(S.find(w, p, 'seat'), rot((0, 1, 0), 25), [k * 3 + l * .9, 0, 0], lod=l, seed=k + 3); S.put(S.find(w, p, 'seat'), rot((0, 1, 0), 200), [k * 3 + l * .9, -1.6, 0], lod=l, seed=k + 3)
    view.shoot(out, [3.9, -.15, 30], [3.9, -.15, 0], 2400, 950, ortho=9)


def far(S, out):
    """Ред: мрежа, фигура, мрежа, фигура...; горе наравно, долу от 35°."""
    P = [0, 2, 5, 7, 8, 14, 16, 17]; im = []
    for el in ELEV:
        for yaw in (20, 200):
            view.reset(); view.studio(); S.mat = None; b = np.array([0, np.sin(np.radians(el)), np.cos(np.radians(el))]); a0 = np.array([6., .9, 0]); eye = a0 + b * 400
            for k, i in enumerate(P):
                f = S.far[i]; q = (S.find(f['who'], f['pose'], f['kind'])); S.put(q, rot((0, 1, 0), yaw), [k * 1.6, 0, 0], seed=k + 3, lod=1); S.card(i, [k * 1.6 + .75, 0, 0], yaw, np.array([k * 1.6 + .75, 0, 0]) + b * 400, seed=k + 3)
            view.shoot(f'{WORK}/t.png', eye, a0, 1800, 315, ortho=12.9); im.append(Image.open(f'{WORK}/t.png').convert('RGB'))
    o = Image.new('RGB', (1800, 315 * 4)); [o.paste(x, (0, 315 * i)) for i, x in enumerate(im)]; o.save(out)


def standing(S, out):
    st = [i for i, m in enumerate(S.i['meshes']) if m['kind'] == 'stand']; r = np.random.default_rng(2); floor(0, -4, 6)
    for k, i in enumerate(st): S.put(i, rot((0, 1, 0), r.uniform(-22, 22)), [(k % 6 - 2.5) * .78 + (k // 6) * .35, 0, -(k // 6) * .9], seed=k + 5)
    view.shoot(out, [.6, 1.7, 6.2], [0, .95, 0], 2000, 1000, 42)


def band(S, out):
    floor(0, -4, 6)
    for w, p, x, z, a in (('f5', 'singer', 0, 1.2, 0), ('m6', 'guitar', -1.7, .5, 12), ('m4', 'bass', 1.75, .4, -14), ('f3', 'keys', -2.6, -1.2, 24), ('m5', 'drums', .45, -1.4, 0)): S.put(S.find(w, p, 'band'), rot((0, 1, 0), a), [x, 0, z], seed=len(p) + 1)
    view.shoot(out, [.8, 1.5, 7.6], [-.1, .95, 0], 2000, 1000, 40)


if __name__ == '__main__':
    os.makedirs(sys.argv[1], exist_ok=True); F = dict(backs=backs, sides=sides, faces=faces, seated=seated, block=block, lods=lods, far=far, standing=standing, band=band); suf = '-lite' if '--lite' in sys.argv else ''
    S = Set(suf)
    for n in [a for a in sys.argv[2:] if a != '--lite'] or F: view.reset(); view.studio(); S.mat = None; F[n](S, f'{sys.argv[1]}/{n}{suf}.png'); print(n, flush=True)

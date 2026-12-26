"""Развивка в метри: шевове между парчетата, после подреждане на островите в едно поле."""
import bpy
import numpy as np
import cloth


def _obj(v, t):
    me = bpy.data.meshes.new('u'); me.vertices.add(len(v)); me.vertices.foreach_set('co', v.astype(np.float32).ravel())
    me.loops.add(t.size); me.loops.foreach_set('vertex_index', t.astype(np.int32).ravel())
    me.polygons.add(len(t)); me.polygons.foreach_set('loop_start', np.arange(0, t.size, 3, dtype=np.int32)); me.update(calc_edges=True)
    o = bpy.data.objects.new('u', me); bpy.context.scene.collection.objects.link(o)
    bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o
    return o, me


def islands(uv_ids):
    """uv_ids: (m,3) клинове; връща номер на остров за всеки триъгълник."""
    n = uv_ids.max() + 1; lab = np.arange(n); e = cloth.edges(uv_ids)
    while True:
        o = lab.copy(); m = np.minimum(lab[e[:, 0]], lab[e[:, 1]]); np.minimum.at(lab, e[:, 0], m); np.minimum.at(lab, e[:, 1], m); lab = lab[lab]
        if (o == lab).all(): break
    return np.unique(lab[uv_ids[:, 0]], return_inverse=True)[1]


def wedges(t, uv, key=None):
    """Слива ъглите с един връх и една точка в развивката. Връща клинове за лице, връх и uv на клин."""
    k = np.c_[t.ravel(), np.round(uv.reshape(-1, 2) * 1e5).astype(np.int64)]
    if key is not None: k = np.c_[k, np.repeat(key, 3)]
    _, i, inv = np.unique(k, axis=0, return_index=True, return_inverse=True)
    return inv.reshape(-1, 3), t.ravel()[i], uv.reshape(-1, 2)[i]


def area3(v, t): return np.linalg.norm(np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]]), axis=1) / 2
def area2(u): return ((u[:, 1, 0] - u[:, 0, 0]) * (u[:, 2, 1] - u[:, 0, 1]) - (u[:, 2, 0] - u[:, 0, 0]) * (u[:, 1, 1] - u[:, 0, 1])) / 2


def metric(v, t, uv, chart):
    """Всеки остров в истински размер и без огледало."""
    w, _, _ = wedges(t, uv, chart); isl = islands(w); uv = uv.copy()
    for i in range(isl.max() + 1):
        k = isl == i; a = area2(uv[k]); s = a.sum()
        if s < 0: uv[k, :, 0] *= -1
        uv[k] *= np.sqrt(area3(v, t[k]).sum() / max(abs(a).sum(), 1e-12))
    return uv, isl


def unwrap(v, t, chart, seams=None, method='MINIMUM_STRETCH'):
    """seams: двойки върхове, по които се реже допълнително."""
    o, me = _obj(v, t)
    en = np.empty(len(me.edges) * 2, int); me.edges.foreach_get('vertices', en); en = np.sort(en.reshape(-1, 2), 1)
    cut = {}
    f = np.repeat(np.arange(len(t)), 3); a = np.sort(np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]]), 1); ff = np.tile(np.arange(len(t)), 3)
    for (x, y), k in zip(a.tolist(), ff.tolist()): cut.setdefault((x, y), set()).add(int(chart[k]))
    S = set(map(tuple, np.sort(np.asarray(seams), 1).tolist())) if seams is not None and len(seams) else set()
    me.edges.foreach_set('use_seam', np.array([len(cut.get((x, y), ())) > 1 or (x, y) in S for x, y in en.tolist()]))
    me.uv_layers.new(name='uv')
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    try: bpy.ops.uv.unwrap(method=method, margin=.01)
    except TypeError: bpy.ops.uv.unwrap(method='ANGLE_BASED', margin=.01)
    bpy.ops.object.mode_set(mode='OBJECT')
    uv = np.empty(len(me.loops) * 2, np.float32); me.uv_layers['uv'].data.foreach_get('uv', uv)
    bpy.data.objects.remove(o); bpy.data.meshes.remove(me)
    return metric(v, t, uv.reshape(-1, 3, 2).astype(float), chart)[0]


def pack(v, t, uv, chart, margin):
    """Подрежда островите (вече в желания мащаб) в единичния квадрат; връща uv и мащаба."""
    o, me = _obj(v, t); l = me.uv_layers.new(name='uv'); l.data.foreach_set('uv', uv.astype(np.float32).ravel())
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.context.scene.tool_settings.use_uv_select_sync = True
    bpy.ops.uv.pack_islands(rotate=True, rotate_method='CARDINAL', scale=True, margin_method='FRACTION', margin=margin, shape_method='CONCAVE')
    bpy.ops.object.mode_set(mode='OBJECT')
    r = np.empty(len(me.loops) * 2, np.float32); me.uv_layers['uv'].data.foreach_get('uv', r); r = r.reshape(-1, 3, 2).astype(float)
    bpy.data.objects.remove(o); bpy.data.meshes.remove(me)
    return r, np.sqrt(abs(area2(r)).sum() / abs(area2(uv)).sum())

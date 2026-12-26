"""Картинки за проверка: Cycles на процесора, малко семпли."""
import bpy, numpy as np
from mathutils import Vector


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene
    s.render.engine = 'CYCLES'
    c = s.cycles
    c.device = 'CPU'; c.samples = 24; c.use_denoising = False; c.max_bounces = 3; c.diffuse_bounces = 2; c.transparent_max_bounces = 8
    s.view_settings.view_transform = 'Standard'
    s.render.threads_mode = 'FIXED'; s.render.threads = 4
    return s


def yup(v):
    """Нашата y-нагоре към z-нагоре на Blender."""
    v = np.asarray(v, float)
    return np.stack([v[:, 0], -v[:, 2], v[:, 1]], 1)


def mesh(name, v, faces, colors=None, smooth=True, mat=None, uv=None, normals=None):
    """faces: списък от многоъгълници или (n,3) масив; colors: (върхове, 3) линейни; uv: (ъгли, 2)."""
    m = bpy.data.meshes.new(name)
    v = yup(v)
    if isinstance(faces, np.ndarray) and faces.ndim == 2:
        k = faces.shape[1]
        m.vertices.add(len(v)); m.vertices.foreach_set('co', v.astype(np.float32).ravel())
        m.loops.add(faces.size); m.loops.foreach_set('vertex_index', faces.astype(np.int32).ravel())
        m.polygons.add(len(faces)); m.polygons.foreach_set('loop_start', np.arange(0, faces.size, k, dtype=np.int32))
        m.update(calc_edges=True)
    else:
        m.from_pydata(v.tolist(), [], [list(map(int, f)) for f in faces])
    m.polygons.foreach_set('use_smooth', np.full(len(m.polygons), smooth))
    if colors is not None:
        a = m.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
        a.data.foreach_set('color', np.c_[colors, np.ones(len(v))].astype(np.float32).ravel())
    if uv is not None:
        l = m.uv_layers.new(name='uv'); l.data.foreach_set('uv', np.asarray(uv, np.float32).ravel())
    if normals is not None:
        m.normals_split_custom_set_from_vertices(yup(normals).tolist())
    o = bpy.data.objects.new(name, m)
    bpy.context.scene.collection.objects.link(o)
    if mat is None and colors is not None: mat = vcol()
    if mat: m.materials.append(mat)
    return o


def vcol():
    m = bpy.data.materials.get('vcol')
    if m: return m
    m = bpy.data.materials.new('vcol'); m.use_nodes = True
    n = m.node_tree.nodes; b = n['Principled BSDF']; b.inputs['Roughness'].default_value = .7
    a = n.new('ShaderNodeVertexColor'); a.layer_name = 'Col'
    m.node_tree.links.new(a.outputs[0], b.inputs['Base Color'])
    return m


def studio(strength=1.0, bg=.35):
    s = bpy.context.scene
    w = bpy.data.worlds.new('w'); s.world = w; w.use_nodes = True
    w.node_tree.nodes['Background'].inputs[0].default_value = (bg, bg, bg * 1.08, 1)
    l = bpy.data.lights.new('k', 'SUN'); l.energy = 2.6 * strength; l.angle = .3
    o = bpy.data.objects.new('k', l); s.collection.objects.link(o)
    o.rotation_euler = Vector((.55, .9, .35)).normalized().to_track_quat('Z', 'Y').to_euler()
    o.rotation_euler = Vector((-.6, -1, 1.1)).to_track_quat('Z', 'Y').to_euler()


def shoot(path, eye, at, w=640, h=640, fov=30, ortho=None):
    s = bpy.context.scene
    c = bpy.data.objects.get('cam')
    if not c:
        c = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); s.collection.objects.link(c)
    s.camera = c
    e, a = Vector(yup([eye])[0]), Vector(yup([at])[0])
    c.location = e
    c.rotation_euler = (e - a).to_track_quat('Z', 'Y').to_euler()
    c.data.clip_start = .01
    if ortho: c.data.type = 'ORTHO'; c.data.ortho_scale = ortho
    else: c.data.type = 'PERSP'; c.data.angle = np.radians(fov)
    s.render.resolution_x, s.render.resolution_y = w, h
    s.render.filepath = path
    s.render.image_settings.file_format = 'PNG'
    bpy.ops.render.render(write_still=True)

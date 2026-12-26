"""Материал и палитра за проверките: същото смесване, което прави шейдърът на енджина."""
import bpy
import numpy as np
import view

lin = lambda h: ((np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)]) / 255.) ** 2.2)
SKINS = ['f0c9ae', 'e3b18f', 'd79f7c', 'b97e58', '8a5a3c', '5c3a28', 'f3d3bd']
HAIRS = ['1c1512', '2e2018', '4a3222', '6d4a2c', 'a07a48', '8d8a86', 'c9c4bc', '5a2a1c']
TOPS = [('b23a34', 'f0ece4'), ('2f4a78', 'e6e2da'), ('e9e5dd', '39424e'), ('3b3f45', 'd8d4cc'), ('5e7a56', 'f1ead8'), ('c78a3a', '2b2a2c'), ('7a4a6e', 'efe3ee'), ('8fa9bf', 'f4f4f2'), ('24262b', 'b5b0a6'), ('4e8c8a', 'f0ead8')]
BOTTOMS = [('33415e', 'c8a56a'), ('22252c', '888888'), ('6b6256', 'dddddd'), ('4a5a78', 'c8a56a'), ('3a3a3e', 'aaaaaa')]
WHO = {'f1': (0, 4), 'f2': (5, 0), 'f3': (1, 2), 'f4': (6, 5), 'f5': (1, 0), 'f6': (3, 1), 'm1': (0, 3), 'm2': (2, 1), 'm3': (6, 5), 'm4': (5, 0), 'm5': (1, 0), 'm6': (2, 2)}


def palette(seed, who=None):
    r = np.random.default_rng(seed)
    sk, ha = WHO[who] if who else (r.integers(len(SKINS)), r.integers(len(HAIRS)))
    t = TOPS[r.integers(len(TOPS))]; b = BOTTOMS[r.integers(len(BOTTOMS))]; h = lin(HAIRS[ha])
    A = np.array([lin(SKINS[sk]), h, lin(t[0]), lin(b[0]), lin(['2a2a2e', 'e6e4e0', '5a4030'][r.integers(3)]), lin(['ecebe6', '2b2d33', '9aa0a6'][r.integers(3)]), lin('0c0c0e'), lin('dfe8ff'), lin('b0522a'), lin('b9b4a6')])
    B = np.array([h, h, lin(t[1]), lin(b[1]), lin('e8e6e0'), lin('888888'), lin('333333'), lin('ffffff'), lin('e8d8b8'), lin('eeeeee')])
    return A, B


def material(name, nrm, msk):
    """nrm: (h,w,3) nx, сянка, ny; msk: (h,w,3) втори цвят, червено, бяло; 0..1, ред 0 горе."""
    def img(n, a):
        i = bpy.data.images.new(n, a.shape[1], a.shape[0], float_buffer=True); i.colorspace_settings.name = 'Non-Color'
        i.pixels.foreach_set(np.concatenate([a[::-1], np.ones((*a.shape[:2], 1))], 2).astype(np.float32).ravel()); return i
    m = bpy.data.materials.new(name); m.use_nodes = True; n, l = m.node_tree.nodes, m.node_tree.links; bs = n['Principled BSDF']
    def tex(i): t = n.new('ShaderNodeTexImage'); t.image = i; return t
    def sep(o): s = n.new('ShaderNodeSeparateColor'); l.new(o, s.inputs[0]); return s.outputs
    def math(op, a, b): x = n.new('ShaderNodeMath'); x.operation = op; [l.new(v, x.inputs[k]) if not isinstance(v, (int, float)) else setattr(x.inputs[k], 'default_value', v) for k, v in enumerate((a, b))]; return x.outputs[0]
    def mix(f, a, b, mode='MIX'):
        x = n.new('ShaderNodeMix'); x.data_type = 'RGBA'; x.blend_type = mode; x.clamp_result = False
        for k, v in ((0, f), (6, a), (7, b)):
            if isinstance(v, (tuple, float)): x.inputs[k].default_value = v
            else: l.new(v, x.inputs[k])
        return x.outputs[2]
    def att(k): a = n.new('ShaderNodeVertexColor'); a.layer_name = k; return a.outputs[0]
    N, M = sep(tex(img(name + 'n', nrm)).outputs[0]), sep(tex(img(name + 'm', msk)).outputs[0]); aux = sep(att('Aux'))
    c = mix(math('MULTIPLY', M[1], aux[1]), att('Col'), (.62, .30, .27, 1), 'MULTIPLY')
    c = mix(M[2], c, (.72, .70, .67, 1)); c = mix(M[0], c, att('Col2'))
    # косми отблизо (в енджина: strands() от README): шум по ъгъла около темето, дълъг по косъма
    st = n.new('ShaderNodeUVMap'); st.uv_map = 'strand'; sx = n.new('ShaderNodeSeparateXYZ'); l.new(st.outputs[0], sx.inputs[0]); lines = 0.
    for f, a in ((140., .34), (380., .34)):
        v = n.new('ShaderNodeCombineXYZ'); l.new(math('MULTIPLY', sx.outputs[0], f), v.inputs[0]); l.new(math('MULTIPLY', sx.outputs[1], 14.), v.inputs[1]); t = n.new('ShaderNodeTexNoise'); t.inputs['Scale'].default_value = 1.; t.inputs['Detail'].default_value = 0.; l.new(v.outputs[0], t.inputs['Vector']); lines = math('ADD', math('MULTIPLY', math('SUBTRACT', t.outputs[0], .5), a * 2.6), lines)
    hair = math('ADD', math('MULTIPLY', lines, aux[2]), 1.)
    s = math('MULTIPLY', math('MULTIPLY', math('MULTIPLY', N[1], 2.), hair), aux[0]); g = n.new('ShaderNodeCombineColor'); [l.new(s, g.inputs[k]) for k in range(3)]
    c = mix(1., c, g.outputs[0], 'MULTIPLY'); l.new(c, bs.inputs['Base Color'])
    nc = n.new('ShaderNodeCombineColor'); l.new(N[0], nc.inputs[0]); l.new(N[2], nc.inputs[1])
    z = math('SQRT', math('SUBTRACT', 1., math('ADD', math('POWER', math('SUBTRACT', math('MULTIPLY', N[0], 2.), 1.), 2.), math('POWER', math('SUBTRACT', math('MULTIPLY', N[2], 2.), 1.), 2.))), 0.)
    l.new(math('ADD', math('MULTIPLY', z, .5), .5), nc.inputs[2])
    nm = n.new('ShaderNodeNormalMap'); nm.uv_map = 'uv'; l.new(nc.outputs[0], nm.inputs['Color']); l.new(nm.outputs[0], bs.inputs['Normal'])
    # както в енджина: задните страни не се рисуват
    ge = n.new('ShaderNodeNewGeometry'); tr = n.new('ShaderNodeBsdfTransparent'); ms = n.new('ShaderNodeMixShader')
    l.new(ge.outputs['Backfacing'], ms.inputs[0]); l.new(bs.outputs[0], ms.inputs[1]); l.new(tr.outputs[0], ms.inputs[2]); l.new(ms.outputs[0], n['Material Output'].inputs['Surface'])
    bs.inputs['Roughness'].default_value = .62; bs.inputs['Specular IOR Level'].default_value = .3
    return m


def person(name, pos, nor, tri, uv, region, ao, mat, pal, strand=None):
    A, B = pal; region = np.asarray(region, int)
    o = view.mesh(name, pos, np.asarray(tri), A[region], mat=mat, uv=uv[np.asarray(tri).ravel()], normals=nor)
    me = o.data
    for k, a in (('Col2', B[region]), ('Aux', np.stack([.35 + .65 * ao, (region == 0) * 1., (region == 1) * 1. * (strand is not None)], 1))):
        x = me.color_attributes.new(k, 'FLOAT_COLOR', 'POINT'); x.data.foreach_set('color', np.c_[a, np.ones(len(a))].astype(np.float32).ravel())
    l = me.uv_layers.new(name='strand'); l.data.foreach_set('uv', (strand if strand is not None else np.zeros((len(pos), 2)))[np.asarray(tri).ravel()].astype(np.float32).ravel()); me.uv_layers['uv'].active = True
    return o

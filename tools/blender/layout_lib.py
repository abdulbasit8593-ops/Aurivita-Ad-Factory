# Layout (blocking) videos for HappyWan: simple sets, stand-in people and per-shot cameras with hard cuts.
# Runs inside Blender 5.x (through the MCP add-on's socket, or blender -b --python). Everything is built from a JSON
# spec (see tools/blender/README.md): no hand work in Blender, so a layout can be rebuilt after any change.
#
# Conventions: metres; +Z up; a person "faces" -Y in their own frame (so face=0 means looking toward -Y, face=90
# toward +X, face=180 toward +Y, face=-90 toward -X). A person's left hand side is their local +X.
import bpy, bmesh, math, json, os
from mathutils import Vector, Matrix, Euler

# ---------------------------------------------------------------- colours / materials
def _lin(c):
    c = c / 255.0
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

def hexcol(h, a=1.0):
    h = h.lstrip('#')
    return (_lin(int(h[0:2], 16)), _lin(int(h[2:4], 16)), _lin(int(h[4:6], 16)), a)

_MATS = {}
def mat(color, emit=0.0, rough=0.85, name=None):
    key = (color, emit, rough)
    if key in _MATS and _MATS[key].name in bpy.data.materials:
        return _MATS[key]
    m = bpy.data.materials.new(name or f"m_{color.lstrip('#')}_{emit}")
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get('Principled BSDF')
    rgba = hexcol(color)
    bsdf.inputs['Base Color'].default_value = rgba
    bsdf.inputs['Roughness'].default_value = rough
    if emit:
        bsdf.inputs['Emission Color'].default_value = rgba
        bsdf.inputs['Emission Strength'].default_value = emit
    m.diffuse_color = rgba  # Workbench "Material" colour
    _MATS[key] = m
    return m

# ---------------------------------------------------------------- scene / render
def reset_scene():
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    for coll in (bpy.data.meshes, bpy.data.materials, bpy.data.cameras, bpy.data.lights, bpy.data.curves, bpy.data.actions):
        for d in list(coll):
            coll.remove(d)
    sc = bpy.context.scene
    for m in list(sc.timeline_markers):
        sc.timeline_markers.remove(m)
    _MATS.clear()

def setup_render(spec):
    sc = bpy.context.scene
    fps = int(spec.get('fps', 24))
    w, h = spec.get('res', [720, 1280])
    sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = w, h, 100
    sc.render.fps, sc.render.fps_base = fps, 1.0
    sc.frame_start = 0
    sc.frame_end = int(round(spec['duration'] * fps)) - 1
    look = spec.get('look', 'eevee')
    if look == 'workbench':
        sc.render.engine = 'BLENDER_WORKBENCH'
        sh = sc.display.shading
        sh.light = 'STUDIO'
        sh.color_type = 'MATERIAL'
        sh.show_shadows = False
        sh.show_cavity = False
        sh.show_object_outline = False
        sh.show_specular_highlight = False
        if hasattr(sh, 'use_dof'):
            sh.use_dof = False
        sc.display.render_aa = '8'
    else:
        sc.render.engine = 'BLENDER_EEVEE_NEXT' if 'BLENDER_EEVEE_NEXT' in [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items] else 'BLENDER_EEVEE'
        ee = sc.eevee
        for k, v in (('taa_render_samples', 16), ('use_shadows', True), ('use_raytracing', False)):
            if hasattr(ee, k):
                setattr(ee, k, v)
    sc.view_settings.view_transform = 'Standard'
    sc.view_settings.look = 'None'
    sc.render.use_motion_blur = False
    world = sc.world or bpy.data.worlds.new('World')
    sc.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get('Background')
    amb = spec.get('ambient', {'color': '#20262b', 'strength': 0.6})
    bg.inputs['Color'].default_value = hexcol(amb['color'])
    bg.inputs['Strength'].default_value = amb['strength']
    world.color = hexcol(amb.get('clay', '#8c8c8c'))[:3]  # Workbench background
    # frames as PNG; the video is encoded afterwards with ffmpeg (Blender 5 moved video output behind media_type)
    if hasattr(sc.render.image_settings, 'media_type'):
        sc.render.image_settings.media_type = 'IMAGE'
    sc.render.image_settings.file_format = 'PNG'
    sc.render.image_settings.color_mode = 'RGB'

# ---------------------------------------------------------------- primitives
def _link(o, coll=None):
    (coll or bpy.context.scene.collection).objects.link(o)
    return o

def _mesh_obj(name, bm, mats):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for m in mats:
        me.materials.append(m)
    for p in me.polygons:
        p.use_smooth = True
    return _link(bpy.data.objects.new(name, me))

def box(name, size, loc, rot=(0, 0, 0), color='#808080', emit=0.0, bevel=0.0):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    o = _mesh_obj(name, bm, [mat(color, emit)])
    for p in o.data.polygons:
        p.use_smooth = False
    o.location = loc
    o.rotation_euler = Euler([math.radians(a) for a in rot])
    if bevel:
        b = o.modifiers.new('bev', 'BEVEL'); b.width = bevel; b.segments = 2
    return o

def cylinder(name, r, depth, loc, rot=(0, 0, 0), color='#808080', segs=24, emit=0.0):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r, radius2=r, depth=depth)
    o = _mesh_obj(name, bm, [mat(color, emit)])
    o.location = loc
    o.rotation_euler = Euler([math.radians(a) for a in rot])
    return o

def sphere(name, r, loc, color='#808080', emit=0.0, scale=(1, 1, 1)):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=20, v_segments=12, radius=r)
    o = _mesh_obj(name, bm, [mat(color, emit)])
    o.location = loc
    o.scale = scale
    return o

def disc(name, r, loc, color='#808080', z_rot=0):
    bm = bmesh.new()
    bmesh.ops.create_circle(bm, cap_ends=True, segments=48, radius=r)
    o = _mesh_obj(name, bm, [mat(color)])
    o.location = loc
    o.rotation_euler = (0, 0, math.radians(z_rot))
    return o

def point_light(name, loc, color='#ffb36b', power=150, radius=0.05):
    ld = bpy.data.lights.new(name, 'POINT')
    ld.color = hexcol(color)[:3]
    ld.energy = power
    ld.shadow_soft_size = radius
    return _place(bpy.data.objects.new(name, ld), loc)

def _place(o, loc):
    _link(o)
    o.location = loc
    return o

def area_light(name, loc, rot, size=2.0, color='#ffffff', power=200):
    ld = bpy.data.lights.new(name, 'AREA')
    ld.size = size
    ld.color = hexcol(color)[:3]
    ld.energy = power
    o = _place(bpy.data.objects.new(name, ld), loc)
    o.rotation_euler = Euler([math.radians(a) for a in rot])
    return o

# ---------------------------------------------------------------- stand-in people
# Proportions for a 1.80 m man; scaled by height/1.80. Directions in the person's own frame (front = -Y, left = +X).
BONES = dict(torso=0.50, neck=0.10, head=0.09, uarm=0.30, farm=0.27, hand=0.07, thigh=0.45, shin=0.44, foot=0.16)
SHOULDER = (0.19, 0.0, -0.05)
HIP = (0.095, 0.0, -0.03)

def _u(v):
    v = Vector(v)
    return v.normalized() if v.length > 1e-6 else Vector((0, 0, -1))

# Each pose: pelvis position and limb directions. Optional 'turn' (deg, torso yaw), 'rot' (deg, whole body
# rotation about the pelvis, e.g. lying down) and 'head_yaw'/'head_pitch' (deg).
POSES = {
    'stand':       dict(pelvis=(0, 0, 1.0), torso=(0, 0, 1), head=(0, 0, 1),
                        uarm_L=(0.18, 0.02, -1), farm_L=(0.04, -0.12, -1), uarm_R=(-0.18, 0.02, -1), farm_R=(-0.04, -0.12, -1),
                        thigh_L=(0.04, 0, -1), shin_L=(0, 0.02, -1), thigh_R=(-0.04, 0, -1), shin_R=(0, 0.02, -1)),
    'stand_hands_front': dict(pelvis=(0, 0, 1.0), torso=(0, 0, 1), head=(0, 0, 1),
                        uarm_L=(0.15, -0.15, -1), farm_L=(-0.6, -0.9, -0.2), uarm_R=(-0.15, -0.15, -1), farm_R=(0.6, -0.9, -0.2),
                        thigh_L=(0.04, 0, -1), shin_L=(0, 0.02, -1), thigh_R=(-0.04, 0, -1), shin_R=(0, 0.02, -1)),
    'sit_lean':    dict(pelvis=(0, 0.04, 0.53), torso=(0, -0.75, 1), head=(0, -0.05, 1),
                        uarm_L=(0.12, -0.55, -1), farm_L=(-0.35, -1, 0.15), uarm_R=(-0.12, -0.55, -1), farm_R=(0.35, -1, 0.15),
                        thigh_L=(0.14, -1, 0.03), shin_L=(0.02, 0.12, -1), thigh_R=(-0.14, -1, 0.03), shin_R=(-0.02, 0.12, -1)),
    'sit_upright': dict(pelvis=(0, 0.04, 0.53), torso=(0, -0.08, 1), head=(0, 0, 1),
                        uarm_L=(0.1, -0.35, -1), farm_L=(-0.1, -1, -0.1), uarm_R=(-0.1, -0.35, -1), farm_R=(0.1, -1, -0.1),
                        thigh_L=(0.12, -1, 0.03), shin_L=(0.02, 0.08, -1), thigh_R=(-0.12, -1, 0.03), shin_R=(-0.02, 0.08, -1)),
    'crouch':      dict(pelvis=(0, 0.10, 0.43), torso=(0, -0.45, 1), head=(0, 0.1, 1),
                        uarm_L=(0.2, -0.55, -1), farm_L=(-0.25, -1, -0.05), uarm_R=(-0.2, -0.55, -1), farm_R=(0.25, -1, -0.05),
                        thigh_L=(0.25, -1, 0.3), shin_L=(0.0, 0.4, -1), thigh_R=(-0.25, -1, 0.3), shin_R=(0.0, 0.4, -1),
                        foot=(0, -1, -0.6)),
    'reach_down':  dict(pelvis=(0, 0.06, 0.98), torso=(0, -0.55, 1), head=(0, -0.7, 1),
                        uarm_L=(0.18, 0.02, -1), farm_L=(0.04, -0.12, -1), uarm_R=(-0.05, -0.8, -1), farm_R=(0.0, -0.3, -1),
                        thigh_L=(0.05, 0, -1), shin_L=(0, 0.02, -1), thigh_R=(-0.05, 0, -1), shin_R=(0, 0.02, -1)),
    'sit_table':   dict(pelvis=(0, 0.04, 0.53), torso=(0, -0.25, 1), head=(0, -0.05, 1),
                        uarm_L=(0.15, -0.55, -0.8), farm_L=(-0.35, -1, 0.0), uarm_R=(-0.15, -0.55, -0.8), farm_R=(0.35, -1, 0.0),
                        thigh_L=(0.12, -1, 0.03), shin_L=(0.02, 0.08, -1), thigh_R=(-0.12, -1, 0.03), shin_R=(-0.02, 0.08, -1)),
    'sit_back':    dict(pelvis=(0, 0.06, 0.53), torso=(0, 0.2, 1), head=(0, 0.05, 1),
                        uarm_L=(0.2, 0.05, -1), farm_L=(-0.1, -1, -0.2), uarm_R=(-0.2, 0.05, -1), farm_R=(0.1, -1, -0.2),
                        thigh_L=(0.12, -1, 0.03), shin_L=(0.02, 0.08, -1), thigh_R=(-0.12, -1, 0.03), shin_R=(-0.02, 0.08, -1)),
    'arms_crossed': dict(pelvis=(0, 0, 1.0), torso=(0, 0, 1), head=(0, 0, 1),
                        uarm_L=(0.2, -0.35, -1), farm_L=(-1, -0.25, 0.15), uarm_R=(-0.2, -0.35, -1), farm_R=(1, -0.3, 0.2),
                        thigh_L=(0.05, 0, -1), shin_L=(0, 0.02, -1), thigh_R=(-0.05, 0, -1), shin_R=(0, 0.02, -1)),
    'walk':        dict(pelvis=(0, 0, 0.98), torso=(0, -0.08, 1), head=(0, -0.05, 1),
                        uarm_L=(0.15, 0.3, -1), farm_L=(0.03, 0.1, -1), uarm_R=(-0.15, -0.3, -1), farm_R=(-0.03, -0.4, -1),
                        thigh_L=(0.05, -0.35, -1), shin_L=(0, 0.1, -1), thigh_R=(-0.05, 0.3, -1), shin_R=(0, 0.45, -1)),
    'kneel':       dict(pelvis=(0, 0.1, 0.62), torso=(0, -0.15, 1), head=(0, 0, 1),
                        uarm_L=(0.15, -0.4, -1), farm_L=(-0.1, -1, -0.1), uarm_R=(-0.2, -0.1, -1), farm_R=(0.0, -0.4, -1),
                        thigh_L=(0.12, -1, -0.15), shin_L=(0.0, 0.0, -1), thigh_R=(-0.12, 0.1, -1), shin_R=(0.0, 1, -0.05)),
    'hold_front':  dict(pelvis=(0, 0, 1.0), torso=(0, -0.03, 1), head=(0, -0.25, 1),
                        uarm_L=(0.12, -0.25, -1), farm_L=(-0.3, -1, 0.35), uarm_R=(-0.12, -0.25, -1), farm_R=(0.3, -1, 0.35),
                        thigh_L=(0.05, 0, -1), shin_L=(0, 0.02, -1), thigh_R=(-0.05, 0, -1), shin_R=(0, 0.02, -1)),
    'phone_ear':   dict(pelvis=(0, 0, 1.0), torso=(0, 0, 1), head=(0.1, 0, 1),
                        uarm_L=(0.18, 0.02, -1), farm_L=(0.04, -0.12, -1), uarm_R=(-0.55, -0.2, -0.3), farm_R=(0.35, 0.05, 1),
                        thigh_L=(0.05, 0, -1), shin_L=(0, 0.02, -1), thigh_R=(-0.05, 0, -1), shin_R=(0, 0.02, -1)),
    'lean_counter': dict(pelvis=(0, 0.05, 0.95), torso=(0, 0.08, 1), head=(0, -0.05, 1),
                        uarm_L=(0.3, 0.4, -1), farm_L=(0.05, 0.3, -1), uarm_R=(-0.3, 0.4, -1), farm_R=(-0.05, 0.3, -1),
                        thigh_L=(0.06, -0.15, -1), shin_L=(0, -0.05, -1), thigh_R=(-0.06, -0.15, -1), shin_R=(0, -0.05, -1)),
    'hand_out':    dict(pelvis=(0, 0, 1.0), torso=(0, -0.05, 1), head=(0, -0.05, 1),
                        uarm_L=(0.18, 0.02, -1), farm_L=(0.04, -0.12, -1), uarm_R=(-0.1, -0.8, -0.6), farm_R=(0.05, -1, 0.05),
                        thigh_L=(0.05, 0, -1), shin_L=(0, 0.02, -1), thigh_R=(-0.05, 0, -1), shin_R=(0, 0.02, -1)),
    'point':       dict(pelvis=(0, 0, 1.0), torso=(0, -0.05, 1), head=(0, -0.1, 1),
                        uarm_L=(0.18, 0.02, -1), farm_L=(0.04, -0.12, -1), uarm_R=(-0.25, -1, 0.1), farm_R=(-0.1, -1, 0.05),
                        thigh_L=(0.05, 0, -1), shin_L=(0, 0.02, -1), thigh_R=(-0.05, 0, -1), shin_R=(0, 0.02, -1)),
    'hands_hips':  dict(pelvis=(0, 0, 1.0), torso=(0, 0, 1), head=(0, 0, 1),
                        uarm_L=(0.7, 0.1, -0.7), farm_L=(-0.75, -0.1, -0.6), uarm_R=(-0.7, 0.1, -0.7), farm_R=(0.75, -0.1, -0.6),
                        thigh_L=(0.05, 0, -1), shin_L=(0, 0.02, -1), thigh_R=(-0.05, 0, -1), shin_R=(0, 0.02, -1)),
    'guard':       dict(pelvis=(0, 0, 0.95), torso=(0, -0.12, 1), head=(0, -0.1, 1), turn=-25,
                        uarm_L=(0.25, -0.5, -0.8), farm_L=(-0.25, -0.35, 1), uarm_R=(-0.25, -0.3, -0.9), farm_R=(0.25, -0.35, 1),
                        thigh_L=(0.18, -0.25, -1), shin_L=(0.0, 0.05, -1), thigh_R=(-0.18, 0.3, -1), shin_R=(0.0, 0.1, -1)),
    'hook_left':   dict(pelvis=(0, 0, 0.93), torso=(0.05, -0.2, 1), head=(0, -0.15, 1), turn=40,
                        uarm_L=(0.75, -0.65, 0.0), farm_L=(-0.9, -0.6, 0.05), uarm_R=(-0.25, -0.3, -0.9), farm_R=(0.25, -0.35, 1),
                        thigh_L=(0.22, -0.3, -1), shin_L=(0.0, 0.05, -1), thigh_R=(-0.2, 0.35, -1), shin_R=(0.0, 0.1, -1)),
    'recoil':      dict(pelvis=(0, 0, 0.95), torso=(-0.25, 0.35, 1), head=(-0.5, 0.25, 1), head_yaw=-35,
                        uarm_L=(0.45, 0.1, -1), farm_L=(0.2, -0.2, -1), uarm_R=(-0.55, 0.2, -1), farm_R=(-0.25, -0.1, -1),
                        thigh_L=(0.15, -0.1, -1), shin_L=(0.0, 0.1, -1), thigh_R=(-0.15, 0.2, -1), shin_R=(0.0, 0.1, -1)),
    'lie_back':    dict(pelvis=(0, 0, 1.0), torso=(0, 0, 1), head=(0.12, 0, 1), head_yaw=25, rot=(-90, 0, 0), lift=0.13,
                        uarm_L=(0.55, 0.1, -1), farm_L=(0.3, -0.2, -1), uarm_R=(-0.45, 0.0, -1), farm_R=(-0.6, 0.2, -0.6),
                        thigh_L=(0.1, 0, -1), shin_L=(0.05, 0.05, -1), thigh_R=(-0.08, -0.15, -1), shin_R=(0.0, 0.2, -1)),
    'cheer':       dict(pelvis=(0, 0, 1.0), torso=(0, 0.05, 1), head=(0, 0.25, 1),
                        uarm_L=(0.45, -0.1, 1), farm_L=(0.15, 0, 1), uarm_R=(-0.45, -0.1, 1), farm_R=(-0.15, 0, 1),
                        thigh_L=(0.06, 0, -1), shin_L=(0, 0.02, -1), thigh_R=(-0.06, 0, -1), shin_R=(0, 0.02, -1)),
    'cheer_one':   dict(pelvis=(0, 0, 1.0), torso=(0, 0.0, 1), head=(0, 0.15, 1),
                        uarm_L=(0.3, -0.2, 1), farm_L=(0.05, 0, 1), uarm_R=(-0.18, 0.02, -1), farm_R=(-0.04, -0.12, -1),
                        thigh_L=(0.06, 0, -1), shin_L=(0, 0.02, -1), thigh_R=(-0.06, 0, -1), shin_R=(0, 0.02, -1)),
    'watch':       dict(pelvis=(0, 0, 1.0), torso=(0, -0.05, 1), head=(0, -0.1, 1),
                        uarm_L=(0.2, -0.3, -1), farm_L=(-0.3, -1, 0.5), uarm_R=(-0.2, -0.3, -1), farm_R=(0.3, -1, 0.5),
                        thigh_L=(0.08, 0, -1), shin_L=(0, 0.02, -1), thigh_R=(-0.08, 0, -1), shin_R=(0, 0.02, -1)),
}

def _yaw(v, deg):
    return Matrix.Rotation(math.radians(deg), 3, 'Z') @ v

def joints(pose_name, s=1.0, over=None):
    p = dict(POSES[pose_name])
    p.update(over or {})
    J = {}
    J['pelvis'] = Vector(p['pelvis']) * s
    turn = p.get('turn', 0)
    t = _u(p['torso'])
    J['chest'] = J['pelvis'] + t * BONES['torso'] * s
    J['head_base'] = J['chest'] + _u(p['head']) * BONES['neck'] * s
    J['head'] = J['head_base'] + _u(p['head']) * BONES['head'] * s
    for side, sx in (('L', 1), ('R', -1)):
        sh = J['chest'] + _yaw(Vector((SHOULDER[0] * sx, SHOULDER[1], SHOULDER[2])), turn) * s
        J['shoulder_' + side] = sh
        J['elbow_' + side] = sh + _yaw(_u(p['uarm_' + side]), turn) * BONES['uarm'] * s
        J['wrist_' + side] = J['elbow_' + side] + _yaw(_u(p['farm_' + side]), turn) * BONES['farm'] * s
        J['hand_' + side] = J['wrist_' + side] + _yaw(_u(p['farm_' + side]), turn) * BONES['hand'] * s * 0.7
        hp = J['pelvis'] + Vector((HIP[0] * sx, HIP[1], HIP[2])) * s
        J['hip_' + side] = hp
        J['knee_' + side] = hp + _u(p['thigh_' + side]) * BONES['thigh'] * s
        J['ankle_' + side] = J['knee_' + side] + _u(p['shin_' + side]) * BONES['shin'] * s
        J['toe_' + side] = J['ankle_' + side] + _u(p.get('foot', (0, -1, -0.25))) * BONES['foot'] * s
    rot = p.get('rot')
    if rot:
        R = Euler([math.radians(a) for a in rot]).to_matrix()
        piv = J['pelvis'].copy()
        for k in J:
            J[k] = piv + R @ (J[k] - piv)
    lift = p.get('lift')
    if lift is not None:  # put the lowest point at this height (lying down)
        low = min(v.z for v in J.values())
        for k in J:
            J[k].z += lift * s - low
    J['_head_yaw'] = p.get('head_yaw', 0) + turn
    J['_head_pitch'] = p.get('head_pitch', 0)
    J['_rot'] = rot
    return J

# material slots of a person: 0 skin, 1 top, 2 bottom, 3 hands, 4 shoes, 5 hair, 6 sleeves, 7 legs (lower)
SLOT = dict(skin=0, top=1, bottom=2, hands=3, shoes=4, hair=5, sleeve=6, shin=7)

def _seg(bm, p0, p1, r0, r1, slot, sx=1.0, sy=1.0, segs=14):
    d = p1 - p0
    L = max(d.length, 1e-4)
    res = bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r0, radius2=r1, depth=L)
    vs = res['verts']
    bmesh.ops.scale(bm, vec=Vector((sx, sy, 1.0)), verts=vs)
    R = Vector((0, 0, 1)).rotation_difference(d.normalized()).to_matrix().to_4x4()
    bmesh.ops.transform(bm, matrix=Matrix.Translation((p0 + p1) / 2) @ R, verts=vs)
    for f in {f for v in vs for f in v.link_faces}:
        f.material_index = slot

def _ball(bm, c, r, slot, scale=(1, 1, 1), rotz=0.0, rotx=0.0, half=False, u=16, v=10):
    res = bmesh.ops.create_uvsphere(bm, u_segments=u, v_segments=v, radius=r)
    vs = res['verts']
    if half:  # hair cap: flatten the lower half into the head
        for vt in vs:
            if vt.co.z < 0:
                vt.co.z *= 0.15
    bmesh.ops.scale(bm, vec=Vector(scale), verts=vs)
    M = Matrix.Translation(c) @ Matrix.Rotation(rotz, 4, 'Z') @ Matrix.Rotation(rotx, 4, 'X')
    bmesh.ops.transform(bm, matrix=M, verts=vs)
    for f in {f for v in vs for f in v.link_faces}:
        f.material_index = slot

def figure_bmesh(J, s=1.0, build=1.0, gloves=False, hair='short'):
    bm = bmesh.new()
    w = build  # shoulder/torso width factor (0.9 lean .. 1.2 heavy)
    # torso: pelvis -> chest, flattened front-to-back
    _seg(bm, J['pelvis'], J['chest'], 0.15 * s * w, 0.17 * s * w, SLOT['top'], sx=1.15, sy=0.72)
    _ball(bm, J['pelvis'], 0.155 * s * w, SLOT['bottom'], scale=(1.12, 0.78, 0.8))
    _ball(bm, J['chest'], 0.16 * s * w, SLOT['top'], scale=(1.2, 0.72, 0.55))
    _seg(bm, J['chest'], J['head_base'], 0.052 * s, 0.05 * s, SLOT['skin'])
    # head with a nose (shows where the face points) and a hair cap
    hy = math.radians(J['_head_yaw'])
    rx = math.radians(J['_rot'][0]) if J['_rot'] else 0.0
    _ball(bm, J['head'], 0.105 * s, SLOT['skin'], scale=(0.86, 1.0, 1.12), rotz=hy, rotx=rx)
    nose_dir = (Matrix.Rotation(rx, 3, 'X') @ (Matrix.Rotation(hy, 3, 'Z') @ Vector((0, -1, 0)))).normalized()
    up_dir = (Matrix.Rotation(rx, 3, 'X') @ Vector((0, 0, 1))).normalized()
    nb = J['head'] + nose_dir * 0.088 * s - up_dir * 0.005 * s
    _seg(bm, nb, nb + nose_dir * 0.035 * s, 0.02 * s, 0.004 * s, SLOT['skin'], segs=8)
    if hair != 'bald':
        _ball(bm, J['head'] + up_dir * 0.03 * s - nose_dir * 0.012 * s, 0.108 * s, SLOT['hair'], scale=(0.9, 1.02, 0.9), rotz=hy, rotx=rx, half=True)
    for sd in ('L', 'R'):
        _ball(bm, J['shoulder_' + sd], 0.062 * s * w, SLOT['sleeve'])
        _seg(bm, J['shoulder_' + sd], J['elbow_' + sd], 0.055 * s * w, 0.046 * s, SLOT['sleeve'])
        _ball(bm, J['elbow_' + sd], 0.045 * s, SLOT['sleeve'] if J.get('_long_sleeve', True) else SLOT['skin'])
        _seg(bm, J['elbow_' + sd], J['wrist_' + sd], 0.044 * s, 0.034 * s, SLOT['sleeve'])
        hr = (0.075 if gloves else 0.048) * s
        _ball(bm, J['hand_' + sd], hr, SLOT['hands'], scale=(0.85, 1.0, 1.15))
        _seg(bm, J['hip_' + sd], J['knee_' + sd], 0.078 * s * w, 0.056 * s, SLOT['bottom'])
        _ball(bm, J['knee_' + sd], 0.056 * s, SLOT['shin'])
        _seg(bm, J['knee_' + sd], J['ankle_' + sd], 0.052 * s, 0.038 * s, SLOT['shin'])
        _seg(bm, J['ankle_' + sd], J['toe_' + sd], 0.045 * s, 0.038 * s, SLOT['shoes'], sx=0.9, sy=0.6)
    return bm

def capsule_bmesh(J, s=1.0, build=1.0, hair='short'):
    """Clay stand-in: torso capsule, simple posed arms, leg column (thighs + shins as two wide capsules), head ball with
    a nose block that shows where the face points, and a cap/hair dome in the person's signature colour. Same topology
    in every pose, so poses blend as shape keys."""
    bm = bmesh.new()
    w = build
    mid = lambda a: (J[a + '_L'] + J[a + '_R']) / 2
    hip, knee, ankle = mid('hip'), mid('knee'), mid('ankle')
    _seg(bm, J['pelvis'], J['chest'] + (J['chest'] - J['pelvis']).normalized() * 0.02 * s, 0.165 * s * w, 0.18 * s * w, SLOT['top'], sx=1.2, sy=0.72, segs=18)
    _ball(bm, J['pelvis'], 0.165 * s * w, SLOT['bottom'], scale=(1.2, 0.72, 0.75))
    _ball(bm, J['chest'], 0.18 * s * w, SLOT['top'], scale=(1.2, 0.72, 0.6))
    _seg(bm, J['chest'], J['head_base'], 0.06 * s, 0.055 * s, SLOT['skin'], segs=12)
    _seg(bm, hip, knee, 0.135 * s * w, 0.115 * s, SLOT['bottom'], sx=1.25, sy=0.85, segs=16)
    _ball(bm, knee, 0.115 * s, SLOT['bottom'], scale=(1.25, 0.9, 0.9))
    _seg(bm, knee, ankle, 0.11 * s, 0.09 * s, SLOT['shin'], sx=1.25, sy=0.85, segs=16)
    _ball(bm, ankle, 0.09 * s, SLOT['shoes'], scale=(1.3, 1.4, 0.7))
    # Simple posed arms (2026-12-12, Ad 15 s01: armless stand-ins came back as a man sitting with his hands behind his
    # back - HappyWan fits a real body to the silhouette, so arms it cannot see get hidden). The arms only show where
    # the hands rest; they are not animated, so they do not make people stiff.
    for sd in ('L', 'R'):
        _ball(bm, J['shoulder_' + sd], 0.06 * s * w, SLOT['sleeve'])
        _seg(bm, J['shoulder_' + sd], J['elbow_' + sd], 0.058 * s * w, 0.05 * s, SLOT['sleeve'], segs=12)
        _ball(bm, J['elbow_' + sd], 0.05 * s, SLOT['sleeve'])
        _seg(bm, J['elbow_' + sd], J['wrist_' + sd], 0.048 * s, 0.04 * s, SLOT['sleeve'], segs=12)
        _ball(bm, J['hand_' + sd], 0.052 * s, SLOT['hands'], scale=(0.85, 1.0, 1.15))
    hy = math.radians(J['_head_yaw'])
    rx = math.radians(J['_rot'][0]) if J['_rot'] else 0.0
    _ball(bm, J['head'], 0.112 * s, SLOT['skin'], scale=(0.9, 1.0, 1.1), rotz=hy, rotx=rx)
    nose_dir = (Matrix.Rotation(rx, 3, 'X') @ (Matrix.Rotation(hy, 3, 'Z') @ Vector((0, -1, 0)))).normalized()
    up_dir = (Matrix.Rotation(rx, 3, 'X') @ Vector((0, 0, 1))).normalized()
    nb = J['head'] + nose_dir * 0.09 * s - up_dir * 0.01 * s
    _seg(bm, nb, nb + nose_dir * 0.05 * s, 0.03 * s, 0.012 * s, SLOT['skin'], segs=10)
    if hair != 'bald':
        _ball(bm, J['head'] + up_dir * 0.035 * s - nose_dir * 0.015 * s, 0.115 * s, SLOT['hair'], scale=(0.92, 1.02, 0.9), rotz=hy, rotx=rx, half=True)
    return bm

DEFAULT_COLORS = dict(skin='#b98a6a', top='#5b6570', bottom='#3a3f47', hands=None, shoes='#202020', hair='#1a1a1a', sleeve=None, shin=None)

def make_person(name, spec, poses):
    """One mesh per person; every pose this clip uses is a shape key (the first pose is the basis)."""
    s = spec.get('height', 1.80) / 1.80
    build = spec.get('build', 1.0)
    gloves = spec.get('gloves', False)
    cols = dict(DEFAULT_COLORS)
    cols.update(spec.get('colors', {}))
    cols['hands'] = cols['hands'] or cols['skin']
    cols['sleeve'] = cols['sleeve'] or cols['top']
    cols['shin'] = cols['shin'] or cols['bottom']
    over = spec.get('pose_over', {})
    first = poses[0]
    J0 = joints(first, s, over.get(first))
    style = spec.get('style', 'capsule')
    make = (lambda J: capsule_bmesh(J, s, build, spec.get('hair', 'short'))) if style == 'capsule' else (lambda J: figure_bmesh(J, s, build, gloves, spec.get('hair', 'short')))
    bm = make(J0)
    mats = [mat(cols[k]) for k in ('skin', 'top', 'bottom', 'hands', 'shoes', 'hair', 'sleeve', 'shin')]
    o = _mesh_obj(name, bm, mats)
    o.shape_key_add(name='Basis')
    for pn in poses:
        J = joints(pn, s, over.get(pn))
        bm2 = make(J)
        sk = o.shape_key_add(name=pn)
        bm2.verts.ensure_lookup_table()
        if len(bm2.verts) != len(o.data.vertices):
            raise RuntimeError(f'{name}: pose {pn} changed the mesh topology')
        for i, v in enumerate(bm2.verts):
            sk.data[i].co = v.co
        bm2.free()
    o['poses'] = json.dumps(poses)
    return o

def key_person(o, frame, pose, pos, face, interp='CONSTANT'):
    """Pose + place a person at a frame (pos = [x, y] or [x, y, z]; face in degrees, see the conventions above)."""
    poses = json.loads(o['poses'])
    for pn in poses:
        kb = o.data.shape_keys.key_blocks[pn]
        kb.value = 1.0 if pn == pose else 0.0
        kb.keyframe_insert('value', frame=frame)
    x, y = pos[0], pos[1]
    z = pos[2] if len(pos) > 2 else 0.0
    o.location = (x, y, z)
    o.rotation_euler = (0, 0, math.radians(face))
    o.keyframe_insert('location', frame=frame)
    o.keyframe_insert('rotation_euler', frame=frame)

# ---------------------------------------------------------------- cameras
def look_at(obj, target, roll=0.0):
    d = Vector(target) - obj.location
    q = d.to_track_quat('-Z', 'Y')
    e = q.to_euler()
    if roll:
        e = (q @ Matrix.Rotation(math.radians(roll), 4, 'Z').to_quaternion()).to_euler()
    obj.rotation_euler = e

def make_camera(name='LayoutCam'):
    cd = bpy.data.cameras.new(name)
    cd.sensor_fit = 'AUTO'      # 36 mm across the frame's long side (a full-frame camera turned upright)
    cd.sensor_width = 36.0
    cd.clip_start = 0.05
    cd.clip_end = 200
    o = _link(bpy.data.objects.new(name, cd))
    bpy.context.scene.camera = o
    return o

def key_camera(cam, frame, pos, look, lens, roll=0.0):
    cam.location = Vector(pos)
    look_at(cam, look, roll)
    cam.data.lens = lens
    cam.keyframe_insert('location', frame=frame)
    cam.keyframe_insert('rotation_euler', frame=frame)
    cam.data.keyframe_insert('lens', frame=frame)

def key_interp(kind):
    bpy.context.preferences.edit.keyframe_new_interpolation_type = kind

def set_interp(obj_or_data, kind):
    ad = obj_or_data.animation_data
    if not ad or not ad.action:
        return
    fcs = ad.action.fcurves if hasattr(ad.action, 'fcurves') else []
    if not fcs and hasattr(ad.action, 'layers'):
        fcs = [fc for layer in ad.action.layers for strip in layer.strips for bag in strip.channelbags for fc in bag.fcurves]
    for fc in fcs:
        for kp in fc.keyframe_points:
            kp.interpolation = kind


def _all_fcurves():
    for act in bpy.data.actions:
        if hasattr(act, 'layers') and act.layers:
            for layer in act.layers:
                for strip in layer.strips:
                    for bag in strip.channelbags:
                        for fc in bag.fcurves:
                            yield fc
        elif hasattr(act, 'fcurves'):
            for fc in act.fcurves:
                yield fc

def fix_interpolation(bounds, eases):
    """Hard cuts between shots, smooth moves inside a shot. bounds = [(f0, f1), ...] per shot; eases = 'ease'|'linear'
    per shot. A key whose next key falls inside the same shot starts a move; every other key holds (CONSTANT)."""
    def shot_of(f):
        for i, (a, b) in enumerate(bounds):
            if a <= f <= b:
                return i
        return -1
    for fc in _all_fcurves():
        kps = sorted(fc.keyframe_points, key=lambda k: k.co[0])
        for i, k in enumerate(kps):
            nxt = kps[i + 1] if i + 1 < len(kps) else None
            si = shot_of(round(k.co[0]))
            if nxt is not None and si >= 0 and si == shot_of(round(nxt.co[0])):
                if eases[si] == 'linear':
                    k.interpolation = 'LINEAR'
                else:
                    k.interpolation = 'BEZIER'
                    d = (nxt.co[0] - k.co[0]) / 3.0
                    k.handle_right_type = 'FREE'; nxt.handle_left_type = 'FREE'
                    k.handle_right = (k.co[0] + d, k.co[1])
                    nxt.handle_left = (nxt.co[0] - d, nxt.co[1])
            else:
                k.interpolation = 'CONSTANT'
        fc.update()

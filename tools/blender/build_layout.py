# Build one clip's layout scene from its spec and (optionally) save / render it.
#   in the open Blender (socket):  node tools/blender/bl.mjs code tools/blender/build_layout.py spec=<spec.json> [save=1] [stills=1]
#   in the background:             blender -b --python tools/blender/build_layout.py -- spec=<spec.json> save=1 render=1
import sys, os, json, math, importlib
import bpy
from mathutils import Vector, Matrix

HERE = os.path.dirname(os.path.abspath(__file__)) if '__file__' in globals() else os.getcwd()
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import layout_lib as L
importlib.reload(L)

def _args():
    a = dict(globals().get('ARGS') or {})
    if '--' in sys.argv:
        for kv in sys.argv[sys.argv.index('--') + 1:]:
            k, _, v = kv.partition('=')
            a[k] = v
    return a

A = _args()
SPEC_PATH = A['spec']
spec = json.load(open(SPEC_PATH, encoding='utf-8'))
FPS = int(spec.get('fps', 24))
fr = lambda t: int(round(float(t) * FPS))

# ---------------------------------------------------------------- set
def build_set(pieces):
    for i, pc in enumerate(pieces):
        t = pc['type']; nm = pc.get('name', f'set_{i}')
        if t == 'box':
            L.box(nm, pc['size'], pc['loc'], pc.get('rot', (0, 0, 0)), pc.get('color', '#808080'), pc.get('emit', 0.0), pc.get('bevel', 0.0))
        elif t == 'cyl':
            L.cylinder(nm, pc['r'], pc['depth'], pc['loc'], pc.get('rot', (0, 0, 0)), pc.get('color', '#808080'), pc.get('segs', 24), pc.get('emit', 0.0))
        elif t == 'sphere':
            L.sphere(nm, pc['r'], pc['loc'], pc.get('color', '#808080'), pc.get('emit', 0.0), pc.get('scale', (1, 1, 1)))
        elif t == 'disc':
            L.disc(nm, pc['r'], pc['loc'], pc.get('color', '#808080'), pc.get('z_rot', 0))
        elif t == 'point':
            L.point_light(nm, pc['loc'], pc.get('color', '#ffb36b'), pc.get('power', 150), pc.get('radius', 0.05))
        elif t == 'area':
            L.area_light(nm, pc['loc'], pc.get('rot', (0, 0, 0)), pc.get('size', 2.0), pc.get('color', '#ffffff'), pc.get('power', 200))
        elif t == 'sun':
            ld = bpy.data.lights.new(nm, 'SUN'); ld.energy = pc.get('power', 2.0); ld.color = L.hexcol(pc.get('color', '#ffffff'))[:3]
            o = L._place(bpy.data.objects.new(nm, ld), (0, 0, 10)); o.rotation_euler = [math.radians(a) for a in pc.get('rot', (40, 0, 30))]
        elif t == 'repeat':  # a row of copies: {"type":"repeat","of":{piece},"n":5,"step":[dx,dy,dz]}
            for k in range(pc['n']):
                q = dict(pc['of']); q['name'] = f"{nm}_{k}"
                q['loc'] = [q['loc'][j] + pc['step'][j] * k for j in range(3)]
                build_set([q])

set_name = spec.get('set')
pieces = []
if set_name:
    pieces = json.load(open(os.path.join(HERE, 'sets', f'{set_name}.json'), encoding='utf-8'))['pieces']
pieces += spec.get('set_extra', [])
if spec.get('set_clay', True):
    def _grey(h):
        h = h.lstrip('#'); r, g, b = (int(h[i:i + 2], 16) for i in (0, 2, 4))
        y = 0.2126 * r + 0.7152 * g + 0.0722 * b
        v = int(round(110 + 0.55 * y))  # lift everything into light/mid grey clay
        return '#%02x%02x%02x' % (v, v, v)
    def _clay(pc):
        pc = dict(pc)
        if 'of' in pc:
            pc['of'] = _clay(pc['of'])
        if 'color' in pc and pc.get('type') not in ('point', 'area', 'sun'):
            pc['color'] = '#f2f2f2' if pc.get('emit') else _grey(pc['color'])
        return pc
    pieces = [_clay(p) for p in pieces]

# ---------------------------------------------------------------- where a person's joint is (for aiming cameras)
PEOPLE = spec.get('people', {})
# a spec may add its own poses (same form as layout_lib.POSES): {"poses": {"lean_door": {"pelvis": [...], ...}}}
for _pn, _pd in (spec.get('poses') or {}).items():
    L.POSES[_pn] = {k: (tuple(v) if isinstance(v, list) else v) for k, v in _pd.items()}

def person_state(shot, who, at_end=False):
    st = shot.get('people', {}).get(who)
    if not st:
        return None
    if at_end and st.get('to'):
        m = dict(st); m.update(st['to']); return m
    return st

def joint_world(shot, ref, at_end=False):
    """'malik.head' -> world position of that joint in this shot (start, or end of a move)."""
    who, _, jn = ref.partition('.')
    st = person_state(shot, who, at_end)
    if st is None:
        raise RuntimeError(f"shot {shot.get('n')}: {who} is not in this shot")
    ps = PEOPLE[who]
    s = ps.get('height', 1.80) / 1.80
    J = L.joints(st['pose'], s, ps.get('pose_over', {}).get(st['pose']))
    p = Vector(J[jn or 'head'])
    R = Matrix.Rotation(math.radians(st.get('face', 0)), 3, 'Z')
    base = Vector((st['pos'][0], st['pos'][1], st['pos'][2] if len(st['pos']) > 2 else 0.0))
    return base + R @ p

# ---------------------------------------------------------------- camera helpers (2026-12-12 camera research)
# shot size -> (lens mm on the 36 mm long side, frame height at the subject in metres); distance = H * lens / 36
SIZES = {'EWS': (20, 14.0), 'WS': (24, 4.8), 'FS': (35, 2.3), 'MWS': (40, 1.45), 'MS': (50, 0.95),
         'MCU': (75, 0.65), 'CU': (85, 0.45), 'ECU': (100, 0.24), 'INS': (85, 0.30)}

def _h(v):
    return Vector((v.x, v.y, 0.0))

def _height(preset, eye, dist):
    if isinstance(preset, (int, float)):
        return float(preset)
    t15 = math.tan(math.radians(15))
    return {'eye': eye, 'chest': eye - 0.35, 'low': max(0.35, eye - dist * t15), 'floor': 0.3,
            'high': eye + dist * t15, 'high2': eye + dist * math.tan(math.radians(25))}.get(preset or 'eye', eye)

def helper_cam(shot, c, at_end=False):
    """Cameras from the research tables: single / ots / two. Returns (pos, look, lens).
    single: {"shot":"single","on":"vince","toward":"malik","size":"MCU","off":28,"height":"eye"}
    ots:    {"shot":"ots","on":"vince","over":"malik","size":"MCU","lat":0.28}
    two:    {"shot":"two","a":"malik","b":"vince","size":"FS","height":"low","slide":0}
    "side": a point [x, y] on the camera side of the line (default: the spec's line_side), so every camera of a
    conversation stays on one side (180-degree rule). Eyes land on the upper third (aim H/6 below the eyes)."""
    kind = c['shot']
    lens0, H = SIZES[c.get('size', 'MCU')]
    lens = c.get('lens', lens0)
    H = c.get('frame', H)
    D = H * lens / 36.0
    sp = c.get('side', spec.get('line_side'))
    side_pt = Vector((sp[0], sp[1], 0.0)) if sp else None
    def normal_toward_side(base, origin):
        n = Vector((-base.y, base.x, 0.0))
        if side_pt is not None and n.dot(_h(side_pt - origin)) < 0:
            n = -n
        return n
    if kind in ('single', 'ots'):
        on = joint_world(shot, c['on'] + '.head', at_end)
        other = joint_world(shot, (c.get('over') or c.get('toward')) + '.head', at_end)
        base = _h(other - on).normalized()
        n = normal_toward_side(base, on)
        if kind == 'ots':
            T = other + n * c.get('lat', 0.28)
            d = _h(T - on).normalized()
            dist = max(D, _h(T - on).length + c.get('behind', 0.32))
            z = _height(c.get('height', other.z + 0.03), on.z, dist)
        else:
            a = math.radians(c.get('off', 28))
            d = (base * math.cos(a) + n * math.sin(a)).normalized()
            dist = D
            z = _height(c.get('height', 'eye'), on.z, dist)
        pos = on + d * dist
        pos.z = z
        look = Vector((on.x, on.y, on.z - (dist * 36.0 / lens) / 6.0))
        return pos, look, lens
    if kind == 'two':
        a = joint_world(shot, c['a'] + '.head', at_end)
        b = joint_world(shot, c['b'] + '.head', at_end)
        m = (a + b) / 2
        base = _h(b - a).normalized()
        n = normal_toward_side(base, m)
        pos = m + n * D + base * c.get('slide', 0.0)
        eye = (a.z + b.z) / 2
        pos.z = _height(c.get('height', 'eye'), eye, D)
        look = Vector((m.x, m.y, eye - H / 6.0 + c.get('aim_up', 0.0)))
        return pos, look, lens
    raise RuntimeError(f"unknown camera helper {kind}")

def cam_state(shot, c, at_end=False):
    """(pos, look, lens, roll) of a camera dict: a helper, or explicit pos/look/lens. 'push': f moves f of the way to the aim."""
    if c.get('shot'):
        pos, look, lens = helper_cam(shot, c, at_end)
    else:
        pos, look, lens = resolve(shot, c['pos'], at_end), resolve(shot, c['look'], at_end), c.get('lens', 35)
    if c.get('push'):
        pos = pos + (look - pos) * float(c['push'])
    if c.get('raise'):
        pos = pos + Vector((0, 0, float(c['raise'])))
    return pos, look, lens, c.get('roll', 0)

def resolve(shot, v, at_end=False):
    if isinstance(v, str):
        return joint_world(shot, v, at_end)
    if isinstance(v, dict):  # {"of": "vince.head", "off": [dx, dy, dz]}
        return joint_world(shot, v['of'], at_end) + Vector(v.get('off', (0, 0, 0)))
    return Vector(v)

# ---------------------------------------------------------------- build
L.reset_scene()
L.setup_render(spec)
build_set(pieces)
for o in bpy.data.objects:  # glowing bulbs must not throw shadows (a light just under a bulb drew a black disc on the ceiling)
    if o.type == 'MESH' and o.active_material is not None:
        n = o.active_material.node_tree.nodes.get('Principled BSDF') if o.active_material.use_nodes else None
        if n is not None and n.inputs['Emission Strength'].default_value > 0:
            o.visible_shadow = False

shots = spec['shots']
poses_of = {}
for sh in shots:
    for who, st in sh.get('people', {}).items():
        for pn in [st['pose']] + ([st['to']['pose']] if st.get('to', {}).get('pose') else []):
            poses_of.setdefault(who, [])
            if pn not in poses_of[who]:
                poses_of[who].append(pn)
objs = {who: L.make_person(who, PEOPLE[who], poses_of[who]) for who in poses_of}

props = {}
for nm, pc in spec.get('props', {}).items():
    q = dict(pc); q['name'] = nm; q.setdefault('loc', (0, 0, -50))
    build_set([q])
    props[nm] = bpy.data.objects[nm]

cam = L.make_camera()
sc = bpy.context.scene
OFF = (0, 0, -100)  # parked out of sight

def key_vis(o, f, show):
    o.hide_render = not show
    o.hide_viewport = False
    o.keyframe_insert('hide_render', frame=f)

for sh in shots:
    f0 = fr(sh['start']); f1 = max(f0, fr(sh['end']) - 1)
    moving = bool(sh.get('cam_to')) or any(st.get('to') for st in sh.get('people', {}).values()) or any(p.get('to') for p in sh.get('props', {}).values())
    ease = {'ease': 'BEZIER', 'linear': 'LINEAR'}.get(sh.get('ease', 'ease'), 'BEZIER')
    sc.timeline_markers.new(f"S{sh.get('n', '')}", frame=f0)
    # camera
    c0 = sh['cam']; c1 = dict(c0); c1.update(sh.get('cam_to') or {})
    p0, l0, z0, r0 = cam_state(sh, c0)
    L.key_camera(cam, f0, p0, l0, z0, r0)
    if sh.get('cam_to'):
        p1, l1, z1, r1 = cam_state(sh, c1, True)
        L.key_camera(cam, f1, p1, l1, z1, r1)
    def f_to(st):
        return min(f1, f0 + max(1, fr(st['to_t']))) if st.get('to_t') is not None else f1
    # people
    for who, o in objs.items():
        st = sh.get('people', {}).get(who)
        if not st:
            L.key_interp('CONSTANT'); key_vis(o, f0, False)
            continue
        key_vis(o, f0, True)
        L.key_interp(ease if st.get('to') else 'CONSTANT')
        L.key_person(o, f0, st['pose'], st['pos'], st.get('face', 0))
        if st.get('to'):
            e = dict(st); e.update(st['to']); e.pop('to', None)
            L.key_interp('CONSTANT')
            L.key_person(o, f_to(st), e['pose'], e['pos'], e.get('face', 0))
    # props
    for nm, o in props.items():
        p = sh.get('props', {}).get(nm)
        if not p:
            L.key_interp('CONSTANT'); key_vis(o, f0, False)
            continue
        key_vis(o, f0, True)
        L.key_interp(ease if p.get('to') else 'CONSTANT')
        # a prop can sit on a joint: {"of": "malik.hand_L", "off": [dx, dy, dz]} (softgels in a palm, Ad 15 2026-12-13)
        o.location = resolve(sh, p['pos']); o.rotation_euler = [math.radians(a) for a in p.get('rot', (0, 0, 0))]
        o.keyframe_insert('location', frame=f0); o.keyframe_insert('rotation_euler', frame=f0)
        if p.get('to'):
            L.key_interp('CONSTANT')
            o.location = resolve(sh, p['to'].get('pos', p['pos']), True); o.rotation_euler = [math.radians(a) for a in p['to'].get('rot', p.get('rot', (0, 0, 0)))]
            o.keyframe_insert('location', frame=f_to(p)); o.keyframe_insert('rotation_euler', frame=f_to(p))
L.fix_interpolation([(fr(sh['start']), max(fr(sh['start']), fr(sh['end']) - 1)) for sh in shots], [sh.get('ease', 'ease') for sh in shots])
sc.frame_set(0)

out_dir = os.path.dirname(os.path.abspath(SPEC_PATH))
base = os.path.join(out_dir, spec['clip'])
if A.get('save') in ('1', 'true', True):
    bpy.ops.wm.save_as_mainfile(filepath=base + '.blend', copy=True)
if A.get('stills') in ('1', 'true', True):  # first (and last) frame of every shot, for a quick look
    sd = os.path.join(out_dir, spec['clip'] + '_stills'); os.makedirs(sd, exist_ok=True)
    for sh in shots:
        for tag, f in (('a', fr(sh['start'])), ('b', max(fr(sh['start']), fr(sh['end']) - 1))):
            if tag == 'b' and not (sh.get('cam_to') or any(st.get('to') for st in sh.get('people', {}).values())):
                continue
            sc.frame_set(f)
            sc.render.filepath = os.path.join(sd, f"shot{sh.get('n', 0):02d}{tag}.png")
            bpy.ops.render.render(write_still=True)
if A.get('render') in ('1', 'true', True):  # PNG frames; make-layout.mjs encodes them
    fd = os.path.join(out_dir, spec['clip'] + '_frames'); os.makedirs(fd, exist_ok=True)
    for f in os.listdir(fd):
        if f.endswith('.png'):
            os.remove(os.path.join(fd, f))
    sc.render.filepath = os.path.join(fd, 'f_####')
    bpy.ops.render.render(animation=True)
print(json.dumps({'built': spec['clip'], 'people': list(objs), 'shots': len(shots), 'frames': sc.frame_end + 1, 'engine': sc.render.engine}))

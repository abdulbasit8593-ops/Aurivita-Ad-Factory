"""Where are a stand-in's joints in the world? Prints head, chest, shoulders, elbows and hands for each request, using the
spec's own people (height) and poses, exactly as build_layout.py places them. Also the BONES lengths, to aim an arm.
  blender -b --factory-startup --python probe_joints.py -- spec=<layout.json> who=<id>:<pose>:<x>,<y>:<face> [...]"""
import json
import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import layout_lib as L  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402

args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
spec_path = next(a.split('=', 1)[1] for a in args if a.startswith('spec='))
spec = json.loads(Path(spec_path).read_text(encoding='utf-8'))
L.POSES.update(spec.get('poses', {}))
print('BONES', {k: round(v, 3) for k, v in L.BONES.items()})
for a in args:
    if not a.startswith('who='):
        continue
    who, pose, xy, face = a.split('=', 1)[1].split(':')
    x, y = (float(v) for v in xy.split(','))
    ps = spec['people'][who]
    s = ps.get('height', 1.80) / 1.80
    J = L.joints(pose, s, ps.get('pose_over', {}).get(pose))
    R = Matrix.Rotation(math.radians(float(face)), 3, 'Z')
    base = Vector((x, y, 0.0))
    out = {jn: tuple(round(c, 3) for c in (base + R @ Vector(J[jn]))) for jn in J if not jn.startswith('_') and any(k in jn for k in ('head', 'chest', 'shoulder', 'elbow', 'wrist', 'hand', 'pelvis'))}
    print(f"{who} {pose} at ({x}, {y}) face {face}: {json.dumps(out)}")

"""
Makes the film's character out of an FBX with a Mixamo skeleton: metres, standing at the origin on the floor, facing the
camera, saved as one .glb. Runs inside Blender (made with 5.1), without a window:

  blender -b --factory-startup --python tools/character/from_fbx.py -- CHARACTER.fbx [public/avatar/character.glb] [--height 1.83]

The FBX's own animation is left out: the movement comes from the recording (tools/mocap).
"""
import argparse, sys
from pathlib import Path

import bpy
from mathutils import Matrix, Vector

# The Unreal mannequin comes without its textures, so its three materials are given a plain look here: base colour
# (linear), roughness, metalness. A material that is not in this list is kept as the file has it.
LOOK = {'lambert32': ('Shell', (.52, .53, .54), .42, 0), 'blinn1': ('Joints', (.022, .023, .026), .5, 0), 'lambert33': ('Plate', (.022, .023, .026), .35, 0)}
# What tools/mocap/retarget.py turns. Without the finger tips it can't close the hand round the phone.
SIDED = ['Shoulder', 'Arm', 'ForeArm', 'Hand', 'UpLeg', 'Leg', 'Foot', 'ToeBase'] + [f'Hand{f}{i}' for f in ('Thumb', 'Index', 'Middle', 'Ring', 'Pinky') for i in (1, 2, 3, 4)]
NEEDED = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head'] + [s + n for s in ('Left', 'Right') for n in SIDED]

ap = argparse.ArgumentParser(prog='from_fbx.py')
ap.add_argument('fbx'); ap.add_argument('out', nargs='?', default='public/avatar/character.glb')
ap.add_argument('--height', type=float, default=1.83, help='metres, from the floor to the top of the head')
a = ap.parse_args(sys.argv[sys.argv.index('--') + 1:])

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=str(Path(a.fbx).resolve()), use_anim=False)
rig = next((o for o in bpy.data.objects if o.type == 'ARMATURE'), None)
if not rig:
    sys.exit('No skeleton in this file. Rig the character on mixamo.com first and download it as FBX.')
meshes = [o for o in bpy.data.objects if o.type == 'MESH' and any(m.type == 'ARMATURE' for m in o.modifiers)]
bones = {b.name.replace('mixamorig', '').lstrip(':_'): b for b in rig.data.bones}
missing = [n for n in NEEDED if n not in bones]
if missing:
    sys.exit(f'Not a full Mixamo skeleton: {len(missing)} bones are missing, among them {", ".join(missing[:6])}')

# To its true size, its hips over the origin, its soles on the floor. Then nothing in the file is scaled or turned any more.
points = [o.matrix_world @ v.co for o in meshes for v in o.data.vertices]
low, high = min(p.z for p in points), max(p.z for p in points)
hips = rig.matrix_world @ bones['Hips'].head_local
fit = Matrix.Scale(a.height / (high - low), 4) @ Matrix.Translation(-Vector((hips.x, hips.y, low)))
places = {o: fit @ o.matrix_world for o in (rig, *meshes)}
for o in meshes:
    o.parent = None
for o, place in places.items():
    o.matrix_world = place
for o in list(bpy.data.objects):
    if o not in places:
        bpy.data.objects.remove(o)
bpy.ops.object.select_all(action='DESELECT')
for o in places:
    o.select_set(True)
bpy.context.view_layer.objects.active = rig
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

for o in meshes:
    o.parent = rig
    bpy.context.view_layer.objects.active = o
    # Its two halves are only laid against each other, which shows as a line down the face and the chest: joined, and shaded anew.
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.remove_doubles(threshold=2e-5)
    bpy.ops.mesh.customdata_custom_splitnormals_clear()
    bpy.ops.object.mode_set(mode='OBJECT')
    bpy.ops.object.select_all(action='DESELECT')
    o.select_set(True)
    bpy.ops.object.shade_smooth_by_angle(angle=.7)
for m in bpy.data.materials:
    if m.name in LOOK:
        m.name, colour, rough, metal = LOOK[m.name]
        p = m.node_tree.nodes['Principled BSDF']
        for k, v in (('Base Color', (*colour, 1)), ('Roughness', rough), ('Metallic', metal)):
            for link in list(p.inputs[k].links):
                m.node_tree.links.remove(link)
            p.inputs[k].default_value = v

out = Path(a.out).resolve()
out.parent.mkdir(parents=True, exist_ok=True)
bpy.ops.export_scene.gltf(filepath=str(out), export_format='GLB', export_yup=True, export_animations=False, export_apply=False, export_skins=True)
print(f'wrote {out}, {out.stat().st_size / 1e6:.1f} MB: {len(rig.data.bones)} bones, {sum(len(o.data.polygons) for o in meshes)} faces, materials {[m.name for m in bpy.data.materials if m.users]}')

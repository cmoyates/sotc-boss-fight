"""Applies per-bone rotations to the fields themselves and sphere-traces the result: the check that joints stay closed needs
no bake and no GPU. (With a GPU, viewer.html?pose=walk poses the baked parts, which is faster and prettier.)

    .venv/bin/python tools/sculpt/creature/pose_preview.py walk out.png [front|side|back|quarter] [bone=rx,ry,rz ...]

Angles are degrees, applied YXZ like three.js, on top of the named pose from views.ts.
"""
import re, sys
import numpy as np
from fast import *
import kit, anatomy, bake

VIEWS = {"front": [0, 30, 120], "side": [120, 32, 0], "back": [0, 36, -120], "quarter": [70, 26, 96]}

def named_pose(name):
    """Reads the plain `bone: [x, y, z]` entries of one pose out of views.ts, so poses live in one place."""
    text = (anatomy.ROOT / "tools/sculpt/creature/views.ts").read_text(); block = text[text.index("export const POSES"):]; start = re.search(rf"\n  {name}: {{", block)
    if not start: raise SystemExit(f"no pose called {name}")
    body = block[start.end():]; end = re.search(r"\n  [a-z]\w*: {|\n};", body); body = body[:end.start()]
    lift = re.search(r"lift: (-?[\d.]+)", body)
    return {bone: [float(x) for x in xyz.split(",")] for bone, xyz in re.findall(r"(\w+): \[([^\]]+)\]", body) if bone in anatomy.BONES}, float(lift[1]) if lift else 0.0

def transforms(pose, lift):
    """bone -> (rotation, translation) taking rest space to posed space."""
    out = {None: (np.eye(3), np.array([0, lift, 0.0]))}
    for name, bone in anatomy.BONES.items():
        chain = []; at = name
        while at is not None and at not in out: chain.append(at); at = anatomy.BONES[at]["parent"]
        for link in reversed(chain):
            R0, t0 = out[anatomy.BONES[link]["parent"]]; pivot = np.array(anatomy.BONES[link]["head"], float); x, y, z = pose.get(link, (0, 0, 0)); R = euler(0, y) @ euler(x) @ euler(0, 0, z); out[link] = (R0 @ R, R0 @ (pivot - R @ pivot) + t0)
    return out

def posed(pieces, pose, lift):
    """The whole creature in a pose. Each part is only evaluated near its own rotated bounds."""
    frames = transforms(pose, lift); parts = [(q, *frames[q.bone]) for q in pieces if q.name != "stay"]
    def field(p):
        d = np.full(len(p), 1e3, F)
        for q, R, t in parts:
            local = ((p - t.astype(F)) @ R.astype(F)).astype(F); far = aabb(local, q.lo, q.hi); near = far < np.minimum(d, 1.0); d = np.minimum(d, np.maximum(far, .3))
            if near.any(): value = q.field(local[near]); base = np.where(far[near] > 0, 1e3, d[near]); d[near] = np.where(value < base, value, d[near])
        return d
    return field

if __name__ == "__main__":
    name, out = sys.argv[1], sys.argv[2]; view = next((a for a in sys.argv[3:] if a in VIEWS), "quarter"); pose, lift = named_pose(name)
    for extra in sys.argv[3:]:
        if "=" in extra: bone, angles = extra.split("="); pose[bone] = [np.radians(float(x)) for x in angles.split(",")]
    kit.preview(posed(bake.all_pieces().values(), pose, lift), out, VIEWS[view], [0, 32 + lift * .5, 0], size=(360, 400), fov=36, steps=70)

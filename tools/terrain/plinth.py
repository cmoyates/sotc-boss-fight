"""A worn seat for a broken stay, on the flank of the processional stair."""

import gzip
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "sculpt"))
from kit import Part, bake, box, erosion, fbm, smax, smoothstep


def stone(p):
    x, y, z = p.T
    d = box(p, [0, 1.48, 0], [1.65, 1.98, 1.58], 0.17)
    # Split corners, recessed flutes on the returns and a pair of worn fillets.
    d = smax(d, abs(x) + abs(z) - 2.72, 0.1)
    d = smax(d, -x + 0.46 * y - 2.7, 0.11)
    d = smax(d, x + 0.52 * y - 3.11, 0.14)
    flutes = smoothstep(0.28, 0.59, y) * smoothstep(3.04, 2.85, y)
    d += 0.082 * flutes * smoothstep(1.21, 1.55, abs(x)) * (1 + np.cos(15 * z))
    for level in [0.27, 2.94, 3.08]:
        d += 0.052 * smoothstep(0.065, 0, abs(y - level))
    # The socket and the standing area are exactly planar; the climbed face below them only keeps shallower breaks than the rest.
    weather = 0.036 + 0.22 * smoothstep(0.84, 1.62, abs(x))
    worn = d + weather * erosion(p, 0.63, 75) * smoothstep(3.45, 3.2, y)
    lane = smoothstep(1.1, 0.76, abs(x)) * smoothstep(1.1, 1.42, z)
    split = 0.16 * smoothstep(0.02, -0.10, fbm(p * [1, 0.7, 0.4], 0.9, 3, seed=91)) + 0.09 * erosion(p, 0.42, 77)
    courses = 0.075 * smoothstep(0.05, 0.0, abs((y + 0.12 * fbm(p, 1.4, 2, seed=92)) % 0.92 - 0.46))
    face = box(p, [0, 1.48, 0], [1.65, 1.98, 1.58], 0.17) + (split + courses) * smoothstep(3.3, 2.95, y)
    return worn + lane * (face - worn)


def garden(p, n, ao, cavity):
    x, y, z = p.T
    # A continuous grippable strip climbs the face nearest the palm.
    trail = smoothstep(1.28, 0.58, abs(x + 0.18 * np.sin(y * 4))) * smoothstep(0.5, 1.15, z)
    lichen = 0.35 + 0.75 * fbm(p, 0.51, 4, seed=65) + 0.15 * n[:, 1]
    # It hangs from the crown in tongues and gathers again at the foot, with bare stone between.
    tongues = fbm(p * [1, 0.32, 1], 0.55, 4, seed=66) + 0.75 * smoothstep(1.9, 3.3, y) + 0.4 * smoothstep(1.0, 0.1, y) + 0.30 * n[:, 1] - 0.16
    trail = trail * smoothstep(-0.10, 0.16, tongues)
    return {"moss": np.maximum(lichen, trail * 0.92) * smoothstep(0.36, 0.8, np.hypot(x, z + 0.5))}


if __name__ == "__main__":
    path = Path("public/assets/terrain/plinth.tmsh.gz")
    part = Part(
        "stay_plinth",
        stone,
        [-2, -0.8, -2],
        [2, 3.9, 2],
        voxel=0.05,
        collision_voxel=0.115,
        ao_radius=1.0,
        paint=garden,
    )
    bake(path, [part])
    path.write_bytes(gzip.compress(gzip.decompress(path.read_bytes()), 6, mtime=0))

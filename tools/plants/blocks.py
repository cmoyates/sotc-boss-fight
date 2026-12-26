"""
House-sized blocks broken out of the cliffs: beds of unequal thickness, faces split along the joints, corners knocked off
in the fall. tools/terrain/talus.py lays them at the feet of the walls.

    .venv/bin/python tools/plants/blocks.py
"""

import sys

import numpy as np

sys.path[:0] = ["tools/plants", "tools/sculpt"]
import kit  # noqa: E402
from scan import curvature, normals, reduce, save_sculpt, smoothstep  # noqa: E402

FALLEN = 12  # material id of rock that shows the beds of the cliff
VOXEL = 0.085
CHUNK = 0.35
# name: half extents in metres, seed. y stands across the beds.
SHAPES = {
    "block_a": ((4.6, 2.9, 3.3), 3),
    "block_b": ((3.5, 3.6, 2.9), 11),
    "block_c": ((5.4, 2.0, 3.6), 23),
    "block_d": ((2.8, 4.3, 2.5), 31),
}


def shape(half, seed):
    rng = np.random.default_rng(seed)
    half = np.array(half)
    # Four upright joints, not quite square to each other, a top and a bottom along the beds, and corners struck off.
    turns = np.array([0, 90, 180, 270]) + rng.normal(0, 13, 4)
    lean = rng.normal(0, 0.13, 4)
    planes = [(np.array([np.cos(a), t, np.sin(a)]), half[0] if k % 2 == 0 else half[2]) for k, (a, t) in enumerate(zip(np.radians(turns), lean))]
    planes += [(np.array([rng.normal(0, 0.06), s, rng.normal(0, 0.06)]), half[1]) for s in (1, -1)]
    planes = [(n / np.linalg.norm(n), h) for n, h in planes]
    struck = []
    for _ in range(9):
        corner = rng.choice([-1, 1], 3) * half
        n = corner / half**1.0 * rng.uniform(0.35, 1.0, 3) / half
        n /= np.linalg.norm(n)
        struck.append((n, float(np.abs(n) @ half) * rng.uniform(0.70, 0.90)))
    # Beds: thick and thin ones; each has its own share of every face broken back.
    edges = np.cumsum(rng.choice([0.28, 0.45, 0.8, 1.25], 40, p=[0.3, 0.3, 0.25, 0.15])) - half[1] - 6
    back = rng.gamma(1.1, 0.16, (41, 8)).clip(0, 0.75)
    soft = rng.random(41) < 0.22

    def field(p):
        p = np.asarray(p, np.float32)
        bent = p[:, 1] + 0.16 * kit.noise(p, 3.4, seed) + 0.05 * kit.noise(p, 0.9, seed + 1)
        bed = np.searchsorted(edges, bent)
        seam = np.minimum(np.abs(bent - edges[np.clip(bed - 1, 0, 39)]), np.abs(bent - edges[np.clip(bed, 0, 39)]))
        # Upright joints cut every bed into pieces that have broken away to different depths.
        across = p[:, 0] * 0.8 + p[:, 2] * 0.55 + 0.35 * kit.noise(p, 1.7, seed + 2)
        piece = np.floor(across / 1.35 + bed * 0.41).astype(int)
        joint = np.abs((across / 1.35 + bed * 0.41) % 1 - 0.5)
        own = kit._h01(bed.astype(np.int64), piece.astype(np.int64), np.zeros_like(piece, np.int64), seed)
        step = back[bed, piece % 8] * 0.5 + 0.26 * own**3 + 0.12 * soft[bed]
        d = np.full(len(p), -1e9, np.float32)
        for k, (n, h) in enumerate(planes):
            face = p @ n.astype(np.float32) - h
            d = np.maximum(d, face + (step if k < 4 else 0.30 * own**2))
        for n, h in struck:
            d = np.maximum(d, p @ n.astype(np.float32) - h + 0.22 * kit.noise(p, 1.5, seed + 4) + 0.35 * step)
        d = d + 0.10 * (1 - smoothstep(0.0, 0.07, seam)) + 0.13 * smoothstep(0.455, 0.5, joint) * (own > 0.35)
        return (d * 0.8 + 0.055 * kit.fbm(p, 0.8, 3, seed=seed + 6)).astype(np.float32)

    return field


def sculpt(half, seed):
    field, reach = shape(half, seed), np.array(half) * 1.18 + 0.4
    v, quads = kit.surface_nets(field, -reach, reach, VOXEL)
    for _ in range(2):
        v = v - kit.gradient(field, v, VOXEL * 0.5) * np.clip(field(v), -VOXEL / 2, VOXEL / 2)[:, None] * 0.7
    a, b, c, e = quads.T
    t = np.stack([a, b, c, a, c, e], 1).reshape(-1, 3)
    parts = []
    for budget in (9000, 1000, 2400, 420):
        q, k = reduce(v.astype(np.float64), t, budget)
        n = normals(q, k)
        crisp = kit.gradient(field, q.astype(np.float32), VOXEL * 0.6)
        n = n + crisp
        n /= np.linalg.norm(n, axis=1, keepdims=True).clip(1e-6)
        open_ = kit.ambient_occlusion(field, q.astype(np.float32), n.astype(np.float32), 1.6, 12, 4)
        bend = np.clip(0.5 + curvature(q, k, 1) * 0.8, 0, 1)
        moss = smoothstep(0.72, 0.95, n[:, 1]) * (0.35 + 0.35 * kit.fbm(q.astype(np.float32), 1.6, 3, seed=seed + 9))
        parts.append((q, n, np.rint(np.stack([open_.clip(0, 1), bend, moss.clip(0, 1), np.full(len(q), FALLEN / 255)], 1) * 255).astype("u1"), k))
    return parts


if __name__ == "__main__":
    parts = {}
    for name, (half, seed) in SHAPES.items():
        parts[name], parts[name + "#c"], *small = sculpt(half, seed)
        # The same shapes at a third of the size for what broke off them, with triangles to match.
        chunk = name.replace("block", "chunk")
        parts[chunk], parts[chunk + "#c"] = ((q * CHUNK, n, surface, k) for q, n, surface, k in small)
        print(name, len(parts[name][3]), len(parts[name + "#c"][3]), parts[name][0].min(0).round(1), parts[name][0].max(0).round(1))
    save_sculpt("public/assets/nature/fallen_rocks.tmsh.gz", parts)

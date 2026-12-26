"""
Boulders, slabs, loose stones, scree and driftwood in the shapes of scans. Bark, grain and stone are the game's own
materials; a scan gives the form, and its colours say where moss grows and where the stone is dark.

    .venv/bin/python tools/plants/stones.py
"""

import numpy as np
from scipy.spatial import cKDTree
from scipy.spatial.transform import Rotation

from scan import ROCK, ROOT, WOOD, compact, curvature, load, normals, picture, reduce, save_sculpt, smoothstep

NATURE = "public/assets/nature"
# name: scan, turn about y (then x, z) in degrees, box to fill (low, high) in metres. The boxes are those the layout was made for.
ROCKS = {
    "boulder_a": ("rock11", (20, 0, 0), (-0.82, -0.31, -0.79), (0.96, 0.93, 0.80)),
    "boulder_b": ("rock04", (0, 0, 0), (-1.34, -0.47, -1.03), (1.33, 2.32, 1.15)),
    "boulder_c": ("rock03", (140, 0, 0), (-1.82, -0.60, -1.73), (1.68, 1.32, 1.56)),
    "boulder_d": ("rock01", (70, 0, 34), (-2.07, -0.75, -1.23), (2.35, 3.24, 1.36)),
    "boulder_e": ("rock06", (30, 0, 0), (-2.78, -0.88, -2.29), (2.55, 2.91, 2.75)),
    "slab_a": ("rock02", (90, 0, 14), (-2.12, -0.80, -1.39), (2.34, 1.55, 1.50)),
    "slab_b": ("rock05", (90, 0, 18), (-2.77, -1.04, -1.69), (3.22, 2.34, 1.48)),
    "slab_c": ("rock06", (90, 0, 16), (-3.37, -1.40, -2.13), (4.81, 2.45, 2.45)),
}
SMALL = {"rock_small_a": ("b", 0.23, 260), "rock_small_b": ("e", 0.36, 420), "rock_small_c": ("c", 0.50, 420), "rock_small_d": ("d", 0.66, 520)}


def paint(p, t, material, green=None, dark=None, foot=0.0):
    """surface = openness, cavity, moss, material. Openness falls towards the ground and into hollows."""
    n, bend = normals(p, t), curvature(p, t, 2)
    wide = curvature(p, t, 14)
    height = np.ptp(p[:, 1])
    open_ = (0.55 + 0.45 * smoothstep(foot, foot + 0.45 * height, p[:, 1])) * (0.62 + 0.38 * smoothstep(-0.9, 0.3, n[:, 1])) * np.clip(1 + wide * 5, 0.5, 1)
    moss = np.zeros(len(p)) if green is None else green
    if dark is not None:
        open_ = open_ * (0.8 + 0.2 * np.clip(dark / np.median(dark), 0, 1))
    surface = np.stack([open_, np.clip(0.5 + bend * 0.75, 0, 1), np.clip(moss, 0, 1), np.full(len(p), material / 255)], 1)
    return p, n, np.rint(surface * 255).astype("u1"), t


def colours(model, name, uv):
    image = picture(model, name)
    size = image.shape[0]
    c = image[np.clip((uv[:, 1] * size).astype(int), 0, size - 1), np.clip((uv[:, 0] * size).astype(int), 0, size - 1)]
    return np.clip((c[:, 1] - c[:, 0]) * 9 + (c[:, 1] - c[:, 2]) * 1.5 - 0.1, 0, 1), c.mean(1)


def smoothed(values, points, target, count=24):
    distance, index = cKDTree(points).query(target, k=count)
    return values[index].mean(1)


def fitted(p, turn, low, high):
    p = p @ Rotation.from_euler("yxz", turn, degrees=True).as_matrix().T
    low, high = np.array(low), np.array(high)
    ratio = (high - low) / np.ptp(p, axis=0)
    even = ratio.prod() ** (1 / 3)
    return (p - (p.min(0) + p.max(0)) / 2) * (even * (ratio / even) ** 0.8) + (low + high) / 2


def rocks():
    scans = {}
    for model in ("rock_moss_set_01", "rock_moss_set_02"):
        for name, _, p, _, uv, t in load(model):
            scans[name.split("_")[-1]] = (p, t, *colours(model, f"{model}_diff_4k.jpg", uv))
    parts = {}
    for name, (scan, turn, low, high) in ROCKS.items():
        p, t, green, tone = scans[scan]
        p = fitted(p, turn, low, high)
        fine, coarse = reduce(p, t, 10500), reduce(p, t, 1500)
        for suffix, (q, k) in (("", fine), ("#c", coarse)):
            up = normals(q, k)[:, 1]
            parts[name + suffix] = paint(q, k, ROCK, smoothed(green, p, q) * smoothstep(-0.2, 0.6, up) * 0.95, smoothed(tone, p, q))
    stones = {name.split("_")[-1]: (p, t) for name, _, p, _, _, t in load("namaqualand_stones_01")}
    for name, (scan, size, count) in SMALL.items():
        p, t = stones[scan]
        p = (p - p.mean(0)) * size / np.ptp(p, axis=0).max()
        p[:, 1] -= p[:, 1].min() + 0.22 * np.ptp(p[:, 1])
        for suffix, budget in (("", count), ("#c", 90)):
            q, k = reduce(p, t, budget)
            parts[name + suffix] = paint(q, k, ROCK)
    parts.update(scree(stones))
    save_sculpt(f"{NATURE}/rocks.tmsh.gz", parts)
    return parts


def scree(stones):
    """What fell from the rock above: large pieces first, the small ones in the gaps, thinning towards the edge."""
    rng = np.random.default_rng(94)
    placed, fine, coarse = [], [], []
    for i in range(420):
        size = 0.06 + 0.42 * (1 - i / 420) ** 3.2
        for _ in range(12):
            angle, r = rng.uniform(0, 2 * np.pi), 1.9 * rng.uniform(0, 1) ** 0.62
            x, z = r * np.cos(angle), r * np.sin(angle)
            if all((x - a) ** 2 + (z - b) ** 2 > (0.36 * (size + s)) ** 2 for a, b, s in placed):
                break
        else:
            continue
        placed.append((x, z, size))
        p, t = stones[rng.choice(list("abcde"))]
        turn = Rotation.from_euler("yxz", [rng.uniform(0, 360), rng.normal(0, 16), rng.normal(0, 16)], degrees=True).as_matrix().T
        for group, budget in ((fine, int(np.clip(size * 420, 26, 130))), (coarse, 12)):
            if group is coarse and size < 0.12:
                continue
            q, k = reduce(p, t, budget)
            q = (q - p.mean(0)) * size / np.ptp(p, axis=0).max() * [1, 0.9, 1] @ turn
            q[:, 1] -= q[:, 1].min() + size * 0.16
            group.append((q + [x, 0, z], k))
    result = {}
    for suffix, group in (("", fine), ("#c", coarse)):
        points, triangles, start = [], [], 0
        for q, k in group:
            points.append(q), triangles.append(k + start)
            start += len(q)
        result["scree_patch" + suffix] = paint(np.concatenate(points), np.concatenate(triangles), ROCK)
    return result


def upright(p, t):
    """Wood grain runs along y in the game's material, so logs and roots are stored standing and laid down by whoever places them."""
    p = p - p.mean(0)
    axis = np.linalg.svd(p[:: max(1, len(p) // 4000)], full_matrices=False)[2]
    axis[2] = np.cross(axis[0], axis[1])
    u = p @ axis.T[:, [1, 0, 2]] * [1, 1, -1]
    # Open-bottomed ground scans must keep their scanned top facing +z (which place.py maps to world up).
    if normals(u, t)[:, 2].mean() < -0.15:
        u = u * [-1, 1, -1]
    return u


def skirt(p, t, depth=0.045):
    """Drops a short lip from open scan boundaries toward -z so roots seat into sloped ground without gaps."""
    edges = np.r_[t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]]
    keys = np.sort(edges, axis=1)
    _, first, counts = np.unique(keys, axis=0, return_index=True, return_counts=True)
    boundary = edges[first[counts == 1]]
    if len(boundary) == 0:
        return p, t
    verts = np.unique(boundary)
    remap = np.full(len(p), -1, np.int64)
    remap[verts] = np.arange(len(p), len(p) + len(verts))
    dropped = p[verts].copy()
    dropped[:, 2] -= depth
    a, b = boundary[:, 0], boundary[:, 1]
    a2, b2 = remap[a], remap[b]
    lip = np.r_[np.stack([a, a2, b2], 1), np.stack([a, b2, b], 1)]
    return np.r_[p, dropped], np.r_[t, lip]


def driftwood():
    parts = {}
    for name, model, scale, fine, coarse in (("log_a", "dead_tree_trunk_02", 1.0, 9000, 500), ("root_a", "single_root", 1.15, 3600, 300)):
        _, _, p, _, uv, t = next(iter(load(model)))
        p = upright(p, t) * scale
        if name == "root_a":
            p, t = skirt(p, t)
        for suffix, budget in (("", fine), ("#c", coarse)):
            q, k = reduce(p, t, budget)
            q, n, surface, k = paint(q, k, WOOD)
            surface[:, 0] = np.clip(255 * (0.75 + 1.6 * curvature(q, k, 6)), 90, 255)  # lying down, height means nothing
            parts[name + suffix] = (q, n, surface, k)
    save_sculpt(f"{NATURE}/driftwood.tmsh.gz", parts)
    return parts


if __name__ == "__main__":
    for part, (p, _, _, t) in {**rocks(), **driftwood()}.items():
        print(part, len(t), p.min(0).round(2), p.max(0).round(2))

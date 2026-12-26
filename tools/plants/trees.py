"""
Bakes the scanned tree and bushes into what the game grows: bark as a sculpt, and every leaf as one small record.

Leaves lie in random order. Any first part of the list is a fair sample of the whole crown, so the game draws fewer and
larger ones with distance and nothing ever pops.

    .venv/bin/python tools/plants/trees.py [name…]
"""

import json, sys
from pathlib import Path

import numpy as np
from scipy import ndimage
from scipy.spatial import cKDTree

from scan import ROOT, curvature, load, normals, picture, pieces, reduce, save_blocks, save_sculpt, smoothstep, unit

OUT = Path("public/assets/plants")
WIND = np.array([0.64, 0, 0.77])
ACROSS = np.array([0.77, 0, -0.64])
UP = np.array([0.0, 1, 0])
SPRITES = json.loads(Path(".tmp/plants/atlas.json").read_text())


def sprite_of(sheet, uv):
    """Which picture in the atlas each uv lies in, by the middle of its rectangle."""
    chosen = [i for i, s in enumerate(SPRITES) if s["sheet"] == sheet]
    middle = np.array([[(SPRITES[i]["source"][0] + SPRITES[i]["source"][2]) / 2, (SPRITES[i]["source"][1] + SPRITES[i]["source"][3]) / 2] for i in chosen])
    half = np.array([[(SPRITES[i]["source"][2] - SPRITES[i]["source"][0]) / 2, (SPRITES[i]["source"][3] - SPRITES[i]["source"][1]) / 2] for i in chosen])
    outside = (np.abs(uv[:, None] - middle) / half).max(2)
    return np.array(chosen)[outside.argmin(1)]


def leaves_of(points, uv, triangles, sheet):
    """Every leaf as the frame its picture is stretched over: foot, along (to the tip), across. All in metres."""
    count, piece, _ = pieces(points, triangles)
    n = np.bincount(piece, minlength=count).astype(float)
    mean = lambda values: np.stack([np.bincount(piece, values[:, k], count) for k in range(values.shape[1])], 1) / n[:, None]
    uv0, p0 = mean(uv), mean(points)
    du, dp = uv - uv0[piece], points - p0[piece]
    # Least squares fit of position = place + U du + V dv for each leaf.
    suu, svv, suv = (np.bincount(piece, a * b, count) for a, b in ((du[:, 0], du[:, 0]), (du[:, 1], du[:, 1]), (du[:, 0], du[:, 1])))
    det = suu * svv - suv**2
    good = det > 1e-16
    det = np.where(good, det, 1)
    pu = np.stack([np.bincount(piece, dp[:, k] * du[:, 0], count) for k in range(3)], 1)
    pv = np.stack([np.bincount(piece, dp[:, k] * du[:, 1], count) for k in range(3)], 1)
    ddu = (pu * svv[:, None] - pv * suv[:, None]) / det[:, None]
    ddv = (pv * suu[:, None] - pu * suv[:, None]) / det[:, None]
    sprite = sprite_of(sheet, uv0)
    rect = np.array([SPRITES[i]["source"] for i in range(len(SPRITES))])[sprite]
    middle_top = np.stack([(rect[:, 0] + rect[:, 2]) / 2, rect[:, 1]], 1)
    middle_foot = np.stack([(rect[:, 0] + rect[:, 2]) / 2, rect[:, 3]], 1)
    place = lambda at: p0 + ddu * (at[:, 0] - uv0[:, 0])[:, None] + ddv * (at[:, 1] - uv0[:, 1])[:, None]
    foot, along = place(middle_foot), place(middle_top) - place(middle_foot)
    across = ddu * (rect[:, 2] - rect[:, 0])[:, None]
    size = np.linalg.norm(along, axis=1)
    good &= (size > 0.004) & (size < 0.4)
    return foot[good], along[good], across[good], sprite[good]


def openness(where, leaves, area, cell):
    """How much of the sky each point sees through the crown, and which way the crown thins out."""
    low = np.minimum(where.min(0), leaves.min(0)) - 6 * cell
    shape = np.ceil((np.maximum(where.max(0), leaves.max(0)) + 6 * cell - low) / cell).astype(int)
    grid = np.zeros(shape)
    np.add.at(grid, tuple(((leaves - low) / cell).astype(int).T), area / cell**3)  # square metres of leaf in a cubic metre
    soft = ndimage.gaussian_filter(grid, 0.8)
    directions = unit(np.array([[np.cos(a) * s, c, np.sin(a) * s] for s, c, k in ((0, 1, 1), (0.6, 0.8, 5), (0.95, 0.31, 7)) for a in np.arange(k) * 2 * np.pi / k + c]))
    light = np.zeros(len(where))
    for d in directions:
        depth = np.zeros(len(where))
        for step in range(1, 13):
            depth += ndimage.map_coordinates(soft, ((where + d * cell * step * 1.4 - low) / cell - 0.5).T, order=1) * cell * 1.4
        light += np.exp(-0.5 * depth) * (0.4 + 0.6 * d[1])
    light /= sum(0.4 + 0.6 * d[1] for d in directions)
    wide = ndimage.gaussian_filter(grid, 2.2)
    slope = np.stack([ndimage.map_coordinates(g, ((where - low) / cell - 0.5).T, order=1) for g in np.gradient(wide)], 1)
    return light, -unit(slope)


def bent(height, lean, spread, squash, turn, crown_from=0.28, curl=0.0):
    """The scanned tree grew in still air. This leans it with the valley's wind and draws the crown out to leeward."""
    cos, sin = np.cos(turn), np.sin(turn)

    def warp(p):
        p = p @ np.array([[cos, 0, -sin], [0, 1, 0], [sin, 0, cos]]).T
        t = np.clip(p[:, 1] / 4.4, 0, 1.2)
        crown = smoothstep(crown_from, 0.75, t)
        a, c = p @ WIND, p @ ACROSS
        c = c * (1 + (spread - 1) * 0.5 * crown) + curl * np.sin(t * 5.0) * smoothstep(0, 0.3, t) * 0.25
        a = np.where(a > 0, a * (1 + (spread - 1) * crown), a * (1 - 0.30 * crown)) + lean * 4.4 * t**1.55 - 0.1 * lean * 4.4 * np.sin(np.clip(t * 2.4, 0, np.pi))
        y = p[:, 1] - squash * crown * np.maximum(p[:, 1] - 4.4 * 0.6, 0) - 0.05 * np.maximum(a - 1.2, 0) ** 2 * 0.5
        return (a[:, None] * WIND + c[:, None] * ACROSS + y[:, None] * UP) * (height / 4.4)

    return warp


def turned(warp, p, v):
    """A small vector carried along by the warp."""
    step = 0.01
    return (warp(p + unit(v) * step) - warp(p - unit(v) * step)) / (2 * step) * np.linalg.norm(v, axis=1, keepdims=True)


def bark_tone(model, name, uv):
    image = picture(model, name)
    high, wide = image.shape[:2]
    soft = np.stack([ndimage.uniform_filter(image[..., k], 9) for k in range(3)], 2)
    c = soft[np.clip((uv[:, 1] % 1 * high).astype(int), 0, high - 1), np.clip((uv[:, 0] % 1 * wide).astype(int), 0, wide - 1)]
    return c @ np.array([0.3, 0.6, 0.1]), np.clip((c[:, 1] - np.maximum(c[:, 0], c[:, 2])) * 9, 0, 1)


def nearest(values, source, target):
    return values[cKDTree(source).query(target)[1]]


def wood_of(parts, leaves, area, cell, budget):
    """Joins pieces of bark: [(points, uv, triangles, share of the budget, picture)], reduces them and paints openness on them."""
    points, triangles, tone, green, start = [], [], [], [], 0
    for p, uv, t, share, image in parts:
        q, k = reduce(p, t, budget * share) if share else (p, t)  # stems are as simple as they can be
        light, moss = bark_tone(*image, uv)
        points.append(q), triangles.append(k + start), tone.append(nearest(light, p, q)), green.append(nearest(moss, p, q))
        start += len(q)
    p, t = np.concatenate(points), np.concatenate(triangles)
    light, _ = openness(p, leaves, area, cell)
    n, bend = sound(p, normals(p, t)), curvature(p, t, 1)
    tone, green = np.concatenate(tone), np.concatenate(green)
    tone = np.clip(tone / np.median(tone) * 0.5, 0, 1)
    # surface: openness, cavity, moss, and how pale the scan's own bark is here instead of a material id
    surface = np.stack([np.clip(0.35 + 0.65 * light, 0, 1), np.clip(0.5 + bend * 0.9, 0, 1), green, tone], 1)
    return p, n, np.rint(surface * 255).astype("u1"), t


def sound(p, n):
    """No vertex may be without a direction: it would be drawn as a white fleck."""
    lost = np.linalg.norm(n, axis=1) < 0.5
    if lost.any():
        n[lost] = unit(n[cKDTree(p[~lost]).query(p[lost])[1]])
    return n


def largest(points, uv, triangles, keep):
    """The longest `keep` pieces of a mesh made of many loose twigs."""
    count, piece, of = pieces(points, triangles)
    low, high = np.full((count, 3), 9e9), np.full((count, 3), -9e9)
    np.minimum.at(low, piece, points), np.maximum.at(high, piece, points)
    chosen = np.zeros(count, bool)
    chosen[np.argsort(-np.linalg.norm(high - low, axis=1))[:keep]] = True
    used, index = np.unique(triangles[chosen[of]], return_inverse=True)
    return points[used], uv[used], index.reshape(-1, 3)


def stems(points, uv, triangles, keep, body=None, spacing=0.11, gap=0.05):
    """
    The longest `keep` twigs, each built anew as a three-sided stem along its middle: a twig reduced like the trunk
    collapses into slivers without a direction. With `body`, only twigs that hang on it, or on one that does, remain.
    """
    count, piece, of = pieces(points, triangles)
    low, high = np.full((count, 3), 9e9), np.full((count, 3), -9e9)
    np.minimum.at(low, piece, points), np.maximum.at(high, piece, points)
    chosen = np.argsort(-np.linalg.norm(high - low, axis=1))[:keep]
    order = np.argsort(piece, kind="stable")
    start = np.searchsorted(piece[order], np.arange(count + 1))
    member = {int(k): order[start[k]:start[k + 1]] for k in chosen}
    if body is not None:
        attached, waiting, tree_ = [], list(member), cKDTree(body)
        while waiting:
            near = [k for k in waiting if tree_.query(points[member[k]])[0].min() < gap]
            if not near:
                break
            attached += near
            waiting = [k for k in waiting if k not in set(near)]
            tree_ = cKDTree(np.concatenate([points[member[k]] for k in near]))
        chosen = attached
    out_p, out_uv, out_t, total = [], [], [], 0
    for k in chosen:
        q, w = points[member[int(k)]], uv[member[int(k)]]
        axis = np.linalg.svd(q - q.mean(0), full_matrices=False)[2][0]
        along = (q - q.mean(0)) @ axis
        length = np.ptp(along)
        rings = int(np.clip(round(length / spacing), 1, 7)) + 1
        slot = np.rint((along - along.min()) / max(length, 1e-9) * (rings - 1)).astype(int)
        filled = [i for i in range(rings) if (slot == i).any()]
        middle = np.array([q[slot == i].mean(0) for i in filled])
        thick = np.array([np.median(np.linalg.norm((d := q[slot == i] - q[slot == i].mean(0)) - (d @ axis)[:, None] * axis, axis=1)) for i in filled])
        if len(filled) < 2:
            continue
        # The end stations hold half a slot each and lie too far in.
        middle[0] += axis * (along.min() + q.mean(0) @ axis - middle[0] @ axis)
        middle[-1] += axis * (along.max() + q.mean(0) @ axis - middle[-1] @ axis)
        # An even taper towards the thinner end, and a little overlap so that no light shows between twig and branch.
        slope = np.polyfit(np.arange(len(filled)), thick, 1)[0] if len(filled) > 2 else 0.0
        thick = np.clip(np.median(thick) * np.linspace(*((0.6, 1.2) if slope > 0 else (1.2, 0.6)), len(filled)), 0.0022, 0.05)
        middle[0] += unit(middle[0] - middle[1]) * 0.03
        middle[-1] += unit(middle[-1] - middle[-2]) * 0.03
        side = np.cross(axis, [0.3, 0.8, 0.52])
        side /= np.linalg.norm(side)
        other = np.cross(axis, side)
        turn = np.arange(3) * 2 * np.pi / 3
        ring = np.cos(turn)[:, None] * side + np.sin(turn)[:, None] * other
        n = len(filled)
        out_p.append((middle[:, None] + thick[:, None, None] * ring).reshape(-1, 3))
        out_uv.append(np.repeat([w[slot == i].mean(0) for i in filled], 3, axis=0))
        a = (np.arange(n - 1)[:, None] * 3 + np.arange(3)).ravel()
        b = (np.arange(n - 1)[:, None] * 3 + (np.arange(3) + 1) % 3).ravel()
        out_t.append(np.concatenate([np.stack([a, b, b + 3], 1), np.stack([a, b + 3, a + 3], 1)]) + total)
        total += n * 3
    return np.concatenate(out_p), np.concatenate(out_uv), np.concatenate(out_t)


def pack_leaves(foot, along, across, sprite, light, outward, rng):
    order = rng.permutation(len(foot))
    foot, along, across, sprite, light, outward = (a[order] for a in (foot, along, across, sprite, light, outward))
    low, high = foot.min(0), foot.max(0)
    # A few leaves of the scan sit on long bare stems; none may set the scale of all the others.
    length = np.linalg.norm(along, axis=1, keepdims=True)
    longest = float(np.quantile(length, 0.985))
    along, across = along * np.minimum(1, longest / length), across * np.minimum(1, longest / length)
    size = lambda v: np.clip(np.rint(np.linalg.norm(v, axis=1) / longest * 255), 1, 255).astype("u1")
    direction = lambda v: np.rint(unit(v) * 127).astype("i1")
    return dict(count=len(foot), min=low.tolist(), max=high.tolist(), longest=longest), dict(
        foot=np.rint((foot - low) / (high - low) * 65535).astype("<u2"),
        along=direction(along), across=direction(across), outward=direction(outward),
        size=np.stack([size(along), size(across), sprite.astype("u1"), np.rint(light * 255).astype("u1")], 1),
    )


# height, lean, spread, squash, turn, leaves, seed
TREES = {
    "tree_a": (5.6, 0.30, 1.22, 0.30, 0.4, 32000, 1),
    "tree_b": (6.9, 0.20, 1.18, 0.12, 2.6, 36000, 2),
    "tree_c": (7.7, 0.40, 1.32, 0.30, 4.4, 38000, 3),
    "dead_tree": (6.2, 0.30, 1.10, 0.05, 1.5, 0, 4),
}
BUSHES = {"bush_a": ("large", 26000, 0.80, 5), "bush_b": ("medium", 18000, 0.80, 6), "bush_c": ("small", 6800, 0.9, 7)}


def tree(name, meshes):
    height, lean, spread, squash, turn, wanted, seed = TREES[name]
    rng = np.random.default_rng(seed)
    warp = bent(height, lean, spread, squash, turn, curl=[0, 0.5, -0.8, 0.9, 1.1][seed])
    trunk, leaf, twig = (meshes[k] for k in ("island_tree_01", "island_tree_01_leaves", "island_tree_01_branches"))
    foot, along, across, sprite = leaves_of(leaf[0], leaf[2], leaf[3], "tree")
    area = np.linalg.norm(along, axis=1) * np.linalg.norm(across, axis=1) * 0.6 * (height / 4.4) ** 2
    place = warp(foot)
    # The scan stands on a slab of its own ground.
    base = trunk[0]
    radius = np.hypot(base[:, 0], base[:, 2])
    keep = ~((base[trunk[3]][:, :, 1].max(1) < 0.06) | ((radius[trunk[3]].min(1) > 0.62) & (base[trunk[3]][:, :, 1].max(1) < 0.30)))
    body = trunk[3][keep]
    tp, tu, tt = stems(twig[0], twig[2], twig[3], 650 if wanted else 1500, trunk[0][np.unique(body)], 0.15 if wanted else 0.11)
    bare = (place[:1], np.zeros(1))
    detail = [((warp(trunk[0]), trunk[2], body, 0.58, ("island_tree_01", "island_tree_01_diff_2k.jpg")), (warp(tp), tu, tt, 0, ("island_tree_01", "island_tree_01_branches_diff_2k.jpg")))]
    source = (place, area) if wanted else bare
    parts = {name: wood_of(detail[0], *source, 0.3, 13000)}
    far = stems(twig[0], twig[2], twig[3], 170, trunk[0][np.unique(body)], 0.3)
    parts[f"{name}#f"] = wood_of([(warp(trunk[0]), trunk[2], body, 0.65, detail[0][0][4]), (warp(far[0]), far[1], far[2], 0, detail[0][1][4])], *source, 0.3, 2400)
    solid = reduce(warp(trunk[0]), body, 700)
    solid = (solid[0], sound(solid[0], normals(*solid)), np.tile([255, 128, 0, ROOT], (len(solid[0]), 1)), solid[1])
    (Path(".tmp/plants") / f"{name}.solid.json").write_text(json.dumps([a.round(4).tolist() for a in solid]))
    if not wanted:
        return parts, None
    chosen = rng.permutation(len(foot))[:wanted]
    grow = np.sqrt(len(foot) / wanted) ** 0.8
    along, across = turned(warp, foot[chosen], along[chosen]) * grow, turned(warp, foot[chosen], across[chosen]) * grow
    along *= np.clip(1.15 * np.median(np.linalg.norm(along, axis=1)) / np.linalg.norm(along, axis=1, keepdims=True), 0.5, 1) ** 0.6  # the warp drew some of them out
    along += np.linalg.norm(along, axis=1, keepdims=True) * WIND * 0.25  # a lifetime of leaning the same way
    light, outward = openness(place[chosen], place, area, 0.3)
    return parts, pack_leaves(place[chosen], along, across, sprite[chosen], light, outward, rng)


def bush(name, meshes):
    which, wanted, scale, seed = BUSHES[name]
    rng = np.random.default_rng(seed)
    bark, leaf = meshes[f"{which} searsia_burchellii"], meshes[f"{which} searsia_burchellii_leaves"]
    lean = 0.22

    def warp(p):
        t = np.clip(p[:, 1] / 2.6, 0, 1.2)
        return (p + WIND * (lean * 2.6 * t**1.5)[:, None] - UP * (0.05 * t)[:, None]) * scale

    foot, along, across, sprite = leaves_of(leaf[0], leaf[2], leaf[3], "bush")
    area = np.linalg.norm(along, axis=1) * np.linalg.norm(across, axis=1) * 0.45 * scale**2
    place = warp(foot)
    image = ("searsia_burchellii", "searsia_burchellii_diff_2k.jpg")
    parts = {}
    for suffix, pieces_kept, budget in (("", 700, 7000), ("#f", 70, 900)):
        p, uv, t = stems(bark[0], bark[2], bark[3], pieces_kept, None, 0.12 if not suffix else 0.4)
        parts[name + suffix] = wood_of([(warp(p), uv, t, 0, image)], place, area, 0.2, budget)
    chosen = rng.permutation(len(foot))[:wanted]
    grow = np.sqrt(len(foot) / wanted) ** 0.85 * 1.1
    along, across = turned(warp, foot[chosen], along[chosen]) * grow, turned(warp, foot[chosen], across[chosen]) * grow
    light, outward = openness(place[chosen], place, area, 0.2)
    return parts, pack_leaves(place[chosen], along, across, sprite[chosen], light, outward, rng)


def main():
    if sys.argv[1:] == ["colliders"]:  # what the player and the camera touch; the layout calls this asset by its old name
        solid = {name: json.loads((Path(".tmp/plants") / f"{name}.solid.json").read_text()) for name in TREES}
        solid = {name: tuple(np.array(a) for a in part) for name, part in solid.items()}
        save_sculpt("public/assets/nature/trees.tmsh.gz", {f"{name}{suffix}": part for name, part in solid.items() for suffix in ("", "#c")})
        return
    names = sys.argv[1:] or [*TREES, *BUSHES]
    if any(n in TREES for n in names):
        meshes = {material: (p, n, uv, t) for _, material, p, n, uv, t in load("island_tree_01")}
    if any(n in BUSHES for n in names):
        shrubs = {f"{o.split('_')[2]} {material}": (p, n, uv, t) for o, material, p, n, uv, t in load("searsia_burchellii")}
    for name in names:
        parts, leaves = tree(name, meshes) if name in TREES else bush(name, shrubs)
        save_sculpt(OUT / f"{name}.wood.gz", parts)
        if leaves:
            save_blocks(OUT / f"{name}.leaves.gz", *leaves)
        whole = parts[name][0]
        print(name, {k: len(v[3]) for k, v in parts.items()}, "leaves", leaves and leaves[0]["count"], "longest", leaves and round(leaves[0]["longest"], 3), "size", np.ptp(whole, axis=0).round(1), "KB", sum(f.stat().st_size for f in OUT.glob(f"{name}.*")) // 1000)


if __name__ == "__main__":
    main()

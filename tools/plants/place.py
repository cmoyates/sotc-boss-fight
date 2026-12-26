"""
Decides where plants, loose stones and driftwood stand, from the baked terrain and layout. Nothing here changes either's
heights or moves an existing prop; driftwood logs are appended to the layout because they collide.

    .venv/bin/python tools/plants/place.py [--map]     --map also draws .tmp/plants/places.png
"""

import gzip, json, struct, sys
from pathlib import Path

import numpy as np
from scipy import ndimage
from scipy.spatial.transform import Rotation

sys.path.insert(0, "tools/terrain")
from generate import CIRCUIT, LINES, road_x  # noqa: E402  (the terrain's own description of its ways)
from scan import save_blocks, smoothstep  # noqa: E402

SIZE, CELL, HALF = 1537, 0.5, 384.0
SUN = np.array([-0.60, 0.30, -0.74]) / np.linalg.norm([-0.60, 0.30, -0.74])
TERRAIN, LAYOUT = Path("public/assets/terrain"), Path("public/assets/layout.json")
DRIFTWOOD = "/assets/nature/driftwood.tmsh.gz"
rng = np.random.default_rng(2027)


def terrain():
    meta = json.loads((TERRAIN / "meta.json").read_text())["core"]
    raw = np.frombuffer(gzip.decompress((TERRAIN / "core.height.u16.gz").read_bytes()), "<u2").reshape(SIZE, SIZE)
    splat = np.frombuffer(gzip.decompress((TERRAIN / "core.splat.rgba.gz").read_bytes()), "u1").reshape(SIZE, SIZE, 4)
    return meta["min"] + raw.astype(np.float64) * (meta["max"] - meta["min"]) / 65535, splat / 255


def coarse_parts(asset):
    data = gzip.decompress((Path("public") / asset.lstrip("/")).read_bytes())
    length = struct.unpack("<I", data[4:8])[0]
    base, parts = 8 + length, {}
    for part in json.loads(data[8:base])["parts"]:
        q = np.frombuffer(data, "<u2", part["vertices"] * 4, base + part["position"]).reshape(-1, 4)[:, :3] / 65535
        parts[part["name"]] = np.array(part["min"]) + q * (np.array(part["max"]) - part["min"]), np.frombuffer(data, "<u4", part["indices"], base + part["index"]).reshape(-1, 3)
    return {name: parts.get(name + "#c", mesh) for name, mesh in parts.items() if not name.endswith("#c")}


def built(height, props):
    """The highest and lowest stone or wood above every cell, from points strewn over all triangles."""
    top, low, assets = height.copy(), np.full_like(height, 1e9), {}
    for prop in props:
        x, _, z = prop["position"]
        if max(abs(x), abs(z)) > HALF - 5:
            continue
        if prop["asset"] not in assets:
            assets[prop["asset"]] = coarse_parts(prop["asset"])
        points, triangles = assets[prop["asset"]][prop["part"]]
        p = Rotation.from_quat(prop["quaternion"]).apply(points * np.asarray(prop["scale"])) + prop["position"]
        a, b, c = p[triangles].transpose(1, 0, 2)
        count = np.clip((np.linalg.norm(np.cross(b - a, c - a), axis=1) / 2 / 0.05).astype(int) + 1, 1, 4000)
        which = np.repeat(np.arange(len(count)), count)
        u, v = rng.random((2, len(which)))
        flip = u + v > 1
        u, v = np.where(flip, 1 - u, u), np.where(flip, 1 - v, v)
        q = a[which] + u[:, None] * (b - a)[which] + v[:, None] * (c - a)[which]
        i, j = np.rint((q[:, 2] + HALF) / CELL).astype(int), np.rint((q[:, 0] + HALF) / CELL).astype(int)
        inside = (i >= 0) & (j >= 0) & (i < SIZE) & (j < SIZE)
        np.maximum.at(top, (i[inside], j[inside]), q[inside, 1])
        np.minimum.at(low, (i[inside], j[inside]), q[inside, 1])
    return top, low


def shade(height, top):
    """Share of the path of the late sun on which something stands in the way, for every cell."""
    level = np.hypot(SUN[0], SUN[2])
    step, rise = SUN[[2, 0]] / level, SUN[1] / level
    lit = np.ones_like(height)
    for distance in np.concatenate([np.arange(0.5, 12, 0.5), np.arange(12, 110, 1.5)]):
        moved = ndimage.shift(top, -step * distance / CELL, order=1, mode="nearest", prefilter=False)
        lit = np.minimum(lit, smoothstep(0.5, -0.5, moved - height - 0.3 - distance * rise))
    return ndimage.gaussian_filter(1 - lit, 2)


def noise(scale, seed):
    r = np.random.default_rng(seed)
    n = int(2 * HALF / scale) + 5
    at = np.arange(SIZE) * CELL / scale + 1
    grid = r.random((n, n))
    value = ndimage.map_coordinates(grid, np.meshgrid(at, at, indexing="ij"), order=2)
    return np.clip(value, 0, 1)


def strewn(density, least, seed):
    """Points with the given number per square metre, no two closer than `least` metres."""
    r = np.random.default_rng(seed)
    expected = np.clip(density, 0, None) * CELL**2
    count = r.poisson(expected)
    i, j = np.nonzero(count)
    n = count[i, j]
    i, j = np.repeat(i, n), np.repeat(j, n)
    x, z = (j + r.uniform(-0.5, 0.5, len(j))) * CELL - HALF, (i + r.uniform(-0.5, 0.5, len(i))) * CELL - HALF
    order = r.permutation(len(x))
    x, z = x[order], z[order]
    if least > 0:
        kept, table = [], {}
        for k, (a, b) in enumerate(zip(x, z)):
            u, v = int(a // least), int(b // least)
            if any((a - c) ** 2 + (b - d) ** 2 < least**2 for du in (-1, 0, 1) for dv in (-1, 0, 1) for c, d in table.get((u + du, v + dv), ())):
                continue
            table.setdefault((u, v), []).append((a, b))
            kept.append(k)
        x, z = x[kept], z[kept]
    return np.stack([x, z], 1)


def near_line(points, x, z):
    distance = np.full_like(x, 1e9)
    for (a, b), (c, d) in zip(points[:-1], points[1:]):
        t = np.clip(((x - a) * (c - a) + (z - b) * (d - b)) / max((c - a) ** 2 + (d - b) ** 2, 1e-9), 0, 1)
        distance = np.minimum(distance, np.hypot(x - a - t * (c - a), z - b - t * (d - b)))
    return distance


def main():
    height, splat = terrain()
    layout = json.loads(LAYOUT.read_text())
    layout["props"] = [p for p in layout["props"] if p["asset"] != DRIFTWOOD]
    grass, rock, paving, sand = splat.transpose(2, 0, 1)
    z, x = np.mgrid[:SIZE, :SIZE] * CELL - HALF
    soft = ndimage.gaussian_filter(height, 2)
    grade = np.hypot(*np.gradient(soft, CELL))
    hollow = np.clip((ndimage.gaussian_filter(height, 18) - height) / 1.6, -1, 1)
    solid = [p for p in layout["props"] if "rock_small" not in p["part"] and p["part"] != "scree_patch"]
    trees = [p for p in solid if "/trees" in p["asset"]]
    ruins = [p for p in solid if "/ruins/" in p["asset"] or "/terrain/" in p["asset"]]
    top, low = built(height, solid)
    dark = shade(height, top)
    foot = (top > height + 0.12) & (low < height + 1.6)  # something stands on, or hangs just above, this cell
    off = ndimage.distance_transform_edt(~foot) * CELL
    ruin_top, ruin_low = built(height, ruins)
    off_ruin = ndimage.distance_transform_edt(~((ruin_top > height + 0.3) & (ruin_low < height + 1.6))) * CELL
    rocks = [p for p in solid if "/rocks" in p["asset"]]
    rock_top, _ = built(height, rocks)
    off_rock = ndimage.distance_transform_edt(rock_top <= height + 0.2) * CELL
    under_tree = np.min([np.hypot(x - p["position"][0] - 0.64 * 1.2, z - p["position"][2] - 0.77 * 1.2) for p in trees], axis=0)
    off_road = np.where(z < 206, np.abs(x - road_x(z)), 1e3)
    circuit = near_line([*CIRCUIT, CIRCUIT[0]], x, z)
    way = np.min([near_line(line, x, z) for line in LINES.values()], axis=0)
    dry = smoothstep(0.12, 0.35, height)
    beach = np.exp(-(((height - 0.45) / 0.35) ** 2)) * (np.abs(x + 25) < 140) * (np.abs(z + 15) < 105)
    inner = (np.abs(x) < 370) & (np.abs(z) < 370)
    free = (off > 0.35) & (paving < 0.3) & inner
    ground = free * dry * smoothstep(0.75, 0.45, grade) * smoothstep(0.55, 0.30, rock)
    clear = smoothstep(2.5, 4.5, way) * smoothstep(4.0, 6.5, off_road) * smoothstep(7, 11, circuit) * smoothstep(9, 12, np.hypot(x - 18, z - 232)) * smoothstep(3, 5, np.hypot(x - 23, z - 223))
    ahead = smoothstep(10, 16, np.abs(x - 18)) + (z > 236) + (z < 130)  # what one sees first, from the palm to the lake
    clump = lambda scale, seed, a, b: smoothstep(a, b, noise(scale, seed) * 0.62 + noise(scale / 2.7, seed + 50) * 0.38)

    places = {}
    # Bushes: at the feet of rocks and trees, in hollows, along the edge where grass meets bare earth. Never on a way or against a wall one climbs.
    edge = np.exp(-(((ndimage.gaussian_filter(grass, 3) - 0.28) / 0.16) ** 2))
    wanted = clump(23, 1, 0.50, 0.68) * (0.35 * edge + 0.9 * np.exp(-(((off_rock - 1.6) / 1.5) ** 2)) + 0.5 * np.exp(-(((under_tree - 4.5) / 2.5) ** 2)) + 0.45 * np.clip(hollow, 0, 1)) + 0.10 * np.exp(-(((off_rock - 1.6) / 1.5) ** 2))
    places["bush"] = strewn(wanted * ground * clear * np.clip(ahead, 0, 1) * smoothstep(3.0, 5.0, off_ruin) * 0.050, 2.2, 11)
    # Ferns: where the sun does not reach, close to stone or under trees, thickest in the damp.
    cool = np.clip(dark * 1.25 - 0.15, 0, 1) * (np.exp(-((off / 2.2) ** 2)) + 0.6 * smoothstep(3.6, 1.6, under_tree) + 0.35 * np.clip(hollow, 0, 1)) + 0.8 * smoothstep(3.2, 1.4, under_tree)
    places["fern"] = strewn(cool * clump(7, 3, 0.40, 0.62) * ground * smoothstep(1.2, 2.2, off_road) * smoothstep(5, 8, circuit) * (np.hypot(x - 18, z - 232) > 7) * 1.7, 0.42, 12)
    # Tufts hold the thin soil between meadow and bare earth, and the upper beach.
    thin = smoothstep(0.02, 0.10, grass) * smoothstep(0.55, 0.22, grass) + 0.35 * smoothstep(0.02, 0.0, grass) * smoothstep(0.9, 0.3, sand)
    places["tuft"] = strewn((thin * clump(9, 5, 0.42, 0.66) * 1.5 + 0.5 * beach * clump(6, 6, 0.5, 0.7)) * ground * smoothstep(0.6, 1.6, off_road), 0.24, 13)
    # Stalks: stands of them in the tall grass and a loose belt behind the beach.
    places["stalk"] = strewn((smoothstep(0.35, 0.6, grass) * clump(15, 7, 0.56, 0.72) * 1.3 + 0.9 * np.exp(-(((height - 1.0) / 0.45) ** 2)) * (np.abs(x + 25) < 150) * (np.abs(z + 15) < 115) * clump(8, 8, 0.48, 0.66)) * ground * smoothstep(1.4, 2.4, way) * smoothstep(3.5, 5, circuit), 0.3, 14)
    # Flowers: drifts in the open, sunny part of the meadow, with single ones around them.
    places["flower"] = strewn((clump(19, 9, 0.60, 0.74) * clump(5, 10, 0.35, 0.65) * 1.5 + 0.012) * smoothstep(0.10, 0.25, grass) * (1 - dark) * ground * smoothstep(1.0, 2.0, off_road), 0.22, 15)
    # Stones: below cliffs and boulders, thrown to the sides of the road, washed up on the beach.
    fallen = smoothstep(0.03, 0.25, rock) * smoothstep(0.8, 0.45, rock) * clump(8, 11, 0.38, 0.62) + 0.9 * np.exp(-(((off_rock - 0.6) / 1.1) ** 2)) + 0.7 * np.exp(-(((off_ruin - 0.8) / 1.0) ** 2)) * clump(6, 12, 0.45, 0.65)
    beside = np.exp(-(((off_road - 5.0) / 0.9) ** 2)) * (z < 172) * (z > 55) * clump(5, 13, 0.4, 0.65)
    bare = smoothstep(0.10, 0.0, grass) * clump(11, 14, 0.52, 0.70) * 0.5
    places["stone"] = strewn((fallen * 0.9 + beside * 0.8 + bare + 0.7 * beach * clump(7, 15, 0.45, 0.68)) * free * smoothstep(-0.25, 0.1, height) * smoothstep(1.1, 0.7, grade) * smoothstep(1.5, 2.5, way + 2 * (z > 206)), 0.16, 16)

    # Driftwood lies along the beach, roughly level with the water's edge; roots of old trees lie with it and under living ones.
    shore = strewn(beach * (np.abs(height - 0.42) < 0.2) * smoothstep(11, 14, circuit) * smoothstep(5, 8, off_ruin) * smoothstep(5, 8, way) * smoothstep(7, 9, off_road) * smoothstep(0.35, 0.2, grade) * 0.05, 17, 17)
    gz, gx = np.gradient(ndimage.gaussian_filter(height, 4), CELL)
    at = lambda field, px, pz: float(ndimage.map_coordinates(field, [[(pz + HALF) / CELL], [(px + HALF) / CELL]], order=1)[0])

    def lie(part, px, pz, turn, scale, sink):
        along = np.array([np.cos(turn), 0, np.sin(turn)])
        half = 1.7 * scale if part == "log_a" else 0.8 * scale
        along[1] = (at(height, px + along[0] * half, pz + along[2] * half) - at(height, px - along[0] * half, pz - along[2] * half)) / (2 * half)
        along /= np.linalg.norm(along)
        side = np.cross(along, [0, 1, 0])
        side /= np.linalg.norm(side)
        roll = rng.uniform(-0.6, 0.6)
        up = np.cross(side, along)
        side, up = side * np.cos(roll) + up * np.sin(roll), up * np.cos(roll) - side * np.sin(roll)
        quaternion = Rotation.from_matrix(np.stack([side, along, np.cross(side, along)], 1)).as_quat()
        return dict(asset=DRIFTWOOD, part=part, position=[round(px, 3), round(at(height, px, pz) + sink * scale, 3), round(pz, 3)], quaternion=[round(float(v), 6) for v in quaternion], scale=[round(scale, 3)] * 3, collide=part == "log_a")

    wood = []
    for k, (px, pz) in enumerate(shore):
        turn = np.arctan2(at(gx, px, pz), -at(gz, px, pz)) + rng.normal(0, 0.35)
        wood.append(lie("log_a", px, pz, turn, rng.uniform(0.62, 1.05), 0.16))
        for _ in range(rng.integers(1, 4)):
            a, r = rng.uniform(0, 6.28), rng.uniform(1.0, 2.6)
            if at(height, px + r * np.cos(a), pz + r * np.sin(a)) > 0.1:
                wood.append(lie("root_a", px + r * np.cos(a), pz + r * np.sin(a), rng.uniform(0, 6.28), rng.uniform(0.6, 1.1), 0.03))
    for tree in trees:
        for _ in range(2):
            a, r = rng.uniform(0, 6.28), rng.uniform(0.75, 1.2)
            px, pz = tree["position"][0] + r * np.cos(a), tree["position"][2] + r * np.sin(a)
            wood.append(lie("root_a", px, pz, a + rng.normal(0, 0.3), rng.uniform(0.7, 1.2), -0.02))
    layout["props"] += wood
    LAYOUT.write_text(json.dumps(layout, indent=2) + "\n")

    blocks, kinds = {}, {}
    for name, points in places.items():
        r = np.random.default_rng(len(name) + len(points))
        n = len(points)
        size = r.random(n)
        if name == "bush":  # small ones round the large
            size = size**1.6
        blocks[name] = np.rint((points + HALF) / (2 * HALF) * 65535).astype("<u2")
        blocks[f"{name}.own"] = np.rint(np.stack([r.random(n), size, r.random(n), r.random(n)], 1) * 255).astype("u1")  # turn, size, variety, chance
        kinds[name] = n
    save_blocks("public/assets/plants/places.gz", dict(half=HALF), blocks)
    print(kinds, "logs", sum(p["part"] == "log_a" for p in wood), "roots", sum(p["part"] == "root_a" for p in wood), "KB", Path("public/assets/plants/places.gz").stat().st_size // 1000)

    if "--map" in sys.argv:
        from PIL import Image, ImageDraw

        light = np.clip(0.55 + 0.35 * (np.gradient(soft, CELL)[1] - np.gradient(soft, CELL)[0]), 0, 1)
        base = np.stack([light * (0.55 + 0.35 * grass), light * (0.55 + 0.3 * grass), light * (0.5 + 0.1 * grass)], 2) * (1 - 0.45 * dark[..., None])
        base[height < 0] = [0.2, 0.35, 0.5]
        base[foot] = [0.9, 0.9, 0.9]
        image = Image.fromarray((np.clip(base, 0, 1) * 255).astype("u1")).crop((330, 330, 1330, 1330)).resize((2000, 2000))
        draw = ImageDraw.Draw(image)
        for name, colour, radius in (("tuft", (200, 170, 60), 1), ("stone", (60, 60, 70), 1), ("stalk", (150, 60, 160), 1), ("flower", (255, 255, 255), 1), ("fern", (0, 190, 60), 1), ("bush", (10, 80, 10), 5)):
            for a, b in places[name]:
                u, v = ((a + HALF) / CELL - 330) * 2, ((b + HALF) / CELL - 330) * 2
                draw.ellipse((u - radius, v - radius, u + radius, v + radius), fill=colour)
        for p in wood:
            u, v = ((p["position"][0] + HALF) / CELL - 330) * 2, ((p["position"][2] + HALF) / CELL - 330) * 2
            draw.ellipse((u - 4, v - 4, u + 4, v + 4), fill=(220, 60, 0))
        for line in [*LINES.values(), [*CIRCUIT, CIRCUIT[0]]]:
            draw.line([(((a + HALF) / CELL - 330) * 2, ((b + HALF) / CELL - 330) * 2) for a, b in line], fill=(230, 60, 60), width=2)
        image.save(".tmp/plants/places.png")


if __name__ == "__main__":
    main()

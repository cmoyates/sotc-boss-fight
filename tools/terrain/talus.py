"""
Blocks that have come down from the cliffs: at the foot of each wall one as large as a house, broken ones below it and
rubble between them. Reads the baked terrain, moves nothing, and replaces only what an earlier run of it has added.

    .venv/bin/python tools/terrain/talus.py [--map]     --map also draws .tmp/talus.png
"""

import json, sys

import numpy as np
from scipy import ndimage
from scipy.spatial.transform import Rotation

sys.path[:0] = ["tools/plants", "tools/terrain"]
from generate import CIRCUIT, LINES  # noqa: E402
from blocks import CHUNK  # noqa: E402
from place import CELL, HALF, LAYOUT, SIZE, built, terrain  # noqa: E402

ROCKS = "/assets/nature/rocks.tmsh.gz"
FALLEN = "/assets/nature/fallen_rocks.tmsh.gz"  # tools/plants/blocks.py
BLOCKS = {"block_a": 4.6, "block_b": 3.6, "block_c": 5.4, "block_d": 4.3}  # half their length in metres
EYES = [(x, z, up) for x, z in [(18, 225), (0, 150), (-60, 90), (60, 90), (-110, 20), (90, 0), (-70, -100), (0, -110), (70, -90)] for up in (2, 45)]
rng = np.random.default_rng(77)


def away_from(lines):
    """Metres from every cell to the nearest of these polylines."""
    marked = np.ones((SIZE, SIZE), bool)
    for line in lines:
        for (ax, az), (bx, bz) in zip(line, line[1:]):
            t = np.linspace(0, 1, int(np.hypot(bx - ax, bz - az) / CELL) + 2)
            i, j = np.rint((az + t * (bz - az) + HALF) / CELL).astype(int), np.rint((ax + t * (bx - ax) + HALF) / CELL).astype(int)
            keep = (i >= 0) & (j >= 0) & (i < SIZE) & (j < SIZE)
            marked[i[keep], j[keep]] = False
    return ndimage.distance_transform_edt(marked) * CELL


def main():
    height, _ = terrain()
    layout = json.loads(LAYOUT.read_text())
    for name in ("props", "obstacles"):
        layout[name] = [entry for entry in layout[name] if not entry.get("talus")]
    soft = ndimage.gaussian_filter(height, 5)
    gz, gx = np.gradient(soft, CELL)
    grade = np.hypot(gx, gz)
    # A wall is steep and stands at least 22 m over the ground 30 m away; its foot is the gentle ground just below.
    rise = ndimage.maximum_filter(soft[::4, ::4], 31).repeat(4, 0).repeat(4, 1)[:SIZE, :SIZE] - soft
    wall = (grade > 1.05) & (ndimage.gaussian_filter((grade > 1.05).astype(float), 8) > 0.55)
    off_wall = ndimage.distance_transform_edt(~wall) * CELL
    # Not a ledge: nothing within 34 m lies very much lower.
    drop = soft - ndimage.minimum_filter(soft[::4, ::4], 35).repeat(4, 0).repeat(4, 1)[:SIZE, :SIZE]
    foot = (drop < 19) & (off_wall > 2) & (off_wall < 15) & (grade < 0.75) & (rise > 22) & (height > 0.8)
    top, _ = built(height, layout["props"])
    off_built = ndimage.distance_transform_edt(~(top - height > 0.4)) * CELL
    way, circuit = away_from([line for line in LINES.values()]), away_from([[*CIRCUIT, CIRCUIT[0]]])
    allowed = foot & (off_built > 7) & (way > 11) & (circuit > 19)
    z, x = np.nonzero(allowed)
    order, places = rng.permutation(len(x)), []
    for k in order:
        px, pz = x[k] * CELL - HALF, z[k] * CELL - HALF
        if max(abs(px), abs(pz)) < HALF - 14 and all(np.hypot(px - a, pz - b) > 21 for a, b in places):
            places.append((px, pz))
    at = lambda field, px, pz: float(ndimage.map_coordinates(field, [[(pz + HALF) / CELL], [(px + HALF) / CELL]], order=1)[0])

    def seen(px, pz):
        """Whether any part of it shows from the shore, the road, the meadow or the creature's back."""
        for ex, ez, up in EYES:
            t = np.linspace(0.02, 0.97, 400)
            line = np.array([[(ez + t * (pz - ez) + HALF) / CELL], [(ex + t * (px - ex) + HALF) / CELL]])[:, 0]
            eye, block = at(height, ex, ez) + up, at(height, px, pz) + 5
            if (ndimage.map_coordinates(height, line, order=1) < eye + t * (block - eye)).all():
                return True
        return False

    places = [place for place in places if seen(*place)]
    added, obstacles, counts = [], [], dict(giant=0, broken=0, rubble=0)

    def lay(asset, part, px, pz, scale, sunk, tilt, collide):
        """Lies on the slope, leans a little and is sunk by a share of its size."""
        up = np.array([-at(gx, px, pz) * 0.8, 1, -at(gz, px, pz) * 0.8]) + rng.normal(0, tilt, 3) * [1, 0, 1]
        up /= np.linalg.norm(up)
        turn = rng.uniform(0, 2 * np.pi)
        side = np.cross(up, [np.sin(turn), 0, np.cos(turn)])
        side /= np.linalg.norm(side)
        quaternion = Rotation.from_matrix(np.stack([side, up, np.cross(side, up)], 1)).as_quat()
        added.append(dict(asset=asset, part=part, position=[round(px, 3), round(at(height, px, pz) - sunk * scale, 3), round(pz, 3)],
                          quaternion=[round(float(v), 6) for v in quaternion], scale=[round(float(scale * s), 3) for s in rng.uniform(0.9, 1.12, 3)], collide=collide, talus=True))

    def free(px, pz, room):
        return max(abs(px), abs(pz)) < HALF - 8 and at(off_built, px, pz) > room and at(way, px, pz) > room + 4 and at(circuit, px, pz) > room + 10 and at(height, px, pz) > 0.3

    for px, pz in places:
        down = -np.array([at(gx, px, pz), at(gz, px, pz)])
        down /= np.linalg.norm(down) + 1e-6
        across = np.array([-down[1], down[0]])
        reach = 4.2 * rng.uniform(0.75, 1.0) if rng.random() < 0.55 else rng.uniform(5.0, 7.5)  # half the block's length
        part = rng.choice(list(BLOCKS))
        lay(FALLEN, part, px, pz, reach / BLOCKS[part], 0.9, 0.24, True)
        obstacles.append(dict(x=round(px, 3), z=round(pz, 3), r=round(reach * 0.8, 2), talus=True))
        counts["giant"] += 1
        for _ in range(rng.integers(2, 5)):
            a, b = px + down[0] * (o := reach + rng.gamma(2.0, 2.6)) + across[0] * (s := rng.normal(0, reach * 0.8)), pz + down[1] * o + across[1] * s
            if free(a, b, 3):
                size = min(rng.gamma(3.0, 0.45) + 0.5, 3.4)
                part = rng.choice(list(BLOCKS))
                lay(FALLEN, part.replace("block", "chunk"), a, b, size / (BLOCKS[part] * CHUNK), 0.7 * CHUNK, 0.45, True)
                counts["broken"] += 1
        for _ in range(rng.integers(5, 9)):
            turn, o = rng.uniform(0, 2 * np.pi), reach * 0.8 + rng.gamma(1.6, 1.6)
            a, b = px + np.cos(turn) * o, pz + np.sin(turn) * o
            if free(a, b, 1.5) and at(grade, a, b) < 0.95:
                lay(ROCKS, "scree_patch" if rng.random() < 0.3 else "rock_small_" + rng.choice(list("abcd")), a, b, rng.uniform(0.8, 1.9), 0.05, 0.1, False)
                counts["rubble"] += 1
    layout["props"] += added
    layout["obstacles"] += obstacles
    LAYOUT.write_text(json.dumps(layout, indent=2) + "\n")
    print(counts)

    if "--map" in sys.argv:
        from PIL import Image, ImageDraw

        light = np.clip(0.6 + 0.3 * (gx - gz), 0, 1)
        image = Image.fromarray((np.stack([light + 0.25 * foot, light, light + 0.25 * (height < 0)], 2).clip(0, 1) * 255).astype("u1"))
        draw = ImageDraw.Draw(image)
        for prop in added:
            u, v, r = (prop["position"][0] + HALF) / CELL, (prop["position"][2] + HALF) / CELL, 1.5 + 2.5 * max(prop["scale"]) * prop["collide"]
            draw.ellipse((u - r, v - r, u + r, v + r), fill=(230, 60, 40))
        for line in [*LINES.values(), [*CIRCUIT, CIRCUIT[0]]]:
            draw.line([((a + HALF) / CELL, (b + HALF) / CELL) for a, b in line], fill=(40, 90, 230), width=2)
        image.save(".tmp/talus.png")


if __name__ == "__main__":
    main()

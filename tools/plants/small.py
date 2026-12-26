"""
Ferns, tufts, tall stalks and flowers. Every frond, blade and leaf of the scans becomes one narrow strip that follows its
real curve and carries its cut-out picture from the atlas, which is a tenth of the scan's triangles.

    .venv/bin/python tools/plants/small.py
"""

import json
from pathlib import Path

import numpy as np

from scan import load, pieces, save_blocks, smoothstep, unit
from trees import SPRITES, sprite_of

LEAF, FLOWER = 0, 255


def strips(points, uv, triangles, sheet, rows):
    """For each piece: rows of (left, right) points from foot to tip, and its sprite."""
    count, piece, _ = pieces(points, triangles)
    order = np.argsort(piece, kind="stable")
    for ids in np.split(order, np.cumsum(np.bincount(piece, minlength=count))[:-1]):
        p, t = points[ids], uv[ids]
        sprite = int(sprite_of(sheet, t.mean(0)[None])[0])
        x0, y0, x1, y1 = SPRITES[sprite]["source"]
        lying = (x1 - x0) > 2.2 * (y1 - y0)
        across, along = (t[:, 1], t[:, 0]) if lying else (t[:, 0], t[:, 1])
        (a0, a1), (l0, l1) = ((y0, y1), (x0, x1)) if lying else ((x0, x1), (y0, y1))
        s = (along - l0) / (l1 - l0)  # along the picture
        w = (across - a0) / (a1 - a0)
        low, high = max(0, s.min()), min(1, s.max())
        if high - low < 0.05:
            continue
        # Position as a smooth curve along the piece plus a straight line across it.
        degree = 3 if len(p) > 14 else 1
        basis = lambda s, w: np.concatenate([np.stack([s**k for k in range(degree + 1)], 1), np.stack([(w - 0.5) * s**k for k in range(2)], 1)], 1)
        fit = np.linalg.lstsq(basis(s, w), p, rcond=1e-6)[0]
        at = np.linspace(low, high, rows)
        margin = np.array([max(0, w.min()), min(1, w.max())])
        left, right = (basis(at, np.full(rows, m)) @ fit for m in margin)
        # The foot is the lower end; pictures lie either way round.
        if np.linalg.norm((left[0] + right[0])[[0, 2]]) * 0.5 + left[0, 1] > np.linalg.norm((left[-1] + right[-1])[[0, 2]]) * 0.5 + left[-1, 1]:
            left, right, at = left[::-1], right[::-1], at[::-1]
        rect = SPRITES[sprite]["rect"]
        place = lambda m: np.stack([rect[0] + (rect[2] - rect[0]) * (at if lying else np.full(rows, m)), rect[1] + (rect[3] - rect[1]) * (np.full(rows, m) if lying else at)], 1)
        yield left, right, place(margin[0]), place(margin[1]), sprite


def crossed(left, right):
    """The same strip turned a quarter about its own middle line, for things that are round."""
    middle = (left + right) / 2
    forward = unit(np.gradient(middle, axis=0))
    side = np.cross(forward, right - left)
    return middle - side / 2, middle + side / 2


class Plant:
    def __init__(self):
        self.columns = [[] for _ in range(5)]
        self.triangles, self.start = [], 0

    def add(self, left, right, uv_left, uv_right, rng, kind=LEAF, whole=False):
        rows = len(left)
        p, uv = np.stack([left, right], 1).reshape(-1, 3), np.stack([uv_left, uv_right], 1).reshape(-1, 2)
        middle = (left + right) / 2
        flat = np.cross(np.gradient(middle, axis=0), right - left)
        flat = unit(np.where(flat[:, 1:2] < 0, -flat, flat))
        run = np.r_[0, np.cumsum(np.linalg.norm(np.diff(middle, axis=0), axis=1))]
        self.columns[0].append(p), self.columns[1].append(np.repeat(flat, 2, 0)), self.columns[2].append(uv)
        self.columns[3].append(np.repeat(run / run[-1], 2) if not whole else np.zeros(2 * rows))
        self.columns[4].append(np.tile([rng.integers(0, 256), kind], (2 * rows, 1)))
        a = self.start + 2 * np.arange(rows - 1)
        self.triangles.append(np.stack([a, a + 1, a + 3, a, a + 3, a + 2], 1).reshape(-1, 3))
        self.start += 2 * rows

    def pack(self):
        p, n, uv, run, own = (np.concatenate(c) for c in self.columns)
        p = p - [np.median(p[p[:, 1] < p[:, 1].min() + 0.03][:, 0]), 0, np.median(p[p[:, 1] < p[:, 1].min() + 0.03][:, 2])]
        tall, wide = p[:, 1].max(), np.abs(p[:, [0, 2]]).max()
        # Deep inside and low down there is little light.
        open_ = 0.25 + 0.75 * smoothstep(0, 0.8, p[:, 1] / tall * 0.8 + np.hypot(p[:, 0], p[:, 2]) / wide * 0.5)
        n = unit(n * 0.7 + unit(p * [1, 0.4, 1] + [0, 0.25 * tall, 0]) * 0.8)
        size = max(tall, wide)
        return dict(tall=float(tall), wide=float(wide), size=float(size)), dict(
            position=np.rint(np.clip(p / size, -1, 1) * 32767).astype("<i2"), normal=np.rint(n * 127).astype("i1"), uv=np.rint(np.clip(uv, 0, 1) * 65535).astype("<u2"),
            detail=np.rint(np.stack([run * 255, own[:, 0], open_ * 255, own[:, 1]], 1)).astype("u1"), index=np.concatenate(self.triangles).astype("<u2"),
        )


def from_scan(model, sheet, name, rows, share=1.0, seed=1, grow=1.0):
    rng = np.random.default_rng(seed)
    for part, _, p, _, uv, t in load(model):
        if part != name:
            continue
        plant = Plant()
        made = sorted(strips(p, uv, t, sheet, rows), key=lambda s: -np.linalg.norm(s[0][-1] - s[0][0]))
        for i, (left, right, ul, ur, sprite) in enumerate(made):
            if share < 1 and i % round(1 / share):
                continue
            middle = (left + right) / 2
            left, right = middle + (left - middle) * grow, middle + (right - middle) * grow
            spike = sheet == "stalk" and np.ptp(SPRITES[sprite]["source"][1::2]) * 2.2 < np.ptp(SPRITES[sprite]["source"][::2]) or sheet == "stalk" and np.ptp(SPRITES[sprite]["source"][::2]) * 2.2 < np.ptp(SPRITES[sprite]["source"][1::2])
            plant.add(left, right, ul, ur, rng)
            if spike:
                plant.add(*crossed(left, right), ul, ur, rng)
        return plant.pack()
    raise KeyError(name)


def flowers(seed, stems, rows, spread):
    """Slender stems with a loose spike of small pale flowers, made from the dry spikes of the shrub."""
    rng = np.random.default_rng(seed)
    plant = Plant()
    spikes = sorted((i for i, s in enumerate(SPRITES) if s["sheet"] == "stalk"), key=lambda i: -max(np.ptp(SPRITES[i]["rect"][::2]) / np.ptp(SPRITES[i]["rect"][1::2]), np.ptp(SPRITES[i]["rect"][1::2]) / np.ptp(SPRITES[i]["rect"][::2])))[:2]
    blade = max((i for i, s in enumerate(SPRITES) if s["sheet"] == "grass"), key=lambda i: SPRITES[i]["rect"][3] - SPRITES[i]["rect"][1])
    for _ in range(stems):
        turn, lean, high = rng.uniform(0, 2 * np.pi), rng.uniform(0.05, 0.32), rng.uniform(0.55, 1.0)
        out = np.array([np.cos(turn), 0, np.sin(turn)])
        t = np.linspace(0, 1, rows)[:, None]
        middle = out * (rng.uniform(0, spread) + lean * high * t**1.8) + np.array([0, 1, 0]) * high * t * (1 - 0.15 * lean)
        sprite = spikes[rng.integers(0, 2)]
        rect = SPRITES[sprite]["rect"]
        lying = rect[2] - rect[0] > rect[3] - rect[1]
        long_, narrow = (rect[2] - rect[0], rect[3] - rect[1]) if lying else (rect[3] - rect[1], rect[2] - rect[0])
        side = np.cross(out, [0, 1, 0]) * high * narrow / long_ * 0.5
        if lying:
            ul = np.stack([rect[2] - (rect[2] - rect[0]) * t[:, 0], np.full(rows, rect[1])], 1)
            ur = ul + [0, rect[3] - rect[1]]
        else:
            ul = np.stack([np.full(rows, rect[0]), rect[3] - (rect[3] - rect[1]) * t[:, 0]], 1)
            ur = ul + [rect[2] - rect[0], 0]
        plant.add(middle - side, middle + side, ul, ur, rng, FLOWER)
        plant.add(*crossed(middle - side, middle + side), ul, ur, rng, FLOWER)
    for _ in range(stems):  # a few narrow leaves at the foot
        turn, high = rng.uniform(0, 2 * np.pi), rng.uniform(0.25, 0.45)
        out = np.array([np.cos(turn), 0, np.sin(turn)])
        t = np.linspace(0, 1, 4)[:, None]
        middle = out * (0.02 + 0.75 * high * t**1.4) + np.array([0, 1, 0]) * high * (t - 0.45 * t**2.2)
        side, rect = np.cross(out, [0, 1, 0]) * 0.028, SPRITES[blade]["rect"]
        ul = np.stack([np.full(4, rect[0]), rect[3] - (rect[3] - rect[1]) * t[:, 0]], 1)
        plant.add(middle - side, middle + side, ul, ul + [rect[2] - rect[0], 0], rng)
    return plant.pack()


def main():
    made = {}
    for which in "abcd":
        name = f"fern_02_{which}"
        made[f"fern_{which}"] = from_scan("fern_02", "fern", name, 8), from_scan("fern_02", "fern", name, 4, 0.5, grow=1.5)
        name = f"shrub_03_{which}"
        made[f"stalk_{which}"] = from_scan("shrub_03", "stalk", name, 4), from_scan("shrub_03", "stalk", name, 3, 0.5, grow=1.5)
    for which in "bcde":
        name = f"grass_medium_02_{which}"
        made[f"tuft_{which}"] = from_scan("grass_medium_02", "grass", name, 6), from_scan("grass_medium_02", "grass", name, 3, 0.34, grow=2.4)
    for i, (stems, spread) in enumerate([(5, 0.05), (8, 0.10), (3, 0.03)]):
        made[f"flower_{'abc'[i]}"] = flowers(40 + i, stems, 6, spread), flowers(40 + i, stems, 3, spread)
    header, blocks = {}, {}
    for name, levels in made.items():
        header[name] = [info for info, _ in levels]
        for level, (info, arrays) in enumerate(levels):
            blocks.update({f"{name}/{level}/{key}": value for key, value in arrays.items()})
        print(name, "tall %.2f wide %.2f" % (levels[0][0]["tall"], levels[0][0]["wide"]), "triangles", [len(a["index"]) for _, a in levels])
    save_blocks("public/assets/plants/small.gz", dict(plants=header), blocks)
    print("KB", Path("public/assets/plants/small.gz").stat().st_size // 1000)


if __name__ == "__main__":
    main()

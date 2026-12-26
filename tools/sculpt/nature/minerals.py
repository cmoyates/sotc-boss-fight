"""Periodic channel maps. Generate motifs in an apron and fold it over the edges."""

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as nd
from scipy.spatial import cKDTree
from mesh import asset
import kit


def mineral(size):
    rng = np.random.default_rng(size)
    y, x = np.indices((size, size), dtype="f")

    def field(n):
        return nd.map_coordinates(
            rng.standard_normal((n, n), dtype="f"),
            (y * (n / size), x * (n / size)),
            order=1,
            mode="grid-wrap",
        )

    def blur(a, width):
        return nd.gaussian_filter(a, width, mode="wrap")

    def saturated(a):
        return np.clip(a, 0, 1)

    def marks(fossil):
        sheet = Image.new("L", (size + 256,) * 2)
        draw = ImageDraw.Draw(sheet)
        for _ in range(67 if fossil else 420):
            u, v = rng.uniform(128, size + 128, 2)
            a = rng.uniform(0, 6.28) if fossil else rng.normal(-0.57, 0.14)
            ink = int(rng.uniform(80, 240))
            for k in range(rng.integers(3, 9)):
                if fossil:
                    t = np.linspace(0, 11, 110)
                    r = (2 + t**1.4) * rng.uniform(0.45, 1.2)
                    points = list(zip(u + r * np.cos(t + a), v + r * np.sin(t + a)))
                    draw.line(points, ink, 2)
                    for j in range(67, 110, 3):
                        draw.line([points[j], points[j - 17]], ink // 2, 1)
                    break
                length = rng.uniform(6, 35)
                u += 3 * np.sin(a)
                v -= 3 * np.cos(a)
                draw.line([(u, v), (u + length * np.cos(a), v + length * np.sin(a))], ink, 1)
        mask = np.asarray(sheet, dtype="f") / 255
        folded = mask[128:-128, 128:-128].copy()
        for j, i in [(0, 0), (0, size), (size, 0), (size, size)]:
            region = np.maximum(mask[j : j + 256, i : i + 256], 0)
            np.maximum.at(
                folded, ((np.arange(256)[:, None] - 128) % size, (np.arange(256) - 128) % size), region
            )
        folded[:128] = np.maximum(folded[:128], mask[-128:, 128:-128])
        folded[-128:] = np.maximum(folded[-128:], mask[:128, 128:-128])
        folded[:, :128] = np.maximum(folded[:, :128], mask[128:-128, -128:])
        folded[:, -128:] = np.maximum(folded[:, -128:], mask[128:-128, :128])
        return folded

    warp = lambda p: (p + field(17) * 14 + field(64) * 4 + field(235) * 1.55 + field(600) * 0.65) % size
    coords = np.stack([warp(x), warp(y)], 2)
    tree = cKDTree(rng.random((48, 2)) * size, boxsize=size)
    gap = np.diff(tree.query(coords, k=2)[0], axis=2)[:, :, 0].astype("f")
    fractures = saturated(1 - gap / 3.4) * saturated(0.51 + field(10) * 0.76 + field(160) * 0.16)
    grain = rng.standard_normal(x.shape, dtype="f")
    weather = field(7) * 0.57 + field(23) * 0.26 + field(69) * 0.18
    if size == 1024:
        cortex = weather + field(56) * 0.42 + field(150) * 0.31 + field(340) * 0.19 + 0.12 * grain
        colonies = saturated((cortex - 0.53) * 4) * (
            0.57 + 0.36 * saturated(1 - abs(cortex - 0.77) * 6) + 0.09 * grain
        )
        channels = colonies, 0.5 + 0.126 * grain + 0.12 * field(330), fractures, 0.5 + weather * 0.58
        name = "lichen"
    else:
        pits = saturated((field(390) + field(720) * 0.42 + 0.25 * weather - 1.26) * 1.45)
        shells = marks(True)
        cuts = marks(False)
        h = 0.54 + 0.047 * weather + 0.038 * field(97) + 0.024 * field(314) + grain * 0.009
        h -= 0.21 * blur(pits, 0.94) + 0.15 * blur(fractures, 0.6) + 0.083 * blur(cuts, 0.57)
        h += 0.155 * (blur(shells, 0.49) - blur(shells, 3))
        slope = lambda axis: (np.roll(h, 1, axis) - np.roll(h, -1, axis)) * 3.1
        dx, dy = slope(1), -slope(0)
        inv = 0.5 / np.sqrt(1 + dx * dx + dy * dy)
        channels = (
            0.5 + dx * inv,
            0.5 + dy * inv,
            h,
            0.59 + 0.124 * weather + 0.15 * pits + 0.057 * field(467) + 0.029 * grain,
        )
        name = "stone_detail"
    Image.fromarray(np.rint(saturated(np.stack(channels, 2)) * 255).astype("u1")).save(
        asset(name + ".png"), compress_level=2
    )


if __name__ == "__main__":
    kit.parallel(mineral, [1024, 2048])

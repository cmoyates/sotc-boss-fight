"""CPU field inspection. Perspective views march terrain only, with landmark markers."""

import gzip
import json
from pathlib import Path

import numpy as np
from generate import OUT
from PIL import Image, ImageDraw, ImageFont
from scipy.ndimage import map_coordinates

layout = json.loads((OUT.parent / "layout.json").read_text())
meta = json.loads((OUT / "meta.json").read_text())
folder = Path("progress")
folder.mkdir(exist_ok=True)
ink = "#14232e"
light = "#fff4dc"
try:
    font = ImageFont.truetype("DejaVuSans.ttf", 14)
except OSError:
    font = ImageFont.load_default(size=14)


def read(name):
    info = meta[name]
    data = np.frombuffer(gzip.decompress((OUT / (name + ".height.u16.gz")).read_bytes()), "<u2")
    return (
        data.reshape(info["size"], -1).astype("f") * ((info["max"] - info["min"]) / 65535) + info["min"]
    )


def relief(h, step):
    north, west = np.gradient(h, step)
    slope = np.hypot(north, west)
    sun = (0.3 + 0.74 * north + 0.6 * west) / np.sqrt(1 + slope * slope)
    return slope, np.clip(0.63 + 0.63 * sun, 0.25, 1.3)


def rgb(values):
    return Image.fromarray(np.clip(values, 0, 255).astype("u1"))


def caption(draw, point, word, color=light):
    draw.text(point, word, font=font, fill=color, stroke_width=2, stroke_fill=ink)


core, far = read("core"), read("far")
splat = np.frombuffer(gzip.decompress((OUT / "core.splat.rgba.gz").read_bytes()), "u1")
grass, rock, path, sand = splat.reshape(1537, 1537, 4).transpose(2, 0, 1) / 255
slope, shade = relief(core, 0.5)
_, high = relief(far, 12)
water = core < 0
colors = np.stack(
    [149 + 25 * grass + 53 * sand, 134 + 39 * grass + 53 * sand, 99 + 14 * grass + 62 * sand], 2
)
colors += rock[:, :, None] * [-50, -34, 3] + path[:, :, None] * [60, 61, 85]
colors *= shade[:, :, None]
colors[water] = [69, 129, 147]
land = rgb(colors)
angles = np.rad2deg(np.arctan(slope))
steep = rgb(
    np.where(
        water[:, :, None],
        [43, 85, 101],
        np.array([[62, 99, 92], [157, 173, 119], [229, 166, 79], [187, 73, 53], [81, 41, 61]])[
            np.digitize(angles, [9, 18, 35, 55])
        ]
        * shade[:, :, None],
    )
)
lines = np.floor(core / 2)
contours = rgb(
    np.where(
        water[:, :, None],
        [88, 139, 152],
        np.where((np.hypot(*np.gradient(lines)) > 0)[:, :, None], [95, 84, 70], [232, 227, 206])
        * shade[:, :, None],
    )
)
for name, im, title in [
    ("slope", steep, "Grade    <9° teal    9–18° green    18–35° gold    35–55° red    >55° plum"),
    ("contours", contours, "2 m contours    /    runner lines"),
    ("relief", land, "Surface and relief    /    prop origins"),
]:
    draw = ImageDraw.Draw(im)

    def px(x, z):
        return (768 + 2 * x, 768 + 2 * z)

    if name == "relief":
        for prop in layout["props"]:
            x, _, z = prop["position"]
            draw.circle(
                px(x, z),
                5 if "/rocks." not in prop["asset"] else 2,
                "#244c36" if "trees" in prop["asset"] else ink,
            )
    if name == "contours":
        for key, line in meta["flowLines"].items():
            draw.line([px(*p) for p in line], fill="#bf452f", width=4)
            caption(draw, px(*line[0]), key)
    draw.line([px(*p) for p in layout["circuit"] + layout["circuit"][:1]], fill="#8df8ef", width=3)
    for x, z, key in [
        (45, -262, "Gate"),
        (-125, -98, "Campanile"),
        (-178, 20, "Ribs"),
        (122, -28, "Ringing Hall"),
        (-10, -20, "Island"),
        (18, 232, "Palm"),
    ]:
        caption(draw, px(x, z), key)
    draw.rectangle((0, 0, 1537, 48), fill=ink)
    caption(draw, (22, 14), "TOLL     /     " + title + "     •     circuit in cyan")
    draw.line((1300, 24, 1500, 24), fill=light, width=3)
    caption(draw, (1228, 14), "100 m")
    im.save(folder / f"terrain-{name}.png")


def sample(array, x, z, step=0.5):
    return map_coordinates(
        array, [z / step + len(array) // 2, x / step + len(array) // 2], order=1, mode="nearest"
    )


def vista(label, x, y, z, heading, down):
    # Each column is a ray in the horizontal plane. First crossing of each
    # projected scanline gives the visible sample at that vertical angle.
    w, h, f = 980, 430, 610
    a = np.deg2rad(heading)
    u = (np.arange(w, dtype="f") - w / 2) / f
    depth = np.geomspace(0.65, 5850, 2160, dtype="f")[:, None]
    east = x + depth * (np.sin(a) + u * np.cos(a))
    south = z + depth * (-np.cos(a) + u * np.sin(a))
    near = np.maximum(abs(east), abs(south)) < 384
    elev = sample(far, east, south, 12)
    elev[near] = sample(core, east[near], south[near])
    horizon = h / 2 - f * down
    top = horizon - f * (np.maximum(elev, 0) - y) / depth
    top[np.maximum(abs(east), abs(south)) > 6100] = h * 2
    skyline = np.minimum.accumulate(top, axis=0)
    rows = np.arange(h)
    ids = np.stack([np.searchsorted(-column, -rows) for column in skyline.T], 1)
    sky = ids == len(depth)
    ids[sky] = 0
    ix = ids, np.arange(w)
    d = depth[ids, 0]
    X, Z, Y = east[ix], south[ix], elev[ix]
    lit = sample(high, X, Z, 12)
    ground = lit[:, :, None] * [140, 139, 148] + np.clip((Y[:, :, None] - 680) / 6, 0, 105)
    mask = near[ix]
    for i in range(3):
        ground[:, :, i][mask] = sample(colors[:, :, i], X[mask], Z[mask])
    fog = np.exp(-d[:, :, None] / 970)
    view = ground * fog + (1 - fog) * [185, 188, 209]
    skycolor = np.clip((horizon - rows) / 340, 0, 1)[:, None, None] * [-98, -33, -9] + [255, 220, 189]
    view = np.where(sky[:, :, None], skycolor, view)
    angle = a + np.arctan(u)
    elevation = np.arctan((horizon - rows[:, None]) / f / np.sqrt(1 + u * u))
    moon = np.cos(angle - np.deg2rad(4)) * np.cos(elevation) * np.cos(np.deg2rad(14.5)) + np.sin(
        elevation
    ) * np.sin(np.deg2rad(14.5))
    view[sky & (moon > np.cos(np.deg2rad(6.5)))] = [255, 248, 217]
    im = rgb(view)
    draw = ImageDraw.Draw(im)
    for cx, cz, height in [(15, -262, 70), (75, -250, 70), (-125, -98, 52), (92, 60, 28), (122, 60, 28)]:
        dist = (cx - x) * np.sin(a) - (cz - z) * np.cos(a)
        if dist < 10:
            continue
        col = w / 2 + f * ((cx - x) * np.cos(a) + (cz - z) * np.sin(a)) / dist
        base = horizon - f * (core[768 + 2 * cz, 768 + 2 * cx] - y) / dist
        draw.line((col, base, col, base - f * height / dist), fill=light, width=2)
    caption(draw, (14, 12), label + "    /    white marks show structure heights")
    return im


studies = Image.new("RGB", (980, 4 * 430))
for i, args in enumerate(
    [
        ("Palm • north", 18, 27.7, 232, 0, -0.16),
        ("Lake • northwest", -23, 1.7, 24, -39, -0.066),
        ("Campanile • southeast", -125, 59, -98, 135, 0.27),
        ("Gully • down the run", 33, core[1084, 834] + 1.7, 158, -42, 0.07),
    ]
):
    studies.paste(vista(*args), (0, 430 * i))
studies.save(folder / "terrain-views.png")

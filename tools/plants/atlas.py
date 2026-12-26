"""
Cuts leaves, fronds, blades and flower spikes out of the scans and packs them into one picture.
Alpha is a distance to the outline (0.5 on it), so edges stay sharp close up and do not dissolve far away.

    .venv/bin/python tools/plants/atlas.py      -> .tmp/plants/atlas.rgba and atlas.json
"""

import json
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

from scan import picture, smoothstep

OUT, SIZE, GAP = Path(".tmp/plants"), 2048, 10
SPREAD = 5.0  # pixels of the atlas over which alpha runs from 0 to 1


def luminance(c):
    return c @ np.array([0.2126, 0.7152, 0.0722], np.float32)


def on_black(model, name):
    c = picture(model, name)
    return c, ndimage.gaussian_filter(c.max(2), 1.0) > 0.075


def fern():
    # The colour of the fern is smeared over its background, but the roughness of the background is exactly one.
    c = picture("fern_02", "fern_02_diff_2k.jpg")
    return c, ndimage.gaussian_filter(picture("fern_02", "fern_02_arm_2k.jpg")[..., 1], 1.0) < 0.93


def shrub():
    # Here only a loose hull is known. Outside a leaf the colour is smeared straight away from its edge, so it does not change
    # along the line from the middle of the hull; inside it does.
    c = picture("shrub_03", "shrub_03_diff_2k.jpg")
    hull = ndimage.binary_opening(ndimage.gaussian_filter(picture("shrub_03", "shrub_03_arm_2k.jpg")[..., 0], 1.0) > 0.5, iterations=3)
    label, count = ndimage.label(hull)
    grey, mask = luminance(c), np.zeros_like(hull)
    dy, dx = np.gradient(ndimage.gaussian_filter(grey, 0.8))
    y, x = np.mgrid[: hull.shape[0], : hull.shape[1]].astype(np.float32)
    for i, box in enumerate(ndimage.find_objects(label), 1):
        here = label[box] == i
        if here.sum() < 3000:
            continue
        high, wide = here.shape
        if max(high, wide) > 2.2 * min(high, wide):  # a spike: smeared sideways from its stem
            across = np.abs(dx[box] if high > wide else dy[box])
        else:
            cy, cx = ndimage.center_of_mass(here)
            ry, rx = y[box] - box[0].start - cy, x[box] - box[1].start - cx
            across = np.abs(dx[box] * rx + dy[box] * ry) / np.hypot(rx, ry).clip(1)
        lively = ndimage.gaussian_filter(across * here, 3.5) > 0.0042
        spike = max(high, wide) > 2.2 * min(high, wide)
        lively = ndimage.binary_fill_holes(ndimage.binary_closing(np.pad(lively, 40), iterations=8 if spike else 34))[40:-40, 40:-40] & here
        lively = ndimage.binary_opening(ndimage.binary_erosion(lively, iterations=3 if spike else 7), iterations=1 if spike else 9)
        part, n = ndimage.label(lively)
        if n:
            mask[box] |= part == 1 + np.argmax(ndimage.sum(lively, part, range(1, n + 1)))
    return c, mask


# model, picture and mask, smallest piece in pixels, scale, how far the colour moves to the game's palette, mean linear albedo aimed at
SHEETS = {
    "tree": (lambda: on_black("island_tree_01", "island_tree_01_leaves_diff_2k.jpg"), 9000, 0.40),
    "bush": (lambda: on_black("searsia_burchellii", "searsia_burchellii_diff_2k.jpg"), 900, 0.62),
    "fern": (fern, 9000, 0.5),
    "grass": (lambda: on_black("grass_medium_02", "grass_medium_02_diff_2k.jpg"), 3000, 0.5),
    "stalk": (shrub, 3000, 0.42),
}


def cut(name):
    make, smallest, scale = SHEETS[name]
    colour, mask = make()
    if name == "bush":  # leaves only: the twigs and the strip of bark are not used
        mask = mask.copy()
        mask[760:], mask[:, 1150:] = False, False
    label, _ = ndimage.label(ndimage.binary_dilation(mask, iterations=4 if name != "bush" else 2))
    _, (row, column) = ndimage.distance_transform_edt(~ndimage.binary_erosion(mask, iterations=2 if name != "stalk" else 5), return_indices=True)
    spread_colour = colour[row, column] ** 2.2
    for i, box in enumerate(ndimage.find_objects(label), 1):
        here = (label[box] == i) & mask[box]
        if here.sum() < smallest:
            continue
        ys, xs = np.nonzero(here)
        y0, x0 = box[0].start + ys.min() - 8, box[1].start + xs.min() - 8
        y1, x1 = box[0].start + ys.max() + 9, box[1].start + xs.max() + 9
        source = np.zeros((y1 - y0, x1 - x0), bool)
        source[ys + box[0].start - y0, xs + box[1].start - x0] = True
        padded = spread_colour[np.clip(np.arange(y0, y1), 0, 2047)][:, np.clip(np.arange(x0, x1), 0, 2047)]
        distance = ndimage.distance_transform_edt(source) - ndimage.distance_transform_edt(~source)
        high, wide = round((y1 - y0) * scale), round((x1 - x0) * scale)
        shrink = lambda a: np.asarray(Image.fromarray(a.astype(np.float32)).resize((wide, high), Image.Resampling.BOX))
        rgb = np.stack([shrink(padded[..., k]) for k in range(3)], 2)
        alpha = np.clip(0.5 + shrink(distance) * scale / SPREAD, 0, 1)
        yield dict(sheet=name, source=[x0 / 2048, y0 / 2048, x1 / 2048, y1 / 2048], area=float(here.sum() / here.size)), rgb, alpha


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    sprites = [sprite for name in SHEETS for sprite in cut(name)]
    sprites.sort(key=lambda s: -s[1].shape[0])
    atlas = np.zeros((SIZE, SIZE, 4), np.float32)
    x = y = GAP
    shelf, index = 0, []
    for info, rgb, alpha in sprites:
        high, wide = alpha.shape
        if x + wide + GAP > SIZE:
            x, y, shelf = GAP, y + shelf + GAP, 0
        if y + high + GAP > SIZE:
            raise SystemExit("the atlas is full")
        grey = luminance(rgb)[..., None]
        # Only the leaf's own light and shade and a little of its hue are kept. The game multiplies its palette in.
        inside = alpha > 0.55
        mean = rgb[inside].mean(0)
        own = np.clip(rgb / mean, 0, 4)
        value = np.clip(grey / luminance(mean), 0, 4)
        atlas[y : y + high, x : x + wide, :3] = 0.6 * value + 0.4 * own
        atlas[y : y + high, x : x + wide, 3] = alpha
        index.append(dict(**info, rect=[x / SIZE, y / SIZE, (x + wide) / SIZE, (y + high) / SIZE], mean=[round(float(v), 4) for v in mean]))
        x, shelf = x + wide + GAP, max(shelf, high)
    # Fill the gaps with the colour of the nearest sprite, so that small mipmaps do not darken.
    empty = atlas[..., 3] <= 0
    _, (row, column) = ndimage.distance_transform_edt(empty, return_indices=True)
    atlas[..., :3] = atlas[row, column, :3]
    packed = np.empty((SIZE, SIZE, 4), np.uint8)
    packed[..., :3] = np.rint(255 * np.sqrt(np.clip(atlas[..., :3] / 4, 0, 1)))  # as in the scans: colour is a ratio to its mean, stored as sqrt(ratio / 4)
    packed[..., 3] = np.rint(255 * atlas[..., 3])
    (OUT / "atlas.rgba").write_bytes(packed.tobytes())
    (OUT / "atlas.json").write_text(json.dumps(index, indent=1))
    Path("public/assets/plants").mkdir(parents=True, exist_ok=True)
    Path("public/assets/plants/atlas.json").write_text(json.dumps([[round(v, 5) for v in s["rect"]] for s in index], separators=(",", ":")))
    shown = np.where(atlas[..., 3:] > 0.5, packed[..., :3], [40, 40, 90]).astype(np.uint8)
    Image.fromarray(shown).save(OUT / "atlas.png")
    print(len(index), "sprites, used down to", y + shelf, {name: sum(s["sheet"] == name for s in index) for name in SHEETS})


if __name__ == "__main__":
    main()

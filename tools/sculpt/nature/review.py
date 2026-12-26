"""Contact sheets from shipped files, orthographic CPU depth buffer."""

from PIL import Image, ImageDraw, ImageFont
import numpy as np
import json
from kit import parallel
from mesh import unit, asset
from catalog import meshes


def write(image, name):
    image.save("progress/nature-" + name + ".png")


def textures():
    sheet = Image.new("RGB", (1280, 800), "#404742")
    for j, name in enumerate(["leafcluster", "seedheads", "ribbon"]):
        img = Image.open(asset(name + ".png")).resize(
            (640, 640 if j < 2 else 160), Image.Resampling.LANCZOS
        )
        sheet.paste(img, [(0, 0), (640, 0), (320, 640)][j], img)
    write(sheet, "botany")
    sheet = Image.new("RGB", (1400, 700))
    for i, file in enumerate(["lichen", "stone_detail"]):
        rgba = np.asarray(Image.open(asset(file + ".png")), dtype="f") / 255
        r, g, b, a = rgba.transpose(2, 0, 1)
        if i:
            intensity = 0.5 + (r - 0.5) * 1.7 + g - 0.5 + (b - 0.5) * 0.67
            rgb = intensity[:, :, None] * [215, 211, 202]
        else:
            rgb = (0.76 + 0.33 * g - 0.76 * b + 0.34 * a)[:, :, None] * [89, 90, 86] + r[:, :, None] * [
                98,
                98,
                42,
            ]
        for axis in (0, 1):
            d = np.abs(np.roll(rgba, 1, axis) - rgba)
            print(file, axis, d.take(0, axis=axis).mean(0) / d.mean((0, 1)))
        tile = Image.fromarray(rgb.clip(0, 255).astype("u1")).resize((350, 350), Image.Resampling.LANCZOS)
        for j in range(4):
            sheet.paste(tile, (700 * i + 350 * (j % 2), 350 * (j // 2)))
    write(sheet, "tiles")


def raster(xy, indices, rgb, size):
    # Evaluate triangle bounding boxes in batches, then interpolate vertex lighting.
    depth = np.full(size * size, -np.inf)
    pixels = np.full((size * size, 3), [207, 216, 215], dtype="u1")
    for tri in np.array_split(indices, 1 + len(indices) // 960):
        projected = xy[tri]
        low = np.floor(projected[:, :, :2].min(1)).astype(int).clip(0, size - 1)
        span = np.ceil(projected[:, :, :2].max(1)).astype(int).clip(0, size - 1) - low + 1
        area = span.prod(1)
        face = np.repeat(np.arange(len(tri)), area)
        offset = np.arange(len(face)) - (area.cumsum() - area)[face]
        x = low[face, 0] + offset % span[face, 0]
        y = low[face, 1] + offset // span[face, 0]
        a, b, c = projected.transpose(1, 0, 2)
        u, v = b - a, c - a
        dx = x + 0.5 - a[face, 0]
        dy = y + 0.5 - a[face, 1]
        det = u[:, 0] * v[:, 1] - u[:, 1] * v[:, 0]
        with np.errstate(divide="ignore", invalid="ignore"):
            s = (dx * v[face, 1] - dy * v[face, 0]) / det[face]
            t = (dy * u[face, 0] - dx * u[face, 1]) / det[face]
            mask = (s >= 0) & (t >= 0) & (s + t <= 1)
        f = face[mask]
        weights = np.stack([1 - s[mask] - t[mask], s[mask], t[mask]], 1)
        pos = y[mask] * size + x[mask]
        z = (weights * projected[f, :, 2]).sum(1)
        np.maximum.at(depth, pos, z)
        front = z == depth[pos]
        pixels[pos[front]] = np.einsum("ij,ijk->ik", weights[front], rgb[tri[f[front]]]).clip(0, 255)
    return Image.fromarray(pixels.reshape(size, size, 3))


def draw(job):
    (name, p, n, a, t), size = job
    eye = unit(np.array([0.53, 0.42, 1.0]))
    if "tree" in name:
        eye = unit(np.array([-0.87, 0.15, 0.7]))
    if name == "bird":
        eye = unit(np.array([0.21, 1.0, -0.5]))
    if "slab" in name:
        eye = unit(np.array([-0.34, 0.36, 1.0]))
    right = unit(np.cross([0, 1, 0], eye))
    axes = np.stack([right, np.cross(right, eye), eye], 1)
    points = p @ axes
    low, high = points.min(0), points.max(0)
    scale = size * 0.87 / max((high - low)[:2])

    def project(q):
        return (q - (low + high) / 2) * scale + size / 2

    xy = project(points)
    if name == "bird":
        a = np.tile([255, 128, 0, 11], (len(p), 1))
        v = p[t]
        n = np.zeros_like(p)
        face = unit(np.cross(v[:, 1] - v[:, 0], v[:, 2] - v[:, 0]))
        for ids in t.T:
            np.add.at(n, ids, face)
        n = unit(n)
    base = np.full((12, 3), [144.0, 143, 134])
    base[8] = [156, 141, 89]
    base[9] = [167, 130, 83]
    base[10] = [109, 84, 60]
    base[6] = [189, 148, 107]
    base[11] = [245, 240, 230]
    light = np.maximum(0, n @ unit(eye * 0.35 - right * 0.78 - axes[:, 1] * 0.57))
    diffuse = (0.58 + 0.18 * n[:, 1:2]) * [0.92, 1, 1.15] + light[:, None] * [0.74, 0.65, 0.47]
    moss = a[:, 2:3] / 255
    rgb = (
        (base[a[:, 3]] * (1 - moss) + moss * [121, 132, 64])
        * diffuse
        * (a[:, 0:1] / 255)
        * (0.8 + 0.4 * a[:, 1:2] / 255)
    )
    image = raster(xy, t, rgb, size)
    if "tree" in name:
        atlas = Image.open(asset("leafcluster.png"))
        for i, row in enumerate(json.loads((asset("foliage.json")).read_text())[name]):
            x, y, z = project(row[:3] @ axes)
            w = int(row[6] * scale)
            tile = atlas.crop(
                ((i % 2) * 512, (i // 2 % 2) * 512, (i % 2 + 1) * 512, (i // 2 % 2 + 1) * 512)
            )
            card = tile.resize((w, int(w * 0.74))).rotate(-70 + row[-1] * 13, expand=True)
            image.paste(card, (int(x - card.width / 2), int(y - card.height / 2)), card)
    image = image.resize((size // 2,) * 2, Image.Resampling.LANCZOS)
    ImageDraw.Draw(image).text((14, 12), name, fill="#364747", font=ImageFont.load_default(size=16))
    return image


def gallery(file, columns, width):
    jobs = [(part, width * 2) for part in meshes(file + ".tmsh.gz") if "#" not in part[0]]
    if file == "small":
        bird = json.loads((asset("birds.json")).read_text())
        jobs.append(
            (
                (
                    "bird",
                    np.array(bird["vertices"]).reshape(-1, 3),
                    None,
                    None,
                    np.array(bird["indices"]).reshape(-1, 3),
                ),
                width * 2,
            )
        )
    sheet = Image.new("RGB", (columns * width, ((len(jobs) + columns - 1) // columns) * width), "#cfd8d7")
    for i, img in enumerate(parallel(draw, jobs)):
        sheet.paste(img, (i % columns * width, i // columns * width))
    write(sheet, file)


if __name__ == "__main__":
    import kit, rocks

    part = list(rocks.parts())[3]
    kit.preview(
        part.field,
        "progress/nature-bed.png",
        [4, 3.7, 6],
        [0, 1, 0],
        (660, 510),
        paint=part.paint,
        relax=0.55,
    )
    textures()
    gallery("rocks", 4, 310)
    gallery("small", 4, 330)
    gallery("trees", 2, 560)

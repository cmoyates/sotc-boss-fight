"""Turns one Poly Haven scan into the two raw RGBA pictures the game uses. Called by tools/scans.ts.

  <out>-colour.rgba   rgb = sqrt(ratio / 4), ratio = linear albedo over its own local mean; a = height 0..1
  <out>-relief.rgba   rg = normal xy (OpenGL, v up), b = roughness, a = ambient occlusion

The colour is a ratio, so the game keeps its own palette: the scan only says how much lighter, darker, redder or
greener each point is than the stone around it. Its mean is 0.5 in every mip level, which means it fades out by itself.
"""
import glob, sys
import numpy as np
from PIL import Image
from scipy.ndimage import binary_dilation, find_objects, gaussian_filter, label

Image.MAX_IMAGE_PIXELS = None
name, size, flatten, out = sys.argv[1], int(sys.argv[2]), float(sys.argv[3]), sys.argv[4]


def read(kind, channels):
    path = glob.glob(f"art/sources/textures/{name}/{name}_{kind}_*")[0]
    image = Image.open(path)
    pixels = np.asarray(image, dtype=np.float32)
    pixels /= 65535.0 if pixels.max() > 255 else 255.0
    if pixels.ndim == 2: pixels = pixels[..., None]
    pixels = pixels[..., :channels]
    return np.flipud(pixels)  # row 0 becomes v = 0


def shrink(pixels):
    factor = pixels.shape[0] // size
    return pixels.reshape(size, factor, size, factor, -1).mean(axis=(1, 3))


def to_bytes(values): return np.clip(values * 255.0 + 0.5, 0, 255).astype(np.uint8)


def to_linear(values): return np.where(values <= 0.04045, values / 12.92, ((values + 0.055) / 1.055) ** 2.4)


def write_colour(albedo, height):
    """albedo is linear, height already 0..1."""
    mean = albedo.mean(axis=(0, 1))
    broad = np.stack([gaussian_filter(albedo[..., i], size * 0.09, mode="wrap") for i in range(3)], axis=-1)
    ratio = albedo / (mean * (broad / mean) ** flatten)
    ratio /= ratio.mean(axis=(0, 1))
    encoded = np.sqrt(ratio / 4.0)
    encoded *= 0.5 / encoded.mean(axis=(0, 1))  # averaging happens on the encoded values, so centre those
    np.concatenate([to_bytes(encoded), to_bytes(height)[..., None]], axis=-1).tofile(out + "-colour.rgba")
    print(name, "mean albedo", mean.round(3), "ratio spread", ratio.std(axis=(0, 1)).round(2), "clipped", float((ratio > 4).mean().round(4)))


def write_relief(normal, roughness, occlusion):
    """normal is not yet of unit length; the other two are 0..1."""
    normal = normal / np.maximum(np.linalg.norm(normal, axis=-1, keepdims=True), 1e-6)
    normal[..., :2] -= normal[..., :2].mean(axis=(0, 1))
    np.concatenate([to_bytes(normal[..., :2] * 0.5 + 0.5), to_bytes(roughness)[..., None], to_bytes(occlusion)[..., None]], axis=-1).tofile(out + "-relief.rgba")


def stretch(values):
    low, high = np.percentile(values, [0.5, 99.5]); return (values - low) / (high - low)


def bake_scan():
    if name == "rusty_metal_04":  # what matters here is where the paint still holds
        height = shrink(read("diff", 3)); height = height[..., 2] - height[..., 0]
    else:
        height = shrink(read("disp", 1))[..., 0]
        height = height - flatten * gaussian_filter(height, size * 0.09, mode="wrap")
    write_colour(shrink(to_linear(read("diff", 3))), stretch(height))
    write_relief(shrink(read("nor_gl", 3) * 2.0 - 1.0), shrink(read("rough", 1))[..., 0], shrink(read("ao", 1))[..., 0])


def grow_moss():
    """A mat of moss, one metre across, laid from the scanned sprigs of moss_01: thousands of them, the lowest first."""
    folder = "art/sources/models/moss_01/textures/moss_01_"
    picture = np.asarray(Image.open(folder + "diff_2k.jpg").convert("RGB"), dtype=np.float32) / 255.0
    normals = np.asarray(Image.open(folder + "nor_gl_2k.jpg").convert("RGB"), dtype=np.float32) / 127.5 - 1.0
    light = picture.max(axis=-1); found, count = label(binary_dilation(light > 0.10, iterations=9)); sprigs = []
    for index, box in enumerate(find_objects(found)):
        if (found[box] == index + 1).sum() < 4000: continue
        height = box[0].stop - box[0].start; box = (slice(box[0].start, box[0].start + int(height * (0.45 if height > 600 else 0.8))), box[1])  # the green ends only
        alpha = np.clip((light[box] - 0.05) / 0.08, 0, 1) * (found[box] == index + 1)
        sprigs.append(np.dstack([picture[box], normals[box][..., :2], alpha]))
    print(len(sprigs), "sprigs")
    random = np.random.default_rng(7); albedo = np.full((size, size, 3), [0.012, 0.014, 0.006], np.float32); tilt = np.zeros((size, size, 2), np.float32); height = np.zeros((size, size), np.float32); occlusion = np.full((size, size), 0.25, np.float32)
    total = 9000
    for step in range(total):
        sprig = sprigs[random.integers(len(sprigs))]; angle = random.uniform(0, 360); length = random.uniform(85, 170) * size / 2048; scale = length / sprig.shape[0]
        layers = [Image.fromarray(sprig[..., i]).resize((max(8, int(sprig.shape[1] * scale)), int(length)), Image.LANCZOS).rotate(angle, Image.BICUBIC, expand=True) for i in range(6)]
        turned = np.dstack([np.asarray(layer) for layer in layers]); alpha = np.clip(turned[..., 5], 0, 1)[..., None]; h, w = alpha.shape[:2]
        rows = (random.integers(size) + np.arange(h)) % size; columns = (random.integers(size) + np.arange(w)) % size; area = np.ix_(rows, columns)
        shade = 1.0 - 0.42 * np.clip(gaussian_filter(np.pad(alpha[..., 0], 0), 7 * size / 2048) * 1.4, 0, 1); level = step / total
        c, s = np.cos(np.radians(angle)), np.sin(np.radians(angle)); nx, ny = turned[..., 3], turned[..., 4]; lean = np.dstack([c * nx - s * ny, s * nx + c * ny]) + random.normal(0, 0.28, 2)
        tone = random.uniform(0.7, 1.25) * (0.55 + 0.45 * level)
        albedo[area] = albedo[area] * shade[..., None] * (1 - alpha) + to_linear(np.clip(turned[..., :3], 0, 1)) * tone * alpha
        occlusion[area] = occlusion[area] * shade * (1 - alpha[..., 0]) + (0.55 + 0.45 * level) * alpha[..., 0]
        tilt[area] = tilt[area] * (1 - alpha) + lean * alpha; height[area] = height[area] * (1 - alpha[..., 0]) + level * alpha[..., 0]
    height = 0.6 * height + 0.4 * occlusion; albedo, tilt, height, occlusion = (np.flipud(values).copy() for values in (albedo, tilt, height, occlusion))
    write_colour(albedo, stretch(height))
    write_relief(np.dstack([tilt * 0.8, np.ones((size, size), np.float32)]), np.full((size, size), 0.85, np.float32), occlusion)


grow_moss() if name == "moss_mat" else bake_scan()

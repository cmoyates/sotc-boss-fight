"""Turns one Poly Haven scan into the two raw RGBA pictures the game uses. Called by tools/scans.ts.

  <out>-colour.rgba   rgb = sqrt(ratio / 4), ratio = linear albedo over its own local mean; a = height 0..1
  <out>-relief.rgba   rg = normal xy (OpenGL, v up), b = roughness, a = ambient occlusion

The colour is a ratio, so the game keeps its own palette: the scan only says how much lighter, darker, redder or
greener each point is than the stone around it. Its mean is 0.5 in every mip level, which means it fades out by itself.
"""
import glob, sys
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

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


colour = read("diff", 3)
albedo = shrink(np.where(colour <= 0.04045, colour / 12.92, ((colour + 0.055) / 1.055) ** 2.4))
mean = albedo.mean(axis=(0, 1))
broad = np.stack([gaussian_filter(albedo[..., i], size * 0.09, mode="wrap") for i in range(3)], axis=-1)
ratio = albedo / (mean * (broad / mean) ** flatten)
ratio /= ratio.mean(axis=(0, 1))
encoded = np.sqrt(ratio / 4.0)
encoded *= 0.5 / encoded.mean(axis=(0, 1))  # averaging happens on the encoded values, so centre those

if name == "rusty_metal_04":  # what matters here is where the paint still holds
    height = shrink(read("diff", 3)); height = height[..., 2] - height[..., 0]
else:
    height = shrink(read("disp", 1))[..., 0]
    height = height - flatten * gaussian_filter(height, size * 0.09, mode="wrap")
low, high = np.percentile(height, [0.5, 99.5]); height = (height - low) / (high - low)
np.concatenate([to_bytes(encoded), to_bytes(height)[..., None]], axis=-1).tofile(out + "-colour.rgba")

normal = shrink(read("nor_gl", 3) * 2.0 - 1.0)
normal /= np.maximum(np.linalg.norm(normal, axis=-1, keepdims=True), 1e-6)
normal[..., :2] -= normal[..., :2].mean(axis=(0, 1))
np.concatenate([to_bytes(normal[..., :2] * 0.5 + 0.5), to_bytes(shrink(read("rough", 1))), to_bytes(shrink(read("ao", 1)))], axis=-1).tofile(out + "-relief.rgba")
print(name, "mean albedo", mean.round(3), "ratio spread", ratio.std(axis=(0, 1)).round(2), "clipped", float((ratio > 4).mean().round(4)))

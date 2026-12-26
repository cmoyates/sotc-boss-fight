"""Small repeating samples of Poly Haven cloth and leather, for very close views.
Pack tangent normal, brightness relative to the local mean, and roughness into one array.
"""
from pathlib import Path
import gzip
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

def sample(folder, kind):
    source = next(folder.glob(f"*_{kind}_4k.*"))
    with Image.open(source) as image:
        tile = image.crop((1488, 1488, 2608, 2608)).resize((560, 560), Image.Resampling.LANCZOS)
        pixels = np.flipud(np.asarray(tile, np.float32)) / 255
    # Feather the overlap in both directions before the repeat.
    for axis in (0, 1):
        pixels = np.swapaxes(pixels, 0, axis)
        blend = np.linspace(0, 1, 48).reshape((-1,) + (1,) * (pixels.ndim - 1))
        pixels[:48] = pixels[:48] * blend + pixels[-48:] * (1 - blend)
        pixels = np.swapaxes(pixels[:512], 0, axis)
    return pixels

layers = []
for name in ("hessian_230", "rough_linen", "brown_leather"):
    folder = Path("art/sources/textures") / name
    normal = sample(folder, "nor_gl")[..., :2]
    diffuse = sample(folder, "albedo" if name == "brown_leather" else "diff").mean(2)
    brightness = diffuse / np.maximum(.01, gaussian_filter(diffuse, 18, mode="wrap")) * .5
    rough = sample(folder, "rough")
    if rough.ndim == 3: rough = rough[..., 0]
    layers.append(np.dstack((normal, brightness, rough)))
packed = np.clip(np.stack(layers) * 255 + .5, 0, 255).astype(np.uint8)
Path("public/assets/player/fibres.bin.gz").write_bytes(gzip.compress(packed.tobytes(), mtime=0))

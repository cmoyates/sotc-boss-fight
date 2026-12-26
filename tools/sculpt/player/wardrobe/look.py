"""A look at meshes without a GPU: orthographic, two lights and depth-map occlusion. look(meshes, 'out.png', angle=180)"""
import numpy as np
from numba import njit
from PIL import Image

@njit(cache=True, fastmath=True)
def raster(xy, z, tris, width, height, depth, face, bary):
    for t in range(len(tris)):
        a, b, c = tris[t]; ax, ay = xy[a]; bx, by = xy[b]; cx, cy = xy[c]; area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
        if abs(area) < 1e-9: continue
        x0, x1 = max(0, int(np.floor(min(ax, bx, cx)))), min(width - 1, int(np.ceil(max(ax, bx, cx)))); y0, y1 = max(0, int(np.floor(min(ay, by, cy)))), min(height - 1, int(np.ceil(max(ay, by, cy))))
        for y in range(y0, y1 + 1):
            for x in range(x0, x1 + 1):
                u = ((bx - x) * (cy - y) - (by - y) * (cx - x)) / area; v = ((cx - x) * (ay - y) - (cy - y) * (ax - x)) / area; w = 1 - u - v
                if u < -1e-6 or v < -1e-6 or w < -1e-6: continue
                d = u * z[a] + v * z[b] + w * z[c]
                if d > depth[y, x]: depth[y, x] = d; face[y, x] = t; bary[y, x, 0] = u; bary[y, x, 1] = v

def vertex_normals(v, t):
    n = np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]]); out = np.zeros_like(v)
    for i in range(3): out += np.stack([np.bincount(t[:, i], n[:, a], len(v)) for a in range(3)], 1)
    return out / np.maximum(np.linalg.norm(out, axis=1), 1e-12)[:, None]

def view(vertices, normals, tris, colours, angle, centre, span, size):
    c, s = np.cos(np.radians(angle)), np.sin(np.radians(angle)); right, ahead = np.array([c, 0, -s]), np.array([s, 0, c]); width, height = size; scale = height / span; q = vertices - centre
    xy = np.stack([q @ right * scale + width / 2, height / 2 - q[:, 1] * scale], 1); z = q @ ahead; depth = np.full((height, width), -1e9); face = np.full((height, width), -1, np.int64); bary = np.zeros((height, width, 2)); raster(xy, z, tris, width, height, depth, face, bary)
    hit = face >= 0; t = tris[face[hit]]; b = np.concatenate([bary[hit], 1 - bary[hit].sum(1, keepdims=True)], 1); n = (normals[t] * b[..., None]).sum(1); n /= np.linalg.norm(n, axis=1)[:, None]; n *= np.where(n @ ahead < 0, -1, 1)[:, None]
    from scipy.ndimage import gaussian_filter
    filled = np.where(hit, depth, depth[hit].min()); hollow = sum(np.clip((gaussian_filter(filled, r) - filled) * k, 0, 1) for r, k in ((3, 60), (9, 22)))[hit]
    key = -right * .75 + np.array([0, .45, 0]) + ahead * .5; key /= np.linalg.norm(key); light = .85 * np.clip(n @ key, 0, 1) + .20 + .14 * n[:, 1]; colour = (colours[t] * b[..., None]).sum(1)
    image = np.full((height, width, 3), .55); image[hit] = colour * (light * np.exp(-hollow * .7))[:, None]; return Image.fromarray((np.clip(image, 0, 1) ** (1 / 2.2) * 255).astype(np.uint8))

def look(meshes, path, angles=(180, 215, 90, 0), centre=(0, .95, 0), span=2., size=(560, 1000)):
    """meshes: list of (vertices, triangles, colour or per-vertex colours[, normals])."""
    vertices, normals, tris, colours, first = [], [], [], [], 0
    for mesh in meshes:
        v, t, colour = mesh[:3]; v = np.asarray(v, float); vertices.append(v); normals.append(np.asarray(mesh[3], float) if len(mesh) > 3 else vertex_normals(v, t)); tris.append(np.asarray(t) + first); colours.append(np.broadcast_to(np.asarray(colour, float), (len(v), 3))); first += len(v)
    vertices, normals, tris, colours = map(np.concatenate, (vertices, normals, tris, colours)); sheet = Image.new("RGB", (size[0] * len(angles), size[1]))
    for i, angle in enumerate(angles): sheet.paste(view(vertices, normals, tris.astype(np.int64), colours, angle, np.asarray(centre, float), span, size), (i * size[0], 0))
    sheet.save(path)

def sheet_triangles(columns, rows, wrap, flip=False):
    c = np.arange(columns if wrap else columns - 1); r = np.arange(rows - 1); c, r = np.meshgrid(c, r, indexing="ij"); c, r = c.ravel(), r.ravel(); d = (c + 1) % columns; a, b, e, f = c * rows + r, d * rows + r, d * rows + r + 1, c * rows + r + 1
    t = np.concatenate([np.stack([a, f, b], 1), np.stack([b, f, e], 1)]); return t[:, ::-1] if flip else t

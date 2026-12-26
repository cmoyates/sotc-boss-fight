"""Reads the scanned Poly Haven models and holds the few mesh tools that every baker here shares."""

import gzip, json, struct
from pathlib import Path

import fast_simplification
import numpy as np
from PIL import Image
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

SOURCES = Path("art/sources/models")
TYPES = {5121: np.uint8, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
WIDTHS = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}
ROOT, WOOD, ROCK = 9, 10, 3  # material ids of the sculpted surfaces


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def load(model):
    """Yields (object, material, positions, normals, uv, triangles) for each primitive of a model."""
    folder = SOURCES / model
    file = json.loads(next(folder.glob("*.gltf")).read_text())
    data = (folder / f"{model}.bin").read_bytes()

    def read(index):
        a = file["accessors"][index]
        view, width, kind = file["bufferViews"][a["bufferView"]], WIDTHS[a["type"]], TYPES[a["componentType"]]
        start = view.get("byteOffset", 0) + a.get("byteOffset", 0)
        return np.frombuffer(data, kind, a["count"] * width, start).reshape(-1, width)

    for node in file["nodes"]:
        if "mesh" not in node:
            continue
        for primitive in file["meshes"][node["mesh"]]["primitives"]:
            at = primitive["attributes"]
            yield (
                node["name"], file["materials"][primitive["material"]]["name"],
                read(at["POSITION"]).astype(np.float64), read(at["NORMAL"]).astype(np.float64),
                read(at["TEXCOORD_0"]).astype(np.float64), read(primitive["indices"]).reshape(-1, 3).astype(np.int64),
            )


def picture(model, name):
    return np.asarray(Image.open(SOURCES / model / "textures" / name).convert("RGB"), np.float32) / 255


def weld(points, digits=5):
    """Index of the first of all vertices that share a place."""
    _, first, same = np.unique(np.round(points, digits), axis=0, return_index=True, return_inverse=True)
    return first, same.ravel()


def pieces(points, triangles):
    """Connected pieces: how many, the piece of each vertex, the piece of each triangle."""
    first, same = weld(points)
    g = same[triangles]
    a, b = np.r_[g[:, 0], g[:, 1]], np.r_[g[:, 1], g[:, 2]]
    count, label = connected_components(coo_matrix((np.ones(len(a)), (a, b)), (len(first),) * 2), False)
    return count, label[same], label[g[:, 0]]


def normals(points, triangles):
    a, b, c = points[triangles].transpose(1, 0, 2)
    face, n = np.cross(b - a, c - a), np.zeros_like(points)
    for corner in triangles.T:
        np.add.at(n, corner, face)
    return unit(n)


def compact(points, triangles):
    used, index = np.unique(triangles, return_inverse=True)
    return points[used], index.reshape(-1, 3)


def reduce(points, triangles, target, aggression=5):
    """Fewer triangles, same shape. Vertices that share a place are joined first."""
    first, same = weld(points)
    points, triangles = points[first], same[triangles]
    triangles = triangles[(triangles[:, 0] != triangles[:, 1]) & (triangles[:, 1] != triangles[:, 2]) & (triangles[:, 0] != triangles[:, 2])]
    if len(triangles) > target:
        p, t = fast_simplification.simplify(points.astype(np.float32), triangles.astype(np.int32), target_count=int(target), agg=aggression)
        points, triangles = p.astype(np.float64), t.astype(np.int64)
    return compact(points, triangles)


def curvature(points, triangles, rounds=2):
    """0.5 = flat, above = edge, below = crevice, from how far each vertex lies outside the mean of its neighbours."""
    n = normals(points, triangles)
    edges = np.r_[triangles[:, [0, 1]], triangles[:, [1, 2]], triangles[:, [2, 0]]]
    edges = np.r_[edges, edges[:, ::-1]]
    count = np.bincount(edges[:, 0], minlength=len(points))[:, None].clip(1)
    mean = np.stack([np.bincount(edges[:, 0], points[edges[:, 1], k], len(points)) for k in range(3)], 1) / count
    length = np.bincount(edges[:, 0], np.linalg.norm(points[edges[:, 0]] - points[edges[:, 1]], axis=1), len(points))[:, None] / count
    bend = np.einsum("ij,ij->i", points - mean, n)[:, None] / length.clip(1e-9)
    for _ in range(rounds):
        bend = 0.5 * bend + 0.5 * np.bincount(edges[:, 0], bend[edges[:, 1], 0], len(points))[:, None] / count
    return bend[:, 0]


def save_sculpt(path, parts):
    """The game's sculpt format (see tools/sculpt/kit.py): name -> (points, normals, uint8 surface, triangles)."""
    data, header = bytearray(), []

    def add(array):
        start = len(data)
        data.extend(array.tobytes())
        return start

    for name, (p, n, surface, t) in parts.items():
        low, high = p.min(0), p.max(0)
        q = np.zeros((len(p), 4), "<u2")
        q[:, :3] = np.rint((p - low) / (high - low) * 65535)
        a, b, c = q[t, :3].astype(np.int64).transpose(1, 0, 2)
        t = t[np.any(np.cross(b - a, c - a), axis=1)]
        packed = np.zeros((len(p), 4), "i1")
        packed[:, :3] = np.rint(n * 127)
        header.append(dict(
            name=name, origin=[0] * 3, min=low.tolist(), max=high.tolist(), vertices=len(p), indices=int(t.size),
            position=add(q), normal=add(packed), attributes=add(np.asarray(surface, "u1")), index=add(t.astype("<u4")),
        ))
    text = json.dumps(dict(version=1, parts=header)).encode()
    text += b" " * (-len(text) % 4)
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    Path(path).write_bytes(gzip.compress(b"TMSH" + struct.pack("<I", len(text)) + text + data, 9, mtime=0))


def save_blocks(path, header, blocks):
    """A JSON header and named typed arrays, each starting on a multiple of four bytes, gzipped."""
    data, index = bytearray(), {}
    for name, array in blocks.items():
        index[name] = dict(start=len(data), type=str(array.dtype), count=int(array.size))
        data.extend(array.tobytes())
        data.extend(b"\0" * (-len(data) % 4))
    text = json.dumps(dict(**header, blocks=index), separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    Path(path).write_bytes(gzip.compress(struct.pack("<I", len(text)) + text + data, 9, mtime=0))

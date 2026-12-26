"""Ring sweeps with parallel transport. Same packed layout as kit.bake."""

from pathlib import Path
import gzip, json, struct
import numpy as np
from kit import spline, WOOD

OUT = Path("public/assets/nature")
# Made by these scripts but not loaded by the game, so kept out of what ships.
SPARE = Path("art/nature")
SPARE_FILES = {"birds.json", "small.tmsh.gz", "lichen.png", "ribbon.png", "seedheads.png", "stone_detail.png", "index.json"}


def asset(name):
    return (SPARE if name in SPARE_FILES else OUT) / name


def unit(a):
    return a / np.maximum(np.linalg.norm(a, axis=-1, keepdims=True), 1e-10)


class Mesh:
    def __init__(self, coarse):
        self.coarse = coarse
        self.groups = []

    def grid(self, p, mat, shade=1, moss=0, closed=False, caps=False):
        rows, cols = p.shape[:2]
        ring = np.arange(rows * cols).reshape(rows, cols)
        if caps:
            ring[0] = ring[0, 0]
            ring[-1] = ring[-1, 0]
        nxt = np.roll(ring, -1, axis=1)
        q = np.stack([ring, nxt, np.roll(nxt, -1, axis=0), np.roll(ring, -1, axis=0)], 2)
        if not closed:
            q = q[:-1]
        tri = q[:, :, [0, 1, 2, 0, 2, 3]].reshape(-1, 3)
        if caps:
            tri = tri[(tri[:, 0] != tri[:, 1]) & (tri[:, 1] != tri[:, 2])]
        v = p.reshape(-1, 3)
        a, b, c = v[tri].transpose(1, 0, 2)
        n = np.zeros_like(v)
        face = unit(np.cross(b - a, c - a))
        for ids in tri.T:
            np.add.at(n, ids, face)
        attributes = np.empty((rows, cols, 4), "u1")
        attributes[:, :, 0] = np.clip(255 * shade, 0, 255)
        attributes[:, :, 1] = 128
        attributes[:, :, 2] = np.clip(moss * 255, 0, 255)
        attributes[:, :, 3] = mat
        if caps:
            used, tri = np.unique(tri, return_inverse=True)
            self.groups.append(
                (v[used], unit(n[used]), attributes.reshape(-1, 4)[used], tri.reshape(-1, 3))
            )
        else:
            self.groups.append((v, unit(n), attributes.reshape(-1, 4), tri))

    def tube(self, points, radius, mat=WOOD, segments=24, sides=12, bark=0, twist=0):
        if self.coarse:
            segments, sides = max(4, segments // 4), max(5, sides // 3)
        path = spline(points, segments)
        radius = np.atleast_1d(radius)
        r = np.interp(np.linspace(0, 1, segments), np.linspace(0, 1, len(radius)), radius)[:, None]
        tangent = unit(np.gradient(path, axis=0))
        axis = np.eye(3)[np.argmin(abs(tangent[0]))]
        frame = []
        for t in tangent:
            axis = unit(axis - t * (t @ axis))
            frame.append(axis)
        a = np.arange(sides) * 2 * np.pi / sides
        distance = np.r_[0, np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))][:, None]
        a = a + distance * twist
        furrow = np.sin(a * 7 + distance * 2 + np.sin(a * 3 - distance)) * 0.55 + 0.45 * np.cos(
            a * 13 - distance * 4
        )
        if twist:
            furrow = np.cos(3 * a - 3 * distance * twist)
        radial = (
            np.cos(a)[:, :, None] * np.array(frame)[:, None]
            + np.sin(a)[:, :, None] * np.cross(tangent, frame)[:, None]
        )
        surface = path[:, None] + radial * (r * (1 + bark * furrow))[:, :, None]
        caps = np.vstack(
            [surface[:1] * 0.001 + path[0] * 0.999, surface, surface[-1:] * 0.001 + path[-1] * 0.999]
        )
        self.grid(caps, mat, np.pad(0.87 + bark * furrow * 1.6, ((1, 1), (0, 0)), mode="edge"), caps=True)

    def encode(self):
        vertices, normals, attributes, triangles = zip(*self.groups)
        offsets = np.cumsum([0] + list(map(len, vertices)))
        return (
            np.vstack(vertices),
            np.vstack(normals),
            np.vstack(attributes),
            np.vstack([t + o for t, o in zip(triangles, offsets)]),
        )


def save(file, models):
    data = bytearray()

    def add(array):
        offset = len(data)
        data.extend(array.tobytes())
        return offset

    parts = []
    for name, make in models.items():
        for coarse in [False, True]:
            v, n, attrs, tris = make(coarse).encode()
            low, high = v.min(0), v.max(0)
            q = np.zeros((len(v), 4), "<u2")
            q[:, :3] = np.rint((v - low) / (high - low) * 65535)
            # Sub-quantum edges can collapse at twig tips or small turnings.
            a, b, c = q[tris, :3].astype(np.int64).transpose(1, 0, 2)
            tris = tris[np.any(np.cross(b - a, c - a), axis=1)]
            normal = np.zeros_like(q, dtype="i1")
            normal[:, :3] = np.rint(n * 127)
            parts.append(
                dict(
                    name=name + ("#c" if coarse else ""),
                    origin=[0] * 3,
                    min=low.tolist(),
                    max=high.tolist(),
                    vertices=len(v),
                    indices=tris.size,
                    position=add(q),
                    normal=add(normal),
                    attributes=add(attrs),
                    index=add(tris.astype("<u4")),
                )
            )
    header = json.dumps(dict(version=1, parts=parts)).encode()
    header += b" " * (-len(header) % 4)
    (asset(file + ".tmsh.gz")).write_bytes(
        gzip.compress(b"TMSH" + struct.pack("<I", len(header)) + header + data, 6)
    )

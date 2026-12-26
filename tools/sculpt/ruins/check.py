"""Validate the published bytes and probe gameplay surfaces on the collision LOD."""

import gzip
import json
import struct
from pathlib import Path
import numpy as np

folder = Path("public/assets/ruins")
catalogue = json.loads((folder / "index.json").read_text())
unique = {"pylon_left", "pylon_right", "tower_base", "tower_mid", "tower_top", "dead_ribs", "dead_hand"}
collision = {}
counts = {}
total = sum(path.stat().st_size for path in folder.iterdir())
assert total < 60_000_000
for asset in catalogue["assets"]:
    data = gzip.decompress((folder / asset["file"]).read_bytes())
    assert data[:4] == b"TMSH"
    offset = 8 + struct.unpack_from("<I", data, 4)[0]
    parts = json.loads(data[8:offset])["parts"]
    assert {m["name"] for m in parts} == {k + s for k in asset["parts"] for s in ("", "#c")}
    for mesh in parts:
        name = mesh["name"]
        n = mesh["vertices"]
        idx = np.frombuffer(data, "<u4", mesh["indices"], offset + mesh["index"]).reshape(-1, 3)
        assert idx.max() < n
        pos = np.frombuffer(data, "<u2", 4 * n, offset + mesh["position"]).reshape(n, 4)[:, :3]
        xyz = mesh["min"] + (pos / 65535) * np.subtract(mesh["max"], mesh["min"])
        assert np.isfinite(xyz).all()
        if name.endswith("#c"):
            collision[name[:-2]] = xyz[idx]
        else:
            assert name not in counts
            counts[name] = len(idx)
            assert counts[name] == asset["parts"][name]["triangles"]
            assert name in unique or len(idx) < 120000, name
            attrs = np.frombuffer(data, "u1", 4 * n, offset + mesh["attributes"]).reshape(n, 4)
            assert attrs[:, 0].min() < 255 and np.ptp(attrs[:, 1]) > 0 and attrs[:, 3].max() < 12
assert len(counts) == len(collision) == 45
print(
    total, "bytes,", len(counts), "pairs, largest repeat", max((counts[k], k) for k in counts.keys() - unique)
)


def heights(part, x, z):
    """All intersections with a vertical line, using barycentric coordinates in XZ."""
    triangles = collision[part]
    a, b, c = triangles.transpose(1, 0, 2)
    u, v = b - a, c - a
    det = u[:, 0] * v[:, 2] - v[:, 0] * u[:, 2]
    with np.errstate(divide="ignore", invalid="ignore"):
        s = ((x - a[:, 0]) * v[:, 2] - (z - a[:, 2]) * v[:, 0]) / det
        t = ((z - a[:, 2]) * u[:, 0] - (x - a[:, 0]) * u[:, 2]) / det
        inside = (s >= 0) & (t >= 0) & (s + t <= 1)
        return np.sort((a[:, 1] + s * u[:, 1] + t * v[:, 1])[inside])


floor = [heights("dead_hand", x, z)[-1] for x in (-1, 0, 1) for z in (-1, 0, 1)]
clearance = [heights("arch_giant", 3.5, z)[0] for z in np.arange(-1.55, 1.6, 0.16)]
risers = [heights("giant_step", 6, 2 - (i + 0.5) * 4 / 9)[-1] for i in range(9)]
print(
    "Spawn",
    np.round([min(floor), max(floor)], 3),
    "slide",
    np.round([min(clearance), max(clearance)], 3),
    "treads",
    np.round(risers, 2),
)
assert np.max(np.abs(floor)) < 0.1 and 1.03 < min(clearance) < 1.16
assert np.all(np.diff(risers) > 0.075) and max(risers) > 1.52

for part in ("tower_base", "tower_mid", "tower_top"):
    samples = np.arange(42, 52, 0.2)
    hits = [heights(part, 7.26 * np.sin(t * np.pi / 50), 7.26 * np.cos(t * np.pi / 50)) for t in samples]
    gaps = np.flatnonzero([not len(h) for h in hits])
    distance = len(gaps) * 0.2 * np.pi * 7.26 / 50
    delta = hits[gaps[-1] + 1][-1] - hits[gaps[0] - 1][-1]
    print(part, "gap and rise", round(distance, 2), round(delta, 2))
    assert 2 <= distance <= 4 and abs(delta) < 0.55 and np.all(np.diff(gaps) == 1)

"""Run with PYTHONPATH=tools/sculpt.

Usage:
  .venv/bin/python tools/sculpt/ruins/build.py pillars road wall
  .venv/bin/python tools/sculpt/ruins/build.py pillars:pillar_a     # bake one part, keep rest of group
  .venv/bin/python tools/sculpt/ruins/build.py index
  .venv/bin/python tools/sculpt/ruins/build.py view NAME [suffix] [width]
"""

import sys
import time
import fast_simplification
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

import kit
from stone import *  # noqa: F401, F403
import architecture  # noqa: F401
import monuments  # noqa: F401
import relics  # noqa: F401

try:
    import stories  # noqa: F401
except ImportError:
    pass

folder = pathlib.Path("public/assets/ruins")
cache_dir = pathlib.Path(".tmp/ruins")
original_ao = kit.ambient_occlusion


def drop_flecks(v, tris, full, single=False):
    """Keep intentional islands (keys, drums, fallen stones), cull disconnected grit (or keep largest if single)."""
    graph = coo_matrix(
        (np.ones(tris.size, np.uint8), (tris.ravel(), np.roll(tris, 1, 1).ravel())),
        (len(v), len(v)),
    )
    _, labels = connected_components(graph, directed=False)
    sizes = np.bincount(labels)
    if single:
        keep = labels == sizes.argmax()
    else:
        keep = sizes[labels] >= min(sizes.max(), 96 if full else 32)
    indices = np.cumsum(keep) - 1
    return v[keep], indices[tris[keep[tris[:, 0]]]]


def split_materials(v, n, attrs, tris):
    """Ensure every triangle carries a single uniform material ID so shaders never interpolate bogus IDs."""
    ids = attrs[tris, 3]
    mixed = np.flatnonzero((ids[:, 0] != ids[:, 1]) | (ids[:, 0] != ids[:, 2]))
    if not len(mixed):
        return v, n, attrs, tris
    # Pick majority ID per mixed triangle (or vertex 0 if all 3 differ)
    t_ids = ids[mixed]
    want = np.where(t_ids[:, 1] == t_ids[:, 2], t_ids[:, 1], t_ids[:, 0]).astype(np.uint8)
    corner = tris[mixed].ravel()
    need = np.repeat(want, 3)
    change = attrs[corner, 3] != need
    keys, inverse = np.unique(corner[change].astype(np.int64) * 256 + need[change], return_inverse=True)
    source = keys // 256
    extra = attrs[source].copy()
    extra[:, 3] = (keys % 256).astype(np.uint8)
    tris = tris.copy()
    flat = tris[mixed].ravel()
    flat[change] = len(v) + inverse
    tris[mixed] = flat.reshape(-1, 3)
    return (
        np.concatenate([v, v[source]]),
        np.concatenate([n, n[source]]),
        np.concatenate([attrs, extra]),
        tris,
    )


def sampled_ao(field, p, n, radius, *args):
    if draft:
        return np.ones(len(p), F)
    return original_ao(field, p, n, radius, 10, 4)


def encode_part(part: Part, voxel: float, full: bool):
    """Mesh with Surface Nets, simplify via QEM to concentrate triangles on sharp arrises, then paint."""
    opts = part_options.get(part.name, {})
    share = 1.0 if draft else (opts.get("share", 1.0) if full else opts.get("collision_share", 0.75))
    single = opts.get("single", False)

    v, quads = kit.surface_nets(part.field, part.lo, part.hi, voxel)
    chunks = lambda a: np.array_split(a, max(1, len(a) // 200000))
    for _ in range(2):
        d = np.concatenate([part.field(c) for c in chunks(v)])
        n = np.concatenate([kit.gradient(part.field, c, voxel * 0.45) for c in chunks(v)])
        v = (v - n * np.clip(d, -voxel * 0.5, voxel * 0.5)[:, None] * 0.75).astype(F)

    a, b, c, e = quads.T
    short = kit.length(v[a] - v[c]) <= kit.length(v[b] - v[e])
    tris = np.where(short[:, None], np.stack([a, b, c, a, c, e], 1), np.stack([a, b, e, b, c, e], 1)).reshape(-1, 3)
    v, tris = drop_flecks(v, tris, full, single=single)

    if share < 0.99:
        v, tris = fast_simplification.simplify(v, tris.astype(np.int32), 1.0 - share, agg=4 if full else 5)
        v = v.astype(F)
        # Re-drop any tiny isolated fragments after simplification
        if len(tris) > 100:
            v, tris = drop_flecks(v, tris, full, single=single)

    # Crisp normals from raw SDF gradient
    n = np.concatenate([kit.gradient(part.field, c, voxel * 0.45) for c in chunks(v)]).astype(F)

    ao_field = AOGrid(part.field, np.array(part.lo) - 0.6, np.array(part.hi) + 0.6, max(0.055, voxel * 1.9)) if (full and not draft) else None

    out = []
    for s in range(0, len(v), 150000):
        p, nn = v[s : s + 150000], n[s : s + 150000]
        ao = sampled_ao(ao_field, p, nn, part.ao_radius) if ao_field is not None else np.ones(len(p), F)
        h = max(voxel * 2.1, 0.085)
        cav = np.clip(
            0.5 + 0.5 * (part.field(p + nn * h) - h) / (h * 0.55) + 0.5 * (part.field(p - nn * h) + h) / (h * 0.55),
            0.0,
            1.0,
        )
        moss = np.zeros(len(p), F)
        mat = np.full(len(p), STONE, np.uint8)
        if part.paint:
            r = part.paint(p, nn, ao, cav)
            moss = r.get("moss", moss)
            mat = r.get("material", mat)
        out.append(
            np.stack(
                [
                    np.clip(ao, 0, 1) * 255,
                    np.clip(cav, 0, 1) * 255,
                    np.clip(moss, 0, 1) * 255,
                    np.broadcast_to(mat, (len(p),)),
                ],
                1,
            ).astype(np.uint8)
        )
    attrs = np.concatenate(out)
    v = v - np.asarray(part.origin, F)
    if full:
        v, n, attrs, tris = split_materials(v, n, attrs, tris)
    return v, n, attrs, tris


def load_existing_tmsh(path: pathlib.Path) -> dict[str, tuple]:
    """Read already-baked parts from an existing .tmsh.gz so single-part rebuilds preserve siblings."""
    if not path.exists():
        return {}
    raw = gzip.decompress(path.read_bytes())
    assert raw[:4] == b"TMSH"
    hlen = struct.unpack_from("<I", raw, 4)[0]
    offset = 8 + hlen
    header = json.loads(raw[8:offset])
    saved = {}
    for m in header["parts"]:
        nv = m["vertices"]
        ni = m["indices"]
        q = np.frombuffer(raw, "<u2", 4 * nv, offset + m["position"]).reshape(nv, 4).copy()
        nn = np.frombuffer(raw, "i1", 4 * nv, offset + m["normal"]).reshape(nv, 4).copy()
        attrs = np.frombuffer(raw, "u1", 4 * nv, offset + m["attributes"]).reshape(nv, 4).copy()
        tris = np.frombuffer(raw, "<u4", ni, offset + m["index"]).reshape(-1, 3).copy()
        saved[m["name"]] = (q, nn, attrs, tris, m["min"], m["max"], m["origin"])
    return saved


def pack_group(group_name: str, subset: set[str] | None = None):
    t0 = time.time()
    path = folder / f"{group_name}.tmsh.gz"
    parts = groups[group_name]
    existing = load_existing_tmsh(path) if subset is not None else {}

    to_bake = [p for p in parts if subset is None or p.name in subset]
    # Warm up Numba JIT caches in parent before forking workers
    dummy = np.zeros((4, 3), F)
    for p in to_bake:
        p.field(dummy)
    jobs = [(p, suffix, vox, full) for p in to_bake for suffix, vox, full in (("", p.voxel, True), ("#c", p.collision_voxel, False))]
    encoded_list = kit.parallel(lambda j: encode_part(j[0], j[2], j[3]), jobs)

    baked = {}
    for (p, suffix, _, _), (v, n, attrs, tris) in zip(jobs, encoded_list):
        lo, hi = v.min(0), v.max(0)
        ext = np.maximum(hi - lo, 1e-6)
        q = np.zeros((len(v), 4), np.uint16)
        q[:, :3] = np.round((v - lo) / ext * 65535)
        nn = np.zeros((len(v), 4), np.int8)
        nn[:, :3] = np.round(np.clip(n, -1, 1) * 127)
        key = p.name + suffix
        baked[key] = (q, nn, attrs, tris.astype(np.uint32), lo.tolist(), hi.tolist(), [float(x) for x in p.origin])
        print(f"  {key:24s} {len(v):8d} verts {len(tris):8d} tris", flush=True)

    header, blobs, offset = [], [], 0

    def put(a):
        nonlocal offset
        b = a.tobytes()
        b += b"\0" * (-len(b) % 4)
        blobs.append(b)
        o = offset
        offset += len(b)
        return o

    for p in parts:
        for suffix in ("", "#c"):
            key = p.name + suffix
            q, nn, attrs, tris, lo, hi, origin = baked[key] if key in baked else existing[key]
            header.append(
                dict(
                    name=key,
                    vertices=len(q),
                    indices=int(tris.size),
                    min=lo,
                    max=hi,
                    origin=origin,
                    position=put(q),
                    normal=put(nn),
                    attributes=put(attrs),
                    index=put(tris),
                )
            )

    head = json.dumps(dict(version=1, parts=header)).encode()
    head += b" " * (-len(head) % 4)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(gzip.compress(b"TMSH" + struct.pack("<I", len(head)) + head + b"".join(blobs), 6))
    print(f"{path} {path.stat().st_size / 1e6:.2f} MB ({time.time() - t0:.1f}s)", flush=True)


def index():
    result = []
    for group, parts in groups.items():
        path = folder / (group + ".tmsh.gz")
        if not path.exists():
            continue
        with gzip.open(path) as f:
            assert f.read(4) == b"TMSH"
            header = json.loads(f.read(struct.unpack("<I", f.read(4))[0]))
        meshes = {m["name"]: m for m in header["parts"]}
        entries = {}
        for part in parts:
            m = meshes[part.name]
            assert meshes[part.name + "#c"]["indices"] > 0
            low, high = np.array(m["min"]), np.array(m["max"])
            if (low <= part.lo).any() or (high >= part.hi).any():
                print("bounds", part.name, low, high)
            entries[part.name] = dict(
                dimensions=np.round(high - low, 2).tolist(),
                min=np.round(low, 2).tolist(),
                max=np.round(high, 2).tolist(),
                triangles=m["indices"] // 3,
                placement=notes[part.name],
            )
        result.append(dict(file=path.name, parts=entries))
    (folder / "index.json").write_text(
        json.dumps(
            dict(units="metres XYZ, Y up, +Z front. Dimensions include buried stone.", assets=result),
            indent=2,
        )
        + "\n"
    )


if __name__ == "__main__":
    kit.ambient_occlusion = sampled_ao
    if sys.argv[1] == "view":
        from views import render

        render(*sys.argv[2:])
    else:
        for arg in sys.argv[1:]:
            if arg == "index":
                index()
            elif ":" in arg:
                group_name, part_names = arg.split(":", 1)
                pack_group(group_name, set(part_names.split(",")))
            else:
                pack_group(arg)

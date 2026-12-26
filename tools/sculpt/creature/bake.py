"""Bakes the Tenor. Each part is cached in .tmp/creature/<quality>/, then packed for the game.

    .venv/bin/python tools/sculpt/creature/bake.py draft [name ...]      # coarse, seconds; .tmp/creature/draft.tmsh.gz
    .venv/bin/python tools/sculpt/creature/bake.py final [name ...]      # full detail; only the named parts are redone
    .venv/bin/python tools/sculpt/creature/bake.py pack                  # final cache -> public/assets/creature/
"""
import gzip, json, multiprocessing, struct, sys, time
from fast import *
import fast_simplification
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
import kit, anatomy, legs, torso, arms, crown
from piece import Piece

OUT = anatomy.ROOT / "public/assets/creature"; CACHE = anatomy.ROOT / ".tmp/creature"
SHARE = .39     # triangles kept after simplifying the fine mesh
def all_pieces() -> dict[str, Piece]: return {q.name: q for q in legs.pieces() + torso.pieces() + arms.pieces() + crown.pieces()}

def largest(v, tris, name):
    """Drops crumbs that lost their footing when blocks fell away, and sealed voids nobody can see."""
    n = len(v); graph = coo_matrix((np.ones(len(tris) * 2, np.int8), (tris[:, [0, 1]].ravel(), tris[:, [1, 2]].ravel())), (n, n)); _, label = connected_components(graph, directed=False)
    count = np.bincount(label); keep = label == count.argmax(); lost = 1 - keep.mean()
    if lost > .06: print(f"  note: {name} drops {lost:.0%} of its vertices as loose pieces, largest {np.sort(count)[-4:-1]}")
    index = np.cumsum(keep) - 1; return v[keep], index[tris[keep[tris[:, 0]]]]
PIECES: dict[str, Piece] = {}; POOL = None
def _evaluate(task): name, method, voxel, p = task; piece = PIECES[name]; return (soften(piece.field, voxel) if method == "soft" else getattr(piece, method))(p)
def spread(piece, method, voxel=0.0):
    """Large parts are baked one at a time, their field shared out over the pool; small parts go to a worker whole."""
    whole = soften(piece.field, voxel) if method == "soft" else getattr(piece, method)
    def g(p): return whole(p) if POOL is None or len(p) < 40000 else np.concatenate(POOL.map(_evaluate, [(piece.name, method, voxel, np.ascontiguousarray(c)) for c in np.array_split(p, kit.WORKERS)]))
    return g
def soften(f, voxel):
    """Averages the field over about a voxel near the surface: edges sharper than the grid would come out as saw teeth."""
    offsets = np.array([[1, -1, -1], [-1, -1, 1], [-1, 1, -1], [1, 1, 1]], F) * F(voxel * .42); return lambda p: refine(f(p), p, voxel * 1.7, lambda q, b, _: sum(f(q + o) for o in offsets) * F(.25))
def snap_seams(piece, f, v, voxel):
    """Slides vertices that sit next to a change of material onto the seam itself, so roots and straps get a clean outline."""
    v = v.copy()
    for _ in range(3):
        gap = piece.seam(v); near = np.flatnonzero(np.abs(gap) < voxel * .62)
        if not len(near): return v
        p = v[near]; e = voxel * .4; k = np.array([[1, -1, -1], [-1, -1, 1], [-1, 1, -1], [1, 1, 1]], F); g = sum(piece.seam(p + e * kk)[:, None] * kk for kk in k) / (4 * e); size = np.maximum((g * g).sum(1), .15)
        p = p - g * np.clip(gap[near] / size, -voxel * .5, voxel * .5)[:, None]; n = kit.gradient(f, p, voxel * .5); v[near] = p - n * np.clip(f(p), -voxel * .4, voxel * .4)[:, None] * .8
    return v
def encode(piece: Piece, voxel, full, share):
    """Mesh fine, simplify to `share` of the triangles, then paint: detail goes where the shape is, not into flat walls.
    Occlusion is looked up in a sampled grid of the part."""
    raw = spread(piece, "field"); f = spread(piece, "soft", voxel); v, quads = kit.surface_nets(f, piece.lo, piece.hi, voxel); pieces = lambda a: np.array_split(a, max(1, len(a) // 200000))
    def settle(v):
        n = np.concatenate([kit.gradient(f, c, voxel * .5) for c in pieces(v)]); return (v - n * np.clip(np.concatenate([f(c) for c in pieces(v)]), -voxel * .5, voxel * .5)[:, None] * .7).astype(F), n
    for _ in range(2): v, n = settle(v)
    a, b, c, e = quads.T; short = kit.length(v[a] - v[c]) <= kit.length(v[b] - v[e]); tris = np.where(short[:, None], np.stack([a, b, c, a, c, e], 1), np.stack([a, b, e, b, c, e], 1)).reshape(-1, 3)
    v, tris = largest(v, tris, piece.name)
    if full: v = snap_seams(piece, f, v, voxel)
    if share < 1: v, tris = fast_simplification.simplify(v, tris.astype(np.int32), 1 - share, agg=4); v = v.astype(F)
    n = np.concatenate([kit.gradient(raw, c, voxel * .8) for c in pieces(v)]).astype(F)
    if not full: return v - np.array(piece.origin, F), n, painted(piece, v, n, voxel, None), tris
    grid = Grid(raw, np.array(piece.lo) - 1, np.array(piece.hi) + 1, max(voxel * 1.6, .14)); centre = v[tris].mean(1).astype(F); kind = np.concatenate([piece.material(c) for c in pieces(centre)]); return split_materials(v - np.array(piece.origin, F), n, painted(piece, v, n, voxel, grid), tris, kind)
def painted(piece, v, n, voxel, grid):
    out = []; raw = spread(piece, "field")
    for s in range(0, len(v), 150000):
        p, nn = v[s:s + 150000], n[s:s + 150000]; ao = kit.ambient_occlusion(grid, p, nn, 4.5) if grid else np.ones(len(p), F); h = max(voxel * 2.5, .12)
        cavity = np.clip(.5 + .5 * (raw(p + nn * h) - h) / (h * .6) + .5 * (raw(p - nn * h) + h) / (h * .6), 0, 1); r = piece.paint(p, nn, ao, cavity); out.append(np.stack([ao * 255, cavity * 255, np.clip(r["moss"], 0, 1) * 255, r["material"]], 1).astype(np.uint8))
    return np.concatenate(out)
def split_materials(v, n, attrs, tris, kind):
    """A triangle shared by two materials would interpolate through unrelated ids; give it one id of its own."""
    ids = attrs[tris, 3]; mixed = np.flatnonzero((ids != kind[:, None]).any(1))
    if not len(mixed): return v, n, attrs, tris
    want = kind[mixed].astype(np.uint8); corner = tris[mixed].ravel(); need = np.repeat(want, 3); change = attrs[corner, 3] != need
    keys, inverse = np.unique(corner[change] * np.int64(256) + need[change], return_inverse=True); source = keys // 256; extra = attrs[source].copy(); extra[:, 3] = keys % 256
    tris = tris.copy(); flat = tris[mixed].ravel(); flat[change] = len(v) + inverse; tris[mixed] = flat.reshape(-1, 3)
    return np.concatenate([v, v[source]]), np.concatenate([n, n[source]]), np.concatenate([attrs, extra]), tris

def _run(job):
    name, tag, voxel, full, share, folder = job; piece = PIECES[name]; start = time.time(); v, n, a, t = encode(piece, voxel, full, share); np.savez(folder / f"{name}{tag}.npz", v=v, n=n, a=a, t=t, origin=piece.origin)
    return f"{name + tag:18s} {len(v):8d} verts {len(t):8d} tris {time.time() - start:6.1f}s"
def bake(quality, names):
    global POOL
    PIECES.update(all_pieces()); names = names or list(PIECES); folder = CACHE / quality; folder.mkdir(parents=True, exist_ok=True); draft = quality == "draft"; jobs = []; start = time.time()
    for name in names:
        q = PIECES[name]; size = float(np.prod(np.array(q.hi) - q.lo)); fine = min(q.voxel * 2.4, .26) if draft else q.voxel; jobs.append((size / fine ** 2, (name, "", fine, True, 1 if draft else q.share or SHARE, folder)))
        if not draft: jobs.append((size / q.collision_voxel ** 2, (name, "#c", q.collision_voxel, False, .5, folder)))
    jobs.sort(key=lambda j: -j[0]); large = [j for size, j in jobs if size > 300000]
    with multiprocessing.get_context("fork").Pool(kit.WORKERS) as pool:       # forked once, after every field exists
        POOL = pool
        for job in large: print(_run(job), flush=True)
        POOL = None
        for line in pool.imap_unordered(_run, [j for _, j in jobs if j not in large]): print(line, flush=True)
    print(f"{quality}: {time.time() - start:.0f}s")

def pack(quality, path, names, suffixes):
    header, blobs, offset, total = [], [], 0, 0
    def put(a):
        nonlocal offset
        b = a.tobytes(); b += b"\0" * (-len(b) % 4); blobs.append(b); at = offset; offset += len(b); return at
    for name in names:
        for tag in suffixes:
            f = CACHE / quality / f"{name}{tag}.npz"
            if not f.exists(): print("missing", f.name); continue
            z = np.load(f); v = z["v"]; lo, hi = v.min(0), v.max(0); ext = np.maximum(hi - lo, 1e-6); q = np.zeros((len(v), 4), np.uint16); q[:, :3] = np.round((v - lo) / ext * 65535); n = np.zeros((len(v), 4), np.int8); n[:, :3] = np.round(z["n"] * 127); total += len(z["t"]) if not tag else 0
            header.append(dict(name=name + tag, vertices=len(v), indices=int(z["t"].size), min=lo.tolist(), max=hi.tolist(), origin=[float(x) for x in z["origin"]], position=put(q), normal=put(n), attributes=put(z["a"]), index=put(z["t"].astype(np.uint32))))
    head = json.dumps(dict(version=1, parts=header)).encode(); head += b" " * (-len(head) % 4); path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(gzip.compress(b"TMSH" + struct.pack("<I", len(head)) + head + b"".join(blobs), 6)); print(path, f"{path.stat().st_size / 1e6:.1f} MB, {total / 1e6:.2f} M triangles"); return total

if __name__ == "__main__":
    mode, names = sys.argv[1], sys.argv[2:]
    if mode in ("draft", "final"): bake(mode, names)
    pieces = all_pieces()
    if mode == "draft": pack("draft", CACHE / "draft.tmsh.gz", pieces, [""])
    if mode in ("final", "pack"):
        total = pack("final", OUT / "tenor.tmsh.gz", pieces, ["", "#c"])
        (OUT / "index.json").write_text(json.dumps(dict(files=["tenor.tmsh.gz"], hollows="hollows.json", triangles=total, collisionSuffix="#c", parts={q.name: dict(bone=q.bone, breakable=q.name.startswith("plate"), optional=q.name.startswith("lid"), origin=[round(float(x), 4) for x in q.origin]) for q in pieces.values()}), indent=1))

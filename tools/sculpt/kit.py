"""
Signed-distance sculpting kit. A *field* is a function  f(p: (N,3) float32) -> (N,) distances in metres (negative inside).
Compose primitives with smin / smax / displacement, then bake() to a .tmsh.gz with AO, cavity, moss and material painted
per vertex, or preview() to look at it without a GPU.

    from kit import *
    def pillar(p):
        d = cylinder(p, [0,0,0], [0,20,0], 2.0)
        d = smax(d, -capsule(p, [2,0,0], [2,20,0], .3), .15)      # carve a flute
        return d + 0.12 * erosion(p, 1.5) + cracks(p, 3.0, .05)
    preview(pillar, "pillar.png", eye=[30,14,30], target=[0,10,0])
    bake("public/assets/ruins/pillar.tmsh.gz", [Part("pillar", pillar, [-4,-1,-4],[4,21,4], voxel=.08, collision_voxel=.25)])
"""
from __future__ import annotations
import gzip, json, multiprocessing, os, pathlib, struct
from dataclasses import dataclass, field as dfield
from typing import Callable
import numpy as np

os.environ.setdefault("OBJC_DISABLE_INITIALIZE_FORK_SAFETY", "YES")
WORKERS = int(os.environ.get("SCULPT_WORKERS", max(1, min(6, (os.cpu_count() or 4) // 2))))
_job = None
def _call(i): return _job(i)
def parallel(function, items):
    """Order-preserving map over forked workers, so closures and fields need no pickling. Several agents share this
    machine: keep SCULPT_WORKERS modest locally, raise it on cloud runners."""
    global _job
    items = list(items)
    if WORKERS < 2 or len(items) < 2 or multiprocessing.current_process().daemon: return [function(i) for i in items]
    _job = lambda index: function(items[index])
    with multiprocessing.get_context("fork").Pool(min(WORKERS, len(items))) as pool: return pool.map(_call, range(len(items)), chunksize=1)

F = np.float32
MATERIALS = ["grass", "earth", "sand", "rock", "paving", "water", "stone", "moss", "bronze", "root", "wood", "bone"]
STONE, MOSS, BRONZE, ROOT, WOOD, BONE = 6, 7, 8, 9, 10, 11
Field = Callable[[np.ndarray], np.ndarray]

# ---------------------------------------------------------------- primitives
def _v(a): return np.asarray(a, F)
def length(v): return np.sqrt(np.einsum("ij,ij->i", v, v))
def sphere(p, c, r): return length(p - _v(c)) - r
def ellipsoid(p, c, r):
    q = p - _v(c); r = _v(r)
    k0 = length(q / r); k1 = length(q / (r * r))
    return k0 * (k0 - 1) / np.maximum(k1, 1e-6)
def capsule(p, a, b, ra, rb=None):
    """Round cone / capsule from a to b."""
    rb = ra if rb is None else rb
    a, b = _v(a), _v(b); ba = b - a
    h = np.clip((p - a) @ ba / (ba @ ba), 0, 1)
    return length(p - a - h[:, None] * ba) - (ra + (rb - ra) * h)
def cylinder(p, a, b, r, rb=None, round=0.0):
    """Flat-ended, optionally tapered cylinder from a to b."""
    rb = r if rb is None else rb
    a, b = _v(a), _v(b); ba = b - a; L = np.linalg.norm(ba); u = ba / L
    y = (p - a) @ u; radial = length(p - a - y[:, None] * u)
    dr = radial - (r + (rb - r) * np.clip(y / L, 0, 1)) + round
    dy = np.abs(y - L / 2) - L / 2 + round
    return np.minimum(np.maximum(dr, dy), 0) + np.sqrt(np.maximum(dr, 0) ** 2 + np.maximum(dy, 0) ** 2) - round
def box(p, c, half, round=0.0, rot=None):
    """rot: 3x3 whose columns are the box axes in world space (see axes(), euler())."""
    q = p - _v(c)
    if rot is not None: q = q @ np.asarray(rot, F)
    q = np.abs(q) - _v(half) + round
    return length(np.maximum(q, 0)) + np.minimum(q.max(1), 0) - round
def torus(p, c, axis, R, r):
    q = p - _v(c); a = _v(axis) / np.linalg.norm(axis)
    y = q @ a; radial = length(q - y[:, None] * a) - R
    return np.sqrt(radial ** 2 + y ** 2) - r
def polyline(p, pts, radii):
    """Smoothly tapered tube through points. radii: scalar or one per point."""
    radii = np.broadcast_to(radii, (len(pts),))
    d = np.full(len(p), 1e9, F)
    for i in range(len(pts) - 1): d = np.minimum(d, capsule(p, pts[i], pts[i + 1], radii[i], radii[i + 1]))
    return d
def spline(pts, n=24):
    """Catmull-Rom resample of control points, for polyline()."""
    P = np.asarray(pts, float); P = np.vstack([2 * P[0] - P[1], P, 2 * P[-1] - P[-2]]); out = []
    for t in np.linspace(0, len(P) - 3 - 1e-6, n):
        i = int(t); f = t - i; a, b, c, d = P[i:i + 4]
        out.append(.5 * (2 * b + (c - a) * f + (2 * a - 5 * b + 4 * c - d) * f * f + (3 * b - a - 3 * c + d) * f ** 3))
    return np.array(out)
def halfspace(p, point, normal):
    n = _v(normal) / np.linalg.norm(normal); return (p - _v(point)) @ n
def euler(x=0, y=0, z=0):
    cx, sx, cy, sy, cz, sz = np.cos(x), np.sin(x), np.cos(y), np.sin(y), np.cos(z), np.sin(z)
    return np.array([[1,0,0],[0,cx,-sx],[0,sx,cx]]) @ np.array([[cy,0,sy],[0,1,0],[-sy,0,cy]]) @ np.array([[cz,-sz,0],[sz,cz,0],[0,0,1]])
def axes(y_axis, z_hint=(0, 0, 1)):
    y = np.asarray(y_axis, float); y /= np.linalg.norm(y)
    x = np.cross(y, z_hint); x /= np.linalg.norm(x); return np.stack([x, y, np.cross(x, y)], 1)

# ---------------------------------------------------------------- operators
def smin(a, b, k):
    h = np.maximum(k - np.abs(a - b), 0) / k; return np.minimum(a, b) - h * h * k * .25
def smax(a, b, k): return -smin(-a, -b, k)
def carve(a, b, k=.1): return smax(a, -b, k)
def union(*ds): return np.minimum.reduce(ds)
def shell(d, t): return np.abs(d) - t
def mirror_x(p): q = p.copy(); q[:, 0] = np.abs(q[:, 0]); return q
def repeat_polar(p, n, axis=1):
    """Fold space into one of n sectors round an axis (default Y); sector is centred on +X."""
    i, j = [(1, 2), (2, 0), (0, 1)][axis] if axis != 1 else (0, 2)
    a = np.arctan2(p[:, j], p[:, i]); r = np.hypot(p[:, i], p[:, j]); s = 2 * np.pi / n
    a = (a + s / 2) % s - s / 2; q = p.copy(); q[:, i] = r * np.cos(a); q[:, j] = r * np.sin(a); return q
def smoothstep(a, b, x): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)

# ---------------------------------------------------------------- noise (all deterministic)
def _hash(i, j, k, seed):
    h = (i.astype(np.uint32) * np.uint32(374761393) + j.astype(np.uint32) * np.uint32(668265263)
         + k.astype(np.uint32) * np.uint32(2147483647) + np.uint32(seed * 1274126177 & 0xFFFFFFFF))
    h = (h ^ (h >> np.uint32(13))) * np.uint32(1274126177); h = (h ^ (h >> np.uint32(16))) * np.uint32(2246822519)
    return h ^ (h >> np.uint32(15))
def _h01(*a): return _hash(*a).astype(F) * F(1 / 4294967295)
def noise(p, scale=1.0, seed=0):
    """Smooth value noise, about -1..1, feature size = scale metres."""
    q = p / F(scale); i = np.floor(q).astype(np.int64); f = (q - i).astype(F); u = f * f * f * (f * (f * 6 - 15) + 10)
    r = 0
    for dx in (0, 1):
        wx = u[:, 0] if dx else 1 - u[:, 0]
        for dy in (0, 1):
            wy = u[:, 1] if dy else 1 - u[:, 1]
            for dz in (0, 1):
                r = r + wx * wy * (u[:, 2] if dz else 1 - u[:, 2]) * _h01(i[:, 0] + dx, i[:, 1] + dy, i[:, 2] + dz, seed)
    return r * 2 - 1
def fbm(p, scale=1.0, octaves=4, gain=.5, seed=0):
    r, a, s = 0, 1.0, scale
    for o in range(octaves): r = r + a * noise(p + o * 17.3, s, seed + o); a *= gain; s *= .5
    return r * (1 - gain) / (1 - gain ** octaves)
def ridged(p, scale=1.0, octaves=4, seed=0):
    r, a, s = 0, 1.0, scale
    for o in range(octaves): r = r + a * (1 - np.abs(noise(p + o * 9.1, s, seed + o))) ** 2; a *= .5; s *= .5
    return r / 2
def voronoi(p, scale=1.0, seed=0, jitter=.9):
    """Returns (F1 distance, distance to cell border, cell id 0..1), metres."""
    q = p / F(scale); i = np.floor(q).astype(np.int64); f = q - i
    f1 = np.full(len(p), 9., F); f2 = np.full(len(p), 9., F); cid = np.zeros(len(p), F)
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            for dz in (-1, 0, 1):
                c = (i[:, 0] + dx, i[:, 1] + dy, i[:, 2] + dz)
                o = np.stack([_h01(*c, seed), _h01(*c, seed + 1), _h01(*c, seed + 2)], 1) * jitter + (1 - jitter) / 2
                d = length(np.array([dx, dy, dz], F) + o - f); near = d < f1
                f2 = np.where(near, f1, np.minimum(f2, d)); cid = np.where(near, _h01(*c, seed + 3), cid); f1 = np.where(near, d, f1)
    return f1 * scale, (f2 - f1) * scale * .5, cid
def cracks(p, scale=2.0, depth=.08, width=.05, seed=0):
    """Positive displacement inside voronoi seams (add to a field)."""
    warped = p + .25 * scale * np.stack([noise(p, scale * .6, seed + 5), noise(p, scale * .6, seed + 6), noise(p, scale * .6, seed + 7)], 1)
    return depth * (1 - smoothstep(0, width, voronoi(warped, scale, seed)[1]))
def erosion(p, scale=2.0, seed=0):
    """Weathering displacement -1..1 with horizontal strata and pitting; multiply by an amplitude."""
    strata = noise(p * np.array([.25, 1.6, .25], F), scale * .5, seed); return .55 * fbm(p, scale, 4, seed=seed + 3) + .45 * strata
def blocks(p, size=(2.4, 1.2, 1.2), gap=.03, depth=.05, seed=0):
    """Ashlar masonry joints (running bond on Y courses). Positive displacement in joints; use on roughly vertical faces."""
    sx, sy, sz = size; row = np.floor(p[:, 1] / sy); off = (row % 2) * .5
    def edge(v, s): f = v / s - np.floor(v / s); return np.minimum(f, 1 - f) * s
    d = np.minimum(edge(p[:, 1], sy), np.minimum(edge(p[:, 0] + off * sx, sx), edge(p[:, 2] + off * sz, sz)))
    return depth * (1 - smoothstep(gap * .5, gap * 1.5, d))

# ---------------------------------------------------------------- meshing
def surface_nets(f: Field, lo, hi, voxel, chunk=24, slack=1.6):
    lo = np.asarray(lo, float); n = np.ceil((np.asarray(hi, float) - lo) / voxel).astype(int) + 1
    nc = np.ceil(n / chunk).astype(int); grid = np.stack(np.meshgrid(*[np.arange(c) for c in nc], indexing="ij"), -1).reshape(-1, 3)
    centres = lo + (grid * chunk + chunk / 2) * voxel; reach = chunk * voxel * np.sqrt(3) / 2 * slack
    d = np.concatenate([f(c.astype(F)) for c in np.array_split(centres, max(1, len(centres) // 200000))])
    active = grid[np.abs(d) < reach]
    ax = np.arange(chunk + 1); local = np.stack(np.meshgrid(ax, ax, ax, indexing="ij"), -1).reshape(-1, 3)
    corners = [(a, b, c) for a in (0, 1) for b in (0, 1) for c in (0, 1)]
    edges = [(i, j) for i in range(8) for j in range(i + 1, 8) if sum(abs(corners[i][k] - corners[j][k]) for k in range(3)) == 1]
    M = int(max(n) + 4 * chunk); key = lambda c: (c[:, 0] * M + c[:, 1]) * M + c[:, 2]
    ids, verts, quads = [], [], []; m = chunk + 1; batch = 24
    for s in range(0, len(active), batch):
        group = active[s:s + batch]
        pts = (lo + ((group[:, None] * chunk + local[None]).reshape(-1, 3)) * voxel).astype(F)
        V = f(pts).reshape(len(group), m, m, m)
        for g, v in zip(group, V):
            neg = v < 0
            if neg.all() or not neg.any(): continue
            C = np.stack([v[a:chunk + a, b:chunk + b, c:chunk + c] for a, b, c in corners], -1); N = C < 0
            mixed = N.any(-1) & ~N.all(-1); cell = np.argwhere(mixed); cv = C[mixed]; acc = np.zeros((len(cell), 3)); cnt = np.zeros(len(cell))
            for i, j in edges:
                x = (cv[:, i] < 0) != (cv[:, j] < 0); t = np.zeros(len(cell)); dd = cv[:, i] - cv[:, j]; t[x] = cv[x, i] / dd[x]
                q = np.array(corners[i]) + t[:, None] * (np.array(corners[j]) - np.array(corners[i])); acc[x] += q[x]; cnt[x] += 1
            base = g * chunk; ids.append(key(cell + base)); verts.append(lo + (cell + base + acc / cnt[:, None]) * voxel)
            for axis in range(3):
                sl0 = [slice(0, chunk)] * 3; sl1 = [slice(0, chunk)] * 3; sl1[axis] = slice(1, chunk + 1)
                a, b = neg[tuple(sl0)], neg[tuple(sl1)]; e = np.argwhere(a != b)
                if not len(e): continue
                flip = a[tuple(e.T)]; e = e + base; u = np.eye(3, dtype=int)[(axis + 1) % 3]; w = np.eye(3, dtype=int)[(axis + 2) % 3]
                q = np.stack([key(e - u - w), key(e - w), key(e), key(e - u)], 1); q[~flip] = q[~flip][:, ::-1]; quads.append(q)
    if not ids: raise ValueError("empty field: nothing crosses zero inside the bounds")
    ids = np.concatenate(ids); verts = np.concatenate(verts); quads = np.concatenate(quads); order = np.argsort(ids); ids = ids[order]; verts = verts[order]
    at = np.searchsorted(ids, quads); at = np.minimum(at, len(ids) - 1); quads = at[(ids[at] == quads).all(1)]
    return verts.astype(F), quads

def gradient(f, p, e):
    """Tetrahedral gradient, normalised."""
    k = np.array([[1, -1, -1], [-1, -1, 1], [-1, 1, -1], [1, 1, 1]], F); g = sum(f(p + e * kk)[:, None] * kk for kk in k)
    return g / np.maximum(length(g), 1e-9)[:, None]
_g = (1 + 5 ** .5) / 2
def _sphere_dirs(n): i = np.arange(n) + .5; z = 1 - 2 * i / n; a = 2 * np.pi * i / _g; r = np.sqrt(1 - z * z); return np.stack([r * np.cos(a), z, r * np.sin(a)], 1).astype(F)
def ambient_occlusion(f, p, n, radius, rays=20, steps=5):
    dirs = _sphere_dirs(rays * 2); occ = np.zeros(len(p), F); weight = np.zeros(len(p), F)
    for d in dirs:
        c = n @ d; use = c > .05; q = p[use] + n[use] * radius * .02; vis = np.ones(use.sum(), F)
        for s in range(1, steps + 1):
            t = radius * (s / steps) ** 2; vis = np.minimum(vis, np.clip(f(q + d * t) / (t * .55) + .25, 0, 1))
        occ[use] += vis * c[use]; weight[use] += c[use]
    return occ / np.maximum(weight, 1e-6)

@dataclass
class Part:
    name: str
    field: Field
    lo: list
    hi: list
    voxel: float = .1
    collision_voxel: float = .3
    ao_radius: float = 4.0
    #: paint(p, n, ao, cavity) -> dict with optional "moss" (0..1), "material" (int ids). Runs per vertex.
    paint: Callable | None = None
    #: subtracted from vertex positions, e.g. the bone head, so meshes are stored relative to a joint.
    origin: list = dfield(default_factory=lambda: [0, 0, 0])
    #: field used for occlusion only (e.g. the whole creature), defaults to `field`.
    ao_field: Field | None = None

def _encode(part: Part, voxel: float, full: bool):
    v, quads = surface_nets(part.field, part.lo, part.hi, voxel)
    for _ in range(2):
        d = np.concatenate([part.field(c) for c in np.array_split(v, max(1, len(v) // 200000))])
        n = np.concatenate([gradient(part.field, c, voxel * .5) for c in np.array_split(v, max(1, len(v) // 200000))])
        v = v - n * np.clip(d, -voxel * .5, voxel * .5)[:, None] * .7
    # split quads along the shorter diagonal
    a, b, c, e = quads.T; short = length(v[a] - v[c]) <= length(v[b] - v[e])
    tris = np.where(short[:, None], np.stack([a, b, c, a, c, e], 1), np.stack([a, b, e, b, c, e], 1)).reshape(-1, 3)
    attrs = np.zeros((len(v), 4), np.uint8); attrs[:, 0] = 255; attrs[:, 1] = 128; attrs[:, 3] = STONE
    out = []
    for s in range(0, len(v), 150000):
        p, nn = v[s:s + 150000], n[s:s + 150000]
        ao = ambient_occlusion(part.ao_field or part.field, p, nn, part.ao_radius) if full else np.ones(len(p), F)
        h = max(voxel * 2.5, .12)
        cav = np.clip(.5 + .5 * (part.field(p + nn * h) - h) / (h * .6) + .5 * (part.field(p - nn * h) + h) / (h * .6), 0, 1)
        moss = np.zeros(len(p)); mat = np.full(len(p), STONE)
        if part.paint:
            r = part.paint(p, nn, ao, cav); moss = r.get("moss", moss); mat = r.get("material", mat)
        out.append(np.stack([ao * 255, cav * 255, np.clip(moss, 0, 1) * 255, np.broadcast_to(mat, (len(p),))], 1).astype(np.uint8))
    attrs = np.concatenate(out); return v - _v(part.origin), n, attrs, tris

def bake(path, parts: list[Part]):
    """Write one .tmsh.gz with a render mesh and a coarse `<name>#c` collision/shadow mesh for each part."""
    path = pathlib.Path(path); path.parent.mkdir(parents=True, exist_ok=True); header, blobs, offset = [], [], 0
    def put(a):
        nonlocal offset
        b = a.tobytes(); b += b"\0" * (-len(b) % 4); blobs.append(b); o = offset; offset += len(b); return o
    jobs = [(part, *lod) for part in parts for lod in (("", part.voxel, True), ("#c", part.collision_voxel, False))]
    for (part, suffix, voxel, full), encoded in zip(jobs, parallel(lambda j: _encode(j[0], j[2], j[3]), jobs)):
            v, n, attrs, tris = encoded; lo, hi = v.min(0), v.max(0); ext = np.maximum(hi - lo, 1e-6)
            q = np.zeros((len(v), 4), np.uint16); q[:, :3] = np.round((v - lo) / ext * 65535)
            nn = np.zeros((len(v), 4), np.int8); nn[:, :3] = np.round(n * 127)
            header.append(dict(name=part.name + suffix, vertices=len(v), indices=int(tris.size), min=lo.tolist(), max=hi.tolist(), origin=[float(x) for x in part.origin],
                               position=put(q), normal=put(nn), attributes=put(attrs), index=put(tris.astype(np.uint32))))
            print(f"  {part.name + suffix:24s} {len(v):8d} verts {len(tris):8d} tris", flush=True)
    head = json.dumps(dict(version=1, parts=header)).encode(); head += b" " * (-len(head) % 4)
    path.write_bytes(gzip.compress(b"TMSH" + struct.pack("<I", len(head)) + head + b"".join(blobs), 6)); print(path, f"{path.stat().st_size / 1e6:.2f} MB")

# ---------------------------------------------------------------- CPU preview
def preview(f: Field, path, eye, target, size=(900, 700), fov=40, sun=(-.55, .35, .75), max_distance=400, steps=110, relax=.8, paint=None):
    """Sphere-traced still with sun, shadow and AO. Not fast (seconds to a minute), but needs no GPU."""
    from PIL import Image
    W, H = size; eye, target = _v(eye), _v(target); fw = target - eye; fw /= np.linalg.norm(fw); r = np.cross(fw, [0, 1, 0]); r /= np.linalg.norm(r); u = np.cross(r, fw)
    t = np.tan(np.radians(fov) / 2); y, x = np.mgrid[0:H, 0:W]
    d = fw + ((x.ravel() + .5) / W * 2 - 1)[:, None] * t * W / H * r - ((y.ravel() + .5) / H * 2 - 1)[:, None] * t * u; d = (d / np.linalg.norm(d, axis=1)[:, None]).astype(F)
    def march(o, d, far, n):
        T = np.zeros(len(o), F); hit = np.zeros(len(o), bool); idx = np.arange(len(o)); near = np.ones(len(o), F)
        for _ in range(n):
            if not len(idx): break
            s = f(o[idx] + d[idx] * T[idx, None]); h = s < .0008 * np.maximum(T[idx], 5); hit[idx[h]] = True
            near[idx] = np.minimum(near[idx], np.clip(14 * s / np.maximum(T[idx], .3), 0, 1)); T[idx] += np.maximum(s, .002) * relax; idx = idx[~h & (T[idx] < far)]
        return T, hit, near
    img = np.concatenate(parallel(lambda dd: _shade(f, march, eye, dd, sun, max_distance, steps, paint), np.array_split(d, WORKERS * 4)))
    img = np.clip(img, 0, None); img = img * (2.51 * img + .03) / (img * (2.43 * img + .59) + .14)
    pathlib.Path(path).parent.mkdir(parents=True, exist_ok=True); Image.fromarray((np.clip(img, 0, 1) ** (1 / 2.2) * 255).astype(np.uint8).reshape(H, W, 3)).save(path); print("preview", path)

def _shade(f, march, eye, d, sun, max_distance, steps, paint):
    T, hit, _ = march(np.broadcast_to(eye, d.shape).astype(F), d, max_distance, steps)
    img = np.stack([.62 + .2 * d[:, 1], .7 + .12 * d[:, 1], .74 + .1 * d[:, 1]], 1); p = eye + d[hit] * T[hit, None]; p = p.astype(F)
    if len(p):
        n = gradient(f, p, .04); L = _v(sun) / np.linalg.norm(sun); L = L.astype(F); o = p + n * .08
        _, sh, near = march(o, np.broadcast_to(L, o.shape).astype(F), 80, 50); lit = np.where(sh, 0, near) * np.maximum(n @ L, 0)
        ao = ambient_occlusion(f, p, n, 3.0, 10, 4); base = np.tile(np.array([.62, .58, .5]), (len(p), 1))
        if paint:
            res = paint(p, n, ao, np.full(len(p), .5, F)); colours = np.tile([.62, .58, .5], (12, 1)); colours[BRONZE] = [.3, .42, .36]; colours[ROOT] = [.2, .16, .13]; colours[MOSS] = [.35, .4, .16]; colours[WOOD] = [.33, .25, .18]
            base = colours[np.broadcast_to(res.get("material", STONE), (len(p),))]; m = np.clip(res.get("moss", np.zeros(len(p))), 0, 1)[:, None]; base = base * (1 - m) + np.array([.33, .38, .13]) * m
        c = base * (lit[:, None] * np.array([1.9, 1.6, 1.2]) + ao[:, None] * np.array([.38, .46, .58]) * (.6 + .4 * n[:, 1:2])); fog = np.exp(-T[hit] / 900)[:, None]; img[hit] = c * fog + img[hit] * (1 - fog)
    return img

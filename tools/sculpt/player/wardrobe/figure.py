"""
Puts the Ringer together for the game:   .venv/bin/python tools/sculpt/player/wardrobe/figure.py [--draft]

  public/assets/player/figure.bin.gz        one skinned mesh and the crook: positions, normals, atlas and thread coordinates, weights, occlusion
  .tmp/wardrobe/figure-{relief,colour}.rgba  2048 x 2048, for figureMaps.ts:  relief = tangent normal xy, occlusion, roughness;  colour = sRGB albedo

Sheets are baked straight from their fine points (a sheet knows where each texel lies on both surfaces); sculpted pieces are baked by walking
from the low mesh to the field. The tangent frame is the gradient of the atlas coordinates, exactly as the fragment shader derives it.
"""
import gzip, json, struct, time
from sheets import *
from rays import Occluder
from look import vertex_normals, look
import fast_simplification, xatlas
from numba import njit

SIZE = 2048; PAD = 3; DRAFT = "--draft" in sys.argv; ROOT = HERE.parents[4]
TORSO, LEG_L, LEG_R, ARM_L, ARM_R, HEAD, COWL = range(7)
BONES = list(json.load(open(HERE.parents[1] / "bind.json"))); bone = {name: i for i, name in enumerate(BONES)}

# ---------------------------------------------------------------- skin weights: the segments of src/player/model.ts
def segments():
    j = {k: np.array(v, D) for k, v in J.items()}; o = lambda name, x, y, z: j[name] + [x, y, z]; hips = ("hips", o("hips", -.05, .02, 0), o("hips", .05, .02, 0), .026)
    spine1, spine2, spine3 = ("spine1", j["spine1"], j["spine2"], .03), ("spine2", j["spine2"], j["spine3"], .03), ("spine3", j["spine3"], o("neck", 0, -.02, 0), .035); neck, head = ("neck", j["neck"], j["head"], .02), ("head", j["head"], o("head", 0, .2, 0), .03)
    def side(s):
        n = lambda name: name + s; k = 1 if s == "L" else -1; seg = lambda a, b, soft: (n(a), j[n(a)], j[n(b)], soft)
        arm = [seg("clavicle", "upperArm", .035), seg("upperArm", "forearm", .026), seg("forearm", "hand", .017), seg("hand", "fingers", .012), seg("fingers", "fingerTips", .007), (n("fingerTips"), j[n("fingerTips")], j[n("fingerTips")] + .9 * (j[n("fingerTips")] - j[n("fingers")]), .007), (n("thumb"), o(n("thumb"), 0, 0, .012), o(n("thumb"), .03 * k, -.035, .026), .007)]
        return arm, [seg("thigh", "shin", .028), seg("shin", "foot", .022), seg("foot", "toe", .014), (n("toe"), j[n("toe")], o(n("toe"), 0, 0, .07), .012)]
    (al, ll), (ar, lr) = side("L"), side("R"); return [[hips, spine1, spine2, spine3, neck, al[0], ar[0], ll[0], lr[0]], [hips, spine1] + ll, [hips, spine1] + lr, [spine3] + al, [spine3] + ar, [head, neck], [spine3, neck, head, al[0], ar[0]]]
SEGMENTS = segments()
def weigh(v, tris, region, spread=.02):
    dense = np.zeros((len(v), len(BONES))); near = []
    for name, a, b, soft in SEGMENTS[region]: e = b - a; t = np.clip((v - a) @ e / (e @ e), 0, 1); near.append(np.linalg.norm(v - a - t[:, None] * e, axis=1))
    near = np.stack(near, 1); best = near.min(1)
    for k, (name, a, b, soft) in enumerate(SEGMENTS[region]): dense[:, bone[name]] = np.exp(-(near[:, k] - best) / soft)
    dense /= dense.sum(1, keepdims=True); return diffuse(v, tris, dense, spread)
def diffuse(v, tris, dense, spread):
    """Smooths over the surface, by the same width whatever the mesh is."""
    from scipy.sparse import coo_matrix, diags
    # Seams double their vertices; weld them for this.
    _, weld = np.unique(np.round(v / 2e-5).astype(np.int64), axis=0, return_inverse=True); weld = weld.ravel(); n = weld.max() + 1; t = weld[tris]; e = np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]]); e = e[e[:, 0] != e[:, 1]]; edge = np.median(np.linalg.norm(v[tris[:, 0]] - v[tris[:, 1]], axis=1))
    m = coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), (n, n)).tocsr(); m = m + m.T; m.data[:] = 1; m = diags(1 / np.maximum(np.asarray(m.sum(1)).ravel(), 1)) @ m; w = np.zeros((n, dense.shape[1])); count = np.bincount(weld, minlength=n)
    for b in range(dense.shape[1]): w[:, b] = np.bincount(weld, dense[:, b], n) / count
    for _ in range(int(min(120, max(1, (spread / edge) ** 2 * 1.6)))): w = .5 * w + .5 * (m @ w)
    return w[weld]

class Mesh:
    """One piece of the game mesh. uv is in texels of its own rectangle until the atlas is packed."""
    def __init__(self, name, v, n, t, uv, grain, material, weights, shade=None, baked=None):
        self.name, self.v, self.n, self.t, self.uv, self.grain = name, np.asarray(v, D), np.asarray(n, D), np.asarray(t, np.int64), np.asarray(uv, D), np.asarray(grain, D); self.material = np.broadcast_to(material, (len(self.v),)).copy(); self.weights = weights; self.shade = np.ones(len(self.v)) if shade is None else shade
        self.baked = np.ones(len(self.v)) if baked is None else baked  # 0: the occlusion in the atlas belongs to the other side of the cloth
class Tile:
    """A rectangle of the atlas and how to fill it. fill(w, h) -> position, normal (tangent), colour, roughness, cavity, mask, world normal"""
    def __init__(self, name, width, height, density, fill): self.name, self.metres, self.density, self.fill, self.meshes = name, (width, height), density, fill, []

# ---------------------------------------------------------------- sheets
def lookup(points, wrap, u, v):
    """Smooth reading of a sheet at column fraction u and row fraction v (grids)."""
    c, r = points.shape[:2]; m = 6; p = np.pad(points, ((m, m), (0, 0)) + ((0, 0),) * (points.ndim - 2), mode="wrap" if wrap else "reflect", **({} if wrap else dict(reflect_type="odd"))); p = np.pad(p, ((0, 0), (m, m)) + ((0, 0),) * (points.ndim - 2), mode="reflect", reflect_type="odd"); x = u * (c if wrap else c - 1) + m; y = v * (r - 1) + m
    return np.stack([map_coordinates(p[..., a], [x, y], order=3, mode="nearest") for a in range(points.shape[2])], -1)
def frame(du, dv, n):
    """Gradients of the atlas coordinates on the low surface, scaled like the shader scales them. du, dv = position per texel."""
    t, b = np.cross(dv, n), np.cross(n, du); flip = np.sign((np.cross(du, dv) * n).sum(-1, keepdims=True)); t, b = t * flip, b * flip; k = 1 / np.sqrt(np.maximum((t * t).sum(-1), (b * b).sum(-1)))[..., None]; return t * k, b * k
def into_frame(t, b, n, world):
    m = np.stack([t, b, n], -1); x = np.linalg.solve(m + 1e-9 * np.eye(3), world[..., None])[..., 0]; x /= np.maximum(np.linalg.norm(x, axis=-1, keepdims=True), 1e-9); x[..., 2] = np.maximum(x[..., 2], .15); return x / np.linalg.norm(x, axis=-1, keepdims=True)
from scipy.ndimage import gaussian_filter, distance_transform_edt

def sheet(name, points, wrap, metres, grid, material, region, detail, density=1., hem=None, lining=None, spread=.02, from_points=None, keep_open=()):
    """points: fine sheet; metres: size of the pattern; grid: columns, rows of the game mesh; detail(u, v, wander, ridge) -> height, colour, roughness."""
    normals = outward(points, wrap)
    facing = normals[..., 2] if name.startswith("tail") else (normals * (points - points.mean((0, 1)))).sum(-1)
    if facing.mean() < 0: points = points[::-1]
    wide, long = metres; columns, rows = grid; U, V = np.meshgrid(np.linspace(0, 1, columns + 1), np.linspace(0, 1, rows + 1), indexing="ij"); low = lookup(points, wrap, U, V)
    if wrap: low[-1] = low[0]
    index = np.arange((columns + 1) * (rows + 1)).reshape(columns + 1, rows + 1); a, b, c, d = index[:-1, :-1].ravel(), index[1:, :-1].ravel(), index[1:, 1:].ravel(), index[:-1, 1:].ravel(); flat = low.reshape(-1, 3)
    short = np.linalg.norm(flat[a] - flat[c], axis=1) < np.linalg.norm(flat[b] - flat[d], axis=1); tris = np.where(short[:, None], np.stack([a, d, c, a, c, b], 1), np.stack([a, d, b, b, d, c], 1)).reshape(-1, 3); normal = vertex_normals(flat, tris).reshape(low.shape)
    if wrap: normal[0] = normal[-1] = (lambda n: n / np.linalg.norm(n, axis=-1, keepdims=True))(normal[0] + normal[-1])
    if name == "hood": m = (normal[:, -1] + normal[::-1, -1] * [-1, 1, 1]); m[:, 0] = 0; normal[:, -1] = m / np.maximum(np.linalg.norm(m, axis=-1, keepdims=True), 1e-9)
    tile = Tile(name, wide, long, density, None)
    def fill(w, h):
        x, y = np.meshgrid((np.arange(-PAD, w + PAD) + .5) / w, (np.arange(-PAD, h + PAD) + .5) / h, indexing="ij"); fine = lookup(points, wrap, x if wrap else np.clip(x, -.01, 1.01), np.clip(y, -.01, 1.01)); xc = x % 1 if wrap else np.clip(x, 0, 1); yc = np.clip(y, 0, 1)
        gx, gy = xc * columns, yc * rows; i, j = np.minimum(gx.astype(int), columns - 1), np.minimum(gy.astype(int), rows - 1); s, t = (gx - i)[..., None], (gy - j)[..., None]; bi = lambda g: (g[i, j] * (1 - s) + g[i + 1, j] * s) * (1 - t) + (g[i, j + 1] * (1 - s) + g[i + 1, j + 1] * s) * t
        n = bi(normal); n /= np.linalg.norm(n, axis=-1, keepdims=True); du = ((low[i + 1, j] - low[i, j]) * (1 - t) + (low[i + 1, j + 1] - low[i, j + 1]) * t) * columns / w; dv = ((low[i, j + 1] - low[i, j]) * (1 - s) + (low[i + 1, j + 1] - low[i + 1, j]) * s) * rows / h; T, B = frame(du, dv, n)
        base = np.cross(np.gradient(fine, axis=1), np.gradient(fine, axis=0)); base /= np.maximum(np.linalg.norm(base, axis=-1, keepdims=True), 1e-12); base *= np.sign((base * n).sum(-1).mean())
        texel = wide / w; bulk = fine - np.stack([gaussian_filter(fine[..., k], .010 / texel) for k in range(3)], -1); ridge = np.clip((bulk * base).sum(-1) / .0022, -1, 1); height, colour, rough = detail(x * wide, y * long, ridge, fine); top = fine + base * height[..., None]
        world = np.cross(np.gradient(top, axis=1), np.gradient(top, axis=0)); world /= np.maximum(np.linalg.norm(world, axis=-1, keepdims=True), 1e-12); world *= np.sign((world * n).sum(-1).mean()); hollow = height - gaussian_filter(height, .0022 / texel); cavity = np.clip(1 + hollow / .0011, .35, 1)
        return top, into_frame(T, B, n, world), colour, rough, cavity, np.ones(x.shape, bool), world
    tile.fill = fill; v, n, t, uv = [flat], [normal.reshape(-1, 3)], [tris], [np.stack([U, V], -1).reshape(-1, 2)]; first = len(flat); baked = [np.ones(first)]; tone = [np.ones(first)]
    if hem or lining:
        # The cloth has a thickness: it turns round its edge and is seen from inside.
        thick, edge, depth, step = lining if lining else hem; js = {"end": np.arange(rows, rows - depth - 1, -step), "start": np.arange(0, depth + 1, step)}[edge]; into = low[:, js] - normal[:, js] * thick; along = low[:, js[0]] - low[:, js[1]]; along /= np.maximum(np.linalg.norm(along, axis=-1, keepdims=True), 1e-9); middle = low[:, js[0]] - normal[:, js[0]] * thick * .5 + along * thick * .45
        ring = np.concatenate([low[:, js[:1]], middle[:, None], into], 1); rn = np.concatenate([normal[:, js[:1]] * .6 + along[:, None] * .8, along[:, None], -normal[:, js[:1]] * .75 + along[:, None] * .6, -normal[:, js[1:]]], 1); rn /= np.linalg.norm(rn, axis=-1, keepdims=True); ru = np.concatenate([np.stack([U[:, js[:1]], V[:, js[:1]]], -1), np.stack([U[:, js[:1]], V[:, js[:1]]], -1), np.stack([U[:, js], V[:, js]], -1)], 1)
        m = ring.shape[1]; idx = np.arange((columns + 1) * m).reshape(columns + 1, m) + first; a, b, c, d = idx[:-1, :-1].ravel(), idx[1:, :-1].ravel(), idx[1:, 1:].ravel(), idx[:-1, 1:].ravel(); extra = np.concatenate([np.stack([a, d, b], 1), np.stack([b, d, c], 1)]); allv = np.concatenate([flat, ring.reshape(-1, 3)]); alln = np.concatenate([n[0], rn.reshape(-1, 3)])
        if ((np.cross(allv[extra[:, 1]] - allv[extra[:, 0]], allv[extra[:, 2]] - allv[extra[:, 0]]) * alln[extra[:, 0]]).sum(1)).sum() < 0: extra = extra[:, ::-1]
        v.append(ring.reshape(-1, 3)); n.append(rn.reshape(-1, 3)); t.append(extra); uv.append(ru.reshape(-1, 2)); baked.append(np.zeros((columns + 1) * m)); tone.append(np.ones((columns + 1) * m))
    v, n, t, uv = np.concatenate(v), np.concatenate(n), np.concatenate(t), np.concatenate(uv); facing = (np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]]) * n[t[:, 0]]).sum(1)
    if facing[: len(tris)].sum() < 0: t[: len(tris)] = t[: len(tris), ::-1]
    weights = weigh(v, t, region, spread) if from_points is None else from_points(v); mesh = Mesh(name, v, n, t, uv, uv * [wide, long], material, weights, np.concatenate(tone), np.concatenate(baked)); tile.meshes.append(mesh); return tile

def seam(distance, along, width=.0016, pitch=.0062):
    """Two edges sewn together: a furrow with thread across it. Returns height, thread, holes."""
    up, hole = dashes(along, distance - width * 1.9, pitch, .0009); return -.0011 * groove(distance, width) + .0006 * groove(np.abs(distance) - width * 1.6, width) + .00035 * up - .0003 * hole, up, hole
def patches(x, y, period, seed): return noise(np.stack([np.ravel(x), np.ravel(y), np.zeros(np.size(x))], 1).astype(np.float32), period, seed).reshape(np.shape(x))
def dirt(colour, amount, tint="7d694f"): return mix(colour, rgb(tint) * .8, np.clip(amount, 0, 1))
def crumple(x, y, seed, size=1.):
    """The small dents that worn cloth keeps between its large folds."""
    a = patches(x + .25 * y, y * .8, .021 * size, seed); b = patches(x - .4 * y, y, .011 * size, seed + 1); return .0011 * (1 - np.abs(a)) ** 2 * size + .0005 * (1 - np.abs(b)) ** 2 * size
def cloth(base, x, y, ridge, seed):
    """Threads fade where folds rub, and hold their colour in the hollows."""
    return base * (1 + .16 * ridge + .13 * patches(x, y, .10, seed) + .08 * patches(x, y, .022, seed + 1))[..., None]
def sewn_patch(x, y, cx, cy, half, turn, seed):
    c, s = np.cos(turn), np.sin(turn); px, py = (x - cx) * c + (y - cy) * s, -(x - cx) * s + (y - cy) * c; edge = np.maximum(np.abs(px) - half[0], np.abs(py) - half[1]) + .0016 * patches(x, y, .012, seed); on = smoothstep(.0006, -.0006, edge); along = np.where(np.abs(px) / half[0] > np.abs(py) / half[1], py, px); up, hole = dashes(along, edge + .0035, .0068, .0010); return .0013 * on - .0007 * groove(edge, .0012) + .0006 * up - .0004 * hole, on, up, hole

def tunic_detail(x, y, ridge, p):
    colour = cloth(COLOUR[LINEN], x, y, ridge, 3); h = crumple(x, y, 5); around = np.arctan2(p[..., 0], p[..., 2] + .006); front = np.cos(around) > 0
    lap = p[..., 0] - (-.085 + .16 * smoothstep(1.43, HEM, p[..., 1])); lap = np.where(front, lap, 1.); h = h + .0020 * smoothstep(-.0012, .0012, lap) * front - .0009 * groove(lap + .0012, .0013); threads = np.zeros(x.shape); holes = np.zeros(x.shape)
    for d, s in ((lap - .008, y), (lap - .013, y)): up, hole = dashes(s, d, .0060, .0009); threads = np.maximum(threads, up); holes = np.maximum(holes, hole)
    hem = TUNIC_LENGTH - y; h = h + .0011 * smoothstep(.0225, .0205, hem) + .0010 * smoothstep(.0045, .001, hem); up, hole = dashes(x, hem - .0185, .0064, .0010); threads = np.maximum(threads, up); holes = np.maximum(holes, hole)
    for at in (.25, .75): e, up, hole = seam(x - at, y); h = h + e; threads = np.maximum(threads, up * .4); holes = np.maximum(holes, hole)
    e, on, up, hole = sewn_patch(x, y, .60, .665, (.030, .024), .15, 8); h = h + e; colour = mix(colour, colour * [1.35, 1.12, .88], on * .8); threads = np.maximum(threads, up); holes = np.maximum(holes, hole)
    h = h + .00045 * threads - .0003 * holes; colour = mix(colour, rgb("8b8272"), .75 * threads); colour = colour * (1 - .45 * holes)[..., None]
    low = smoothstep(.20, .0, hem) * (.40 + .6 * patches(x, y, .035, 9)) + smoothstep(.022, .0, hem) * .35; return h, dirt(colour, low * .75), .93 + 0 * x
def sleeve_detail(x, y, ridge, p): colour = cloth(COLOUR[LINEN], x, y, ridge, 13); h = crumple(x, y, 15); e, up, hole = seam(x - .215, y); colour = colour * (1 - .3 * hole)[..., None]; return h + e, dirt(colour, .25 * patches(x, y, .04, 17)), .93 + 0 * x
def trousers_detail(seed, patched):
    def detail(x, y, ridge, p):
        colour = cloth(COLOUR[TWILL], x, y, ridge, seed); h = crumple(x, y, seed + 2, 1.15); threads = np.zeros(x.shape); holes = np.zeros(x.shape)
        for at in (.14, .42): e, up, hole = seam(x - at, y); h = h + e; threads = np.maximum(threads, up * .6); holes = np.maximum(holes, hole)
        level = p[..., 1]; knee = np.exp(-((level - .515) / .055) ** 2) * smoothstep(-.01, .04, p[..., 2]); colour = mix(colour, colour * 1.45 + .012, .7 * knee * np.clip(.6 + .5 * patches(x, y, .012, seed + 5), 0, 1))
        if patched: around = (np.arctan2(p[..., 0] - J["shinL"][0], p[..., 2])) * .065; e, on, up, hole = sewn_patch(around, level, .010, .530, (.036, .031), -.2, 28); on = on * (p[..., 2] > 0); h = h + e * (p[..., 2] > 0); colour = mix(colour, colour * [.62, .66, .78], on * .85); threads = np.maximum(threads, up * (p[..., 2] > 0)); holes = np.maximum(holes, hole * (p[..., 2] > 0))
        colour = mix(colour, rgb("9b8a6c"), .7 * threads); colour = colour * (1 - .45 * holes)[..., None]; dust = smoothstep(.72, .40, level) * (.45 + .55 * patches(x, y, .05, seed + 7)); return h + .0004 * threads, dirt(colour, .55 * dust, "8d7a5e"), .95 + 0 * x
    return detail
def hood_detail(x, y, ridge, p):
    colour = cloth(COLOUR[WOOL], x, y, ridge, 33); h = crumple(x, y, 35, 1.2); h = h + .0014 * smoothstep(.0245, .0225, y) + .0012 * smoothstep(.0050, .0015, y); up, hole = dashes(x, y - .0200, .0072, .0011); e, up2, hole2 = seam(HOOD_DEPTH - y - .0015, x, .0022, .0075); h = h + e + .0005 * up - .0004 * hole; threads, holes = np.maximum(up, up2 * .7), np.maximum(hole, hole2)
    faded = smoothstep(1.66, 1.78, p[..., 1]) * .5; colour = mix(colour, colour * [1.08, 1.25, 1.3], faded); colour = mix(colour, rgb("7a2413"), .75 * threads); colour = colour * (1 - .45 * holes)[..., None]; return h, dirt(colour, .22 * patches(x, y, .05, 37) + .10 * smoothstep(1.56, 1.46, p[..., 1]), "6b3a26"), .95 + 0 * x
def scarf_detail(x, y, ridge, p): return crumple(x, y, 45, .9), cloth(COLOUR[WOOL] * .93, x, y, ridge, 43), .95 + 0 * x
def sash_detail(x, y, ridge, p): return crumple(x, y, 55, .6), cloth(COLOUR[SASH], x, y, ridge, 53), .92 + 0 * x
def tail_detail(long):
    def detail(x, y, ridge, p): end = long - y; colour = cloth(COLOUR[SASH], x, y, ridge, 63); band = np.exp(-((end - .030) / .0035) ** 2) + np.exp(-((end - .042) / .0018) ** 2); return crumple(x, y, 65, .6) + .0003 * band, dirt(mix(colour, colour * [.45, .5, .55], .8 * np.clip(band, 0, 1)), .35 * smoothstep(.05, .0, end)), .92 + 0 * x
    return detail
def leather_detail(wide, long, seed, holes_at=None):
    def detail(x, y, ridge, p):
        edge = np.minimum(y, long - y); worn = np.clip(.4 + .6 * patches(x, y, .03, seed) + .4 * patches(x, y, .008, seed + 1), 0, 1); colour = COLOUR[LEATHER] * (.95 + .18 * patches(x, y, .06, seed + 2) + .10 * patches(x, y, .006, seed + 3))[..., None]; colour = mix(colour, rgb("8a6646"), .55 * worn * smoothstep(.006, .0, edge)); up, hole = dashes(x, edge - .0042, .0058, .0009); h = .0005 * up - .0005 * hole - .0005 * groove(edge - .0072, .0007) + .0004 * patches(x, y, .010, seed + 4)
        colour = mix(colour, rgb("8f7d60"), .75 * up) * (1 - .5 * hole)[..., None]
        for at in holes_at or (): r = np.hypot(x - at, y - long / 2); h = h - .0016 * smoothstep(.0026, .0017, r) + .0004 * groove(r - .0032, .0008); colour = colour * (1 - .85 * smoothstep(.0028, .0018, r))[..., None]
        return h, colour, np.clip(.58 + .18 * worn, 0, 1)
    return detail

# ---------------------------------------------------------------- bandages
def bandage_fill(wide, long):
    def fill(w, h):
        x, y = np.meshgrid((np.arange(-PAD, w + PAD) + .5) / w, (np.arange(-PAD, h + PAD) + .5) / h, indexing="ij"); xm, ym = x * wide, y * long; ring = np.stack([np.cos(x * 2 * np.pi) * wide / (2 * np.pi), np.sin(x * 2 * np.pi) * wide / (2 * np.pi), ym], -1).reshape(-1, 3).astype(np.float32); at = lambda scale, period, seed: noise(ring * np.array(scale, np.float32), period, seed).reshape(x.shape)
        edge = np.minimum(ym, long - ym); pulls = (1 - np.abs(at([1, 1, .35], .016, 91))) ** 2; along = (1 - np.abs(np.sin(ym / long * np.pi * 3 + 1.8 * at([1, 1, 1], .08, 92)))) ** 2; height = .0009 * pulls + .0007 * along + .0009 * smoothstep(.0035, .001, edge) + .0004 * at([1, 1, 1], .004, 93)
        colour = COLOUR[BANDAGE] * (.96 + .14 * at([1, 1, 1], .05, 94) + .10 * at([1, 1, 1], .008, 95) - .10 * pulls)[..., None]; stain = np.clip(.9 * at([1, 1, .6], .07, 96) + .3 * at([1, 1, 1], .015, 97), 0, 1); colour = mix(colour, rgb("6d5740"), .55 * stain); colour = mix(colour, colour * [.62, .55, .48], smoothstep(.0022, .0004, edge) * .7)
        texel = wide / w; gx, gy = np.gradient(height, texel, axis=0), np.gradient(height, texel, axis=1); n = np.stack([-gx, -gy, np.ones(x.shape)], -1); n /= np.linalg.norm(n, axis=-1, keepdims=True); return None, n, colour, np.full(x.shape, .95), np.clip(1 + (height - gaussian_filter(height, .002 / texel)) / .0012, .4, 1), np.ones(x.shape, bool), None
    return fill
WIND_WIDE, WIND_LONG = 1.15, .036
def bandage(tile, name, limb, a, b, region, seed, width, pitch, segments, tail):
    """One long strip, wound. The strip in the atlas repeats, so the winding is cut wherever it starts again."""
    from bandage import frame as limb_frame, surface_radius
    axis, side, ahead = limb_frame(a.astype(D), b.astype(D), FORWARD.astype(D)); length = np.linalg.norm(b - a); rng = np.random.default_rng(seed); turns = length / pitch; angle = np.linspace(0, turns * 2 * np.pi, int(turns * segments) + 1); lap = angle / (2 * np.pi); knots = np.arange(int(turns) + 3)
    from scipy.interpolate import CubicSpline
    smooth = lambda amount: CubicSpline(knots, rng.normal(0, amount, len(knots)))(lap)
    lean, phase, drift = .30 + smooth(.14), .8 + smooth(.45), smooth(.0042); direction = np.cos(angle)[:, None] * side + np.sin(angle)[:, None] * ahead; rough = surface_radius(limb, a + axis * (lap * pitch)[:, None], direction); centre = lap * pitch + drift + lean * rough * np.cos(angle - phase); overlap = 1 - pitch / width
    across = np.array([-.5, -.475, -.40, -.15, .12, .5 - overlap - .08, .5 - overlap + .02, .5]); lift = np.array([.0030, .0043, .0042, .0036, .0031, .0024, .0018, .0010]); shade = np.array([.70, 1, 1, 1, 1, .92, .45, .30]); rows = len(angle); points = np.empty((rows, len(across), 3)); wave = 1 + .35 * np.sin(angle * 1.7 + seed)[:, None] * np.sin(across * 5)[None]
    for k, (offset, up) in enumerate(zip(across, lift)): along = centre + offset * width; radius = surface_radius(limb, a + axis * along[:, None], direction); points[:, k] = a + axis * along[:, None] + direction * (radius + up * wave[:, k])[:, None]
    down = np.gradient(points, axis=1); around = np.gradient(points, axis=0); normals = np.cross(down, around); normals *= np.sign((normals * direction[:, None]).sum(-1, keepdims=True)); normals /= np.linalg.norm(normals, axis=-1, keepdims=True); normals[:, 0] = normals[:, 0] * .3 - axis * .95; normals[:, 0] /= np.linalg.norm(normals[:, 0], axis=-1, keepdims=True)
    metres = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(points[:, 3], axis=0), axis=1))]) + rng.uniform(0, 1); strips = [(points, normals, metres, (across + .5), shade)]
    # A continuous inner winding fills the triangular gaps when the elbow bends.
    angle_in = np.linspace(0, 2 * np.pi, 15)
    length_in = np.linspace(-.004, length + .004, 13)
    rays = np.cos(angle_in)[:, None] * side + np.sin(angle_in)[:, None] * ahead
    centres = a + length_in[:, None] * axis
    axis_points = np.repeat(centres, len(rays), axis=0)
    directions = np.tile(rays, (len(centres), 1))
    radius = surface_radius(limb, axis_points, directions)
    inside = axis_points + directions * (radius - .0008)[:, None]
    shape = (len(centres), len(rays), 3)
    strips.append((inside.reshape(shape), directions.reshape(shape), length_in + .05,
                   np.linspace(.08, .92, len(rays)), np.full(len(rays), .66)))
    if tail:
        at = int(rows * .62) + int(rng.integers(0, segments)); start, out = points[at, 3], direction[at]; tangent = around[at, 3] / np.linalg.norm(around[at, 3]); s = np.linspace(0, 1, 13)[:, None]; spine = start + out * (.004 + .013 * s ** 2 + .004 * np.sin(s * 5)) + tangent * tail * .55 * np.sin(s * 1.3) + axis * tail * .8 * s ** 1.6; half = width * .42 * (1 - .25 * s); wide = np.cross(np.gradient(spine, axis=0), out); wide /= np.linalg.norm(wide, axis=1)[:, None]; k = np.linspace(-1, 1, 5); grid = spine[:, None] + wide[:, None] * (half * k[None])[..., None] + out * (.0022 * np.cos(k * 2.4 + 1))[None, :, None]; n = np.cross(np.gradient(grid, axis=1), np.gradient(grid, axis=0)); n *= np.sign((n @ out).mean()); n /= np.linalg.norm(n, axis=-1, keepdims=True); m = s[:, 0] * tail * 1.1 + .2
        strips += [(grid + n * .0009, n, m, (k + 1) / 2, np.ones(5)), (grid - n * .0009, -n, m, (k + 1) / 2, np.full(5, .75))]
    v, n, t, uv, grain, tone, first = [], [], [], [], [], [], 0
    for grid, nn, m, k, sh in strips:
        c = grid.shape[1]; piece = np.floor(m[:-1] / WIND_WIDE)
        for q in np.unique(piece):
            r = np.flatnonzero(piece == q); r = np.append(r, r[-1] + 1); g = grid[r]; idx = np.arange(len(r) * c).reshape(len(r), c) + first; aa, bb, cc, dd = idx[:-1, :-1].ravel(), idx[1:, :-1].ravel(), idx[1:, 1:].ravel(), idx[:-1, 1:].ravel(); tri = np.concatenate([np.stack([aa, dd, bb], 1), np.stack([bb, dd, cc], 1)]); gv, gn = g.reshape(-1, 3), nn[r].reshape(-1, 3); l = tri - first
            if ((np.cross(gv[l[:, 1]] - gv[l[:, 0]], gv[l[:, 2]] - gv[l[:, 0]]) * gn[l[:, 0]]).sum(1)).sum() < 0: tri = tri[:, ::-1]
            mu = m[r][:, None] * np.ones(c); ku = np.ones(len(r))[:, None] * k; v.append(gv); n.append(gn); t.append(tri); uv.append(np.stack([np.clip((mu - q * WIND_WIDE) / WIND_WIDE, 0, 1), ku], -1).reshape(-1, 2)); grain.append(np.stack([mu, ku * width], -1).reshape(-1, 2)); tone.append(np.tile(sh, len(r))); first += len(gv)
    v, n, t = np.concatenate(v), np.concatenate(n), np.concatenate(t); tile.meshes.append(Mesh(name, v, n, t, np.concatenate(uv), np.concatenate(grain), BANDAGE, weigh(v, t, region), np.concatenate(tone), np.zeros(len(v))))

# ---------------------------------------------------------------- sculpted pieces
@njit(cache=True)
def _cover(uv, tris, w, h, face, bary):
    for t in range(len(tris)):
        (ax, ay), (bx, by), (cx, cy) = uv[tris[t, 0]], uv[tris[t, 1]], uv[tris[t, 2]]; area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
        if abs(area) < 1e-12: continue
        for x in range(max(0, int(min(ax, bx, cx) - 1)), min(w - 1, int(max(ax, bx, cx) + 1)) + 1):
            for y in range(max(0, int(min(ay, by, cy) - 1)), min(h - 1, int(max(ay, by, cy) + 1)) + 1):
                px, py = x + .5, y + .5; u = ((bx - px) * (cy - py) - (by - py) * (cx - px)) / area; v = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) / area; q = 1 - u - v
                if u >= -1e-4 and v >= -1e-4 and q >= -1e-4: face[x, y] = t; bary[x, y, 0] = u; bary[x, y, 1] = v; bary[x, y, 2] = q
def solid_low(field, low, high, voxel, tris):
    """A light mesh of the field, its corners back on the surface."""
    rough = lambda p: field(p, False).astype(np.float32); v, q = surface_nets(rough, low, high, voxel); t = np.concatenate([q[:, :3], q[:, [0, 2, 3]]]); v = v.astype(D)
    for _ in range(3): v = v - gradient(rough, v, voxel * .4) * np.clip(rough(v), -voxel, voxel)[:, None] * .7
    if tris < len(t): v, t = fast_simplification.simplify(v.astype(np.float32), t.astype(np.int32), 1 - tris / len(t), agg=3); v = v.astype(D)
    for _ in range(3): v = v - gradient(rough, v, voxel * .4) * np.clip(rough(v), -voxel, voxel)[:, None] * .7
    n = vertex_normals(v, t); return (v, t) if (n * gradient(rough, v, voxel * .5)).sum() > 0 else (v, t[:, ::-1])
def solid(name, field, paint, low, high, voxel, tris, density, regions, mirror=False, rigid=None, spread=.01):
    v, t = solid_low(field, low, high, voxel, tris); n = vertex_normals(v, t)
    flat = np.linalg.norm(n, axis=1) < .01
    if flat.any(): n[flat] = gradient(lambda points: field(points, False), v[flat], voxel * .5)
    atlas = xatlas.Atlas(); atlas.add_mesh(v.astype(np.float32), t.astype(np.uint32), n.astype(np.float32)); chart, pack = xatlas.ChartOptions(), xatlas.PackOptions(); chart.max_iterations = 3; chart.normal_deviation_weight = 1.2; pack.padding = 5; pack.resolution = 512; pack.bruteForce = True; atlas.generate(chart, pack); split, index, uv = atlas[0]; index = index.astype(np.int64); v0, n0 = v[split], n[split]
    e = np.linalg.norm(v0[index[:, 0]] - v0[index[:, 1]], axis=1).sum() / np.linalg.norm((uv[index[:, 0]] - uv[index[:, 1]]) * [atlas.width, atlas.height], axis=1).sum(); wide, long = atlas.width * e, atlas.height * e; tile = Tile(name, wide, long, density, None); uv = uv.astype(D)
    material = paint(v0, n0)[2]
    def fill(w, h):
        shape = (w + 2 * PAD, h + 2 * PAD); face = np.full(shape, -1, np.int64); bary = np.zeros(shape + (3,)); at = uv * [w, h] + PAD; _cover(at, index, *shape, face, bary); hit = face >= 0; tri = index[face[hit]]; k = bary[hit]; p = (v0[tri] * k[..., None]).sum(1); nn = (n0[tri] * k[..., None]).sum(1); nn /= np.linalg.norm(nn, axis=1, keepdims=True)
        e1, e2 = v0[tri[:, 1]] - v0[tri[:, 0]], v0[tri[:, 2]] - v0[tri[:, 0]]; d1, d2 = at[tri[:, 1]] - at[tri[:, 0]], at[tri[:, 2]] - at[tri[:, 0]]; det = d1[:, 0] * d2[:, 1] - d1[:, 1] * d2[:, 0]; det = np.where(np.abs(det) < 1e-9, 1e-9, det); du = (e1 * d2[:, 1:2] - e2 * d1[:, 1:2]) / det[:, None]; dv = (e2 * d1[:, :1] - e1 * d2[:, :1]) / det[:, None]; T, B = frame(du, dv, nn)
        reach = max(.0035, voxel * 1.5); s = np.full(len(p), reach); lost = np.zeros(len(p), bool)
        for _ in range(14): d = field(p + nn * s[:, None], True); s = s - np.clip(d, -.0015, .0015) * .75
        lost = np.abs(s) > reach * 1.6; s = np.where(lost, 0, s); top = p + nn * s[:, None]; world = gradient(lambda q: field(q, True), top, .00022); world = np.where((world * nn).sum(1, keepdims=True) < .05, nn, world); colour, rough, _ = paint(top, world); far = field(top + world * .0025, True); cavity = np.clip(.35 + .65 * far / .0022, .3, 1)
        out = lambda values, c: (lambda g: (g.__setitem__(hit, values), g)[1])(np.zeros(shape + ((c,) if c else ()))); return out(top, 3), out(into_frame(T, B, nn, world), 3), out(colour, 3), out(rough, 0), out(cavity, 0), hit, out(world, 3)
    tile.fill = fill; grain = uv * [wide, long]
    for m, region in enumerate(regions):
        flip = np.array([-1, 1, 1]) if m else 1; vv = v0 * flip; tt = index[:, ::-1] if m else index; tile.meshes.append(Mesh(name + "LR"[m] if mirror else name, vv, n0 * flip, tt, uv, grain, material, rigid(vv) if rigid else weigh(vv, tt, region, spread)))
    return tile

# ---------------------------------------------------------------- the whole figure
def build():
    from ringer import leg_joints, arm_joints, shin, forearm; tiles = []; add = tiles.append; half = .6 if DRAFT else .76; g = lambda c, r: (int(c * half), int(r * half)); ticking = time.time()
    tunic_sheet = pull_in(garment("tunic"), "tunic"); add(sheet("tunic", tunic_sheet, True, (1.02, TUNIC_LENGTH), g(150, 104), LINEN, TORSO, tunic_detail, .95, hem=(.0026, "end", 16, 2), spread=.032)); body = tiles[0].meshes[0]
    from scipy.spatial import cKDTree
    tree = cKDTree(body.v)
    def near(v):
        # Interpolate across folds so the stiff leather cannot catch on a single high vertex.
        return body.weights[tree.query(v, k=20)[1]].mean(axis=1)
    one = lambda point: (lambda v: np.repeat(near(np.asarray(point)[None]), len(v), 0)); fixed = lambda name: (lambda v: np.repeat(np.eye(len(BONES))[bone[name]][None], len(v), 0))
    for s, k in SIDES.items():
        add(sheet("sleeve" + s, garment("sleeve" + s), True, (.43, .365), g(54, 44), LINEN, ARM_L if k > 0 else ARM_R, sleeve_detail, .8)); add(sheet("trousers" + s, pull_in(garment("trousers" + s), "trousers" + s), True, (.56, .725), g(80, 92), TWILL, LEG_L if k > 0 else LEG_R, trousers_detail(23 + k * 3, k > 0), .95, spread=.026)); add(sheet("cuff" + s, cuff_sheet(s)[0], True, (.31, .058), g(52, 14), LINEN, ARM_L if k > 0 else ARM_R, sleeve_detail, .8))
    add(sheet("hood", pull_in(garment("hood"), "hood"), False, (HOOD_FRONT, HOOD_DEPTH), g(96, 44), WOOL, HEAD, hood_detail, 1.15, lining=(.0048, "start", int(44 * half), 3))); add(sheet("scarf", scarf_sheet()[0], False, (1.30, .150), g(150, 26), WOOL, COWL, scarf_detail, 1.))
    sash_points = sash_sheet()[0]; add(sheet("sash", sash_points, True, (.80, .075), g(120, 14), SASH, TORSO, sash_detail, 1., from_points=near)); add(sheet("belt", belt_sheet()[0], True, (.86, .030), g(84, 7), LEATHER, TORSO, leather_detail(.86, .030, 70, [.36 + .024 * i for i in range(5)]), 1.4, from_points=near)); add(sheet("strap", strap_sheet()[0], True, (1.05, .038), g(110, 6), LEATHER, TORSO, leather_detail(1.05, .038, 76), 1.3, from_points=near))
    for i, long in enumerate((.190, .145)): add(sheet(f"tail{i}", tail_sheet(i)[0], False, (.046, long), g(12, 34), SASH, TORSO, tail_detail(long), 1.2, lining=(.0018, "end", int(34 * half), 2), from_points=near))
    tiles.append(Tile("bandages", WIND_WIDE, WIND_LONG, 1.7, bandage_fill(WIND_WIDE, WIND_LONG)))
    for s, k in SIDES.items():
        _, knee, ankle, *_ = leg_joints(s); _, elbow, wrist, *_ = arm_joints(s); bandage(tiles[-1], "shin" + s, lambda q, s=s: shin(q.astype(np.float32), s), between(knee, ankle, .13), between(knee, ankle, .80), LEG_L if k > 0 else LEG_R, 40 + k, .036, .0235, 14 if DRAFT else 19, .10); bandage(tiles[-1], "wrist" + s, lambda q, s=s: forearm(q.astype(np.float32), s), between(elbow, wrist, -.02), between(elbow, wrist, 1.02), ARM_L if k > 0 else ARM_R, 60 + k, .032, .021, 12 if DRAFT else 17, .07 if k < 0 else 0)
    knuckles = np.minimum(J["handL"], J["fingerTipsL"]); add(solid("hand", hand_field, hand_paint, WRIST + [-.06, -.15, -.06], WRIST + [.13, .035, .08], .0021, 6400 * half, 2.3, (ARM_L, ARM_R), True)); add(solid("boot", boot_field, boot_paint, [.09, -.01, -.10], [.24, .225, .23], .0036, 6800 * half, 1.35, (LEG_L, LEG_R), True))
    add(solid("mask", mask_field, mask_paint, FACE + [-.08, -.125, -.01], FACE + [.08, .125, .09], .0034, 1700 * half, 1.3, (HEAD,), rigid=fixed("head"))); add(solid("clasp", clasp_field, metal_paint, CLASP - .028, CLASP + .028, .0014, 900 * half, 2., (COWL,), rigid=fixed("spine3")))
    add(solid("buckle", buckle_field, metal_paint, BUCKLE - .030, BUCKLE + .030, .0016, 700 * half, 2., (TORSO,), rigid=one(BUCKLE))); add(solid("pouch", pouch_field, pouch_paint, POUCH - .062, POUCH + .062, .0027, 1500 * half, 1.4, (TORSO,), rigid=one(POUCH + [0, .06, 0]))); add(solid("knot", knot_field, sash_paint, KNOT - .042, KNOT + .042, .0024, 1300 * half, 1.4, (TORSO,), rigid=one(KNOT)))
    add(solid("key", key_field, key_paint, [-.09, -.67, -.035], [.17, .65, .035], .0032, 6000 * half, 1.5, (TORSO,), rigid=fixed("hips"))); print(f"meshes after {time.time() - ticking:.0f} s", flush=True); return tiles

def pack(tiles):
    """Shelves, tallest first; the common scale is as large as fits."""
    def attempt(scale):
        x = y = shelf = 0; placed = {}
        for tile in sorted(tiles, key=lambda t: -min(t.metres) * t.density if False else -t.box(scale)[1]):
            w, h = tile.box(scale); bw, bh = w + 2 * PAD, h + 2 * PAD
            if bw > SIZE: return None
            spot = None
            for s in shelves_of(placed):
                if s[2] + bw <= SIZE and bh <= s[1]: spot = s; break
            if spot is None:
                top = max([s[0] + s[1] for s in shelves_of(placed)], default=0)
                if top + bh > SIZE: return None
                spot = [top, bh, 0]; placed.setdefault("shelves", []).append(spot)
            placed[tile.name] = (spot[2], spot[0], w, h); spot[2] += bw
        return placed
    shelves_of = lambda placed: placed.get("shelves", [])
    low, high = 300., 4000.
    for _ in range(24): middle = (low + high) / 2; low, high = (middle, high) if attempt(middle) else (low, middle)
    print(f"atlas: {low / 1000:.2f} texels per mm of cloth"); return attempt(low)
def _box(self, scale):
    w, h = (int(m * self.density * scale) for m in self.metres); self.turned = w > h * 1.0 and False; return max(4, w), max(4, h)
Tile.box = _box

def srgb(c): c = np.clip(c, 0, 1); return np.where(c <= .0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - .055)
def write(tiles, places, occluder):
    meshes = [(m, places[t.name]) for t in tiles for m in t.meshes]; body, key = [e for e in meshes if e[0].name != "key"], [e for e in meshes if e[0].name == "key"]; parts, blobs, offset = [], [], 0
    def put(a):
        nonlocal offset
        b = a.tobytes(); b += b"\0" * (-len(b) % 4); blobs.append(b); at = offset; offset += len(b); return at
    for name, group in (("figure", body), ("crook", key)):
        v, n = np.concatenate([m.v for m, _ in group]), np.concatenate([m.n for m, _ in group]); first = np.cumsum([0] + [len(m.v) for m, _ in group]); t = np.concatenate([m.t + f for (m, _), f in zip(group, first)]); uv = np.concatenate([(m.uv * [w, h] + [x + PAD, y + PAD]) / SIZE for m, (x, y, w, h) in group]); grain = np.concatenate([m.grain for m, _ in group]); low, high = v.min(0), v.max(0)
        q = np.zeros((len(v), 4), np.uint16); q[:, :3] = np.round((v - low) / (high - low) * 65535); nn = np.zeros((len(v), 4), np.int8); nn[:, :3] = np.round(n / np.linalg.norm(n, axis=1, keepdims=True) * 127); w = np.concatenate([m.weights for m, _ in group]); order = np.argsort(-w, 1)[:, :4]; best = np.take_along_axis(w, order, 1); best /= best.sum(1, keepdims=True); eight = np.round(best * 255).astype(int); eight[:, 0] += 255 - eight.sum(1)
        open_ = (occluder.openness(v + n * .0008, n) if name == "figure" else np.full(len(v), .9)) * np.concatenate([m.shade for m, _ in group]); breath = np.exp(-(((v - [0, 1.33, .02]) / [.17, .12, .20]) ** 2).sum(1)) if name == "figure" else np.zeros(len(v)); surface = np.stack([open_ * 255, breath * 255, np.concatenate([m.baked for m, _ in group]) * 255, np.concatenate([m.material for m, _ in group])], 1).round().astype(np.uint8)
        t = optimise(t, len(v)); parts.append(dict(name=name, vertices=len(v), indices=int(t.size), min=low.tolist(), max=high.tolist(), position=put(q), normal=put(nn), uv=put(np.round(uv * 65535).astype(np.uint16)), grain=put(grain.astype(np.float32)), surface=put(surface), skinIndex=put(order.astype(np.uint8)), skinWeight=put(eight.astype(np.uint8)), index=put(t.astype(np.uint32)))); print(name, len(v), "vertices", len(t), "triangles")
        for m, _ in group: print(f"   {m.name:10s} {len(m.v):6d} {len(m.t):6d}")
    head = json.dumps(dict(version=1, atlas=SIZE, parts=parts)).encode(); head += b" " * (-len(head) % 4); path = ROOT / "public/assets/player/figure.bin.gz"; path.write_bytes(gzip.compress(b"RNGR" + struct.pack("<I", len(head)) + head + b"".join(blobs), 9, mtime=0)); print(path.name, f"{path.stat().st_size / 1e6:.2f} MB")
def optimise(t, count):
    """Triangles in the order of their vertices along the sheet: kind to the vertex cache."""
    return t[np.argsort(t.min(1), kind="stable")]

if __name__ == "__main__":
    started = time.time(); tiles = build(); places = pack(tiles); everything = [m for t in tiles for m in t.meshes if m.name != "key"]; first = np.cumsum([0] + [len(m.v) for m in everything]); occluder = Occluder(np.concatenate([m.v for m in everything]), np.concatenate([m.t + f for m, f in zip(everything, first)])); write(tiles, places, occluder); print(f"mesh written after {time.time() - started:.0f} s", flush=True)
    relief, colour = np.zeros((SIZE, SIZE, 4), np.float32), np.zeros((SIZE, SIZE, 3), np.float32); relief[...] = [.5, .5, 1, .9]; filled = np.zeros((SIZE, SIZE), bool)
    # Accelerate can deadlock in forked workers after the skin solve. Bake one
    # tile at a time so the large temporary point grids can also be released.
    for tile in tiles:
        x, y, w, h = places[tile.name]
        print(f"{tile.name} {w}x{h} at {time.time() - started:.1f}s", flush=True)
        top, normal, tint, rough, cavity, mask, world = tile.fill(w, h)
        open_ = np.ones(mask.shape)
        if world is not None and tile.name != "key": s = (slice(None, None, 2),) * 2; small = np.ones(top[s].shape[:2]); inside = mask[s]; small[inside] = occluder.openness(top[s][inside], world[s][inside]); small = np.where(inside, small, small[tuple(distance_transform_edt(~inside, return_indices=True)[1])]) if not inside.all() else small; open_ = map_coordinates(gaussian_filter(small, .7), np.meshgrid(np.arange(mask.shape[0]) / 2, np.arange(mask.shape[1]) / 2, indexing="ij"), order=1, mode="nearest")
        # x runs along the first axis of a tile; the picture wants rows first.
        block = np.concatenate([normal[..., :2] * .5 + .5, (np.clip(open_ * 1.12, 0, 1) * cavity)[..., None], rough[..., None]], -1)
        if not mask.all(): near = tuple(distance_transform_edt(~mask, return_indices=True)[1]); block, tint = block[near], tint[near]
        at = np.s_[y : y + h + 2 * PAD, x : x + w + 2 * PAD]; relief[at] = np.swapaxes(block, 0, 1); colour[at] = np.swapaxes(tint, 0, 1); filled[at] = True
    near = tuple(distance_transform_edt(~filled, return_indices=True)[1]); colour = colour[near]; relief = relief[near]; to_bytes = lambda a: np.clip(a * 255 + .5, 0, 255).astype(np.uint8); (CACHE / "figure-relief.rgba").write_bytes(to_bytes(relief).tobytes()); (CACHE / "figure-colour.rgba").write_bytes(np.concatenate([to_bytes(srgb(colour)), np.full((SIZE, SIZE, 1), 255, np.uint8)], -1).tobytes())
    from PIL import Image
    Image.fromarray(to_bytes(srgb(colour))).save(CACHE / "figure-colour.png"); Image.fromarray(to_bytes(relief[..., :3])).save(CACHE / "figure-relief.png"); print(f"done after {time.time() - started:.0f} s, atlas {filled.mean() * 100:.0f} % used")

"""Everything of the figure that is cloth or strap: the draped garments and what is laid over them. Each is a fine sheet of points with an outside."""
from pieces import *
from look import sheet_triangles
from scipy.ndimage import gaussian_filter1d, map_coordinates, maximum_filter1d
D = np.float64

def grid_noise(shape, period, seed, wrap):
    """Smooth noise over a sheet, `period` in cells (columns, rows)."""
    from scipy.ndimage import zoom, gaussian_filter
    n = [max(4, int(np.ceil(shape[i] / period[i]))) for i in (0, 1)]; a = np.random.default_rng(seed).normal(size=n); a = np.pad(a, ((2, 3), (2, 3)), mode="wrap" if wrap else "reflect"); u = np.linspace(2, n[0] + 2 if wrap else n[0] + 1, shape[0], endpoint=not wrap); v = np.linspace(2, n[1] + 1, shape[1]); return map_coordinates(a, np.meshgrid(u, v, indexing="ij"), order=3) * .75
def outward(points, wrap):
    """Unit normals of a sheet."""
    du = (np.roll(points, -1, 0) - np.roll(points, 1, 0)) if wrap else np.gradient(points, axis=0); n = np.cross(np.gradient(points, axis=1), du); return n / np.maximum(np.linalg.norm(n, axis=-1, keepdims=True), 1e-12)
def pull_in(points, name):
    """Hides the top of the trousers and sleeves under the tunic."""
    p = points.copy()
    if name == "tunic":
        # Take in the excess at the ribs to leave room under the mantle.
        ease = smoothstep(1.09, 1.16, p[..., 1]) * smoothstep(1.34, 1.22, p[..., 1])
        p[..., 2] *= 1 - .18 * ease
    if name == "hood":
        # Ease the crown seam into the cap so it lies flat instead of peaking.
        crown = smoothstep(1.71, 1.81, p[..., 1])
        p[..., 1] -= .018 * crown
        p[..., 2] += .020 * crown * smoothstep(-.06, -.14, p[..., 2])
        tuck = smoothstep(1.53, 1.41, p[..., 1])
        p[..., 2] += .045 * tuck * smoothstep(-.04, -.10, p[..., 2])
        p[..., 1] += .055 * tuck ** 2
    if name.startswith("trousers"):
        side = name[-1]; hip, ankle = J["thigh" + side].astype(D), J["foot" + side].astype(D); y = p[..., 1]; t = np.clip((hip[1] - y) / (hip[1] - ankle[1]), -.1, 1)[..., None]; axis = hip + (ankle - hip) * t; k = 1 - .20 * smoothstep(.835, .90, y); p[..., 0] = axis[..., 0] + (p[..., 0] - axis[..., 0]) * k; p[..., 2] = axis[..., 2] + (p[..., 2] - axis[..., 2]) * k
    return p

# ---------------------------------------------------------------- laid over the tunic
def round_the_waist(a, y, extra):
    x = np.sin(a) * (.1245 + extra); return np.stack([x, y + .012 * x / .13, -.006 + np.cos(a) * (.0965 + extra)], -1)
def sash_sheet():
    """Wound twice: the cloth lies in long folds and the second turn crosses the first."""
    columns, rows = 640, 96; u = np.arange(columns) / columns; a = u * 2 * np.pi; v = np.linspace(0, 1, rows); A, V = np.meshgrid(a, v, indexing="ij"); wander = grid_noise((columns, rows), (columns / 9, rows), 71, True)
    high = .0290 + .003 * np.sin(a * 2 + .5) + .002 * np.sin(a * 5); pinch = 1 - .30 * np.exp(-(((a - .5 + np.pi) % (2 * np.pi) - np.pi) / .30) ** 2); high = high * pinch
    s = (V - .5) * 2; turn = s + .35 * np.sin(A + 2.2) ; folds = .0030 * (1 - np.abs(np.sin(s * 5.2 + .9 * np.sin(A * 1.0 + .3) + .7 * wander)) ** .8) + .0016 * (1 - np.abs(np.sin(s * 11 + 1.6 * np.sin(A * 2) + 1.1 * wander)) ** .8); lap = .0036 * smoothstep(-.02, .06, turn)
    lift = .0045 + .0075 * np.sqrt(np.clip(1 - s ** 4, 0, 1)) + folds + lap - .0025; return round_the_waist(A, WAIST - s * high[:, None], lift), dict(shade=np.clip((folds + lap) / .007, 0, 1))
def belt_sheet():
    columns, rows = 560, 40; u = np.arange(columns) / columns; a = u * 2 * np.pi; v = np.linspace(0, 1, rows); A, V = np.meshgrid(a, v, indexing="ij"); s = (V - .5) * 2; sag = .004 * np.sin(a - 1.) + .0016 * np.sin(a * 3)
    lift = .0168 + .0022 * np.sqrt(np.clip(1 - s ** 8, 0, 1)) + .0008 * np.sin(A * 4 + 1); return round_the_waist(A, WAIST - .002 + sag[:, None] - s * .0128, lift), {}
def cloud():
    """Everything the shoulder strap can lie on."""
    return np.concatenate([pull_in(garment("tunic"), "tunic").reshape(-1, 3), sash_sheet()[0].reshape(-1, 3)])
def strap_sheet():
    """From the right shoulder across the chest to the left hip and up over the back: pulled tight, so it spans the hollows between folds."""
    points = cloud(); points = points[points[:, 1] > WAIST]; centre = J["spine2"].astype(D) + [.016, 0, 0]; across = np.array([.86, .51, 0]) / np.hypot(.86, .51); up = np.array([-across[1], across[0], 0]); ahead = np.array([0, 0, 1.]); q = points - centre; near = np.abs(q @ across) < .020; q = q[near]; angle, radius = np.arctan2(q @ up, q @ ahead), np.hypot(q @ up, q @ ahead)
    bins = 180; index = ((angle / (2 * np.pi)) % 1 * bins).astype(int); reach = np.zeros(bins); np.maximum.at(reach, index, radius); reach = np.where(reach == 0, np.nan, reach); reach = np.interp(np.arange(bins), np.flatnonzero(~np.isnan(reach)), reach[~np.isnan(reach)], period=bins)
    # The convex outline of what is underneath.
    t = np.arange(bins) / bins * 2 * np.pi; outline = np.stack([np.sin(t) * reach, np.cos(t) * reach], 1); from scipy.spatial import ConvexHull
    hull = ConvexHull(outline); n, o = hull.equations[:, :2], hull.equations[:, 2]; columns, rows = 520, 34; fine = np.arange(columns) / columns * 2 * np.pi; direction = np.stack([np.sin(fine), np.cos(fine)], 1); r = np.min(np.where(direction @ n.T > 1e-6, -o / np.maximum(direction @ n.T, 1e-6), 9), 1); r = gaussian_filter1d(r, 7, mode="wrap"); low = centre[1] + direction[:, 0] * up[1] * r; r = r - .013 * smoothstep(WAIST + .035, WAIST, low)  # it ends under the sash
    s = np.linspace(-1, 1, rows); lift = .0016 + .0026 * np.sqrt(np.clip(1 - s ** 8, 0, 1)); base = centre + direction[:, :1] * up * r[:, None] + direction[:, 1:] * ahead * r[:, None]; out = direction[:, :1] * up + direction[:, 1:] * ahead; p = base[:, None] + out[:, None] * lift[None, :, None] + across * (s * .0165)[None, :, None]; tuck = smoothstep(WAIST + .032, WAIST + .007, p[..., 1])
    p[..., 2] *= 1 - .30 * tuck
    p[..., 0] *= 1 - .18 * tuck
    return p[:, ::-1], {}
def tail_sheet(which):
    """An end of the sash, hanging from the knot over the skirt."""
    x0, lean, half, long = ((.050, .10, .021, .190), (.072, .26, .018, .145))[which]; skirt = pull_in(garment("tunic"), "tunic").reshape(-1, 3); columns, rows = 72, 240; s = np.linspace(-1, 1, columns); t = np.linspace(0, 1, rows); S, T = np.meshgrid(s, t, indexing="ij"); y = WAIST - .010 - T * long + .012 * S * T ** 6 * (1 if which else -1); x = x0 + lean * (WAIST - y) + S * half * (.55 + .5 * smoothstep(0, .35, T))
    front = skirt[(skirt[:, 2] > 0)]; from scipy.interpolate import griddata; from scipy.spatial import cKDTree
    tree = cKDTree(front[:, :2]); near = tree.query(np.stack([x[columns // 2], y[columns // 2]], 1), k=60)[1]; z = np.maximum.accumulate(gaussian_filter1d(front[near, 2].max(1), 10)) * 1.; z = gaussian_filter1d(np.maximum(z, .119 - .045 * t), 14); depth = z[None] + .006 + .004 * which + .0055 * np.sin(S * 3.4 + 1.2 * which + 1.5 * T) * (.95 + .45 * np.cos(6 * T)) * (1 - .3 * T) + .010 * np.sin(T * 5 + which * 2) * T
    ripples = .0014 * (1 - np.abs(np.sin(S * 6 + 1.5 * np.sin(T * 4 + which))) ** .8) * (1 - T * .6); return np.stack([x, y, depth + ripples + .007 * np.sin(11 * T) * (1 - T)], -1)[:, :], {}
def scarf_sheet():
    """A length of the same wool wound twice round the neck, closing the hood below. Long folds run round it and slowly turn."""
    columns, rows = 900, 130; turns = 2.12; u = np.linspace(0, 1, columns); a = u * turns * 2 * np.pi - .5; v = np.linspace(0, 1, rows); A, V = np.meshgrid(a, v, indexing="ij"); c = J["neck"].astype(D) + [0, .006, -.002]
    round_ = V * 2 * np.pi; ends = np.minimum(smoothstep(0, .06, u), smoothstep(1, .94, u)); wander = grid_noise((columns, rows), (columns / 14, rows / 2), 81, False)
    R = .088 + .014 * u + .004 * np.sin(a * 2 + 1) + .010 * np.clip(-np.cos(a), 0, 1); high = .040 - .052 * u + .008 * np.sin(a + .8) + .012 * np.cos(a) * -1; tall = (.0245 + .003 * np.sin(a * 3)) * (.35 + .65 * ends); fat = (.0185 + .0025 * np.sin(a * 2 + 2)) * (.30 + .70 * ends)
    twist = 1.1 * np.sin(A * .5) + .5 * A; folds = .0050 * (1 - np.abs(np.sin(round_ * 2.5 + twist + .55 * wander)) ** .75) + .0022 * (1 - np.abs(np.sin(round_ * 5.5 - twist * .7 + wander)) ** .75); folds = folds * (.4 + .6 * ends[:, None])
    out, up = np.cos(round_) * (fat[:, None] + folds), np.sin(round_) * (tall[:, None] + folds); r = R[:, None] + out; wide = 1.12
    return np.stack([c[0] + np.sin(A) * r * wide, c[1] + high[:, None] + up, c[2] + np.cos(A) * r], -1)[:, ::-1], dict(shade=np.clip(folds / .007, 0, 1))
def cuff_sheet(side):
    """The sleeve is rolled up over the elbow: a soft roll of cloth."""
    s = SIDES[side]; shoulder, elbow = J["upperArm" + side].astype(D), J["forearm" + side].astype(D); axis = (elbow - shoulder) / np.linalg.norm(elbow - shoulder); out = np.cross(axis, FORWARD); out /= np.linalg.norm(out); columns, rows = 300, 90; a = np.arange(columns) / columns * 2 * np.pi; v = np.linspace(0, 1, rows); A, V = np.meshgrid(a, v, indexing="ij"); wander = grid_noise((columns, rows), (columns / 8, rows / 3), 91 + s, True)
    q = V * 2 * np.pi; high, fat = .0195 + .003 * np.sin(A * 2 + s), .0068 + .001 * np.sin(A * 3); folds = .0022 * (1 - np.abs(np.sin(q * 1.5 + .8 * np.sin(A * 2 + s) + .8 * wander)) ** .8) + .0018 * (1 - np.abs(np.sin(A * 4 + 1.4 * np.sin(q) + 1.6 * wander)) ** .8); r = .0465 + np.cos(q) * (fat + folds); t = .272 + .004 * np.sin(A + 1) + np.sin(q) * (high + folds)
    p = shoulder + axis * t[..., None] + (np.cos(A)[..., None] * FORWARD + np.sin(A)[..., None] * out) * r[..., None]; return p, {}

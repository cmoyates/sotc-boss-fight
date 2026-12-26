"""A mason's vocabulary in *wall space* (see fast.Loft.wall): x = metres round the limb, y = metres up, z = metres out from
the skin. The same arch, ledge, stair or buttress can then be laid on a shin, a rib cage or a horn."""
from __future__ import annotations
import numpy as np
from fast import *
from fast import jit, _h, _n

def wall(p, w, theta=0.0, R0=None):
    """Wall space with world height, so courses and ledges stay level when the limb leans."""
    a = w.theta - F(np.radians(theta)); a = a - F(2 * np.pi) * np.round(a / F(2 * np.pi))
    return np.stack([a * (w.R if R0 is None else F(R0)), p[:, 1], w.d], 1).astype(F)
def fold(x, period): cell = np.round(x / period); return (x - cell * period).astype(F), cell
def chance(cell, seed, other=0): c = np.asarray(cell, np.int64); out = np.empty(c.shape, F); _hashes(c, np.broadcast_to(np.asarray(other, np.int64), c.shape), seed, out); return out
@jit
def _hashes(c, o, seed, out):
    for i in range(len(c)): out[i] = _h(int(c[i]), int(o[i]), 7, seed)

# ---------------------------------------------------------------- coursed ashlar
@jit
def _ashlar(x, y, z, course, length, seed, joint, depth, relief, missing, out):
    for i in range(len(x)):
        # courses wander a little and differ in height; blocks differ in length and in how far they have settled
        yy = y[i] / course + .13 * _n(x[i] * .16, y[i] * .16, 3.1, seed) + .18 * _n(3.3, y[i] / course * .37, 8.1, seed + 2); row = int(np.floor(yy)); fy = yy - row; ey = min(fy, 1 - fy) * course
        xx = x[i] / length * (.8 + .5 * _h(row, 3, 1, seed)) + _h(row, 11, 5, seed) * 7; col = int(np.floor(xx)); fx = xx - col; ex = min(fx, 1 - fx) * length
        block = _h(row, col, 2, seed); lift = (_h(row, col, 9, seed) - .5) * 2 * relief
        e = min(ex, ey); g = min(max((e - joint * .4) / (joint * .9), 0.), 1.); g = 1 - g * g * (3 - 2 * g)
        pillow = max(0., 1 - e / .34); d = lift * (1 - g) + g * depth + pillow * pillow * .045
        chip = .20 * (_n(x[i] * 1.9, y[i] * 1.9, block * 40, seed + 5) + .5 * _n(x[i] * 5.1, y[i] * 5.1, block * 40, seed + 6) - .12) - e  # corners and edges that have been knocked off
        if chip > 0: d += (1 - g) * min(chip * .9, .11)
        if block < missing: d += (1 - g) * (.16 + 2.2 * block / missing * .13)
        out[i] = d
def ashlar(x, y, course=.95, length=1.8, seed=0, joint=.12, depth=.085, relief=.045, missing=.035):
    """Inward displacement of a coursed wall. Some blocks sit proud, a few are gone (a hand-hold)."""
    out = np.empty(len(x), F); _ashlar(x.astype(F), y.astype(F), y.astype(F), course, length, int(seed), joint, depth, relief, missing, out); return out
def fissures(p, scale=3.4, depth=.11, width=.1, seed=0):
    """Long cracks that start and stop, never a full net."""
    return cracks(p, scale, depth, width, seed) * smoothstep(.02, .3, noise(p, scale * 1.9, seed + 11))
@jit
def _facets(p, scale, seed, out):
    for i in range(len(p)):
        x, y, z = p[i, 0] / scale, p[i, 1] / scale * 1.35, p[i, 2] / scale; a, b, c = int(np.floor(x)), int(np.floor(y)), int(np.floor(z)); best = 9.; value = 0.
        for u in range(a - 1, a + 2):
            for v in range(b - 1, b + 2):
                for w in range(c - 1, c + 2):
                    dx = x - u - _h(u, v, w, seed); dy = y - v - _h(u, v, w, seed + 1); dz = z - w - _h(u, v, w, seed + 2); r = dx * dx + dy * dy + dz * dz
                    if r < best: best = r; value = dx * (_h(u, v, w, seed + 3) - .5) + dy * (_h(u, v, w, seed + 4) - .5) + dz * (_h(u, v, w, seed + 5) - .5) + .35 * (_h(u, v, w, seed + 6) - .5)
        out[i] = value
def facets(p, scale=1.0, seed=0):
    """Stone breaks in planes: every cell of a 3D mosaic gets a plane of its own, leaning its own way. About -0.5..0.5."""
    out = np.empty(len(p), F); _facets(np.ascontiguousarray(p, F), float(scale), int(seed), out); return out
def split(p, seed=0):
    """Large and small breaks, strong in some places and absent where the stone is still smooth from the rain."""
    rough = smoothstep(-.35, .30, noise(p, 4.5, seed + 71)); return rough * (.18 * facets(p, 1.25, seed + 72) + .07 * facets(p, .5, seed + 73))
def weather(p, d, seed=0, amount=1.0, crack_scale=4.2, crack_depth=.13):
    """Rain, frost and time on any stone: slow swells, faint strata, long cracks. Kept low so carved planes stay planes."""
    return d + amount * (.09 * fbm(p, 4.6, 2, seed=seed + 40) + .022 * erosion(p, 1.3, seed + 41) + .012 * noise(p, .3, seed + 42) + split(p, seed)) + fissures(p, crack_scale, crack_depth, .1, seed + 43)
def dress(p, d, x, y, seed=0, course=.95, length=1.8, relief=.04, amount=1.0, missing=.03, worn=.6, flat=None):
    """Ashlar that has partly weathered back to living rock, so the eye gets somewhere to rest. `flat` masks
    floors and meadows, where wall joints would run together like slices of cake."""
    keep = smoothstep(-.12, .12, noise(p, 7.0, seed + 50) + (.75 - worn)); keep = keep if flat is None else keep * (1 - flat); return weather(p, d, seed, amount) + ashlar(x, y, course, length, seed, relief=relief, missing=missing) * keep
def bearing(p, centre, seed, course=.82):
    """Joints of a ball that turns about the X axis: courses run round the axle, like the drum of a mill."""
    k = p - np.asarray(centre, F); r = np.linalg.norm(k, axis=1); hub = np.hypot(k[:, 1], k[:, 2]); return .16 * np.exp(-((hub - 1.35) / .14) ** 2) - .12 * smoothstep(1.2, .9, hub) + smoothstep(1.4, 1.7, hub) * ashlar(k[:, 0] + 20, np.arctan2(k[:, 1], -k[:, 2]) * r + 20, course, 1.5, seed, joint=.13, depth=.1, relief=.05, missing=.02)
@jit
def _ruin(p, sx, sy, scale, seed, out):
    for i in range(len(p)):
        # noise read at the middle of each building block, so work is lost a block at a time
        y = p[i, 1] / sy; row = np.floor(y); shift = _h(int(row), 5, 1, seed); a = np.floor(p[i, 0] / sx + shift); c = np.floor(p[i, 2] / sx + shift * .7); fy = y - row; fx = p[i, 0] / sx + shift - a; fz = p[i, 2] / sx + shift * .7 - c
        px, py, pz = (a + .5) * sx / scale, (row + .5) * sy / scale, (c + .5) * sx / scale; k = 13 * int(a) + 7 * int(c)
        out[i] = _n(px, py, pz, seed + 3) + .45 * (_h(int(a), int(row), int(c), seed + 4) - .5)
def ruin(p, scale=2.6, seed=0, size=(1.15, .8)): out = np.empty(len(p), F); _ruin(p, size[0], size[1], float(scale), int(seed), out); return out
def bitten(p, d, seed=0, scale=2.6, amount=.7, threshold=.42):
    """Takes whole blocks out of thin or proud work where slow noise runs high, then rounds the wound a little."""
    lost = smoothstep(threshold - .02, threshold + .05, ruin(p, scale, seed + 60)); return d + amount * lost + .03 * noise(p, .5, seed + 61)
def fallen(x, y, seed, broken, scale=3.1, step=1.1):
    """0..1 along a run of ledge or rail: 1 where that metre is gone."""
    c = np.floor(x / step); q = np.stack([c * step, c * 0 + y, c * 0], 1).astype(F); return (noise(q, scale, seed) + .35 * (chance(c, seed) - .5) > .62 - 1.25 * broken).astype(F) if broken else np.zeros(len(x), F)

# ---------------------------------------------------------------- profiles
def lancet2(x, y, width, spring, R):
    ax = np.abs(x); return np.where(y < spring, ax - width / 2, np.hypot(ax + (R - width / 2), y - spring) - R).astype(F)
def rise(width, R): return float(np.sqrt(R * R - (R - width / 2) ** 2))
def arch(q, x0, y0, width, height, depth, sharp=.85):
    """Cutting solid for a pointed opening or niche standing on y0, `depth` into the wall."""
    R = max(width * sharp, width * .501); return inter(lancet2(q[:, 0] - x0, q[:, 1] - y0, width, height - rise(width, R), R), y0 - q[:, 1], -(q[:, 2] + depth))
def hood(q, x0, y0, width, height, proud=.13, band=.26, sharp=.85):
    """Moulded frame round an arch."""
    R = max(width * sharp, width * .501); d2 = lancet2(q[:, 0] - x0, q[:, 1] - y0, width, height - rise(width, R), R)
    return inter(np.abs(d2 - band / 2) - band / 2, y0 - .1 - q[:, 1], q[:, 2] - proud * (1 + .6 * (np.abs(d2 - band * .75) < band * .2)))
def course_moulding(q, y, proud=.22, height=.42):
    """String course: a roll over a hollow over a fillet."""
    v = q[:, 1] - y; roll = np.hypot(v, q[:, 2] - proud * .45) - height * .3; fillet = inter(np.abs(v + height * .42) - height * .14, q[:, 2] - proud * .55)
    return np.minimum(roll, fillet)
def ledge(q, y, proud, thick=.4, seed=0, broken=.3, corbel=1.5):
    """Walkable shelf on corbels. `broken` is roughly the share of its length that has fallen away."""
    pr = proud * (1 - .72 * fallen(q[:, 0], y, seed + 70, broken)); shelf = inter(q[:, 1] - y, q[:, 2] - pr, y - thick - q[:, 1]); lip = inter(np.abs(q[:, 1] - y + .1) - .1, q[:, 2] - pr - .1)
    d = np.minimum(shelf, lip)
    if not corbel: return d.astype(F)
    x, _ = fold(q[:, 0], corbel); drop = y - thick - q[:, 1]
    return np.minimum(d, inter(np.abs(x) - .2, drop - 1.0, q[:, 2] - pr * .92 * np.sqrt(np.clip(1 - drop / 1.0, 0, 1)), -drop - .3)).astype(F)
def balcony(p, centre, radius, seed, rail=.45, drop=3.0, facing=None):
    """Half-cone of corbels with a mossy floor: the place to stand under a stay. centre = middle of the floor's top."""
    c = np.asarray(centre, F); y = p[:, 1]; dx, dz = p[:, 0] - c[0], p[:, 2] - c[2]; disc = np.hypot(dx, dz) - radius; under = np.clip(c[1] - .45 - y, 0, 9); cone = inter(disc + under * radius / drop * .9, y - c[1] + .3, c[1] - drop - .4 - y)
    ring = np.stack([np.arctan2(dz, dx) * radius, y, disc], 1).astype(F); rib, _ = fold(ring[:, 0], radius * 2 * np.pi / round(radius * 5.3)); ribs_ = inter(np.abs(rib) - .15, disc + (under * radius / drop * .9) ** 1.25 - .05, y - c[1] + .3, c[1] - drop - y)
    slab = union(inter(disc, np.abs(y - c[1] + .2) - .2), inter(disc - .12, np.abs(y - c[1] + .11) - .1)); return union(cone, ribs_, slab).astype(F), balustrade(ring, c[1], -.28, seed, rail)
def balustrade(q, y, z, seed=0, broken=.3, height=.95, period=.62):
    """Human-sized rail standing on height y, at depth z from the skin."""
    x, cell = fold(q[:, 0], period); up = q[:, 1] - y; post = np.hypot(x, q[:, 2] - z) - (.085 + .05 * np.sin(up * 6.6) ** 2)
    rail = inter(np.abs(up - height) - .1, np.abs(q[:, 2] - z) - .17); foot = inter(np.abs(up - .06) - .1, np.abs(q[:, 2] - z) - .19); big, _ = fold(q[:, 0], period * 6); pier = inter(np.abs(big) - .2, np.abs(q[:, 2] - z) - .2, up - height - .25)
    gone = fallen(q[:, 0], y, seed + 80, broken, 2.7, period * 2)
    return np.minimum(inter(union(inter(post, up - height), rail, pier) + gone * 1.5, -.1 - up), inter(foot + gone * .12, -.1 - up)).astype(F)
def fin(q, x0, half, y0, steps, slope=1.5):
    """Buttress in set-offs. steps = [(top height, proud)], lowest and deepest first."""
    d = np.full(len(q), 9., F); x = np.abs(q[:, 0] - x0) - half
    for i, (top, proud) in enumerate(steps):
        inner = steps[i + 1][1] if i + 1 < len(steps) else -.1; y = q[:, 1]
        d = np.minimum(d, inter(x + .05 * i, q[:, 2] - proud, (y - top + slope * (q[:, 2] - inner)) / np.sqrt(1 + slope * slope), y0 - y))
        d = np.minimum(d, inter(x - .07, q[:, 2] - inner - .12 - .0 * y, np.abs(y - top - .12) - .13) if inner > .1 else 9.)
    return d
def stair(q, x0, y0, x1, y1, depth=1.0, riser=.18, under=.5):
    """Flight climbing from (x0,y0) to (x1,y1) along the wall."""
    run = abs(x1 - x0); climb = y1 - y0; tread = riser * run / climb; s = (q[:, 0] - x0) * np.sign(x1 - x0); y = q[:, 1]; step = np.floor(s / tread); d = np.full(len(q), 9., F)
    for j in (step, step + 1): j = np.clip(j, 0, round(climb / riser) - 1); d = np.minimum(d, np.maximum(y - y0 - (j + 1) * riser, j * tread - s))
    slope = climb / run; return inter(d, (y0 + s * slope - under - y) / np.sqrt(1 + slope * slope), q[:, 2] - depth, s - run, -s - .1).astype(F)
def door(q, x0, y0, width=1.0, height=2.05, depth=.7): return arch(q, x0, y0, width, height, depth, .62)
def rivets(q, y, z, period=.7, r=.13): x, _ = fold(q[:, 0], period); return np.sqrt(x * x + (q[:, 1] - y) ** 2 + (q[:, 2] - z) ** 2) - r

def flyer(q, x0, half, stations, bays, open_to=.3, sharp=.75):
    """Flying buttress: a thin web whose outer edge follows `stations` [(y, proud)], pierced by pointed bays [(y0, y1)]
    so the sky shows between strut and limb. A thicker rib runs along the outer edge."""
    y, z = q[:, 1], q[:, 2]; s = np.array(stations, float); fine = spline(np.column_stack([s, s[:, 0] * 0]), 40); order = np.argsort(fine[:, 0]); edge = np.interp(y, fine[order, 0], fine[order, 1]).astype(F)
    slope = np.interp(y, fine[order, 0], np.gradient(fine[order, 1], fine[order, 0] + np.arange(40) * 1e-6)); norm = np.sqrt(1 + np.minimum(slope * slope, 6)).astype(F); x = np.abs(q[:, 0] - x0); ends = inter(s[0, 0] - y, y - s[-1, 0])
    web = inter(x - half, (z - edge) / norm, ends)
    for (y0, y1) in bays:
        mid = float(np.interp((y0 + y1) / 2, fine[order, 0], fine[order, 1])); w = max(mid - open_to - .62, .5); R = max(w * sharp, w * .51); web = carve(web, inter(lancet2(z - open_to - w / 2, y - y0, w, y1 - y0 - rise(w, R), R), y0 - y), .06)
    rib = inter(x - half - .16, np.abs((z - edge) / norm + .2) - .2, ends); d = np.minimum(web, rib).astype(F)
    return refine(d, q, .4, lambda a, b, _: b + ashlar(a[:, 2] * .8 + np.sign(a[:, 0] - x0) * 3, a[:, 1], 1.05, 1.5, int(abs(x0) * 7 + stations[0][1] * 31), depth=.055, relief=.02, missing=.0))
def torn(p, d, mask, seed=0, depth=.16):
    """Broken face under lost work: conchoidal facets instead of tooling."""
    near = (mask > .01) & (np.abs(d) < .8); d = d.copy()
    if near.any(): q = np.ascontiguousarray(p[near]); f1, edge, cell = voronoi(q, .95, seed + 21, .95, .15); d[near] += mask[near] * (depth * (cell - .35) + .25 * depth * smoothstep(.0, .5, f1) + .035 * noise(q, .22, seed + 22))
    return d
def socket(p, at, direction, seed, strands=9, reach=1.5):
    """Torn sinew round a stay's hole: roots that ran up the spike, snapped short and splayed. Hidden by the stay's own lashing."""
    a = np.asarray(direction, float) / np.linalg.norm(direction); x = np.cross(a, [.3, .2, .9]); x /= np.linalg.norm(x); z = np.cross(a, x); rng = np.random.default_rng(seed); at = np.asarray(at, float); d = np.full(len(p), 9., F)
    for k in range(strands):
        t = 2 * np.pi * (k + .5 * rng.random()) / strands; out = x * np.cos(t) + z * np.sin(t); side = -x * np.sin(t) + z * np.cos(t); far = reach * (.7 + .5 * rng.random()); curl = .25 * rng.standard_normal()
        path = spline([at + out * far + side * curl - a * .32, at + out * far * .6 + side * curl * .5 - a * .02, at + out * .42 + a * .14, at + out * (.34 + .3 * rng.random()) + a * (.5 + .35 * rng.random())], 14); d = np.minimum(d, rope(p, path, np.linspace(.15, .045, 14), 3, 3.0))
    return d
def trim(p, d, seed=0): return d + .02 * noise(p, .8, seed + 30) + .012 * noise(p, .28, seed + 31)

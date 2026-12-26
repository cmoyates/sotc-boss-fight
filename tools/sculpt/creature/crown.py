"""What it looks at you with: moon face, cowl, neck, and the crescent headstock behind them."""
from stonework import *
from piece import Piece, head
import anatomy

FACE = np.array([0, 50.75, 10.4]); TILT = euler(.13, 0, 0)       # chin tucked: patient, looking down
RADIUS = 4.55
def face_space(p): return ((p - FACE.astype(F)) @ TILT.astype(F)).astype(F)
EYE = [((np.array(e) - FACE) @ TILT) for e in anatomy.EYES]

def build_head(seed=201):
    ex, ey = EYE[0][0], EYE[0][1]
    def stone(p):
        q = face_space(p); x, y, z = q.T; ax = np.abs(x); r = np.hypot(x, y); a = np.arctan2(y, x)
        outline = r - (RADIUS + .05 * np.sin(a * 3 + 1) + .035 * np.sin(a * 7)); back = -1.9 + .055 * r * r
        # disc body: a thick millstone, domed behind, dished in front with a raised rim
        dish = 1.62 - .5 * smoothstep(3.75, 2.7, r); features = np.zeros(len(p), F)
        def bump(cx, cy, sx, sy, h, rot=0.0): c, s = np.cos(rot), np.sin(rot); u = (ax - cx) * c + (y - cy) * s; v = -(ax - cx) * s + (y - cy) * c; return h * np.exp(-(u / sx) ** 2 - (v / sy) ** 2)
        features += bump(0, .1, 2.9, 3.1, .46) + bump(1.8, -1.05, 1.15, .95, .30) + bump(0, -3.0, .95, .5, .24)          # a full, round face: swell, cheeks, chin
        # brow and nose are one continuous line, as masons cut them: it falls from the outer brow, turns, and runs down
        lift = 1.62 - .30 * (ax - .35) - .10 * (ax - .35) ** 2; brow = (y - lift) / .30; features += .30 * np.exp(-np.where(brow > 0, brow * .42, brow) ** 2) * smoothstep(3.2, 2.2, ax) * smoothstep(-.1, .5, ax)
        features += .36 * np.exp(-(ax / (.34 + .1 * np.clip(-y, 0, 1.2))) ** 2) * smoothstep(-1.35, -1.0, y) * smoothstep(2.0, .9, y)
        features -= bump(1.78, ey, .98, .62, .36) + bump(1.4, -2.3, .4, .5, .06)
        # lids: closed over most of the eye; a crisp lower edge, long lashless fold, sleep-heavy
        lid = np.hypot((ax - 1.75) / 1.05, (y - ey - .06) / .8); features += .30 * smoothstep(1.05, .72, lid) * smoothstep(ey - .10 + .10 * (ax - 1.75) ** 2, ey + .06 + .10 * (ax - 1.75) ** 2, y) + .16 * np.exp(-((lid - .92) / .13) ** 2) * smoothstep(ey + .1, ey - .3, y)
        curve = y + 2.02 + .12 * ax * ax; features += .16 * np.exp(-((curve - .2) / .2) ** 2) * smoothstep(1.15, .5, ax) + .17 * np.exp(-((curve + .24) / .2) ** 2) * smoothstep(.95, .3, ax); features -= .2 * np.exp(-(curve / .075) ** 2) * smoothstep(1.25, .85, ax)
        rubbed = smoothstep(.0, .6, noise(p, 3.6, seed + 12)) * smoothstep(-.4, 1.6, x); features = features * (1 - .38 * rubbed)      # the weather side has lost its edges
        front = z - dish - features * smoothstep(3.75, 3.1, r); d = smax(smax(outline, front * .86, .22), back - z, .5)
        # rim: two rolls with the moon's phases carved between them
        for R, h in ((3.62, .12), (4.44, .15)): d = np.minimum(d, np.hypot(r - R, z - 1.6) - h)
        n = 24; f, cell = fold(a, 2 * np.pi / n); u = f * 4.03; v = r - 4.03; phase = (cell % n) / n; offset = (phase - .5) * 1.24; moon = np.hypot(u, v) - .27; shade = np.hypot(u - offset, v) - .26; d = np.minimum(d, inter(np.where(np.abs(offset) > .5, moon, np.maximum(moon, -shade)), np.abs(z - 1.62) - .17))
        # side wall of the millstone: cogs, a groove, blind arches
        q2 = np.stack([a * RADIUS, z, r - RADIUS], 1).astype(F); d = np.minimum(d, course_moulding(q2, .95, .2, .34)); c, cell = fold(q2[:, 0], .95); d = carve(d, arch(np.stack([c, z, r - RADIUS], 1).astype(F), 0, -.75, .56, 1.25, .3, .7), .04)
        # sockets: tunnels with a stone sill
        for (cx, cy, cz) in EYE: tunnel = np.hypot((x - cx) / 1.0, (y - cy) * 1.08) - .55 - .12 * smoothstep(.5, 1.4, z); lid_line = y - cy - .24 + .2 * (np.abs(x) - 1.75) + .5 * (np.abs(x) - 1.75) ** 2; d = carve(d, inter(tunnel.astype(F), cz - 2.15 - z, np.where(z > cz - .75, lid_line, -9).astype(F)), .05)      # a heavy lid, lower at the outside
        # losses: a bite from the upper right rim, chips, a long healed crack through the cheek
        bite = np.linalg.norm(q - np.array([-3.95, 3.15, 1.3], F), axis=1) - 1.35 + .35 * noise(p, .9, seed) + .15 * noise(p, .35, seed + 1); d = carve(d, bite, .08)
        for cx, cy, R in ((4.6, -1.6, .55), (3.4, 3.4, .42), (-4.5, -1.9, .6), (-1.6, -4.6, .5)): d = carve(d, np.linalg.norm(q - np.array([cx, cy, 1.75], F), axis=1) - R + .22 * noise(p, .5, seed + 2), .06)
        line = x - (2.05 - .5 * y * .62 + .22 * np.sin(y * 2.1) + .1 * np.sin(y * 5.3)); d = d + (.34 * np.maximum(0, 1 - np.abs(line) / .15) + .05 * np.exp(-(line / .4) ** 2)) * smoothstep(-3.9, -3.0, y) * smoothstep(3.9, 2.4, y) * smoothstep(.4, .8, z)
        wear = .5 + .5 * noise(p, 3.4, seed + 5); pits = np.maximum(0, .38 - voronoi(p, 1.15, seed + 6, 1.0)[0]) * .55 * smoothstep(.45, .8, wear)
        d = d + pits + .055 * fbm(p, 1.6, 4, seed=seed + 7) + .03 * noise(p, .28, seed + 8) + fissures(p, 2.6, .08, .08, seed + 9) * smoothstep(3.2, 4.0, r)
        ball = sphere(p, [0, 51, 7.7], 2.25); d = smin(d, inter(ball, z - .4), .4)
        # cowl: three layers of slab hooding the disc from behind
        for i, (z0, z1, R, cover) in enumerate(((-.15, 1.05, 5.0, 118), (-1.35, .15, 5.25, 128), (-2.6, -.9, 5.0, 136))):
            top = np.abs(np.arctan2(x, y)); rr = R + .32 * (z - z0) + .05 * np.sin(a * 9 + i); shell = inter(np.abs(r - rr) - .2, z0 - z, z - z1, (top - np.radians(cover)) * R); joint, cell = fold(np.arctan2(x, y) * R + i * .8, 2.05); lift = .14 * (chance(cell, seed + i) - .5)
            shell = inter(np.abs(r - rr - lift) - .2, z0 - z - .35 * chance(cell, seed + 7 + i), z - z1 - .45 * (chance(cell, seed + 3 + i) - .5), (top - np.radians(cover)) * R, np.abs(joint) - .98); shell = bitten(p, shell, seed + 20 + i, 1.5, .5, .42); web = inter(np.abs(r - R + .35) - .28, z0 - .1 - z, z - z1 + .35, (top - np.radians(cover - 6)) * R); d = union(d, weather(p, shell, seed + i, .5, 2.4), web)
        return d
    def bronze(p):
        q = face_space(p); d = np.full(len(p), 9., F)
        for ang in (62, 90, 118): t = np.radians(ang); c = [5.35 * np.cos(t), 5.35 * np.sin(t), -.9]; d = union(d, torus(q, c, [np.sin(t), -np.cos(t), 0], .36, .1))
        return d
    # one eye has wept moss for a century: the only green on the face, and a way up it
    tears = [([(-ex, ey - .5, 1.5), (-ex - .1, ey - 1.2, 1.75), (-ex + .1, ey - 2.2, 1.8), (-ex - .05, ey - 3.0, 1.5)], .62)]
    ropes = [(FACE + s, .3, 4) for s in (spline([(2.6, -3.6, -1.6), (4.6, -2.8, -1.4), (5.3, -.6, -1.7), (4.9, 1.6, -2.2)], 14), spline([(-2.8, -3.4, -1.6), (-4.7, -2.4, -1.5), (-5.3, -.2, -1.8), (-4.6, 2.0, -2.3)], 14))]
    beard = [(FACE + spline([(x, -4.1, -.3), (x * 1.04, -4.9, -.2), (x * 1.0 + .2 * np.sin(x * 9), -5.5 - k, -.7), (x * .9, -6.0 - 1.7 * k, -.9)], 12), np.linspace(.2, .06, 12), 3) for x, k in ((-1.8, .3), (-1.0, .9), (-.25, .5), (.6, 1.1), (1.35, .6), (2.1, .2))]
    def root(p): return np.minimum.reduce([rope(p, path, r, n, 1.0) for path, r, n in ropes + beard]) + .02 * noise(p, .3, seed)
    return Piece("head", "head", [-6.5, 41.8, 5.4], [6.5, 57.6, 14.2], stone, bronze, root, seed=seed, moss=.42, voxel=.064, collision_voxel=.25, cushion=.07, share=.3,
        trails=[(spline([tuple(k) for k in FACE + np.array(path, float) @ TILT.T], 14), radius) for path, radius in tears], bare=lambda p: (lambda q: smoothstep(3.7, 3.4, np.hypot(q[:, 0], q[:, 1])) * smoothstep(.6, 1.0, q[:, 2]))(face_space(p)))

def build_lid(side, seed):
    """Optional: a stone eyelid. Rotate about local X to blink; origin is the eye."""
    c = np.array(anatomy.EYES[0 if side > 0 else 1]) - np.array([0, 0, .55])
    def stone(p):
        r = np.linalg.norm(p - c.astype(F), axis=1); q = (p - c.astype(F)) @ TILT.astype(F); return weather(p, inter(np.abs(r - .7) - .09, -.02 - q[:, 1], -q[:, 2] - .1), seed, .3, .9, .04)
    return Piece("lid" + ("L" if side > 0 else "R"), "head", (c - 1).tolist(), (c + 1).tolist(), stone, seed=seed, moss=0, voxel=.06, collision_voxel=.2, origin=c.tolist())

def build_neck(name, seed):
    bone = anatomy.BONES[name]; a, b = np.array(bone["head"], float), np.array(bone["tail"], float); u = (b - a) / np.linalg.norm(b - a); L = np.linalg.norm(b - a); r = bone["radius"]
    loft = Loft([a - u * .3, a + u * L * .5, b + u * .3], [(r, r, r * .95, r, 2.4), (r * .9, r * .9, r * .9, r * .9, 2.8), (r * .95, r * .95, r * .95, r * .95, 2.2)], 10, (1, 0, 0), (0, 1, 0))
    def stone(p):
        w = loft.coords(p); s = w.s; d = w.d
        for k in np.linspace(.5, L, 4): d = np.minimum(d, inter(np.abs(s - k) - .28, w.d - .22))
        for i, (s0, s1, R, cover) in enumerate(((-.4, 1.7, r + 1.0, 112), (1.3, 3.5, r + 1.35, 120))):
            top = np.abs(np.arctan2(np.cos(w.theta), np.sin(w.theta))); rr = R + .2 * (s - s0); joint, cell = fold(np.arctan2(np.cos(w.theta), np.sin(w.theta)) * R + i, 1.9); lift = .14 * (chance(cell, seed + i) - .5)
            shell = inter(np.abs(w.r - rr - lift) - .22, s0 - s, s - s1 - .4 * (chance(cell, seed + 2 + i) - .5), (top - np.radians(cover)) * R, np.abs(joint) - .9); web = inter(np.abs(w.r - R + .5) - .55, s0 + .1 - s, s - s0 - .7, (top - np.radians(cover - 8)) * R); d = union(d, bitten(p, shell, seed + 4 + i, 1.5, .5, .42), web)
        return dress(p, d, w.theta * r, s, seed, .8, 1.5, amount=.7)
    ropes = [(loft.path([(.1, ang, .12), (L * .4, ang + 14, .3), (L * .8, ang + 24, .3), (L + .5, ang + 34, .1)]), .3, 4) for ang in (-150, -112, -68, -30, 205, 10)]
    def root(p): return np.minimum.reduce([rope(p, path, rr, n, 1.0) for path, rr, n in ropes]) + .02 * noise(p, .3, seed)
    lo, hi = np.minimum(a, b) - r - 2.6, np.maximum(a, b) + r + 2.6
    return Piece(name, name, lo.tolist(), hi.tolist(), stone, None, root, seed=seed, moss=.75, voxel=.11)

ARC = np.array([(-12.9, 65.2, -3.6), (-13.75, 61.2, -4.0), (-11.6, 56.6, -4.3), (-6.4, 53.0, -4.2), (0, 51.9, -4.1), (6.4, 53.0, -4.2), (11.6, 56.6, -4.3), (13.75, 61.2, -4.0), (12.9, 65.2, -3.6)], float)
def crescent():
    """Section rows: +u back, -u front (thickness), +v inner edge, -v outer edge."""
    rows = [(.42, .42, .5, .5, 2.4), (.85, .85, 1.15, 1.2, 3), (1.25, 1.25, 1.85, 1.95, 4), (1.6, 1.6, 2.6, 2.6, 4.5), (1.9, 1.9, 3.2, 3.0, 4.5)]; loft = Loft(ARC, rows + rows[-2::-1], 44, (0, 0, -1), (0, 1, 0))
    centre = np.array([0, 66.5, 0]); T = loft.T; V = centre - loft.P; V[:, 2] = 0; V -= np.einsum("ij,ij->i", V, T)[:, None] * T; V /= np.linalg.norm(V, axis=1)[:, None]; U = np.cross(V, T); U *= -np.sign(U[:, 2:3]); loft.N, loft.B = U, V; loft.args = [np.ascontiguousarray(x, np.float64) for x in (loft.P, loft.T, loft.N, loft.B, loft.S, loft.R)]; return loft
YOKE = crescent()
CROWN = np.array([0, 56.2, -5.6]); CROWN_DIR = np.array([0, .8, -.6])

def broken_tip(p): return sphere(p, [-12.7, 66.0, -3.1], 1.25) + .28 * noise(p, .6, 77)      # the right horn has lost its point
def build_yoke(seed=231):
    half = YOKE.length / 2
    def frame(p):
        w = YOKE.coords(p); m = w.node.astype(int).clip(0, len(YOKE.S) - 2); h = w.node - m; mix = lambda a: (a[m] * (1 - h)[:, None] + a[m + 1] * h[:, None]).astype(F); q = p - mix(YOKE.P); return w, w.s - half, np.einsum("ij,ij->i", q, mix(YOKE.N)), np.einsum("ij,ij->i", q, mix(YOKE.B)), mix(YOKE.R)
    def stone(p):
        w, s, u, v, R = frame(p); d = w.d; a = np.abs(s); inner = v - R[:, 2]; outer = -v - R[:, 3]; face = np.abs(u) - R[:, 0]
        # faces sink between a stone rim on either edge; timbers lie in the recess
        recess = inter(inner + .55, outer + .6, -(face + .42), a - 15.2); d = carve(d, recess, .06)
        for e, t in ((inner, .0), (outer, .0)): d = np.minimum(d, inter(np.hypot(e + .12, face - .02) - .24, a - 17.4))
        # inner edge: treads cut into the horns, from the saddle to the tips; outer edge: broken cogs
        k = np.floor(a / .74); step = a - k * .74; tread = inter(inner - .28, np.abs(step - .28) - .3, face + .1, 2.6 - a, a - 17.2, -inner - .7); d = np.minimum(d, bitten(p, tread, seed + 1, 2.0, .7, .5))
        c, cell = fold(s, 2.1); cog = inter(np.abs(c) - .55, outer - .75 * (1 - .4 * smoothstep(8, 17, a)), face + .22, a - 16.8, 4.4 - a, -outer - .7); gone = chance(cell, seed) < .22; d = np.minimum(d, np.where(gone, 9., cog).astype(F))
        # saddle: a level floor behind the head with a rail, and the shrine that carries the crown stay
        y = p[:, 1]; floor = inter(np.abs(p[:, 0]) - 3.6, np.abs(p[:, 2] + 4.1) - 2.3, np.abs(y - 54.75) - .4); d = smin(d, floor, .2); rail = np.stack([p[:, 0], y, np.abs(p[:, 2] + 4.1) - 2.1], 1).astype(F); d = np.minimum(d, inter(balustrade(rail, 55.15, 0, seed, .35), np.abs(p[:, 0]) - 3.5, .4 - np.abs(p[:, 0]) + 9 * (p[:, 2] > -4)))
        corbel, _ = fold(p[:, 0], 1.2); d = np.minimum(d, inter(np.abs(corbel) - .22, np.abs(p[:, 0]) - 3.3, np.abs(p[:, 2] + 4.1) - 2.2 + .9 * (54.4 - y), y - 54.5, 52.6 - y))
        n = CROWN_DIR; d = smin(d, inter(cylinder(p, CROWN - n * 2.4, CROWN - n * .12, 1.35, 1.0, .15)), .3)
        # tower that roots the headstock in the back: an arched pier with buttresses
        tower = inter(np.abs(p[:, 0]) - 2.7 - .35 * np.clip(50.4 - y, 0, 2), np.abs(p[:, 2] + 3.4) - 1.9 - .25 * np.clip(50.4 - y, 0, 2), np.abs(y - 50.0) - 2.4); d = smin(d, tower, .3)
        m = mirror_x(p); brace = Loft([(2.6, 48.2, -3.4), (4.6, 49.6, -3.7), (7.4, 52.2, -4.0)], [(.75, .75, .8, .8, 3), (.65, .65, .75, .75, 3), (.6, .6, .7, .7, 3)], 8, (0, 0, 1), (0, 1, 0)); d = smin(d, brace(m), .3)
        t = np.stack([p[:, 0], y, np.abs(p[:, 2] + 3.4) - 1.9], 1).astype(F)
        for x0 in (-1.35, 1.35): d = np.minimum(d, hood(t, x0, 49.7, 1.2, 2.3)); d = carve(d, arch(t, x0, 49.7, 1.2, 2.3, .9), .05)
        # wear: the right tip has lost its point
        d = carve(d, broken_tip(p), .05); radial = np.where(a < 1.0, p[:, 0], s)
        d = weather(p, d, seed) + ashlar(v * .9 + 3, s, 1.5, 1.7, seed, missing=.02) * smoothstep(-.3, .1, noise(p, 5.0, seed + 5) + .35) * (np.abs(p[:, 0]) > 3.4); del radial
        return carve(d, cylinder(p, CROWN - n * 2.6, CROWN + n, .34), .06)
    def wood(p):
        w, s, u, v, R = frame(p); a = np.abs(s); inner = v - R[:, 2]; outer = -v - R[:, 3]; face = np.abs(u) - R[:, 0]; span = R[:, 2] + R[:, 3] - 1.15; pos = (v + R[:, 3] - .6) / np.maximum(span, .2) * 4; lane = np.floor(np.clip(pos, 0, 3.99)); edge = np.abs(pos - np.round(pos)) * span / 4
        proud = .1 * (chance(lane, seed + 9) - .3); ends = 14.9 - 1.5 * chance(lane + 7 * (s > 0), seed + 8); beam = inter(face + .16 - proud, inner + .55, outer + .6, a - ends, -(face + .9)); beam = np.maximum(beam, .07 - edge)
        grain = .045 * fbm(np.stack([s * .12, v * 3.2, u], 1).astype(F), 1.0, 3, seed=seed) + .05 * smoothstep(.55, .75, noise(np.stack([s * .22, v * 2.6, u], 1).astype(F), 1.0, seed + 3)); return beam + grain
    def bronze(p):
        w, s, u, v, R = frame(p); a = np.abs(s); d = np.full(len(p), 9., F); face = np.abs(u) - R[:, 0]; hull = np.maximum(face, np.maximum(v - R[:, 2], -v - R[:, 3]))
        for k in (4.7, 7.7, 10.5, 13.1, 15.4): band = inter(np.abs(a - k) - .36, np.abs(hull - .03) - .17); lips = np.maximum(np.minimum(np.abs(a - k + .32), np.abs(a - k - .32)) - .08, np.abs(hull - .06) - .24); d = union(d, band, lips); vv, _ = fold(v, .8); d = np.minimum(d, inter(np.sqrt((a - k) ** 2 + vv ** 2 + (face - .2) ** 2) - .17, hull - .5))
        tip = inter(16.6 - a, np.abs(w.d - .04) - .13); d = union(d, tip, inter(np.hypot(a - 16.6, w.d - .1) - .17))
        for k in (6.2, 9.1, 11.8, 14.3):       # rings the ribbons are tied to, under the outer edge
            for sgn in (-1, 1): c = YOKE.at(half + sgn * k, -90, .42); i = np.searchsorted(YOKE.S, half + sgn * k); d = add(d, p, c - 1, c + 1, lambda z: union(torus(z, c - YOKE.B[i] * .42, YOKE.N[i], .5, .11), torus(z, c + YOKE.B[i] * .1, YOKE.T[i], .2, .13)), 0, .4)
        n = CROWN_DIR; d = union(d, torus(p, CROWN - n * .05, n, .58, .2), torus(p, CROWN - n * .5, n, 1.12, .17))
        for k in (17.1, 17.7, 18.4, 19.2): d = np.minimum(d, inter(np.abs(a - k) - .07, w.d - .24, -w.d - .1))
        return carve(d + .02 * noise(p, .5, seed), broken_tip(p), .04)
    ropes = [(spline([(sx * 2.6, 47.6, -5.0), (sx * 3.0, 49.8, -5.5), (sx * 3.6, 52.0, -6.0), (sx * 5.2, 54.2, -5.6), (sx * 6.4, 55.6, -4.4), (sx * 7.4, 55.2, -2.6)], 20), .42, 5) for sx in (-1, 1)]
    ropes += [(YOKE.path([(half + sgn * 8.6, 200, .2), (half + sgn * 9.6, 90, .25), (half + sgn * 10.4, 10, .25), (half + sgn * 11.2, -80, .3), (half + sgn * 12.4, -170, .25)]), .26, 4) for sgn in (-1, 1)]
    def root(p): return np.minimum(np.minimum.reduce([rope(p, path, r, n, .9) for path, r, n in ropes]) + .02 * noise(p, .3, seed), socket(p, CROWN - CROWN_DIR * .1, CROWN_DIR, seed))
    return Piece("yoke", "yoke", [-15.8, 46.8, -8.4], [15.8, 67.2, -.8], stone, bronze, root, wood, seed=seed, moss=.55, trails=[(spline([(s * 1.9, 49.6, -5.4), (s * 1.9, 51.6, -5.8), (s * 1.8, 53.6, -6.4), (s * 1.6, 55.0, -5.8)], 12), 1.1) for s in (1, -1)], fresh=lambda p: np.linalg.norm(np.cross(p - CROWN.astype(F), CROWN_DIR.astype(F)), axis=1) < .62)

def build_stay(seed=260):
    """The bronze spike the player draws: a ring to haul on, a cross-handle, a notched shaft half out already, its foot
    lashed down with roots that tear away with it. Socket at the origin, shaft along +Y, the point down in the stone."""
    def bronze(p):
        y = p[:, 1]; theta = np.arctan2(p[:, 2], p[:, 0]); r = np.hypot(p[:, 0], p[:, 2]); d = capsule(p, [0, -1.6, 0], [0, 3.2, 0], .12, .2); d = smin(d, cylinder(p, [0, .1, 0], [0, .36, 0], .62, .5, .06), .06)
        k = y - np.round((y - .15) / .46) * .46 - .15; d = np.minimum(d, inter(r - .27 - .35 * np.maximum(k, 0), np.abs(k) - .13, np.abs(y - 1.35) - .78)); d = smin(d, inter(r - .19 - .06 * np.cos(theta * 4 + y * 6), np.abs(y - 2.55) - .34), .04)
        bar = capsule(p, [-.78, 3.06, 0], [.78, 3.06, 0], .12, .12); d = smin(d, bar, .08); d = union(d, *[sphere(p, [s * .82, 3.06, 0], .19) for s in (-1, 1)], torus(p, [0, 2.2, 0], [0, 1, 0], .2, .08), torus(p, [0, 2.9, 0], [0, 1, 0], .2, .08), torus(p, [0, 3.3, 0], [0, 1, 0], .19, .08))
        return union(d, torus(p, [0, 3.98, 0], [0, 0, 1], .6, .135), sphere(p, [0, 3.4, 0], .25)) + .008 * noise(p, .2, seed)
    lash = [(spline([(.3 * np.cos(t), .95 + .25 * np.sin(k * 7), .3 * np.sin(t)), (.42 * np.cos(t + .7), .5, .42 * np.sin(t + .7)), (.74 * np.cos(t + 1.2), .2, .74 * np.sin(t + 1.2)), ((1.15 + .2 * np.sin(k * 5)) * np.cos(t + 1.5), -.02, (1.15 + .2 * np.sin(k * 5)) * np.sin(t + 1.5))], 16), np.linspace(.07, .13, 16), 3) for k, t in enumerate(np.linspace(0, 2 * np.pi, 8)[:-1])]
    turn = np.linspace(0, 2 * np.pi * 2.6, 60); lash.append((np.stack([.3 * np.cos(turn), .55 + .035 * turn, .3 * np.sin(turn)], 1), .085, 3))
    def root(p): return np.minimum.reduce([rope(p, path, r, n, 4.0) for path, r, n in lash]) + .012 * noise(p, .2, seed)
    return Piece("stay", "root", [-1.6, -1.9, -1.6], [1.6, 4.85, 1.6], None, bronze, root, seed=seed, moss=.15, voxel=.04, collision_voxel=.12, origin=[0, 0, 0])

def pieces(): return [build_head(), build_lid(1, 251), build_lid(-1, 252), build_neck("neck1", 221), build_neck("neck2", 222), build_yoke(), build_stay()]

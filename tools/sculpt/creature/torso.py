"""Pelvis, spine and chest. The pelvis is a bridge between two piers; the chest is a vault whose piers run on downward as
tapering ribs and close like fingers round the bell. Upper cages are wider than lower ones, so a bent spine nests."""
from stonework import *
from piece import Piece, head
from legs import openings, sinew

HIP = head("thighL")
GIRDLE = Loft([(0, 25.4, -1.0), (0, 28.0, -1.1), (0, 30.0, -1.3), (0, 32.4, -1.6)], [(6.0, 6.0, 3.6, 4.2, 3.4), (6.6, 6.6, 4.1, 4.8, 3.4), (7.0, 7.0, 4.7, 5.5, 3.2), (6.9, 6.9, 4.8, 5.8, 3.0)], 14)
CAGE1 = Loft([(0, 31.0, -1.2), (0, 34.0, -.9), (0, 38.5, -.7)], [(4.2, 4.2, 4.0, 4.6, 2.3), (4.7, 4.7, 4.6, 5.0, 2.3), (5.0, 5.0, 5.0, 5.4, 2.4)], 12)
CAGE2 = Loft([(0, 36.0, -.8), (0, 39.0, -.6), (0, 44.0, -.6)], [(5.3, 5.3, 5.4, 5.7, 2.3), (5.7, 5.7, 5.8, 6.1, 2.4), (5.9, 5.9, 5.8, 6.4, 2.4)], 12)
CHEST = Loft([(0, 31.6, .4), (0, 34.0, .1), (0, 37.5, -.2), (0, 41.0, -.4), (0, 45.0, -.6), (0, 51.0, -.8)],
             [(3.6, 3.6, 4.2, 4.6, 2.2), (5.7, 5.7, 5.9, 5.9, 2.3), (7.0, 7.0, 6.8, 6.6, 2.4), (7.6, 7.6, 7.0, 6.8, 2.5), (7.9, 7.9, 7.0, 7.1, 2.7), (8.0, 8.0, 6.8, 7.2, 2.9)], 24)

def column_axis(y): return np.interp(y, [30, 34, 38, 43, 50], [-5.2, -5.5, -5.9, -6.0, -5.2])
def from_back(w): return np.abs((w.theta + F(1.5 * np.pi)) % F(2 * np.pi) - F(np.pi))
def vertebrae(p, y0, y1, count, seed, width=1.9):
    """A run of vertebral drums with stepped spinous blocks (a rough stair) and wing stones."""
    ys = np.linspace(y0, y1, count + 1); x = np.abs(p[:, 0]); m = np.stack([x, p[:, 1], p[:, 2]], 1); d = np.maximum(np.hypot(p[:, 0], (p[:, 2] - column_axis(p[:, 1]) - .3)) - 1.25, np.maximum(y0 - 1.3 - p[:, 1], p[:, 1] - y1 - 1.1)).astype(F)
    for i in range(count):
        mid = (ys[i] + ys[i + 1]) / 2; h = (ys[i + 1] - ys[i]) / 2; z = float(column_axis(mid)); r = np.random.default_rng(seed * 31 + i).random(8)
        drum = box(p, [0, mid, z + .25], [width * (.95 + .1 * r[0]), h * .86, 1.35], .3, euler(-.05 + .1 * r[1], .08 * (r[2] - .5), .07 * (r[3] - .5)))
        spin = box(p, [.22 * (r[4] - .5), mid + h * .18, z - 1.75], [1.15 + .25 * r[5], h * .62, .95], .1, euler(.24, .1 * (r[6] - .5), .05)); step = box(p, [(.75 if i % 2 else -.75), mid - h * .35, z - 1.75], [.75, h * .3, .8], .08)
        wing = box(m, [width + .55, mid + .1, z - .1], [.95, h * .42, .62], .15, euler(0, -.25, .28)); d = union(d, smin(smin(drum, spin, .12), wing, .2), step)
    return d
def ribs(w, p, items, seed):
    """Moulded rib bands on a cage. items = [(y at spine, drop toward the front, half height, half depth, last angle from the back)]."""
    turn_angle = from_back(w); side = np.where(np.cos(w.theta) > 0, 1, -1); d = np.full(len(p), 9., F)
    for i, (y0, drop, hh, hd, last) in enumerate(items):
        turn = turn_angle / np.pi; y = y0 + .55 * np.sin(np.clip(turn * 3.2, 0, 1) * np.pi) - drop * smoothstep(.12, .78, turn); v = p[:, 1] - y.astype(F)
        end = (turn_angle - F(np.radians(last)) - .1 * side * ((i % 3) - 1)) * w.R; taper = 1 - .6 * smoothstep(-7, 0, end); a = np.abs(v) - hh * taper; b = np.abs(w.d + .1) - hd * taper
        bar = np.maximum(np.hypot(np.maximum(a + .16, 0), np.maximum(b + .16, 0)) + np.minimum(np.maximum(a, b) + .16, 0) - .16, end + .4 * noise(p, .9, seed + i))
        rolls = np.maximum(np.minimum(np.hypot(v - hh * .55 * taper, w.d - hd * taper + .02), np.hypot(v + hh * .55 * taper, w.d - hd * taper + .02)) - .15, end + .5); d = union(d, bar.astype(F), rolls.astype(F))
    return d
def under_plates(p): return (1 - smoothstep(1.5, 2.1, np.abs(p[:, 0]) + .3 * noise(p, .9, 9))) * (p[:, 2] < -6.6)
def rib_joints(w, p, d): s = w.theta * w.R; return d + .075 * (1 - smoothstep(.04, .13, np.abs(s - np.round(s / 1.05) * 1.05)))

def build_pelvis(seed=21):
    crest = Loft([(3.0, 31.0, -5.4), (5.9, 33.0, -4.9), (7.6, 34.5, -2.2), (7.6, 33.6, .8), (6.9, 32.0, 2.8)], [(.5, .5, .6, 1.6, 3.5), (.5, .5, .8, 2.6, 3.5), (.45, .45, .7, 3.6, 3.5), (.42, .42, .6, 2.8, 3.5), (.35, .35, .4, 1.2, 3)], 14, (0, 0, 1), (0, 1, 0))
    def stone(p):
        w = GIRDLE.coords(p); q = wall(p, w); y = p[:, 1]; m = mirror_x(p); hip = np.linalg.norm(m - HIP.astype(F), axis=1); d = inter(w.d, y - 31.7)
        # the span between the legs is one great pointed arch; over each hip a round one
        soffit = inter(lancet2(p[:, 0], y - 20, 4.6, 6.2, 4.4), y - 40); d = smax(d, -soffit.astype(F), .12); d = np.maximum(d, 25.2 - y + .35 * np.abs(p[:, 0]))
        d = smin(d, inter(w.d - .5, np.abs(y - 31.3) - .42), .08); d = carve(d, inter(w.d + 1.25, 30.55 - y), .12); d = smin(d, vertebrae(p, 28.8, 32.0, 3, seed, 2.3), .2)
        d = add(d, m, [2, 29, -7], [9.5, 36, 3.8], lambda s: bitten(s, crest(s), seed + 2, 2.4, .8, .56), .35); d = carve(d, inter(hip - 3.95, 2.0 - m[:, 0] * 1.0), .06)
        # cloister walk cut round the girdle at human height
        x, cell = fold(q[:, 0], 1.55); f = np.stack([x, y, w.d], 1).astype(F); gone = chance(cell, seed) < .1; walk = arch(f, 0, 28.95, 1.06, 1.8, 1.25, .6); d = np.where(gone, d, carve(d, walk, .04)).astype(F)
        d = dress(p, d, w.theta * 6.2, y, seed, .8, 1.6, flat=(w.d < -1.35) & (y < 30.9)); t = union(course_moulding(q, 30.98, .32, .36), ledge(q, 28.75, .85, .36, seed + 8, .12, 1.15), carve(hood(f, 0, 28.95, 1.06, 1.8, .1, .17, .6), walk, .02), inter(balustrade(q, 31.72, .05, seed, .42), y - 33))
        arch_face = inter(np.abs(soffit - .26) - .26, w.d - .22, -w.d - .5, y - 30.4, 26.9 - y); rim = inter(np.hypot(hip - 4.15, np.minimum(w.d - .1, 0)) - .32, 26.6 - y, y - 32, w.d - .5); t = np.minimum(t, np.where(hip < 4.0, 9., np.minimum(arch_face, rim)))
        for z in (3.75, -5.0): t = union(t, box(p, [0, 29.0, z], [.55, 1.15, .5], .12, euler(-.12 if z > 0 else .12)))      # keystones
        return np.maximum(np.minimum(d, trim(p, t.astype(F), seed)), 3.72 - hip)
    def bronze(p):
        w = GIRDLE.coords(p); d = np.full(len(p), 9., F)
        for angle in (60, 120, -58, -122): f = wall(p, w, angle); d = union(d, inter(np.abs(f[:, 0]) - .26, np.abs(w.d - .5) - .15, np.abs(p[:, 1] - 30.9) - 1.0), torus(f, [0, 29.7, .72], [1, 0, 0], .42, .11))
        return d + .02 * noise(p, .5, seed)
    ropes = []; rng = np.random.default_rng(5)
    for z0, sign in ((3.2, 1), (-4.9, -1)):
        for x in (-3.3, -2.7, -1.9, -1.1, .5, 1.5, 2.3, 3.1):
            length = 1.2 + 1.35 * abs(x) * (.6 + .7 * rng.random()); top = 29.4 - .33 * abs(x); z = z0 - sign * .5 * rng.random()
            ropes.append((spline([(x, top, z - sign * .3), (x * 1.02, top - .3 * length, z + sign * .2), (x * .98 + .25 * rng.standard_normal(), top - .7 * length, z - sign * .1), (x * .95 + .4 * rng.standard_normal(), top - length, z - sign * .3)], 14), np.linspace(.27, .07, 14), 3))
    for s in (-1, 1): ropes += [(spline([(s * 2.6, 28.2, -5.7), (s * 2.3, 30.6, -6.1), (s * 2.2, 33.2, -6.2)], 10), .5, 5), (spline([(s * 3.4, 26.6, 3.2), (s * 4.8, 29.8, 3.9), (s * 5.2, 32.4, 2.9), (s * 4.6, 33.4, 1.6)], 14), .32, 4)]
    return Piece("pelvis", "pelvis", [-11.0, 20.6, -9.6], [11.0, 36.2, 5.6], stone, bronze, lambda p: sinew(p, ropes, seed), seed=seed, moss=.6, trails=[(spline([(s * 5.4, 26.6, -5.0), (s * 4.6, 29.0, -5.8), (s * 3.4, 31.4, -6.6), (s * 2.8, 33.0, -6.6)], 12), 1.2) for s in (1, -1)] + [(spline([(s * 5.6, 28.2, 3.4), (s * 4.8, 30.4, 3.9), (s * 4.4, 32.4, 3.6)], 10), 1.1) for s in (1, -1)])

def erector(y0, y1, seed):
    """Root-sinew running beside the spine, one length per bone, overlapping its neighbours."""
    out = []
    for s in (-1, 1):
        for k, (x, r, dz) in enumerate(((2.35, .52, -.35), (3.25, .36, .1))): out.append((spline([(s * (x + .22 * np.sin(y * 1.3 + k)), y, column_axis(y) + dz - .5 * (abs(y - (y0 + y1) / 2) < (y1 - y0) / 4)) for y in np.linspace(y0 - .9, y1 + .9, 6)], 16), r, 5 - k))
    return out
def build_spine(bone, cage, y0, y1, drums, items, seed):
    def stone(p):
        w = cage.coords(p); d = dress(p, vertebrae(p, y0, y1, drums, seed), w.theta * 5.5, p[:, 1], seed, 1.25, 1.35, amount=.7, missing=0); d = torn(p, d, fresh(p), seed) if bone == "spine2" else d
        r = ribs(w, p, items, seed); return smin(d, weather(p, rib_joints(w, p, r), seed, .5), .25)
    def fresh(p): return under_plates(p)
    trails = [(np.array([(s * 2.9, y, column_axis(y) - .6) for y in np.linspace(y0 - .5, y1 + .8, 8)]), 1.1) for s in (1, -1)]
    ropes = erector(y0, y1, seed); base = cage.P[0, 1]
    for s in (-1, 1):
        for i, item in enumerate(items[:2]): ropes.append((cage.path([(item[0] - base - .2, -90 + s * 28, .4), (item[0] - base - 1.1, -90 + s * 55, .5), (item[0] - base - item[1] * .8 - .6, -90 + s * 84, .5)]), .24, 3))
    return Piece(bone, bone, [-7.4, y0 - 3.4, -9.6], [7.4, y1 + 2.4, 6.6], stone, None, lambda p: sinew(p, ropes, seed), seed=seed, moss=.55, trails=trails, fresh=fresh if bone == "spine2" else None)

PIERS = (56, 15, -26, -63)                      # ribs at these angles, mirrored; bays open between them
BAYS = ((35.5, 2.7), (-5.5, 3.1), (-44.5, 2.9))
STAY = np.array([5.2, 45.5, -7.2]); STAY_DIR = np.array([.15, .45, -.9]) / np.linalg.norm([.15, .45, -.9])
HALFWAY = np.array([7.1, 39.4, -5.1])      # a small balcony on the left flank, below the one at the shoulder stay
def build_chest(seed=41):
    rib_lines = []
    for k, angle in enumerate(PIERS):
        low = (33.0, 32.6, 33.4, 35.6)[k] - 31.6; rib_lines.append(np.array([CHEST.at(y, angle + lean, out) for y, lean, out in ((low, 9 if k == 0 else 0, -.7), (low + 1.6, 6 if k == 0 else 0, -.35), (6.0, 1.5 if k == 0 else 0, .0), (9.4, 0, .1), (12.0, 0, .05), (14.6, 0, 0))]))
    rib_lofts = [Loft(line, [(.16, .16, .2, .2, 2.5), (.34, .34, .42, .42, 3), (.52, .52, .68, .68, 3.5), (.6, .6, .8, .8, 3.5), (.66, .66, .85, .85, 3.5), (.8, .8, .9, .9, 3.5)], 22, *(np.array(v) for v in ((-np.sin(np.radians(a)), 0, np.cos(np.radians(a))), (np.cos(np.radians(a)), 0, np.sin(np.radians(a)))))) for line, a in zip(rib_lines, PIERS)]
    def stone(p):
        w = CHEST.coords(p); y = p[:, 1]; q = wall(p, w); m = mirror_x(p); wm = CHEST.coords(m); front = wall(p, w, 90); fx = np.abs(front[:, 0])
        # stepped roof: terraces with ragged edges climb to the neck and the yoke
        edge = w.d + .4 * ruin(p, 3.0, seed + 3) * smoothstep(45.5, 46.5, y); d = inter(w.d, y - 46.0)
        for inset, top in ((1.35, 47.3), (2.75, 48.6), (4.1, 49.8)): d = np.minimum(d, inter(edge + inset, y - top - .12 * noise(p, 2.6, seed)))
        vault = inter(np.hypot(np.abs(p[:, 0]) + 3.0, (y - 42.4) * .98) - 8.6, w.d + 1.2, y - 48.2); d = carve(d, np.minimum(inter(w.d + 1.2, y - 43.2), vault), .1); d = np.maximum(d, 42.2 - y)
        d = carve(d, arch(front, 0, 20, 8.6, 26.0, 3.4, .8), .06)
        for angle, width in BAYS: d = carve(d, arch(wall(m, wm, angle), 0, 20, width + .8, 25.5, 3, .9), .05)
        d = smin(d, vertebrae(p, 43.0, 49.2, 5, seed, 2.0), .2); d = smin(d, cylinder(p, [0, 48.6, .8], [0, 50.1, 3.4], 2.9, 2.75, .2), .2); d = carve(d, sphere(p, [0, 49.2, 2.2], 2.35), .08); d = smin(d, box(p, [0, 49.8, -2.9], [3.9, 1.1, 2.7], .2), .2)
        d = smin(d, capsule(m, [5.0, 45.8, -1.4], [7.8, 45.9, -.9], 2.5, 2.2), .5); d = carve(d, inter(vault, y - 47), .1)
        for angle in (62, 28, -22, -58): f = wall(m, wm, angle); d = carve(d, arch(np.stack([f[:, 0], f[:, 1], f[:, 2] + 1.35], 1), 0, 46.05, .95, 1.15, .7, .6), .04)
        floors = (np.abs(y - 46.0) < .3) & (w.d < -.3)
        for inset, top in ((1.35, 47.3), (2.75, 48.6), (4.1, 49.8)): floors |= (np.abs(y - top) < .3) & (edge + inset < -.25)
        d = dress(p, d, w.theta * 6.8, y, seed, .85, 1.7, flat=floors)
        d = smin(d, cylinder(p, STAY - STAY_DIR * 1.8, STAY - STAY_DIR * .15, 1.25, 1.05, .15), .2)
        # ribs: moulded shafts from the cornice down, then in, under the bell
        t = np.full(len(p), 9., F)
        def shaft(s_, k, loft):
            c = loft.coords(s_); r = c.d; keel = np.hypot(np.abs(c.theta - 1.57) * c.R, c.d) - .14 * (.3 + c.s / loft.length); joints = .07 * (1 - smoothstep(.04, .12, np.abs(c.s - np.round(c.s / .95) * .95)))
            for h in (loft.length - .6, loft.length - 4.2, loft.length - 7.6): r = union(r, inter(np.abs(c.s - h) - .2, c.d - .16), np.hypot(c.s - h - .26, c.d - .12) - .12)
            return weather(s_, np.minimum(r, keel) + joints, seed + k, .5).astype(F)
        for k, loft in enumerate(rib_lofts): t = add(t, m, loft.P.min(0) - 1.1, loft.P.max(0) + 1.1, lambda s_: shaft(s_, k, loft), 0, .5)
        # arch heads between ribs, with a bar of tracery in each flank bay
        t = np.minimum(t, inter(hood(front, 0, 40, 8.6, 6.0, .32, .7, .8), -w.d - 1.0)); t = np.minimum(t, inter(hood(front, 0, 40, 7.4, 5.4, -.45, .3, .8), -w.d - 1.0))
        for angle, width in BAYS:
            f = wall(m, wm, angle); t = np.minimum(t, inter(hood(f, 0, 38, width + .1, 7.2, .1, .34, .9), -w.d - .9)); eye = np.hypot(f[:, 0], y - 43.55); t = np.minimum(t, inter(np.abs(eye - .55) - .13, np.abs(w.d + .4) - .22))
            for sx in (-1, 1): R = width * .5; t = np.minimum(t, inter(np.abs(lancet2(f[:, 0] - sx * width * .25, y - 41.8, width * .5 - .1, .75, R * .55) - .09) - .1, np.abs(w.d + .4) - .2, 41.8 - y, y - 43.6))
            t = np.minimum(t, inter(np.hypot(f[:, 0], w.d + .4) - .16, 41.6 - y, y - 43.2))
        # gallery: a cloister walk round the inside of the ribs, broken off at the front
        floor = inter(np.abs(w.d + 1.75) - 1.15, np.abs(y - 41.45) - .2, 5.0 + .5 * noise(p, 1.1, seed + 6) - fx); x, _ = fold(q[:, 0], 1.6); under = inter(np.abs(x) - .18, y - 41.3, 40.0 + 1.15 * np.clip((-.8 - w.d) / 1.9, 0, 1) - y, -w.d - 2.7, w.d + .6, 5.2 - fx)
        d = np.minimum(d, trim(p, union(floor, under.astype(F), inter(balustrade(q, 41.65, -2.7, seed, .5), 5.2 - fx)), seed)); t = np.minimum(t, inter(ledge(q, 41.6, .55, .3, seed + 8, .3, 0), 4.6 - fx, -w.d - .9))
        stand, rail = balcony(p, STAY + np.array([-.1, -1.55, -.35]), 2.15, seed + 9); t = union(t, inter(stand, w.d - 9), inter(rail, -w.d + .3, w.d - 3))
        # halfway house: whoever steps off the arm under the shoulder stay is nearly spent
        stand, rail = balcony(p, HALFWAY, 1.55, seed + 10, .6, 2.6); t = union(t, stand, inter(rail, -w.d + .5, w.d - 3))
        # cornice, corbel table, terrace parapets
        c, _ = fold(q[:, 0], .95); t = np.minimum(t, inter(union(course_moulding(q, 45.75, .5, .6), inter(np.abs(c) - .2, w.d - .5, np.abs(y - 45.05) - .32)), -w.d - .3)); t = np.minimum(t, inter(balustrade(q, 46.0, -.2, seed + 1, .45), y - 47.4)); in2 = np.stack([q[:, 0], y, w.d + 1.35], 1).astype(F); t = np.minimum(t, inter(balustrade(in2, 47.3, -.35, seed + 2, .6), y - 48.6))
        d = np.minimum(d, trim(p, t.astype(F), seed)); return torn(p, carve(d, cylinder(p, STAY - STAY_DIR * 2.4, STAY + STAY_DIR, .34), .05), fresh(p), seed)
    def fresh(p): return np.maximum(under_plates(p) * smoothstep(43.3, 44.0, p[:, 1]), np.linalg.norm(np.cross(p - STAY.astype(F), STAY_DIR.astype(F)), axis=1) < .62)
    m1 = np.array([-1, 1, 1]); outer = [line[2:] + (line[2:] - np.array([0, 0, -.5])) * np.array([.05, 0, .05]) for line in rib_lines[:3]]
    trails = [(spline(o * s, 14), .85) for o in outer for s in (1, m1)] + [(spline([(s * 3.0, 42.6, -7.0), (s * 3.0, 45.0, -7.2), (s * 3.2, 47.4, -6.6), (s * 2.6, 49.4, -5.6)], 12), 1.15) for s in (1, -1)] + [(spline([(7.5, 39.8, -4.2), (7.0, 41.6, -5.3), (6.3, 43.4, -6.2)], 10), 1.2)]
    def bronze(p):
        d = union(torus(p, STAY - STAY_DIR * .1, STAY_DIR, .56, .2), torus(p, STAY - STAY_DIR * .45, STAY_DIR, .95, .16), cylinder(p, [-6.6, 45.5, 1.2], [6.6, 45.5, 1.2], .3))
        for x in (-4.6, -2.3, 2.3, 4.6): d = union(d, box(p, [x, 46.05, 1.2], [.2, .72, .78], .06))
        return d + .02 * noise(p, .5, seed)
    def wood(p):
        m = mirror_x(p); d = union(box(p, [0, 46.05, 1.2], [6.5, .58, .64], .08), capsule(m, [4.4, 46.0, 1.2], [6.6, 44.4, 1.2], .3), box(p, [0, 47.0, 1.2], [3.2, .4, .5], .08)); return d + .05 * fbm(p, (6, .25, .25), 3, seed=seed) + cracks(p * np.array([.12, 1, 1], F), .8, .07, .07, seed)
    ropes = erector(43.4, 47.6, seed)
    for s in (-1, 1): ropes += [(CHEST.path([(14.4, 90 + s * 34, .7), (11.6, 90 + s * 32, .8), (8.2, 90 + s * 31, .6), (5.0, 90 + s * 27, .2), (3.0, 90 + s * 26, -.2)]), np.linspace(.36, .16, 30), 4), (CHEST.path([(14.2, -90 + s * 32, .3), (11.0, -90 + s * 25, .5), (8.0, -90 + s * 23, .45), (5.6, -90 + s * 18, .3)]), .46, 5), (spline([(s * 6.0, 47.4, 2.6), (s * 4.6, 48.9, 3.2), (s * 2.8, 50.1, 3.6), (s * 1.7, 50.7, 4.4)], 14), .36, 4)]
    return Piece("chest", "chest", [-10.6, 32.0, -9.8], [10.6, 52.4, 8.6], stone, bronze, lambda p: np.minimum(sinew(p, ropes, seed), socket(p, STAY - STAY_DIR * .1, STAY_DIR, seed)), wood, seed=seed, moss=.8, trails=trails, fresh=fresh)

def build_bell(seed=61):
    profile = np.array([(45.3, .0), (45.2, .9), (44.8, 1.55), (44.2, 1.86), (43.2, 1.98), (41.4, 2.1), (39.6, 2.32), (38.2, 2.66), (37.2, 3.08), (36.5, 3.5), (36.05, 3.74), (35.7, 3.66)])
    ys = np.linspace(35.7, 45.3, 200); curve = np.interp(ys, profile[::-1, 0], profile[::-1, 1]); kernel = np.hanning(15); curve = np.convolve(np.pad(curve, 7, "edge"), kernel / kernel.sum(), "valid")
    def bronze(p):
        x, y, z = p[:, 0], p[:, 1], p[:, 2] - 1.2; r = np.hypot(x, z); R = np.interp(y, ys, curve).astype(F); slope = np.interp(y, ys, np.gradient(curve, ys)); d = (r - R) / np.sqrt(1 + np.minimum(slope * slope, 6)); theta = np.arctan2(z, x); bare = d
        for yy, h, t in ((36.35, .16, .1), (36.95, .1, .09), (37.35, .07, .08), (39.0, .09, .08), (39.35, .06, .07), (42.0, .06, .07), (42.3, .1, .09), (43.9, .08, .08), (44.15, .06, .07)): d = np.minimum(d, inter(bare - t, np.abs(y - yy) - h))
        # friezes: moons waxing and waning; an arcade; small kneeling figures
        a, cell = fold(theta, 2 * np.pi / 16); xx = a * R; phase = ((cell + 8) / 16 - .5) * 1.4; moon = np.hypot(xx, y - 43.1) - .36; d = np.minimum(d, inter(np.where(np.abs(phase) > .62, moon, np.maximum(moon, .34 - np.hypot(xx - phase, y - 43.1))), bare - .1))
        a, _ = fold(theta, 2 * np.pi / 24); xx = a * R; d = np.minimum(d, inter(union(np.hypot(xx, y - 38.62) - .13, inter(np.abs(xx) - .1 - .22 * np.clip(38.5 - y, 0, 1), y - 38.52, 37.75 - y)), bare - .11))
        a, _ = fold(theta + .13, 2 * np.pi / 12); d = np.minimum(d, inter(np.abs(lancet2(a * R, y - 39.7, .8, 1.2, .7)) - .055, 39.6 - y, y - 41.7, bare - .08))
        d = np.maximum(np.maximum(d, -(bare + .3 + .22 * np.exp(-((y - 36.4) / .5) ** 2))), 35.72 - y); split = np.abs(x - .25 * np.sin(y * 2.3) - .12 * np.sin(y * 7)) - .16 * np.clip((40.0 - y) / 4.0, 0, 1)
        d = np.maximum(d, -inter(split, -z, y - 40.0)); d = np.maximum(d, -(np.linalg.norm(p - np.array([.35, 35.5, 4.9], F), axis=1) - .62)); crown = np.full(len(p), 9., F)
        for k in range(6): c, s = np.cos(k * np.pi / 3), np.sin(k * np.pi / 3); crown = np.minimum(crown, torus(p, [.55 * c, 45.35, 1.2 + .55 * s], [-s, 0, c], .42, .16))
        return union(d.astype(F), crown, cylinder(p, [0, 45.0, 1.2], [0, 46.0, 1.2], .3)) + .018 * fbm(p, .9, 3, seed=seed)
    return Piece("bell", "bell", [-4.3, 35.4, -3.0], [4.3, 46.2, 5.4], None, bronze, seed=seed, moss=.35, voxel=.085)
def build_tongue(seed=62):
    def bronze(p):
        d = capsule(p, [0, 43.4, 1.2], [0, 36.4, 1.2], .22, .3); d = smin(d, ellipsoid(p, [0, 36.6, 1.2], [.72, .85, .72]), .25); d = smin(d, capsule(p, [0, 36.0, 1.2], [0, 35.0, 1.2], .34, .22), .2)
        return union(d, torus(p, [0, 43.6, 1.2], [0, 0, 1], .36, .14), *[torus(p, [0, y, 1.2], [0, 1, 0], .3, .1) for y in (42.7, 40.5, 38.0, 37.5)]) + .02 * noise(p, .5, seed)
    def wood(p): return cylinder(p, [0, 40.3, 1.2], [0, 38.2, 1.2], .36, .36, .06) + .03 * np.sin(p[:, 1] * 25)
    return Piece("tongue", "tongue", [-1.1, 34.6, .1], [1.1, 44.3, 2.3], None, bronze, None, wood, seed=seed, moss=0, voxel=.07, collision_voxel=.15)

def back_plates():
    """Great keystones laid over the spine like armour; they fall when the second stay is drawn."""
    out = []
    for i, (bone, y0, y1, half, z, tilt) in enumerate((("chest", 46.9, 50.4, 2.7, -8.75, -.30), ("chest", 43.4, 47.0, 2.95, -9.05, -.03), ("spine2", 40.4, 43.7, 2.6, -8.95, .10), ("spine2", 37.4, 40.7, 2.2, -8.7, .16))):
        seed = 320 + i; mid = (y0 + y1) / 2; R = euler(tilt, 0, .02 * (i % 2 * 2 - 1)); c = np.array([0, mid, z])
        def stone(p, c=c, R=R, half=half, h=(y1 - y0) / 2, seed=seed, phase=i):
            q = ((p - c.astype(F)) @ R.astype(F)).astype(F); x = np.abs(q[:, 0]); y = q[:, 1]; bow = q[:, 2] - .115 * x * x + 1.75 * smoothstep(-h * .3, h, y) ** 1.6; outline = inter(x - half * (.8 + .2 * smoothstep(-h, h * .6, y)), y - h - .1 + .12 * x, -h - .15 + .21 * x - y); outline = bitten(p, outline, seed, 1.9, .6, .5)
            d = smax(outline, np.abs(bow) - .3, .1); disc = np.hypot(q[:, 0], y - .1); shade = np.hypot(q[:, 0] - (2.4, 1.05, .62, .34)[phase], y - .1) - (.8, .78, .84, .82)[phase]; q = np.stack([q[:, 0], y, bow], 1).astype(F); moon = np.maximum(ellipsoid(q, [0, .1, -.22], [.84, .84, .36]), -shade); ray, _ = fold(np.arctan2(y - .1, q[:, 0]), 2 * np.pi / 14)
            raised = union(inter(np.abs(outline + .45) - .13, -bow - .46), inter(np.abs(disc - 1.08) - .11, -bow - .44), inter(np.abs(ray * disc) - .07, np.abs(disc - 1.5) - .22, -bow - .42), moon.astype(F)); return weather(p, union(d, inter(raised, bow), box(q, [0, 0, .7], [.6, .5, .6], .15)), seed, .6, 2.6)
        out.append(Piece(f"plate_back{i + 1}", bone, [-half - .7, y0 - .8, z - 3.2], [half + .7, y1 + .8, z + 2.0], stone, seed=seed, moss=.7))
    return out

def pieces():
    return [build_pelvis(), build_spine("spine1", CAGE1, 32.0, 37.4, 4, [(36.6, 1.3, .42, .42, 112), (34.2, .7, .38, .4, 84)], 31),
            build_spine("spine2", CAGE2, 37.6, 42.8, 4, [(42.2, 1.7, .46, .46, 118), (39.4, 1.6, .44, .44, 124)], 32), build_chest(), build_bell(), build_tongue()] + back_plates()

"""Legs: bridge piers that learned to walk. A slim coursed shaft stands inside openwork flying buttresses, so a calf reads
as a calf but the sky shows through it. Built in L space; side == -1 builds the R twin's own damage and extras."""
from stonework import *
from piece import Piece, head

HIP, KNEE, ANKLE, HINGE = head("thighL"), head("shinL"), head("footL"), head("toesL")
SHIN = Loft([(6.4, 4.2, -1.5), (6.4, 6.4, -.9), (6.6, 9.8, .4), (6.8, 13.0, 1.5), KNEE],
            [(2.1, 2.1, 2.1, 2.1, 2), (2.05, 1.95, 2.05, 2.15, 2.8), (2.0, 1.9, 2.0, 2.2, 3.2), (2.5, 2.4, 2.5, 2.9, 2.8), (3.0, 2.9, 2.95, 3.0, 2)], 18)
THIGH = Loft([KNEE, (6.75, 18.6, 1.9), (6.2, 22.6, .8), (5.6, 25.6, 0), HIP],
             [(2.6, 2.6, 2.6, 2.6, 2), (2.75, 2.6, 2.8, 2.5, 3), (3.1, 2.7, 3.15, 3.0, 3.2), (3.35, 3.2, 3.6, 3.5, 2.8), (3.6, 3.6, 3.7, 3.7, 2)], 18)
FOOT = Loft([(6.4, -.4, -1.0), (6.4, 1.6, -1.15), (6.4, 3.0, -1.35), ANKLE],
            [(3.0, 2.95, 3.4, 4.0, 4), (2.85, 2.8, 3.3, 3.75, 4), (2.6, 2.55, 2.9, 3.0, 3), (2.65, 2.65, 2.65, 2.65, 2)], 12)
PLATFORM_Y = 12.7          # the balcony behind the knee; the first stay stands in the wall above it
def suffix(side): return "R" if side < 0 else "L"
def openings(p, w, d, items, depth=.9):
    """Niches and doors: (angle, sill height, width, height). Returns the carved body and the frames to add as trim."""
    frames = np.full(len(p), 9., F)
    for angle, y, width, height in items:
        f = wall(p, w, angle); d = carve(d, arch(f, 0, y, width, height, depth), .04); frames = np.minimum(frames, carve(hood(f, 0, y, width, height), arch(f, 0, y, width, height, depth), .02))
    return d, frames
def sinew(p, ropes, seed, twist=.8): return np.minimum.reduce([rope(p, path, r, n, twist) for path, r, n in ropes]) + .025 * noise(p, .4, seed)

def build_shin(side, seed):
    right = side < 0
    def stone(p):
        w = SHIN.coords(p); q = wall(p, w); y = p[:, 1]; d = smin(w.d, np.linalg.norm(p - KNEE.astype(F), axis=1) - 3.0, .5)
        d = smin(d, inter(w.d - .3, y - 7.4, 5.4 - y), .15); climb = wall(p, w, -152); d = smin(d, bitten(p, stair(climb, .3, 8.45, 4.4, 11.0, 1.15), seed + 4, 2.1, .9, .6), .04)
        # balcony on a corbelled half-cone
        disc = np.hypot(p[:, 0] - 6.75, (p[:, 2] + .15) * .95) - 3.0; cone = inter(disc + np.clip((PLATFORM_Y - .5 - y) * .85, 0, 9), y - PLATFORM_Y + .3, PLATFORM_Y - 3.4 - y); d = smin(d, cone, .15)
        d, frames = openings(p, w, d, ((36, 5.95, 1.05, 2.05), (-92, 6.0, 1.3, 2.6), (92, 8.5, 1.2, 2.7), (-28, 8.5, 1.05, 2.3), (160, 8.5, 1.0, 2.05)))
        ball = smoothstep(13.2, 13.9, y); d = dress(p, d, w.theta * 2.4, y, seed, .78, 1.45, flat=ball) + bearing(p, KNEE, seed) * ball
        t = frames
        # openwork calf: big webs behind, lighter ones outside and in front
        t = np.minimum(t, bitten(p, flyer(wall(p, w, -58), 0, .36, [(5.5, .9), (7.2, 1.7), (9.6, 2.15), (11.6, 1.3), (13.0, .2)], [(6.3, 8.3), (8.75, 11.2)]), seed + 1, 3, .9, .62))
        t = np.minimum(t, bitten(p, flyer(wall(p, w, -128), 0, .36, [(5.5, .8), (7.2, 1.6), (9.6, 2.0), (11.6, 1.2), (12.8, .2)], [(6.3, 8.3), (8.75, 11.1)]), seed + 2, 3, .9, .62))
        t = np.minimum(t, bitten(p, flyer(wall(p, w, 6), 0, .4, [(5.5, 1.2), (7.5, 1.45), (10.4, 1.3), (12.6, .5), (13.4, .1)], [(6.2, 8.4), (8.9, 11.6)]), seed + 3, 3, .9, .58))
        t = np.minimum(t, bitten(p, flyer(wall(p, w, 122), 0, .34, [(5.5, .9), (7.5, 1.2), (10.0, 1.1), (12.2, .35), (13.0, .1)], [(6.2, 8.4), (8.8, 11.2)]), seed + 5, 3, .9, .6))
        t = np.minimum(t, bitten(p, fin(wall(p, w, 66), 0, .4, 5.5, [(8.2, .9), (11.0, .6), (12.2, .3)]), seed + 6, 3, .9, .55))
        for h, proud, height in ((5.55, .55, .6), (11.75, .3, .45)): t = np.minimum(t, course_moulding(q, h, proud, height))
        t = np.minimum(t, ledge(q, 8.45, 1.0, .35, seed, .38, 1.25))
        slab = union(inter(disc, np.abs(y - PLATFORM_Y + .22) - .22), inter(disc - .12, np.abs(y - PLATFORM_Y + .12) - .1)); ring = np.stack([np.arctan2(p[:, 2] + .15, p[:, 0] - 6.75) * 3.0, y, disc], 1).astype(F)
        ribs, _ = fold(ring[:, 0], 1.18); t = np.minimum(t, inter(np.abs(ribs) - .17, disc + np.clip((PLATFORM_Y - .5 - y) * .8, 0, 9) ** 1.2 - .02, y - PLATFORM_Y + .3, PLATFORM_Y - 3.0 - y))
        t = union(t, slab, inter(balustrade(ring, PLATFORM_Y, -.3, seed, .4), p[:, 2] + 1.0)); d = np.minimum(d, trim(p, t.astype(F), seed))
        return torn(p, carve(d, cylinder(p, [6.8, 14.0, .6], [6.8, 14.35, -3.2], .34), .06), fresh(p), seed) if right else d
    def fresh(p):
        w = SHIN.coords(p); a = np.abs(wall(p, w, 86)[:, 0]); y = p[:, 1]; hole = np.linalg.norm(p[:, :2] - np.array([6.8, 14.2], F), axis=1); return np.maximum((1 - smoothstep(1.1, 1.6, a + .3 * noise(p, .9, 5))) * smoothstep(5.7, 6.2, y) * smoothstep(12.0, 11.5, y), (hole < .62) * (p[:, 2] < 1.5) * (p[:, 2] > -1.75))
    trails = [(SHIN.path([(1.6, -92, .3), (4.4, -96, .3), (6.6, -116, .3), (8.4, -140, .3)]), 1.15), (SHIN.path([(8.2, -84, .2), (9.8, -76, .2), (11.4, -66, .1)]), .9), (SHIN.path([(1.6, 34, .2), (4.6, 36, .2), (8.4, 40, .2), (10.8, 30, .1)]), .95)]
    def bronze(p):
        w = SHIN.coords(p); q = wall(p, w); k = p - KNEE.astype(F); r = np.linalg.norm(k, axis=1); pitch = np.arctan2(k[:, 1] - .1, k[:, 2]); side_ = np.abs(k[:, 0]); d = np.full(len(p), 9., F)
        # knee cop: four overlapping lames, each lipped, with a keel; like a beetle, not a cup
        for i, (low, high, width) in enumerate(((-.78, -.34, 1.95), (-.40, .06, 2.35), (.0, .46, 2.35), (.40, .84, 1.8))):
            keel = .34 * np.exp(-(side_ / .5) ** 2); rr = 3.12 + .34 * (high - pitch) + keel + .02 * i; edge = inter((low - pitch) * 3.1, (pitch - high) * 3.1, side_ - width + .5 * ((pitch - (low + high) / 2) * 2.4) ** 2)
            d = union(d, inter(np.abs(r - rr) - .1, edge), inter(np.hypot(r - rr, (pitch - low) * 3.1) - .13, side_ - width + .1)); d = np.minimum(d, np.sqrt((side_ - width + .4) ** 2 + (r - rr - .05) ** 2 + ((pitch - (low + high) / 2) * 3.1) ** 2) - .17)
        d = np.where(k[:, 2] > -.4, d, 9.); d = union(d, inter(np.abs(p[:, 1] - 6.35) - .34, np.abs(w.d - .32) - .16), *[np.hypot(p[:, 1] - h, w.d - .46) - .12 for h in (6.0, 6.7)], rivets(q, 6.35, .48, .85, .12))
        if right: d = union(d, torus(p, [6.8, 14.24, -2.05], [0, .12, -1], .52, .17), torus(p, [6.8, 14.22, -1.8], [0, .12, -1], .72, .13))
        return (d + .02 * noise(p, .6, seed)).astype(F)
    ropes = [(SHIN.path([(11.0, -80, .15), (8.6, -105, .28), (6.0, -170, .28), (3.4, -215, .3), (.9, -230, .1)]), .4, 5), (SHIN.path([(11.4, 200, .1), (9.0, 170, .28), (6.4, 150, .35), (4.0, 110, .3), (1.0, 92, .15)]), .34, 4), (SHIN.path([(10.6, -30, .1), (7.2, -24, .28), (3.8, -40, .35), (.8, -70, .15)]), .28, 4)]
    return Piece("shin" + suffix(side), "shin" + suffix(side), [1.2, 1.4, -6.0], [12.0, 19.2, 7.2], stone, bronze, (lambda p: np.minimum(sinew(p, ropes, seed), socket(p, [6.8, 14.2, -1.55], [0, .12, -1], seed))) if right else (lambda p: sinew(p, ropes, seed)), seed=seed, flip=right, moss=.42, trails=trails, fresh=fresh if right else None)

def build_thigh(side, seed):
    right = side < 0
    def stone(p):
        w = THIGH.coords(p); q = wall(p, w); y = p[:, 1]; d = smin(w.d, np.linalg.norm(p - HIP.astype(F), axis=1) - 3.7, .6)
        # terraces on the front and outside only: a hillside of set-backs, planted by the wind
        lean = np.cos(w.theta - F(np.radians(34))); lean = smoothstep(-.35, .35, lean)
        for i, (top, swell) in enumerate(((19.4, .9), (21.9, 1.2), (24.5, .9))): d = smin(d, inter(w.d - swell * lean - .25 * noise(p, 2.4, seed + i) * lean, y - top - .12 * noise(p, 2.2, seed + i), top - 2.1 - y + .8 * w.d), .12)
        back = wall(p, w, -84); d = smin(d, bitten(p, stair(back, 2.3, 18.1, -2.3, 21.5, 1.0), seed + 9, 2.2, .9, .6), .05)
        d, frames = openings(p, w, d, ((-30, 18.3, 1.05, 2.05), (-112, 21.6, 1.4, 2.9), (150, 20.4, 1.2, 2.5), (-60, 21.6, 1.1, 2.4), (92, 18.2, 1.05, 2.05)), 1.0)
        for angle, sill in ((14, 20.0), (56, 20.0), (34, 22.5), (74, 22.5)): d = carve(d, arch(wall(p, w, angle), 0, sill, 1.05, 1.75, .3), .04)
        d = dress(p, d, w.theta * 3.0, y, seed, .88, 1.65); t = frames
        for i, (top, swell) in enumerate(((19.4, .9), (21.9, 1.2), (24.5, .9))):
            face = np.stack([w.theta * w.R, y, w.d - swell], 1).astype(F); reach = np.abs(wall(p, w, 34)[:, 0]) - 4.6; t = np.minimum(t, inter(course_moulding(face, top - .22, .2, .36), reach)); t = np.minimum(t, inter(balustrade(face, top, -.28, seed + i, .5), reach + .3))
        t = np.minimum(t, bitten(p, flyer(wall(p, w, -50), 0, .4, [(17.2, .5), (19.2, 1.5), (22.0, 1.75), (24.6, .9), (25.8, .2)], [(18.0, 20.8), (21.3, 24.0)]), seed + 1, 3, .9, .6))
        t = np.minimum(t, bitten(p, flyer(wall(p, w, -132), 0, .36, [(17.4, .4), (19.6, 1.3), (22.2, 1.5), (24.4, .7), (25.4, .2)], [(18.2, 20.8), (21.3, 23.8)]), seed + 2, 3, .9, .58))
        t = np.minimum(t, bitten(p, fin(wall(p, w, 122), 0, .42, 17.4, [(19.6, .9), (22.2, .55), (23.6, .25)]), seed + 3, 3, .9, .55)); t = np.minimum(t, course_moulding(q, 17.75, .36, .5))
        for angle, sill, half in ((-86, 21.55, 2.1), (-92, 24.4, 1.5)): shelf = wall(p, w, angle); t = np.minimum(t, inter(ledge(shelf, sill, 1.05, .35, seed + 5, 0, 1.0), np.abs(shelf[:, 0]) - half))      # doorsteps up the back
        return np.minimum(d, trim(p, t.astype(F), seed))
    def bronze(p):
        w = THIGH.coords(p); return union(inter(np.abs(w.s - 3.0) - .3, np.abs(w.d - .06) - .17), *[np.hypot(w.s - s, w.d - .22) - .11 for s in (2.7, 3.3)]) + .02 * noise(p, .5, seed)
    ropes = [(THIGH.path([(1.2, 200, .0), (4.0, 178, .3), (7.6, 160, .35), (11.0, 118, .3), (12.6, 100, .1)]), .46, 5), (THIGH.path([(1.0, -80, .1), (3.6, -106, .3), (7.0, -112, .4), (10.6, -150, .3), (12.8, -170, .1)]), .5, 6), (THIGH.path([(3.4, 74, .2), (6.6, 96, .3), (9.4, 124, .35), (12.0, 160, .2)]), .3, 4)]
    return Piece("thigh" + suffix(side), "thigh" + suffix(side), [1.0, 12.6, -6.0], [12.4, 31.6, 7.6], stone, bronze, lambda p: sinew(p, ropes, seed), seed=seed, flip=right, moss=.68, trails=[(THIGH.path([(2.4, -84, .1), (5.0, -88, .2), (8.0, -90, .2), (11.4, -86, .2), (12.6, -84, .1)]), 1.2), (THIGH.path([(3.0, 40, .6), (6.0, 36, 1.0), (9.5, 34, .9), (12.0, 40, .2)]), 1.1)])

def tread(p, seed):
    """Height of the sole: rows of cast cleats, worn unevenly by six hundred years of walking, a few of them gone. Seen when it kneels."""
    z = p[:, 2] + .12 * noise(p, 2.4, seed); x, column = fold(p[:, 0] - 6.4, 1.24); z, row = fold(z, 1.08); keep = chance(column, seed + 5, row); edge = np.maximum(np.abs(x) - .43, np.abs(z) - .33 - .05 * keep)
    cleat = 1 - smoothstep(-.05, .1, edge + .05 * noise(p, .6, seed + 1)); worn = .10 * smoothstep(.35, .95, keep) + .05 * noise(p, 1.1, seed + 2); return (np.where(keep < .11, .34, .34 - (.34 - worn) * cleat) + .03 * noise(p, .35, seed + 3)).clip(0, .4).astype(F)

def build_foot(side, seed):
    right = side < 0
    def stone(p):
        w = FOOT.coords(p); q = wall(p, w); y = p[:, 1]; hinge = box(p, [6.4, 1.5, 2.5], [2.85, 1.5, 1.45], .9); d = smin(w.d, hinge, .5); d = np.minimum(d, inter(w.d - .4, y - 1.0)); d = smin(d, bitten(p, stair(wall(p, w, -90), -3.6, 0, -.4, 1.98, 1.15), seed + 3, 2, .8, .62), .04)
        for angle in (-71, -109, -30, -150): d = carve(d, arch(wall(p, w, angle), 0, 1.05, 1.0, 1.7, .7), .05)
        d = dress(p, d, w.theta * 3.0, y, seed, .66, 1.3); t = np.minimum(course_moulding(q, 1.95, .34, .5), course_moulding(q, 3.2, .26, .4))
        for angle in (-90, -50, -130, -8, 188): t = np.minimum(t, bitten(p, fin(wall(p, w, angle), 0, .42, -.2, [(2.1, 1.0), (3.3, .5)], 1.2), seed + angle, 3, .8, .58))
        for x in (5.5, 7.3): t = np.minimum(t, inter(box(p, [x, 2.0, 2.3], [.2, 1.25, 1.6], .1), y - 3.6 + .3 * p[:, 2]))
        return np.maximum(np.minimum(d, trim(p, t.astype(F), seed)), np.maximum(.05, tread(p, seed)) - y)      # the shoe, not the stone, meets the ground
    def bronze(p):
        w = FOOT.coords(p); q = wall(p, w); shoe = inter(w.d - .52, p[:, 1] - .4); lip = np.hypot(p[:, 1] - .42, w.d - .48) - .11; band = np.maximum(inter(union(shoe, lip), p[:, 2] - 1.8), tread(p, seed) - p[:, 1])
        return union(band, inter(np.abs(p[:, 1] - 4.4) - .3, np.abs(w.d - .08) - .18), np.hypot(p[:, 1] - 4.72, w.d - .16) - .15, rivets(q, 4.4, .26, .8, .11)) + .02 * noise(p, .5, seed) * (p[:, 1] > .1)
    ropes = [(FOOT.path([(4.6, 60, .05), (3.4, 68, .25), (2.2, 80, .3), (1.6, 88, .5)]), .32, 4), (FOOT.path([(4.6, 150, .05), (3.2, 140, .28), (1.8, 130, .4), (.7, 128, .5)]), .28, 4), (FOOT.path([(4.6, 20, .05), (3.0, 34, .28), (1.7, 44, .45)]), .24, 3)]
    return Piece("foot" + suffix(side), "foot" + suffix(side), [1.6, -.15, -7.0], [11.2, 7.4, 5.0], stone, bronze, lambda p: np.maximum(sinew(p, ropes, seed, 1.0), .05 - p[:, 1]), seed=seed, flip=right, moss=.45, floor=.05, trails=[(FOOT.path([(.4, -74, .4), (2.0, -80, .3), (3.8, -88, .2)]), 1.1), (FOOT.path([(1.8, 40, .3), (3.8, 36, .2)]), 1.0)])

TOES = [(4.42, -.17, 6.75, .9), (6.4, .02, 7.2, 1.0), (8.38, .19, 6.7, .9)]
def build_toes(side, seed):
    """Three cutwaters of a bridge pier: coursed, keeled, square-shouldered; only the noses are shod."""
    def block(p, i, grow=0.0):
        x0, splay, tip, half = TOES[i]; x = np.abs(p[:, 0] - x0 - splay * (p[:, 2] - 3.4)); y, z = p[:, 1], p[:, 2]
        top = 2.95 - .30 * (z - 3.4) - .42 * x; nose = (z - tip + .95 * x + .28 * np.maximum(y - .2, 0)) * .7
        return smax(smax(x - half - grow + .05 * y, (y - top) * .88 - grow, .12), smax(nose - grow, 2.2 - z, .1), .14)
    def stone(p):
        z, y = p[:, 2], p[:, 1]; d = np.minimum.reduce([block(p, i) for i in range(3)]); d = np.minimum(d, inter(np.minimum.reduce([block(p, i, .16) for i in range(3)]), np.abs(z - 4.35) - .2)); d = smin(d, box(p, [6.4, 1.45, 3.3], [2.75, 1.42, 1.15], .8), .1)
        d = weather(p, d, seed, .8, 2.6) + ashlar(z * 1.0 + p[:, 0] * .3, y, .62, 1.25, seed, missing=0); return np.maximum(d, np.maximum(.05, tread(p, seed)) - y)
    def bronze(p):
        d = np.full(len(p), 9., F); z, y = p[:, 2], p[:, 1]
        for i, (x0, splay, tip, half) in enumerate(TOES):
            x = np.abs(p[:, 0] - x0 - splay * (z - 3.4)); hull = block(p, i, .09); hem = tip - 1.15 + .3 * x - .1 * y; d = union(d, inter(hull, hem - z), inter(np.abs(hull) - .1, np.abs(z - hem) - .11), inter(np.abs(hull) - .1, np.abs(y - .3) - .1, 3.8 - z))
        return np.maximum(d + .015 * noise(p, .5, seed), tread(p, seed) - y)
    return Piece("toes" + suffix(side), "toes" + suffix(side), [2.9, -.15, 1.5], [9.9, 4.2, 7.9], stone, bronze, seed=seed, flip=side < 0, moss=.4, voxel=.095, floor=.05)

def shin_plates():
    """Armour over the right shin. Each slab is a wall-space shield on the same loft as the leg."""
    out = []
    for i, (angle, y0, y1, half) in enumerate(((88, 8.8, 12.6, 2.5), (80, 5.4, 9.2, 2.05))):
        seed = 300 + i
        def stone(p, angle=angle, y0=y0, y1=y1, half=half, seed=seed, i=i):
            w = SHIN.coords(p); q = wall(p, w, angle); x = np.abs(q[:, 0]); y = q[:, 1]; z = 1.0 - .2 * i + .95 * smoothstep(y0 + .4, y1, y) ** 1.5 + .16 * np.maximum(x - 1.2, 0); edge = inter(x - half * (1 - .4 * smoothstep(y0 + 1.6, y0, y)), y - y1 + .16 * x * x, y0 + .5 * x - y); edge = bitten(p, edge, seed, 1.8, .6, .5)
            d = smax(edge, np.abs(w.d - z) - .27, .1); inner = inter(np.abs(edge + .42) - .11, w.d - z - .4, z - w.d); c = (y0 + y1) / 2 + .1; disc = np.hypot(q[:, 0], y - c); crescent = np.maximum(disc - .78, .62 - np.hypot(q[:, 0] - .3, y - c - .25)); relief = inter(union(np.abs(disc - 1.0) - .09, crescent), w.d - z - .42, z - w.d)
            stub = inter(np.hypot(q[:, 0], y - c) - .5, w.d - z, .1 - w.d); return weather(p, union(d, inner, relief, stub), seed, .6, 2.4)
        out.append(Piece(f"plate_shinR{i + 1}", "shinR", [2.4, y0 - .6, -1.0], [11.0, y1 + .6, 7.6], stone, seed=seed, flip=True, moss=.55))
    return out

def pieces():
    out = []
    for side, seed in ((1, 11), (-1, 71)): out += [build_thigh(side, seed), build_shin(side, seed + 1), build_foot(side, seed + 2), build_toes(side, seed + 3)]
    return out + shin_plates()

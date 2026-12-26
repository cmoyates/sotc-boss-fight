"""Arms nearly to the ground: ruined chapel domes for shoulders, forearms that carry an aqueduct, masonry hands."""
from stonework import *
from piece import Piece, head
from legs import openings, sinew, suffix
import anatomy

SHOULDER, ELBOW, WRIST = head("upperArmL"), head("forearmL"), head("handL")
UPPER = Loft([ELBOW, (13.4, 35.6, -2.5), (11.9, 40.8, -1.6), SHOULDER], [(2.3, 2.3, 2.3, 2.3, 2), (1.95, 1.85, 2.0, 2.1, 3), (2.4, 2.1, 2.45, 2.5, 3), (3.1, 3.1, 3.1, 3.1, 2)], 18)
FORE = Loft([WRIST, (13.75, 20.0, 2.6), (14.2, 26.0, .1), (14.2, 29.4, -1.5), ELBOW], [(1.8, 1.8, 1.6, 1.6, 2.2), (2.15, 2.0, 1.95, 2.0, 3.2), (2.6, 2.35, 2.45, 2.55, 3.2), (2.6, 2.4, 2.45, 2.6, 2.8), (2.55, 2.5, 2.55, 2.55, 2)], 22)
PALM = Loft([(13.4, 10.7, 6.0), (13.45, 13.0, 5.05), (13.5, 15.0, 4.1), WRIST], [(2.95, 2.95, 1.05, 1.1, 4.5), (2.9, 2.85, 1.4, 1.4, 4), (2.3, 2.3, 1.45, 1.45, 3), (1.7, 1.7, 1.5, 1.5, 2)], 14)
WALK = 50      # the aqueduct runs down the outer front of the forearm: a wall of rungs while it hangs, a road when it reaches

def build_clav(side, seed):
    c = SHOULDER; arm = Loft([(3.6, 46.0, -1.6), (6.6, 46.0, -1.2), (9.6, 46.2, -.6)], [(2.3, 2.3, 2.5, 2.7, 2.6), (2.2, 2.4, 2.8, 3.0, 2.6), (2.2, 2.4, 3.0, 3.0, 2.2)], 10, (0, 1, 0), (0, 0, 1))
    def stone(p):
        r = np.linalg.norm(p - c.astype(F), axis=1); y = p[:, 1]; dx, dz = p[:, 0] - F(c[0]), p[:, 2] - F(c[2]); drum = np.hypot(dx, dz); a = np.arctan2(dz, dx); out = np.cos(a - .35)
        rim = 45.3 + 1.3 * smoothstep(-.3, .9, out) + .25 * ruin(p, 2.0, seed); d = inter(r - 3.95, rim - y)
        # meadow terrace flaring out of the dome on a corbelled cone, a mound above it toward the neck
        edge = 4.35 + .3 * ruin(p, 3.0, seed + 1); d = smin(d, inter(drum - edge + np.clip((47.5 - y) * .85, 0, 9), y - 47.9 - .16 * noise(p, 2.4, seed), 46.2 - y), .1)
        mound = np.hypot(dx + .6, dz + .2); d = smin(d, inter(mound - 2.9 - .35 * ruin(p, 2.6, seed + 2), y - 49.7 - .14 * noise(p, 2, seed + 1), 47 - y), .1); d = smin(d, inter(arm(p), y - 47.8), .3)
        d = carve(d, arch(np.stack([wrap(a - 1.35) * 2.9, y, mound - 2.9], 1).astype(F), 0, 47.85, .95, 1.2, .8, .6), .04); d = carve(d, r - 3.35, .05); floors = ((np.abs(y - 47.9) < .4) & (drum < edge - .25)) | ((y > 49.3) & (mound < 2.75)); d = dress(p, d, a * 4, y, seed, .78, 1.5, flat=floors)
        for at, y0 in ((1.05, 45.5), (-1.75, 45.4)):      # landings on the dome, front and back, between the arm and the meadow
            f = np.stack([wrap(a - at) * 4.0, y, r - 3.95], 1).astype(F); d = np.minimum(d, inter(ledge(f, y0, 1.05, .35, seed, 0, 1.0), np.abs(f[:, 0]) - 1.7, 3.36 - r))
        # trim: dome ribs, rim roll, corbels, parapet, and a little open lantern that has lost half its ring
        t = np.full(len(p), 9., F)
        for k in range(12): u = np.sin(a - k * np.pi / 6) * drum; t = np.minimum(t, inter(np.abs(u) - .17, r - 4.22, rim - .05 - y, -np.cos(a - k * np.pi / 6), y - 47.2))
        t = np.minimum(t, inter(np.hypot(r - 3.9, (y - rim) * .8) - .32, 3.36 - r)); q = np.stack([a * 4.3, y, drum - edge], 1).astype(F); x, _ = fold(q[:, 0], .9); t = np.minimum(t, inter(np.abs(x) - .17, q[:, 2] - .12 + np.clip((47.3 - y) * .8, 0, 9), y - 47.5, 46.4 - y)); t = np.minimum(t, inter(np.abs(y - 47.62) - .16, np.abs(q[:, 2] - .05) - .16)); t = np.minimum(t, balustrade(q, 47.9, -.3, seed, .45))
        lx, lz = p[:, 0] - 11.6, p[:, 2] + 2.2; lr = np.hypot(lx, lz); la = np.arctan2(lz, lx); sector = 2 * np.pi / 6; la2 = la - sector * np.round(la / sector); col = np.hypot(lr * np.cos(la2) - 1.45, lr * np.sin(la2)) - .19; lost = chance(np.round(la / sector) % 6, seed + 3) < .3
        t = np.minimum(t, np.where(lost, inter(col, y - 48.9), inter(col, y - 50.5))); t = np.minimum(t, inter(np.abs(lr - 1.45) - .3, np.abs(y - 50.7) - .24, np.cos(la - 2.4) * -1.45 - .5)); t = np.minimum(t, inter(lr - 1.95, np.abs(y - 47.95) - .2))
        return np.minimum(d, trim(p, np.maximum(t, 3.36 - r).astype(F), seed))
    def bronze(p):
        r = np.linalg.norm(p - c.astype(F), axis=1); d = np.full(len(p), 9., F)
        for k in (-1.9, 1.5): d = union(d, inter(np.abs(p[:, 2] - c[2] - k) - .28, np.abs(r - 4.08) - .12, 46.0 - p[:, 1], p[:, 1] - 47.4, c[0] - p[:, 0]))
        return d + .02 * noise(p, .5, seed)
    ropes = [(spline([(4.4, 44.6, 1.2), (6.6, 44.2, 2.2), (8.8, 43.8, 2.6), (10.6, 43.0, 2.5)], 14), .42, 5), (spline([(4.4, 44.4, -4.4), (6.6, 44.2, -4.5), (9.0, 43.9, -4.0), (11.0, 43.0, -3.4)], 14), .48, 6), (spline([(5.4, 47.9, .8), (7.4, 49.0, 2.2), (9.4, 48.2, 3.4), (11.2, 48.1, 4.0), (12.1, 46.4, 3.6), (12.0, 44.9, 3.1)], 22), np.linspace(.34, .16, 22), 4)]
    return Piece("clav" + suffix(side), "clav" + suffix(side), [2.4, 41.6, -6.4], [15.6, 52.2, 5.4], stone, bronze, lambda p: sinew(p, ropes, seed), seed=seed, flip=side < 0, moss=.9, trails=[(spline([(12.8, 44.6, 2.0), (12.6, 46.4, 2.8), (12.0, 48.0, 2.6)], 10), 1.1), (spline([(12.2, 45.0, -3.6), (11.8, 47.0, -3.8), (11.2, 48.2, -3.0)], 10), 1.0)])
def wrap(a): return (a - 2 * np.pi * np.round(a / (2 * np.pi))).astype(F)

def build_upper(side, seed):
    def stone(p):
        w = UPPER.coords(p); q = wall(p, w); y = p[:, 1]; d = smin(w.d, np.linalg.norm(p - SHOULDER.astype(F), axis=1) - 3.2, .4); d, frames = openings(p, w, d, ((40, 36.3, 1.05, 2.05), (-40, 36.3, 1.1, 2.2), (-92, 39.4, 1.3, 2.4), (92, 39.4, 1.2, 2.3), (150, 36.3, 1.1, 2.2)), .8)
        d = dress(p, d, w.theta * 2.3, y, seed, .78, 1.45); t = frames
        for angle, k in ((4, 1.0), (-66, .85), (74, .7), (-128, .8)): t = np.minimum(t, bitten(p, flyer(wall(p, w, angle), 0, .34, [(34.9, .5 * k), (36.8, 1.35 * k), (39.4, 1.6 * k), (41.6, 1.0 * k), (43.2, .2)], [(35.5, 38.3), (38.8, 41.5)]), seed + int(angle), 3, .9, .58))
        for yy, proud in ((34.95, .4), (42.3, .28)): t = np.minimum(t, course_moulding(q, yy, proud, .45))
        t = np.minimum(t, np.where(np.cos(w.theta - F(.7)) > -.2, ledge(q, 42.4, .85, .32, seed + 2, .2, 1.1), 9.))
        t = np.minimum(t, ledge(q, 39.3, .9, .32, seed, .35, 1.2)); t = np.minimum(t, ledge(q, 36.2, .6, .3, seed + 1, .3, 1.2)); return np.minimum(d, trim(p, t.astype(F), seed))
    def bronze(p):
        w = UPPER.coords(p); return union(inter(np.abs(w.s - 2.7) - .32, np.abs(w.d - .16) - .18), *[np.hypot(w.s - s, w.d - .34) - .12 for s in (2.36, 3.04)]) + .02 * noise(p, .5, seed)
    ropes = [(UPPER.path([(12.8, 100, .15), (10.0, 118, .35), (6.4, 165, .35), (3.6, 200, .35), (1.0, 220, .1)]), .46, 6), (UPPER.path([(12.4, -100, .15), (9.0, -98, .35), (5.6, -100, .4), (2.6, -140, .4), (.6, -160, .1)]), .42, 5), (UPPER.path([(11.6, 40, .1), (8.6, 38, .35), (5.4, 48, .4), (2.2, 90, .35), (.6, 100, .1)]), .28, 4)]
    return Piece("upperArm" + suffix(side), "upperArm" + suffix(side), [6.4, 29.2, -6.8], [18.4, 49.6, 4.2], stone, bronze, lambda p: sinew(p, ropes, seed), seed=seed, flip=side < 0, moss=.62, trails=[(UPPER.path([(1.4, 40, .3), (5.0, 40, .2), (9.0, 40, .2), (12.6, 48, .2)]), 1.05), (UPPER.path([(.8, -110, .3), (4.0, -115, .3), (7.6, -125, .3), (10.4, -140, .3)]), 1.05)])

def aqueduct(g, seed):
    """g: x across, y along, z out of the forearm. Deck on pointed arches, pierced parapets, treads across the channel."""
    x, s, z = np.abs(g[:, 0]), g[:, 1], g[:, 2]; crown = 1.9 * smoothstep(1.6, 4.6, s) * smoothstep(14.6, 11.6, s) + .12; z = z - crown; run = np.abs(s - 8.1) - 5.7; bay, cell = fold(s - .3, 1.95)
    web = inter(x - 1.05, z, run); hole = lancet2(bay, z + crown - .18, 1.35, .35, 1.02); web = carve(web, inter(hole, z + .3, .1 - (z + crown), np.abs(s - 8.1) - 4.4), .04); web = inter(web, -(z + crown + .6))
    rib = inter(np.abs(np.abs(bay) - .975) - .2, x - 1.24, z + .1, run); deck = inter(x - 1.42, np.abs(z) - .2, run); lip = inter(np.abs(x - 1.42) - .1, np.abs(z + .02) - .12, run)
    rail = inter(np.abs(x - 1.2) - .17, z - .98, -z, run); hole, _ = fold(s - .3, .975); rail = carve(rail, inter(np.abs(hole) - .27, np.abs(z - .55) - .2), .03); cap = inter(np.abs(x - 1.2) - .24, np.abs(z - .95) - .11, run); rail = bitten(g, np.minimum(rail, cap), seed + 3, 3.0, 1.1, .52)
    step, _ = fold(s, 1.3); return union(bitten(g, union(web, deck, lip), seed + 5, 3.4, 1.2, .62), rib, rail, inter(np.abs(step) - .15, x - 1.1, z - .52, -z, run)).astype(F)

def build_forearm(side, seed):
    def along(p, w, angle): return np.stack([wall(p, w, angle)[:, 0], w.s, w.d], 1).astype(F)
    def stone(p):
        w = FORE.coords(p); s = w.s; q = along(p, w, 0); d = smin(w.d, np.linalg.norm(p - ELBOW.astype(F), axis=1) - 2.6, .4); d = smin(d, inter(w.d - .7 * smoothstep(4.6, 2.4, s), s - 5.0, 1.8 - s), .1); t = np.full(len(p), 9., F)
        for angle, sill, width, height in ((-36, 5.7, 1.1, 2.1), (-36, 9.4, 1.2, 2.4), (-98, 9.4, 1.2, 2.4), (150, 5.7, 1.1, 2.2), (150, 9.4, 1.1, 2.3), (-150, 9.4, 1.0, 2.2), (112, 9.4, .9, 2.0)):
            f = along(p, w, angle); cut_ = arch(f, 0, sill, width, height, .8); d = carve(d, cut_, .04); t = np.minimum(t, carve(hood(f, 0, sill, width, height), cut_, .02))
        ball = smoothstep(13.6, 14.6, s); d = dress(p, d, w.theta * 2.4, s, seed, .78, 1.4, flat=ball) + bearing(p, ELBOW, seed) * ball
        x, _ = fold(w.theta * 2.6, 1.02); t = np.minimum(t, inter(np.abs(x) - .28, np.abs(w.d - .72) - .2, np.abs(s - 2.25) - .62)); t = np.minimum(t, course_moulding(q, 3.1, .85, .4)); t = np.minimum(t, course_moulding(q, 5.1, .32, .45)); t = np.minimum(t, course_moulding(q, 12.9, .3, .5))
        for angle, k in ((-66, 1.0), (-126, .85), (178, .7)): t = np.minimum(t, bitten(p, flyer(along(p, w, angle), 0, .36, [(4.4, .3 * k), (6.2, .9 * k), (9.4, 1.75 * k), (12.0, 1.5 * k), (13.6, .3)], [(5.6, 8.2), (8.7, 12.0)]), seed + int(angle), 3, .9, .58))
        shelf = np.minimum(ledge(q, 9.3, .95, .32, seed, .15, 1.2), ledge(q, 12.5, .85, .32, seed + 5, .2, 1.2)); t = np.minimum(t, np.where(np.abs(along(p, w, WALK)[:, 0]) > 1.3, shelf, 9.))
        # elbow spur: a stepped block like the back of a chair, so the arm has a point
        e = Loft([(14.0, 30.4, -4.2), (14.1, 32.3, -5.1), (14.1, 34.2, -5.3)], [(1.2, 1.2, .9, .9, 4), (1.05, 1.05, .8, .8, 4), (.45, .45, .4, .4, 4)], 8)(p); t = np.minimum(t, e.astype(F)); t = np.minimum(t, aqueduct(along(p, w, WALK), seed))
        d = np.minimum(d, trim(p, t.astype(F), seed)); return torn(p, d, fresh(p), seed) if side > 0 else d
    def fresh(p):
        w = FORE.coords(p); return (1 - smoothstep(1.0, 1.45, np.abs(wall(p, w, -22)[:, 0]) + .3 * noise(p, .9, 7))) * smoothstep(6.0, 6.6, w.s) * smoothstep(12.0, 11.4, w.s) * (w.d < 1.0)
    def bronze(p):
        w = FORE.coords(p); s = w.s; g = along(p, w, WALK); bands = union(inter(np.abs(s - 1.3) - .36, np.abs(w.d - .1) - .19), *[np.hypot(s - k, w.d - .28) - .13 for k in (.93, 1.67)], inter(np.abs(s - 14.3) - .3, np.abs(w.d - .14) - .19), *[np.hypot(s - k, w.d - .34) - .12 for k in (13.98, 14.62)])
        slick = inter(np.abs(g[:, 0]) - 1.12, np.abs(s - 10.4) - .62, np.abs(g[:, 2] - 2.32) - .13)      # a sheet laid over the deck: jump it
        spur = inter(Loft([(14.0, 30.4, -4.2), (14.1, 32.3, -5.1), (14.1, 34.2, -5.3)], [(1.2, 1.2, .9, .9, 4), (1.05, 1.05, .8, .8, 4), (.45, .45, .4, .4, 4)], 8)(p) - .09, 33.1 - p[:, 1]); return union(bands, slick, spur) + .02 * noise(p, .5, seed)
    ropes = [(FORE.path([(15.6, 150, .1), (12.6, 162, .35), (9.0, 205, .4), (5.6, 214, .4), (2.4, 235, .6), (.4, 250, .1)]), .44, 6), (FORE.path([(15.8, -60, .1), (13.6, -90, .4), (10.4, -100, .4), (6.6, -96, .4), (3.4, -120, .7), (1.8, -130, .7), (.3, -130, .1)]), .36, 5), (FORE.path([(15.4, 100, .1), (12.8, 96, .3), (9.4, 100, .35), (6.2, 104, .4), (2.8, 104, .75), (.4, 96, .1)]), .28, 4), (FORE.path([(12.6, 10, .2), (10.4, 14, .3), (8.2, 6, .3), (5.4, 12, .35)]), .22, 3)]
    return Piece("forearm" + suffix(side), "forearm" + suffix(side), [8.8, 13.8, -7.0], [20.0, 35.4, 8.2], stone, bronze, lambda p: sinew(p, ropes, seed), seed=seed, flip=side < 0, moss=.64, voxel=.1, trails=[(FORE.path([(1.8, WALK, .8), (4.0, WALK, 1.6), (8.0, WALK, 2.2), (12.0, WALK, 1.9), (15.5, WALK, .4)]), 1.15), (FORE.path([(1.6, 190, .3), (5.0, 185, .3), (9.0, 180, .3), (12.4, 175, .3), (15.0, 180, .3)]), 1.15)], fresh=fresh if side > 0 else None)

KNUCKLES = [head(b) for b in ("fingerA1L", "fingerB1L", "fingerC1L")]; THUMB = head("thumb1L")
def build_hand(side, seed):
    def stone(p):
        w = PALM.coords(p); d = smin(w.d, sphere(p, WRIST, 1.75), .3)
        for k in KNUCKLES: d = smin(d, box(p, k, [1.02, .95, 1.1], .55, euler(-.25)), .15)
        d = smin(d, capsule(p, [12.3, 14.4, 4.1], THUMB, 1.25, 1.2), .35); d = smin(d, capsule(p, THUMB + np.array([.7, -.3, .5]), [12.0, 11.8, 5.2], .9), .5); d = carve(d, ellipsoid(p, [13.4, 12.9, 3.2], [1.8, 2.0, .9]), .25)
        d = dress(p, d, w.theta * 2.2, w.s, seed, .72, 1.25, amount=.8); t = np.minimum(inter(np.abs(w.s - 3.5) - .26, w.d - .22), inter(np.abs(w.s - 1.2) - .13, w.d - .16)); back = w.theta - F(np.pi / 2)
        for i, k in enumerate(KNUCKLES):      # tendons: roll mouldings with collars, sunk half into the back of the hand
            top = np.array([13.5 + (k[0] - 13.4) * .5, 15.1, 5.35]); u = (top - k) / np.linalg.norm(top - k); run = (p - k.astype(F)) @ u.astype(F); bar = capsule(p, k + np.array([0, .3, .62]), top, .42, .3); joint = np.abs(run - np.round(run / 1.1) * 1.1); t = np.minimum(t, bar - .09 * (joint < .16) + .03 * (np.abs(joint - .22) < .05))
        t = np.minimum(t, bitten(p, union(inter(np.abs(w.s - 3.45) - .17, w.d - 1.05, -np.cos(back) + .1), inter(np.abs(fold(w.theta * 2.4, .8)[0]) - .16, w.s - 3.4, 2.7 + .7 * np.clip(w.d / .75, 0, 1) - w.s, w.d - .7, -np.cos(back) + .1)), seed + 2, 1.8, .9, .24)); return np.minimum(d, trim(p, t.astype(F), seed))
    def bronze(p):
        w = PALM.coords(p); return union(inter(np.abs(w.s - 4.4) - .24, np.abs(w.d - .1) - .17), *[np.hypot(w.s - s, w.d - .24) - .1 for s in (4.15, 4.65)]) + .018 * noise(p, .4, seed)
    ropes = [(PALM.path([(6.0, 150, .1), (4.4, 160, .35), (3.0, 178, .4), (1.4, 196, .3)]), .26, 4), (PALM.path([(6.0, 20, .1), (4.2, 34, .35), (2.4, 48, .4), (.6, 60, .3)]), .24, 4), (PALM.path([(6.0, -80, .1), (4.6, -60, .3), (3.0, -30, .35), (1.2, -8, .3)]), .24, 3)]
    return Piece("hand" + suffix(side), "hand" + suffix(side), [8.4, 9.0, .6], [17.6, 18.6, 8.2], stone, bronze, lambda p: sinew(p, ropes, seed, 1.0), seed=seed, flip=side < 0, moss=.68, voxel=.062, collision_voxel=.25, trails=[(PALM.path([(.4, 74, .3), (3.0, 84, .3), (6.0, 70, .2)]), 1.4), (PALM.path([(.6, -100, .2), (3.0, -95, .2), (6.0, -90, .1)]), 1.0)])

def build_finger(name, side, seed):
    """Phalanx: a stack of squared blocks, broad as a gatepost; the last one wears down to a blunt chisel."""
    bone = anatomy.BONES[name + "L"]; a, b = np.array(bone["head"], float), np.array(bone["tail"], float); r = bone["radius"] * 1.12; L = np.linalg.norm(b - a); u = (b - a) / L; tip = name.endswith("2")
    loft = Loft([a, a + u * L * .3, a + u * L * .72, b], [(r * .98, r * .98, r, r, 2.6), (r * .98, r * .98, r * 1.02, r * .95, 5), (r * .9, r * .9, r * .92, r * .85, 5), (r * (.74 if tip else .94), r * (.74 if tip else .94), r * (.6 if tip else .94), r * (.7 if tip else .94), 3.2 if tip else 2.6)], 12); lo, hi = np.minimum(a, b) - r * 1.4, np.maximum(a, b) + r * 1.4
    def stone(p):
        w = loft.coords(p); d = smin(w.d, sphere(p, a, r * 1.03), .1); rng = np.random.default_rng(seed); cuts = (.28, .5, .72) if not tip else (.3, .54, .78)
        for i, (lo_, hi_) in enumerate(zip((.1, *cuts), (*cuts, .98))): d = d - .07 * rng.random() * (np.abs(w.s / L - (lo_ + hi_) / 2) < (hi_ - lo_) / 2)
        for c in cuts: d = smax(d, .13 - np.hypot(np.abs(w.s - L * c - .05 * np.sin(w.theta * 2 + c * 9)) * 1.3, np.minimum(w.d + .02, 0)), .04)
        if not tip: d = np.minimum(d, inter(np.abs(w.s - L * .39) - .26, w.d - .13, .15 - np.sin(w.theta)))
        else: d = np.minimum(d, bitten(p, inter(np.abs(w.theta - F(np.pi / 2)) * r - .6, np.abs(w.s - L * .9) - .55, np.abs(w.d - .05) - .1), seed, .9, .3, .5))
        if tip: d = np.minimum(d, inter(L * .5 - w.s, w.s - L * .5 - .9, w.d - .85 + .95 * np.clip(w.s - L * .5 - .3, 0, 1), .1 - np.sin(w.theta)))      # signet: the first step up when a hand hangs or lands
        return weather(p, d, seed, .6, 2.2, .1) + .5 * np.maximum(0, noise(p, .8, seed + 3) - .55)
    def bronze(p): w = loft.coords(p); c = L * (.9 if not tip else .17); return union(inter(np.abs(w.s - c) - .18, np.abs(w.d - .06) - .12), np.hypot(w.s - c, w.d - .15) - .1) + .015 * noise(p, .3, seed)
    # The hand it leans on is the way up, and the first place where arms give out: green before and behind, so there is somewhere to wait.
    green = [] if name.startswith("thumb") else [(loft.path([(L * .12, angle, .05), (L * .5, angle, .05), (L * .9, angle, .05)]), 1.0) for angle in (90, -90)]
    return Piece(name + suffix(side), name + suffix(side), lo.tolist(), hi.tolist(), stone, bronze, seed=seed, flip=side < 0, moss=.58, voxel=.058, collision_voxel=.22, cushion=.07, trails=green)

def forearm_plate():
    seed = 340
    def stone(p):
        w = FORE.coords(p); s = w.s; q = wall(p, w, -22); x = np.abs(q[:, 0]); outline = bitten(p, inter(x - 1.9 * (1 - .35 * smoothstep(8, 5.4, s)), s - 13.4 + .22 * x * x, 5.6 + .5 * x - s), seed, 1.9, .6, .5); z = 1.15 + 1.5 * smoothstep(8.6, 13.4, s) ** 1.6; cell, _ = fold(s - 9.0, 1.5)
        raised = inter(union(np.abs(outline + .4) - .11, inter(np.abs(cell - x * .6 + .4) - .1, outline + .65)), w.d - z - .42, z - w.d); stubs = union(*[inter(np.hypot(q[:, 0], s - k) - .42, w.d - z, .1 - w.d) for k in (7.6, 10.8)]); return weather(p, union(smax(outline, np.abs(w.d - z) - .27, .1), raised, stubs), seed, .6, 2.4)
    return [Piece("plate_forearmL1", "forearmL", [12.6, 19.6, -6.4], [21.2, 32.2, 6.0], stone, seed=seed, moss=.6)]

def pieces():
    out = []
    for side, base in ((1, 110), (-1, 170)):
        out += [build_clav(side, base), build_upper(side, base + 1), build_forearm(side, base + 2), build_hand(side, base + 3)]
        out += [build_finger(n, side, base + 10 + i) for i, n in enumerate(("fingerA1", "fingerA2", "fingerB1", "fingerB2", "fingerC1", "fingerC2", "thumb1", "thumb2"))]
    return out + forearm_plate()

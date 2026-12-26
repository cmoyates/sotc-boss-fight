"""
Sculpts the player ("the Ringer") in the A-pose of src/player/skeleton.ts. Body space: +Y up, +Z forward, +X the figure's left.

    bun tools/sculpt/player/exportBind.ts && .venv/bin/python tools/sculpt/player/ringer.py

A person in layered clothes: belted tunic with a hem over the hips, trousers gathered below the knee, bandaged shins and forearms,
boots, bare fingers, a soft hood. The small things (hands, boots, face) are baked as their own parts at a finer grain and the bandages are
wound as real strips (bandage.py); open ends sit inside a cuff, so no seam shows.

Attributes are packed for src/player/model.ts: moss channel = skinning region, material byte = base * 16 + shade (0..15).
"""
import json, pathlib, sys
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from kit import *
import kit
from bandage import Strips, wind

J = {k: np.array(v, F) for k, v in json.load(open(pathlib.Path(__file__).with_name("bind.json"))).items()}
TORSO, LEG_L, LEG_R, ARM_L, ARM_R, HEAD, COWL = range(7)
WRAP, TUNIC, SASH, HOOD, FACE, SLIT, BOOT, METAL, TROUSER, SKIN, SOLE_LEATHER = range(1, 12)
FORWARD = np.array([0, 0, 1], F)
SHIN_TOP, BOOT_TOP = .415, .205  # heights where the trousers end and where the boot begins

def between(a, b, t): return a + (b - a) * t
def along(p, a, b):
    """Metres along a->b, distance from the axis, and angle round it (0 = towards the figure's side, pi/2 = forward)."""
    ba = b - a; L = np.linalg.norm(ba); y = ba / L; x = np.cross(y, FORWARD); x /= np.linalg.norm(x); z = np.cross(x, y)
    q = p - a; return q @ y, np.hypot(q @ x, q @ z), np.arctan2(q @ z, q @ x), L
def bulge(p, points, radii, k=.03):
    d = capsule(p, points[0], points[1], radii[0], radii[1])
    for i in range(1, len(points) - 1): d = smin(d, capsule(p, points[i], points[i + 1], radii[i], radii[i + 1]), k)
    return d
def curve(x, xs, ys):
    """Smooth interpolation through a few samples (cubic Hermite, flat at the ends)."""
    xs, ys = np.asarray(xs, F), np.asarray(ys, F); slope = np.gradient(ys, xs); i = np.clip(np.searchsorted(xs, x) - 1, 0, len(xs) - 2)
    h = xs[i + 1] - xs[i]; t = np.clip((x - xs[i]) / h, 0, 1)
    return (2 * t**3 - 3 * t**2 + 1) * ys[i] + (t**3 - 2 * t**2 + t) * h * slope[i] + (-2 * t**3 + 3 * t**2) * ys[i + 1] + (t**3 - t**2) * h * slope[i + 1]
def crease(x): return 1 - np.sqrt(np.sin(x) ** 2 + .035) / 1.0174  # a rounded ridge between broad hollows, as heavy cloth folds

# ---------------------------------------------------------------- legs
def leg_joints(side): return J["thigh" + side], J["shin" + side], J["foot" + side], J["toe" + side], 1 if side == "L" else -1

def trousers(p, side):
    hip, knee, ankle, _, s = leg_joints(side); out = np.array([s, 0, 0], F)
    d = bulge(p, [hip + out * .002 + [0, .0, -.006], between(hip, knee, .35) + FORWARD * .01 + out * .01, between(hip, knee, .75) + FORWARD * .004, knee], [.083, .081, .066, .06])
    low = between(knee, ankle, .19)
    d = smin(d, bulge(p, [knee, between(knee, ankle, .1) - FORWARD * .006, low - FORWARD * .006], [.06, .064, .058]), .03)
    t, _, angle, L = along(p, hip, knee); wander = 1.4 * noise(p, .13, 5 + s)
    # Long folds pull from the crotch and the outer hip towards the knee; short ones stack up behind the knee and above the cuff.
    long = crease(t * 12 + 1.5 * np.sin(angle - .6 * s) + wander) * smoothstep(.02, .12, t) * smoothstep(.5, .3, t)
    below = knee[1] - p[:, 1]; stack = crease(below * 40 + .9 * np.sin(angle + s) + 1.6 * wander) * smoothstep(-.1, .0, below) * (.55 + .45 * np.clip(-np.sin(angle), 0, 1) + .3 * smoothstep(.03, .07, below))
    d = d - .012 * long - .012 * stack + .024 * smoothstep(HEM + .005, HEM + .05, p[:, 1])
    cuff = smoothstep(SHIN_TOP + .012, SHIN_TOP - .004, p[:, 1]); d = d + .016 * cuff  # drawn in where the bandage holds it
    return smax(d, SHIN_TOP - .012 - p[:, 1], .012), np.maximum(long, stack)

def shin(p, side):
    _, knee, ankle, _, s = leg_joints(side); out = np.array([s, 0, 0], F)
    d = bulge(p, [between(knee, ankle, .1), between(knee, ankle, .3) - FORWARD * .016 + out * .004, between(knee, ankle, .55) - FORWARD * .008, between(knee, ankle, .85)], [.043, .050, .043, .036])
    return smax(d, p[:, 1] - SHIN_TOP - .02, .01)

def boot(p, side):
    _, knee, ankle, ball, s = leg_joints(side); c = np.array([ankle[0], 0, 0], F); y = p[:, 1]
    flat = p.copy(); flat[:, 1] = 0
    def outline(grow): # the footprint seen from above: narrow heel, waist, broad ball, big toe on the inside
        return bulge(flat, [c + [0, 0, -.044], c + [s * .004, 0, .04], c + [s * .004, 0, .118], c + [-s * .006, 0, .168]], [.034 + grow, .031 + grow, .045 + grow, .034 + grow], .03)
    upper = bulge(p, [c + [0, .05, -.04], c + [0, .066, .02], c + [s * .002, .046, .085], c + [0, .033, .13], c + [-s * .005, .028, .168]], [.036, .041, .04, .036, .03], .03)
    upper = smin(upper, bulge(p, [c + [0, .06, -.012], ankle + [0, .05, -.006], between(knee, ankle, .66) + [0, 0, -.003]], [.042, .043, .054], .02), .03)
    top = BOOT_TOP + .008 * np.sin(np.arctan2(p[:, 2], p[:, 0] - c[0]) * 2 + s)
    folds = crease((y - .1) * 88 + 2.0 * np.sin(np.arctan2(p[:, 2] - .02, p[:, 0] - c[0]) + .6 * s) + 1.5 * noise(p, .06, 14)) * smoothstep(.055, .085, y) * smoothstep(.165, .14, y)
    upper = upper - .0055 * folds
    roll = np.abs(y - top + .016) - .0; upper = upper - .008 * (1 - smoothstep(.011, .019, roll))      # turned-down cuff
    upper = smax(upper, y - top, .008); upper = smax(upper, np.where(y < .06, outline(.004), -1), .012)
    strap = np.abs((y - .082) - (p[:, 2] - .01) * .42 * -1); belt = (1 - smoothstep(.008, .0115, strap)) * smoothstep(-.06, -.04, p[:, 2]) * smoothstep(.09, .07, p[:, 2]); upper = upper - .0035 * belt
    seam = np.abs(y - .026); upper = upper + .0025 * (1 - smoothstep(0, .006, seam))
    lift = .010 * smoothstep(.012, .03, p[:, 2]) * smoothstep(.085, .06, p[:, 2]) + .008 * smoothstep(.15, .21, p[:, 2])   # arch and toe spring
    sole = smax(outline(.0045), np.maximum(y - .023, lift + .001 - y), .005)
    buckle = box(p, ankle + [s * .041, .012, .006], [.006, .012, .010], .003)
    return smin(np.minimum(upper, buckle), sole, .003), sole - upper, buckle - upper, folds, belt

# ---------------------------------------------------------------- arms
def arm_joints(side): return *(J[n + side] for n in ("upperArm", "forearm", "hand", "fingers", "fingerTips", "thumb")), 1 if side == "L" else -1

def sleeve(p, side):
    shoulder, elbow, wrist, *_, s = arm_joints(side); axis = (elbow - shoulder) / np.linalg.norm(elbow - shoulder)
    d = bulge(p, [shoulder + [-s * .02, .004, 0], shoulder + axis * .045 + [s * .004, .004, 0], between(shoulder, elbow, .55), between(shoulder, elbow, .97)], [.064, .066, .053, .05], .03)
    t, _, angle, L = along(p, shoulder, elbow); wander = 1.3 * noise(p, .1, 23 + s)
    folds = crease(t * 19 + 1.3 * np.sin(angle + s) + wander) * smoothstep(.03, .09, t) * (.5 + .5 * smoothstep(.14, .24, t))
    d = d - .011 * folds
    end = (p - elbow) @ axis; d = d - .006 * (1 - smoothstep(.008, .014, np.abs(end + .004)))   # rolled up over the elbow
    return smax(d, end - .012, .008), folds

def forearm(p, side):
    _, elbow, wrist, *_, s = arm_joints(side); axis = (wrist - elbow) / np.linalg.norm(wrist - elbow)
    d = bulge(p, [elbow - axis * .02, between(elbow, wrist, .25), between(elbow, wrist, .7), wrist + axis * .012], [.037, .042, .031, .0265], .02)
    return smax(d, (p - wrist) @ axis - .022, .006)

def hand(p, side):
    _, elbow, wrist, knuckle, tip, thumb, s = arm_joints(side); axis = (wrist - elbow) / np.linalg.norm(wrist - elbow)
    # The palm faces the thigh: its flat normal lies across, its width runs front to back.
    across = np.cross(axis, FORWARD).astype(F); across /= np.linalg.norm(across); basis = np.stack([across, axis, FORWARD], 1)
    d = smin(capsule(p, wrist - axis * .015, wrist + axis * .015, .023, .022), box(p, between(wrist, knuckle, .58), [.0135, .043, .037], .012, basis), .022)
    d = smin(d, ellipsoid(p, between(wrist, knuckle, .3) + FORWARD * .024, [.017, .026, .02]), .014)        # ball of the thumb
    reach = np.linalg.norm(tip - knuckle) + .04; nails = np.full(len(p), 1., F)
    for z, share, r in ((.0305, .93, .0092), (.0105, 1.04, .0096), (-.0100, .97, .0092), (-.0292, .77, .0082)):
        root = knuckle + FORWARD * z; end = root + axis * reach * share + FORWARD * z * .42; joints = [root - axis * .014, between(root, end, .42), between(root, end, .74), end]
        finger = bulge(p, joints, [r * 1.12, r * 1.04, r * .95, r * .84], .003); finger = smin(finger, sphere(p, root, r * 1.22), .006); finger = smin(finger, sphere(p, joints[1], r * 1.14), .004)
        d = smin(d, finger, .004)
    base = between(wrist, knuckle, .14) + FORWARD * .02
    d = smin(d, bulge(p, [base, thumb + FORWARD * .017, thumb + axis * .03 + FORWARD * .03, thumb + axis * .056 + FORWARD * .036], [.0155, .0128, .0112, .0088], .008), .008)
    cuff = (p - wrist) @ axis; strip = np.minimum(np.abs(cuff - .008), np.abs((cuff - .05) - .5 * (p[:, 2] - wrist[2]))) # the bandage runs once across the palm
    band = (1 - smoothstep(.009, .0115, strip)) * (cuff < .075); return d - .0024 * band, band

# ---------------------------------------------------------------- torso: one belted tunic
HEM, WAIST = .815, 1.078
def torso(p):
    s1, s2, s3, neck = J["spine1"], J["spine2"], J["spine3"], J["neck"]; x, y, z = p[:, 0], p[:, 1], p[:, 2]
    levels = [HEM - .03, .88, .96, WAIST, 1.13, 1.22, 1.33, 1.41, 1.46, 1.5]
    wide = curve(y, levels, [.204, .194, .172, .120, .130, .143, .158, .148, .095, .062]); deep = curve(y, levels, [.160, .148, .128, .092, .104, .112, .114, .100, .074, .056])
    centre = curve(y, levels, [-.002, -.004, -.006, -.006, -.004, .0, .002, -.004, -.014, -.018]); a = np.arctan2(x, z - centre)
    round_ = np.hypot(x / wide, (z - centre) / deep); d = (round_ - 1) * np.minimum(wide, deep) * .92
    skirt = smoothstep(WAIST - .02, HEM, y); wander = noise(p, .16, 31)
    # A few large folds fall from the belt and open towards the hem; above it the cloth blouses and pulls from the shoulders.
    fall = crease(a * 3 + .7 * np.sin(a * 2 + 1) + .7 * wander) * smoothstep(WAIST - .015, WAIST - .1, y); d = d - (.007 + .015 * skirt) * fall + .004 * skirt
    drag = crease((y * 15 - np.abs(x) * 17 * np.sign(z + .001)) + .8 * noise(p, .2, 33)) * smoothstep(WAIST + .02, WAIST + .07, y) * smoothstep(1.45, 1.36, y); d = d - .011 * drag
    gather = crease(a * 11 + 1.2 * noise(p, .05, 35)) * smoothstep(.075, .03, np.abs(y - WAIST)); d = d - .0035 * gather
    # The left side laps over the right: one long edge from the right collarbone to the left hip.
    lap = x - (-.085 + .16 * smoothstep(1.43, HEM, y)); front = smoothstep(.0, .03, z - centre); edge = smoothstep(-.003, .003, -lap) * front; d = d + .0065 * edge
    trim = (1 - smoothstep(.010, .013, np.abs(lap - .012))) * front; d = d - .002 * trim
    # Shoulders: trapezius down to the deltoid
    d = smin(d, capsule(p, s3 + [.115, .092, -.006], s3 + [-.115, .092, -.006], .052), .05); d = smin(d, bulge(p, [neck + [0, .06, .008], neck + [0, -.02, 0], s3 + [0, .08, 0]], [.05, .058, .08]), .04)
    low = HEM + .010 * np.sin(a * 2 + .7) + .012 * smoothstep(.0, -.12, z)
    d = smax(d, low - y, .010); d = smax(d, y - 1.50, .02)
    hollow = (np.hypot(x / (wide - .027), (z - centre) / (deep - .027)) - 1) * np.minimum(wide, deep); d = smax(d, -np.maximum(hollow, y - HEM - .034), .012)  # the hem is a hem, not the end of a block
    # Belt: a broad sash wound twice, its ends hanging at the left hip, and the strap that carries the key.
    level = y - WAIST - .012 * x / .13; belt = 1 - smoothstep(.026, .031, np.abs(level)); turn = level + .007 * np.sin(a * 2 + 1); d = d - belt * (.0105 + .0035 * smoothstep(-.002, .002, turn) + .002 * np.sin(level * 420 + 4 * noise(p, .05, 37)))
    knot = smin(ellipsoid(p, [.062, WAIST - .002, .098], [.026, .019, .017]), ellipsoid(p, [.05, WAIST - .012, .104], [.014, .022, .014]), .008)
    tail = lambda cx, lean, half, long: smax(smax(np.abs(x - cx - lean * (WAIST - y)) - half, np.abs(y - WAIST + long * .5) - long * .5, .004), np.maximum(np.abs(d - .004) - .007, -z), .004)
    tails = np.minimum(tail(.05, .10, .017, .165), tail(.078, .22, .015, .125))
    knot = np.minimum(knot, tails); strap = np.abs((p - s2) @ np.array([.72, .69, 0], F)) - .017; strap = np.where((y > WAIST + .02) & (y < 1.46), strap, 1); on = 1 - smoothstep(-.003, .001, strap); d = d - .005 * on
    shade = .60 + .30 * np.maximum(np.maximum(fall, drag), gather) - .35 * edge * (1 - smoothstep(0, .012, -lap)) + .25 * trim
    return np.minimum(d, knot), np.maximum(belt, 1 - smoothstep(0, .004, knot)), on, shade

# ---------------------------------------------------------------- head
def hood(p):
    h = J["head"]; c = h + np.array([0, .1, .0], F); x, y, z = p[:, 0], p[:, 1], p[:, 2]
    # A sack of heavy cloth: rounded over the skull, slumping a little behind it and to one side.
    outer = ellipsoid(p, c + [0, .010, -.014], [.107, .132, .128]); outer = smin(outer, ellipsoid(p, c + [.012, -.045, -.080], [.078, .108, .070]), .09); outer = smin(outer, capsule(p, c + [0, .118, .075], c + [.006, .100, -.10], .014, .022), .045)
    outer = smin(outer, capsule(p, c + [0, -.09, -.026], c + [0, -.215, -.034], .100, .122), .08)
    back = smoothstep(.06, -.05, z - c[2]); round_ = np.arctan2(x, -(z - c[2]) + .10)
    crown = crease((y - c[1]) * 17 + 2.4 * np.abs(round_) + 1.5 * noise(p, .14, 12) + .6) * smoothstep(.13, .05, y - c[1])      # swags hung between the temples
    throat = crease(np.arctan2(x, z - c[2]) * 5.5 + 1.8 * noise(p, .10, 13)) * smoothstep(-.06, -.16, y - c[1])                      # gathered into the collar
    folds = np.maximum(crown * back, throat); outer = outer - .0085 * folds + .004 * noise(p, .08, 15)
    # The brow reaches past the plate, so the face always sits in its own shadow.
    outer = smin(outer, ellipsoid(p, c + [0, .012, .022], [.098, .124, .122]), .05)
    ahead = p.copy(); ahead[:, 0] *= 1 + 4.5 * np.clip(y - c[1] - .01, 0, .12)   # narrows to a soft point under the crown seam
    opening = ellipsoid(ahead, c + [0, -.012, .165], [.076, .116, .15]); d = smax(outer, -opening, .014)
    hem = smax(np.abs(opening - .006) - .008, np.maximum(outer - .004, -(z - c[2]) - .01), .008); return smin(d, hem, .006), folds

CLASP = np.array([-.062, 1.452, .094], F)
def cowl(p):
    """What closes the neck: a rolled collar in front, and behind it a thick fold that fills the nape down onto the mantle."""
    c = J["neck"] + np.array([0, .0, .004], F); q = p - c; r = np.hypot(q[:, 0] / 1.15, q[:, 2]); a = np.arctan2(q[:, 0], q[:, 2]); d = np.full(len(p), 9., F)
    for i, (y, R, t) in enumerate([(.050, .080, .027), (.018, .098, .029), (-.018, .108, .027)]):
        yy = y + .010 * np.sin(a * 2 + i * 1.9) + .010 * np.cos(a) * (i - 1.2); d = smin(d, np.hypot(r - R - .006 * np.sin(a * 3 + i * 2.3), (q[:, 1] - yy) * 1.05) - t, .018)
    nape = ellipsoid(p, c + [0, .012, -.070], [.098, .056, .044]); d = smin(d, nape - .006 * crease(q[:, 0] * 34 + 1.2 * noise(p, .07, 17)), .03)
    return d
def clasp(p):
    n = np.array([-.42, -.12, .9]); basis = axes(n); disc = cylinder(p, CLASP - n * .004, CLASP + n * .006, .021, None, .003)
    return smin(np.minimum(disc, torus(p, CLASP + n * .007, n, .0165, .0035)), sphere(p, CLASP + n * .006, .0075), .003) + 0 * basis[0, 0]

def face(p):
    c = J["head"] + np.array([0, .088, .024], F); d = ellipsoid(p, c, [.068, .104, .070])
    d = smin(d, capsule(p, c + [0, .07, .052], c + [0, -.058, .056], .015, .011), .05)     # faint central ridge
    slit = box(p, c + [0, .012, .078], [.0062, .050, .05], .005); return smax(d + noise(p, .05, 2) * .0008, -slit, .005), slit

# ---------------------------------------------------------------- parts
SIDES = (("L", LEG_L, ARM_L), ("R", LEG_R, ARM_R))
def body(p):
    d = torso(p)[0]
    for side, *_ in SIDES: d = smin(np.minimum(d, trousers(p, side)[0]), sleeve(p, side)[0], .022)
    return d
def hands(p): return np.minimum(hand(p, "L")[0], hand(p, "R")[0])
def boots(p): return np.minimum.reduce([f(p, side)[0] for side in "LR" for f in (lambda q, k: (shin(q, k),), boot)])
def head(p): return smin(hood(p)[0], cowl(p), .012)
def trim(p): return np.minimum(face(p)[0], clasp(p))

def pack(base, shade): return np.asarray(base) * 16 + np.clip(np.round(shade * 15), 0, 15).astype(int)
def painted(region, base, shade, ao): return dict(moss=region / 255 + .001, material=pack(base, np.clip(shade * (.55 + .45 * ao), 0, 1)))
def handed(p, left, right): return np.where(p[:, 0] > 0, left, right)

def paint_body(p, n, ao, cavity):
    t, belt, strap, shade = torso(p); fields, folds = [t - .003], [shade]; bases = [TUNIC, TROUSER, TROUSER, TUNIC, TUNIC]
    for f in (trousers, sleeve):
        for side in "LR": d, fold = f(p, side); fields.append(d); folds.append(.55 + .30 * fold + (.25 * np.exp(-((p - J['shin' + side] - [0, -.02, .06]) ** 2).sum(1) / .006) if f is trousers else 0))
    region = np.stack(fields, 1).argmin(1); base = np.choose(region, bases)
    base = np.where((region == 0) & (strap > .5), BOOT, base); base = np.where((region == 0) & (belt > .5), SASH, base)
    return painted(region, base, np.where((region == 0) & ((strap > .5) | (belt > .5)), .8, np.choose(region, folds)), ao)
def paint_hands(p, n, ao, cavity):
    band = np.where(p[:, 0] > 0, hand(p, "L")[1], hand(p, "R")[1]); return painted(handed(p, ARM_L, ARM_R), np.where(band > .5, WRAP, SKIN), .85 + .15 * noise(p, .02, 3), ao)
def paint_forearms(p, n, ao, cavity): return painted(handed(p, ARM_L, ARM_R), np.full(len(p), WRAP), np.full(len(p), .3), ao)
def paint_boots(p, n, ao, cavity):
    base, shade = np.full(len(p), WRAP), np.zeros(len(p))
    for side, sign in (("L", 1), ("R", -1)):
        mine = p[:, 0] * sign > 0; s = shin(p, side); b, sole, buckle, folds, belt = boot(p, side)
        kind = np.where(b < s, np.where(buckle < 0, METAL, np.where(sole < .0005, SOLE_LEATHER, BOOT)), WRAP); base = np.where(mine, kind, base)
        shade = np.where(mine, np.where(kind == WRAP, .3, .55 + .35 * folds + .2 * belt + .1 * noise(p, .04, 6)), shade)
    return painted(handed(p, LEG_L, LEG_R), base, shade, ao)
def paint_head(p, n, ao, cavity):
    h, folds = hood(p); region = np.where(h < cowl(p), HEAD, COWL); return painted(region, np.full(len(p), HOOD), .5 + .5 * folds, .5 + .5 * ao)
def paint_trim(p, n, ao, cavity):
    f, slit = face(p); k = clasp(p); base = np.where(k < f, METAL, np.where(slit < .002, SLIT, FACE)); return painted(np.where(k < f, COWL, HEAD), base, np.ones(len(p)), np.where(base == METAL, 1, ao))

def key(p):
    """The hook-key, in its own space: shaft along +Y, hook at the top opening towards +X, bow (handle ring) at the bottom."""
    shaft = cylinder(p, [0, -.5, 0], [0, .42, 0], .0115, .010, .004)
    for y, r in ((-.42, .019), (-.12, .017), (.14, .017), (.4, .02)):
        shaft = smin(shaft, torus(p, [0, y, 0], [0, 1, 0], .008, r * .55), .006)
    hook = polyline(p, spline([[0, .4, 0], [-.012, .5, 0], [.018, .59, 0], [.085, .615, 0], [.138, .57, 0], [.14, .5, 0], [.112, .468, 0]], 22), np.concatenate([np.full(11, .013), np.linspace(.013, .006, 11)]))
    bow = torus(p, [0, -.572, 0], [0, 0, 1], .062, .0105)
    bits = smin(box(p, [.034, .3, 0], [.03, .012, .006], .003), box(p, [.028, .255, 0], [.022, .009, .006], .003), .004)
    grip = -.004 * np.abs(np.sin((p[:, 1] * 60 + np.arctan2(p[:, 2], p[:, 0])))) * smoothstep(.13, .1, np.abs(p[:, 1] + .27))
    return smin(smin(shaft + grip, hook, .012), smin(bow, bits, .004), .008) + .0012 * noise(p, .03, 5)
def paint_key(p, n, ao, cavity):
    wear = np.clip(.5 + .5 * noise(p, .06, 3) + .5 * (1 - ao), 0, 1)
    return dict(moss=np.zeros(len(p)), material=pack(np.full(len(p), METAL), wear))

class Wrapped:
    """The bandages: not a field but strips, passed through the same writer. The coarse copy is what shadows and collisions would use."""
    def __init__(self, name, ao_field): self.name, self.ao_field, self.origin, self.voxel, self.collision_voxel = name, ao_field, [0, 0, 0], .01, .05
    def encode(self, full):
        vertices, normals, attributes, triangles, first = [], [], [], [], 0
        for side, leg, arm in SIDES:
            _, knee, ankle, *_ = leg_joints(side); _, elbow, wrist, *_, s = arm_joints(side)
            for region, limb, a, b, seed, options in ((leg, shin, between(knee, ankle, .13), between(knee, ankle, .80), 40 + s, dict(tail=.10)), (arm, forearm, between(elbow, wrist, -.02), between(elbow, wrist, 1.02), 60 + s, dict(width=.032, pitch=.021, segments=16, tail=.07 if side == "R" else 0))):
                strips = Strips(); wind(strips, lambda q: limb(q, side), a, b, FORWARD, seed, **options); v, n, shade, tris = strips.merged()
                if not full: tris = tris[::9]
                ao = ambient_occlusion(self.ao_field, v + n * .004, n, .1) if full else np.ones(len(v)); paint = painted(np.full(len(v), region), np.full(len(v), WRAP), shade, .5 + .5 * ao)
                attributes.append(np.stack([128 + 127 * ao, np.full(len(v), 128), np.clip(paint["moss"], 0, 1) * 255, paint["material"]], 1).astype(np.uint8)); vertices.append(v); normals.append(n); triangles.append(tris + first); first += len(v)
        return np.concatenate(vertices), np.concatenate(normals), np.concatenate(attributes), np.concatenate(triangles)
voxel_encode = kit._encode
kit._encode = lambda part, voxel, full: part.encode(full) if isinstance(part, Wrapped) else voxel_encode(part, voxel, full)

if __name__ == "__main__":
    out = pathlib.Path(__file__).resolve().parents[3] / "public/assets/player/ringer.tmsh.gz"
    whole = lambda p: np.minimum.reduce([body(p), head(p), trim(p), forearm(p, 'L'), forearm(p, 'R'), boots(p)])
    bake(out, [
        Part("body", body, [-.46, .36, -.24], [.46, 1.56, .24], voxel=.0156, collision_voxel=.05, ao_radius=.2, paint=paint_body, ao_field=whole),
        Wrapped("bandages", whole),
        Part("forearms", lambda p: np.minimum(forearm(p, "L"), forearm(p, "R")), [-.62, .92, -.09], [.62, 1.28, .09], voxel=.0140, collision_voxel=.05, ao_radius=.1, paint=paint_forearms),
        Part("hands", hands, [-.72, .8, -.09], [.72, 1.05, .12], voxel=.0070, collision_voxel=.05, ao_radius=.05, paint=paint_hands),
        Part("boots", boots, [-.26, -.02, -.12], [.26, .46, .24], voxel=.0120, collision_voxel=.05, ao_radius=.12, paint=paint_boots, ao_field=whole),
        Part("head", head, [-.2, 1.32, -.28], [.2, 1.88, .2], voxel=.0106, collision_voxel=.05, ao_radius=.16, paint=paint_head, ao_field=whole),
        Part("trim", trim, [-.12, 1.4, -.02], [.12, 1.78, .16], voxel=.0076, collision_voxel=.04, ao_radius=.05, paint=paint_trim),
        Part("key", key, [-.1, -.68, -.04], [.2, .66, .04], voxel=.0092, collision_voxel=.03, ao_radius=.08, paint=paint_key),
    ])

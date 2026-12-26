"""
Sculpts the player ("the Ringer") in the A-pose of src/player/skeleton.ts. Body space: +Y up, +Z forward, +X the figure's left.

    bun tools/sculpt/player/exportBind.ts && .venv/bin/python tools/sculpt/player/ringer.py [preview]

Attributes are packed for src/player/model.ts: moss channel = skinning region, material byte = base * 16 + shade (0..15).
"""
import json, pathlib, sys
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from kit import *

J = {k: np.array(v, F) for k, v in json.load(open(pathlib.Path(__file__).with_name("bind.json"))).items()}
TORSO, LEG_L, LEG_R, ARM_L, ARM_R, HEAD, COWL = range(7)
WRAP, TUNIC, SASH, HOOD, FACE, SLIT, BOOT, METAL = range(1, 9)

def along(p, a, b):
    """Fraction along a->b, distance from the axis, and angle round it."""
    ba = b - a; L = np.linalg.norm(ba); y = ba / L; x = np.cross(y, [0, 0, 1]); x /= np.linalg.norm(x); z = np.cross(x, y)
    q = p - a; return (q @ y) / L, np.hypot(q @ x, q @ z), np.arctan2(q @ z, q @ x), L

def wrap(p, a, b, pitch, height, seed, lean=1.0):
    """Overlapping bandage turns: a sawtooth that spirals along the limb and wanders a little. 0..1 profile."""
    t, _, angle, L = along(p, a, b)
    turn = t * L / pitch + lean * angle / (2 * np.pi) + .22 * noise(p, .09, seed) + .1 * np.sin(angle * 2 + seed)
    f = turn - np.floor(turn)
    return f * (1 - smoothstep(.88, 1.0, f))

def bulge(p, points, radii, k=.03):
    d = capsule(p, points[0], points[1], radii[0], radii[1])
    for i in range(1, len(points) - 1): d = smin(d, capsule(p, points[i], points[i + 1], radii[i], radii[i + 1]), k)
    return d

def leg(p, side):
    s = 1 if side == "L" else -1
    hip, knee, ankle, ball = J["thigh" + side], J["shin" + side], J["foot" + side], J["toe" + side]
    mid = lambda a, b, t: a + (b - a) * t
    out = np.array([s, 0, 0], F); fwd = np.array([0, 0, 1], F)
    d = bulge(p, [hip + out * .012 + [0, .02, 0], mid(hip, knee, .45) + fwd * .012 + out * .006, knee + fwd * .004], [.083, .066, .047])
    d = smin(d, bulge(p, [knee + fwd * .004, mid(knee, ankle, .3) - fwd * .014 + out * .005, mid(knee, ankle, .68) - fwd * .004, ankle + [0, .01, 0]], [.047, .053, .037, .031]), .03)
    d = smin(d, ellipsoid(p, knee + fwd * .022, [.035, .045, .03]), .03)
    w = np.where(p[:, 1] > knee[1], wrap(p, hip, knee, .052, 1, 3 + s, s), wrap(p, knee, ankle, .04, 1, 9 + s, -s))
    fade = smoothstep(hip[1] - .02, hip[1] - .1, p[:, 1]) * smoothstep(ankle[1] - .02, ankle[1] + .04, p[:, 1])
    d = d - .0065 * w * fade
    # soft split-toed boot
    heel = ankle + [0, -.042, -.03]; toe = ball + [0, -.001, .06]
    boot = bulge(p, [heel, ankle + [0, -.034, .045], ball + [0, .004, 0]], [.033, .036, .027], .03)
    big = capsule(p, ball + [-s * .014, .002, -.01], toe + [-s * .012, -.002, .012], .022, .015)
    rest = capsule(p, ball + [s * .014, .002, -.01], toe + [s * .014, -.003, -.004], .023, .015)
    boot = smin(boot, smin(big, rest, .006), .02)
    boot = smin(boot, capsule(p, ankle + [0, -.01, 0], ankle + [0, .045, -.002], .035, .036), .02)
    boot = smax(boot, -(p[:, 1] - .003), .008)
    strap = np.abs(along(p, ankle + np.array([0, .02, -.03], F), ball + np.array([0, 0, -.03], F))[0] - .55)
    boot = boot - .004 * (1 - smoothstep(.1, .16, strap))
    return smin(d, boot, .012), boot - d, w

def arm(p, side):
    s = 1 if side == "L" else -1
    shoulder, elbow, wrist, knuckle, tip = (J[n + side] for n in ("upperArm", "forearm", "hand", "fingers", "fingerTips"))
    mid = lambda a, b, t: a + (b - a) * t
    axis = (wrist - elbow) / np.linalg.norm(wrist - elbow)
    d = bulge(p, [shoulder, mid(shoulder, elbow, .4), elbow], [.047, .042, .032], .02)
    d = smin(d, bulge(p, [elbow, mid(elbow, wrist, .3), mid(elbow, wrist, .75), wrist], [.032, .037, .028, .023], .02), .02)
    w = np.where((p - elbow) @ axis < 0, wrap(p, shoulder, elbow, .044, 1, 21 + s, s), wrap(p, elbow, wrist, .036, 1, 31 + s, -s))
    d = d - .0058 * w * smoothstep(-.02, .06, (p - shoulder) @ axis)
    # hand: palm faces the thigh, so its flat normal is across, its width runs front to back
    side_axis = np.cross(axis, [0, 0, 1]).astype(F); side_axis /= np.linalg.norm(side_axis)
    basis = np.stack([side_axis, axis, np.array([0, 0, 1], F)], 1)
    palm = box(p, mid(wrist, knuckle, .56), [.0145, .046, .036], .013, basis)
    d = smin(d, palm, .022)
    end = tip + axis * .04
    for i, (z, reach) in enumerate([(.027, .92), (.009, 1.03), (-.009, .97), (-.026, .8)]):
        offset = np.array([0, 0, z], F); root = knuckle + offset
        d = smin(d, capsule(p, root - axis * .012, root + (end - knuckle) * reach, .0105, .0085), .007)
    thumb = J["thumb" + side]
    d = smin(d, bulge(p, [mid(wrist, knuckle, .12) + [0, 0, .016], thumb + [0, 0, .012], thumb + axis * .046 + [0, 0, .026]], [.015, .0125, .009], .012), .01)
    return d, w

def torso(p):
    hips, s1, s2, s3, neck = J["hips"], J["spine1"], J["spine2"], J["spine3"], J["neck"]
    d = ellipsoid(p, hips + [0, .0, -.004], [.132, .105, .098])
    d = smin(d, ellipsoid(p, s1 + [0, .03, .0], [.1, .12, .078]), .07)
    d = smin(d, ellipsoid(p, s3 + [0, .0, .002], [.128, .15, .096]), .06)
    d = smin(d, capsule(p, s3 + [.1, .1, -.004], s3 + [-.1, .1, -.004], .055), .05)
    d = smin(d, capsule(p, neck - [0, .06, 0], J["head"], .05, .044), .03)
    m = mirror_x(p)
    folds = .5 + .5 * np.sin((p[:, 1] * 1.0 + .9 * m[:, 0] * np.sign(p[:, 2] + .001)) * 120 + 3 * noise(p, .12, 4))
    d = d - .0035 * folds * smoothstep(s1[1] - .02, s2[1], p[:, 1])
    # crossed chest straps carry the key; wound sash at the waist
    strap = np.abs((p - s2) @ (np.array([.72, .69, 0], F))) - .022
    d = d - .006 * (1 - smoothstep(-.004, .004, strap)) * smoothstep(s1[1] + .04, s1[1] + .06, p[:, 1])
    y = p[:, 1] - (s1[1] + .008) - .02 * p[:, 0] / .13
    turns = (y / .024) - np.floor(y / .024)
    belt = 1 - smoothstep(.034, .042, np.abs(y))
    d = d - belt * (.013 + .004 * np.sin(np.pi * turns))
    knot = smin(ellipsoid(p, s1 + [.055, .0, .096], [.026, .02, .016]), capsule(p, s1 + [.055, -.01, .1], s1 + [.075, -.1, .108], .013, .008), .01)
    return smin(d, knot, .008), np.maximum(belt, 1 - smoothstep(0, .006, knot)), 1 - smoothstep(-.004, .004, strap), folds

def hood(p):
    h = J["head"]; c = h + np.array([0, .1, .0], F)
    outer = ellipsoid(p, c + [0, .006, -.012], [.112, .142, .134])
    # a small flame: the peak sweeps up and back
    peak = polyline(p, spline([c + [0, .07, -.03], c + [0, .128, -.085], c + [0, .148, -.15], c + [0, .134, -.2]], 9), np.linspace(.082, .012, 9))
    outer = smin(outer, peak, .085)
    # the sides fall to the shoulders
    outer = smin(outer, capsule(p, c + [0, -.09, -.03], c + [0, -.2, -.022], .098, .092), .06)
    m = mirror_x(p)
    sweep = np.arctan2(p[:, 1] - c[1] + .02, -(p[:, 2] - c[2]) + .16)
    folds = np.sin(sweep * 15 + 2.2 * noise(p, .16, 12) + m[:, 0] * 14)
    outer = outer - .0042 * folds * smoothstep(.05, -.03, p[:, 2] - c[2])
    opening = ellipsoid(p, c + [0, -.012, .135], [.079, .118, .15])
    d = smax(outer, -opening, .012)
    rim = np.abs(opening) - .012
    d = smin(d, smax(np.maximum(outer - .006, np.abs(opening) - .009), -p[:, 2] + c[2] - .03, .01), .01)
    return d, folds

def cowl(p):
    c = J["neck"] + np.array([0, .0, .004], F); q = p - c; r = np.hypot(q[:, 0] / 1.18, q[:, 2]); a = np.arctan2(q[:, 0], q[:, 2])
    d = np.full(len(p), 9., F)
    for i, (y, R, t) in enumerate([(.045, .078, .026), (.014, .1, .03), (-.024, .118, .03)]):
        yy = y + .011 * np.sin(a * 2 + i * 1.9) + .012 * np.cos(a) * (i - 1.4)
        ring = np.hypot(r - R - .006 * np.sin(a * 3 + i * 2.3), (q[:, 1] - yy) * 1.12) - t
        d = smin(d, ring, .02)
    return d

def face(p):
    c = J["head"] + np.array([0, .088, .028], F)
    d = ellipsoid(p, c, [.0745, .112, .077])
    d = smin(d, capsule(p, c + [0, .075, .058], c + [0, -.062, .062], .016, .012), .05)     # faint central ridge
    slit = box(p, c + [0, .012, .085], [.0062, .052, .05], .005)
    brow = noise(p, .05, 2) * .0008
    return smax(d + brow, -slit, .005), slit

def body(p):
    a, _ = arm(p, "L"); b, _ = arm(p, "R"); l, _, _ = leg(p, "L"); r, _, _ = leg(p, "R"); t = torso(p)[0]
    legs = np.minimum(l, r)
    return smin(smin(t, legs, .035), np.minimum(a, b), .03)
def head(p):
    return np.minimum(smin(hood(p)[0], cowl(p), .02), face(p)[0])

def pack(base, shade): return np.asarray(base) * 16 + np.clip(np.round(shade * 15), 0, 15).astype(int)

def paint_body(p, n, ao, cavity):
    la, lboot, lw = leg(p, "L"); ra, rboot, rw = leg(p, "R"); aL, wL = arm(p, "L"); aR, wR = arm(p, "R"); t, belt, strap, folds = torso(p)
    regions = np.stack([t - .004, la, ra, aL, aR], 1); region = regions.argmin(1)
    w = np.choose(region, [folds, lw, rw, wL, wR]); base = np.where(region == 0, TUNIC, WRAP)
    boot = np.where(region == 1, lboot, np.where(region == 2, rboot, 1)); base = np.where(boot < .002, BOOT, base); w = np.where(boot < .002, .5 + .5 * n[:, 1], w)
    base = np.where((region == 0) & (belt > .5), SASH, base); base = np.where((region == 0) & (strap > .5) & (belt < .5) & (p[:, 1] > J["spine1"][1] + .05), BOOT, base)
    return dict(moss=region / 255 + .001, material=pack(base, w * (.55 + .45 * ao)))
def paint_head(p, n, ao, cavity):
    h, folds = hood(p); c = cowl(p); f, slit = face(p); region = np.where(np.minimum(h, f) < c, HEAD, COWL)
    base = np.where(f < np.minimum(h, c), np.where(slit < .0035, SLIT, FACE), HOOD); shade = np.where(base == HOOD, .5 + .3 * folds, 1.0)
    return dict(moss=region / 255 + .001, material=pack(base, np.clip(shade, 0, 1)))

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

if __name__ == "__main__":
    out = pathlib.Path(__file__).resolve().parents[3] / "public/assets/player/ringer.tmsh.gz"
    whole = lambda p: np.minimum(body(p), head(p))
    bake(out, [
        Part("body", body, [-.75, -.02, -.22], [.75, 1.62, .26], voxel=.0132, collision_voxel=.05, ao_radius=.22, paint=paint_body, ao_field=whole),
        Part("head", head, [-.22, 1.3, -.32], [.22, 1.92, .22], voxel=.0112, collision_voxel=.05, ao_radius=.16, paint=paint_head, ao_field=whole),
        Part("key", key, [-.1, -.68, -.04], [.2, .66, .04], voxel=.0092, collision_voxel=.03, ao_radius=.08, paint=paint_key),
    ])

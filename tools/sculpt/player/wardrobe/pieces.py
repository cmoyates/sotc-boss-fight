"""
The solid things the Ringer is made of, as distance fields with all their fine detail: hand, boot, mask, clasp, buckle, pouch, knot, crook.
Only the left hand and boot exist; the right ones are mirrored. Every piece has `field(p, fine)` (fine = with creases and stitches, which end up
in the normal map) and `paint(p, n)` -> linear albedo, roughness, material.
"""
from garments import *
from ringer import key as _old_key, CLASP

LINEN, TWILL, WOOL, SASH, BANDAGE, LEATHER, SOLE, SKIN, BONE, METAL, VOID = range(11)
rgb = lambda text: np.array([(c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4) for c in (int(text[i:i + 2], 16) / 255 for i in (0, 2, 4))])
COLOUR = {LINEN: rgb("4e4d50"), TWILL: rgb("5d4c3c"), WOOL: rgb("c63a1d"), SASH: rgb("8f2a1a"), BANDAGE: rgb("a99a80"), LEATHER: rgb("4d3625"), SOLE: rgb("2c211a"), SKIN: rgb("a9785c"), BONE: rgb("d8ccb4"), METAL: rgb("9a6d3a"), VOID: rgb("050406")}
mix = lambda a, b, t: a + (b - a) * np.asarray(t)[..., None]
def groove(d, width): return np.exp(-(d / width) ** 2)
def arc(p2, a, b, c, n=14):
    """Distance in a plane to a bent line through three points."""
    t = np.linspace(0, 1, n)[:, None]; a, b, c = map(np.asarray, (a, b, c)); pts = (1 - t) ** 2 * a + 2 * t * (1 - t) * (2 * b - (a + c) / 2) + t ** 2 * c; d = np.full(len(p2), 9.)
    for i in range(n - 1): e = pts[i + 1] - pts[i]; q = p2 - pts[i]; h = np.clip(q @ e / (e @ e), 0, 1); d = np.minimum(d, np.hypot(*(q - h[:, None] * e).T))
    return d

# ---------------------------------------------------------------- hand (left)
WRIST, KNUCKLE = J["handL"].astype(float), J["fingersL"].astype(float); ALONG = J["handL"] - J["forearmL"]; ALONG = (ALONG / np.linalg.norm(ALONG)).astype(float); PALM = np.cross(ALONG, FORWARD).astype(float); PALM /= np.linalg.norm(PALM)
HAND_FRAME = np.stack([PALM, ALONG, FORWARD.astype(float)], 1)
def hand_space(p): return (p - WRIST) @ HAND_FRAME  # x towards the palm, y to the fingertips, z to the thumb side
KNUCKLE_Y = float((KNUCKLE - WRIST) @ ALONG)
#        z at the root, z at the tip, length, radius, where the middle joint sits
FINGERS = [(.0300, .0385, .0790, .0091, .0425), (.0102, .0128, .0880, .0095, .0460), (-.0098, -.0118, .0825, .0091, .0435), (-.0285, -.0350, .0655, .0079, .0345)]
def finger_bones(f):
    z0, z1, long, r, middle = f; at = lambda y, x: np.array([x, KNUCKLE_Y + y, z0 + (z1 - z0) * y / long]); return [at(-.014, -.0025), at(0, -.0030), at(middle, -.0015), at(middle + (long - middle) * .52, .0004), at(long - r * .8, .0022)]
THUMB = [np.array(v) for v in ((.0055, .014, .021), (.0085, .037, .0385), (.0095, .0665, .0525), (.0100, .0900, .0600))]
def digit(q, joints, r, fine, nail_width, root):
    a, b, c, d = joints[-4:] if root else joints; k = .0035
    out = capsule(q, a, b, r * 1.10, r * 1.00); out = smin(out, capsule(q, b, c, r * .97, r * .93), k); out = smin(out, capsule(q, c, d, r * .90, r * .80), k)
    for j, w in ((b, 1.08), (c, 1.00)): out = smin(out, sphere(q, j + [-.0006, 0, 0], r * w), .004)
    axis = d - c; axis /= np.linalg.norm(axis); side = np.cross(axis, [1., 0, 0] if root else THUMB_BACK * -1); side /= np.linalg.norm(side); front = np.cross(side, axis)  # front looks to the palm
    if front @ np.array([1., 0, 0] if root else -THUMB_BACK) < 0: front = -front
    out = smin(out, ellipsoid(q @ np.stack([front, axis, side], 1), np.array([c + (d - c) * .72]) @ np.stack([front, axis, side], 1) + [r * .22, 0, 0], [r * .80, r * 1.15, r * .80]), .004)       # the pad
    local = q - d; x, y, z = local @ front, local @ axis, local @ side; w = nail_width
    # Nail: a curved plate set into the back of the tip, with a wall round it and a free edge.
    bed = np.maximum(np.abs(z) / w, np.where(y < 0, -(y + .0010) / .0098, (y + .0010) / (r * .82 + .0004))); plate_height = -r * .80 + .22 * r * (z / w) ** 2 - .0001 + .42 * np.clip(y + .001, 0, 1) ** 2 / r
    shape = (np.abs(z) / w) ** 4 + (np.clip(-(y - .001) / .0105, 0, 2)) ** 4 + (np.clip((y - .001) / (r * .62), 0, 2)) ** 5; on = smoothstep(1.25, .80, shape) * (x < 0); wall = groove(shape - 1.35, .30) * (x < 0) * (y < r * .45)
    out = out + .0006 * wall; plate = smax(-x + plate_height - .0002, np.maximum(np.abs(z) - w, np.maximum(-y - .0098, y - r * .80)), .0012) * .0 + smax(np.abs(x - plate_height - .0005) - .0005, (shape - 1) * .0025, .0004)
    out = np.minimum(out, plate)
    if fine:
        for j, rows, deep in ((b, (-.0030, -.0008, .0014, .0034), 1.), (c, (-.0018, .0002, .0020), .8)):   # knuckle wrinkles behind, creases in front
            l = q - j; ax = (d - b) / np.linalg.norm(d - b); h, f = l @ ax, l @ front; rough_ = .0009 * noise(q, .004, 5); behind = smoothstep(-r * .15, -r * .8, f); before = smoothstep(r * .1, r * .7, f)
            for row in rows: out = out + .00028 * deep * groove(h - row * (1 + .3 * (l @ side) / r) - rough_, .00042) * behind
            out = out + .00050 * deep * (groove(h - .0006 - rough_, .00055) + .6 * groove(h + .0018 - rough_, .0004)) * before
        if root: l = q - a; out = out + .0005 * groove(l @ (b - a) / np.linalg.norm(b - a) - .0145, .0006) * smoothstep(.1 * r, .6 * r, l @ front)
    return out, on * (x < plate_height + .0016)
THUMB_BACK = np.array([-.62, .10, .78]); THUMB_BACK /= np.linalg.norm(THUMB_BACK)

def bands(q):
    """The bandage that crosses the palm: twice round the hand, once round the wrist."""
    x, y, z = q.T; a = np.abs(y - .010 - .06 * z); b = np.abs((y - .050) - .42 * z + .05 * x * 2); c = np.abs((y - .058) + .10 * z - .1 * x); return a - .0125, np.where(y < .078, b - .0095, 1), np.where(y < .080, c - .0085, 1)
def hand_parts(p, fine=True):
    q = hand_space(np.asarray(p, float)); x, y, z = q.T
    width = curve(y, [-.03, 0, .025, .055, .088, .105], [.0245, .0255, .034, .0415, .0405, .036]); thick = curve(y, [-.03, 0, .025, .055, .088, .105], [.0195, .0185, .0185, .0155, .0125, .0105]); middle = curve(y, [-.03, 0, .03, .088], [.0, .0, .0015, .0005])
    round_ = ((np.abs(x + .001) / thick) ** 2.5 + (np.abs(z - middle) / width) ** 2.5) ** .4; d = (round_ - 1) * np.minimum(thick, width) * .9; d = smax(smax(d, y - KNUCKLE_Y - .008, .012), -y - .036, .006)
    d = smin(d, ellipsoid(q, [.0085, .034, .0225], [.0125, .030, .0165]), .010); d = smin(d, ellipsoid(q, [.0085, .040, -.0245], [.0115, .033, .0125]), .010)       # the balls of thumb and little finger
    palm = d; d = smax(d, -ellipsoid(q, [.0245, .055, .001], [.0110, .026, .015]), .012)
    nail = np.zeros(len(q))
    for i, f in enumerate(FINGERS):
        joints = finger_bones(f); one, plate = digit(q, joints, f[3], fine, f[3] * .66, True); d = smin(d, one, .0042); nail = np.maximum(nail, plate); d = smin(d, sphere(q, joints[1] + [-.0025, 0, 0], f[3] * 1.12), .007)
        d = smin(d, capsule(q, [-.0125, .012, f[0] * .35], joints[1] + [-.0068, 0, 0], .0022, .0030), .007)  # tendons on the back of the hand
    one, plate = digit(q, THUMB, .0112, fine, .0076, False); d = smin(d, one, .009); nail = np.maximum(nail, plate); d = smin(d, capsule(q, [.003, .030, .020], [.002, .070, .030], .0055, .004), .012)   # and the web beside it
    if fine:
        inner = smoothstep(.004, .010, x) * smoothstep(.0, .012, y); flat = np.stack([y, z], 1); wander = .0012 * noise(q, .012, 8)
        for a, b, c, deep in (((.018, .012), (.040, .006), (.062, .034), .0011), ((.052, -.030), (.066, .002), (.064, .036), .0009), ((.066, -.034), (.077, -.010), (.084, .020), .0009)): d = d + deep * groove(arc(flat, a, b, c) + wander, .0011) * inner
        vein = np.minimum(np.abs(noise(q * [1, .55, 1.], .020, 61)), 1); d = d - .0007 * groove(vein, .16) * smoothstep(-.004, -.009, x) * smoothstep(.0, .02, y) * smoothstep(.10, .08, y) + .00010 * noise(q, .0016, 9)
    palm = smin(palm, ellipsoid(q, [.0, .058, .004], [.014, .034, .037]), .010); level = [smax(palm - t, edge, .0010) for t, edge in zip((.0022, .0019, .0030), bands(q))]; cloth = np.minimum.reduce(level)
    return d, cloth, nail, q
def hand_field(p, fine=True):
    d, cloth, _, q = hand_parts(p, fine); k = .0006 * noise(q, .007, 12) if fine else 0; return np.minimum(d, cloth + k)
def hand_paint(p, n):
    d, cloth, nail, q = hand_parts(p); x, y, z = q.T; wrapped = cloth < d; skin = np.tile(COLOUR[SKIN], (len(p), 1)); red = mix(skin, skin * [1.10, .72, .62], .0 + .75 * smoothstep(.012, .004, np.min([np.linalg.norm(q - j, axis=1) for f in FINGERS for j in (finger_bones(f)[2], finger_bones(f)[4])] + [np.linalg.norm(q - THUMB[2], axis=1), np.linalg.norm(q - THUMB[3], axis=1)], 0)))
    pale = smoothstep(.002, .010, x); skin = mix(red, red * [1.12, 1.06, 1.02], pale * .5) * (1 + .10 * noise(p, .012, 4) + .06 * noise(p, .003, 5))[:, None]
    dirt = np.clip(.45 + .7 * noise(p, .018, 6) + .5 * noise(p, .005, 7), 0, 1) * smoothstep(.01, .10, y); skin = mix(skin, rgb("5a4433"), .42 * dirt); skin = mix(skin, skin * [1.12, 1.0, .95] + .03, nail * .8); under = groove(nail - .45, .22); skin = mix(skin, rgb("3a281e"), .55 * under)
    cloth_ = COLOUR[BANDAGE] * (.80 + .16 * noise(p, .02, 9) + .10 * noise(p, .004, 10))[:, None]; cloth_ = mix(cloth_, rgb("6f5b43"), np.clip(.35 + .6 * noise(p, .025, 11), 0, .8) * smoothstep(-.002, .006, x)); edge = np.min([np.abs(e) for e in bands(q)], 0); cloth_ = cloth_ * (1 - .35 * groove(edge, .0012))[:, None]
    return np.where(wrapped[:, None], cloth_, skin), np.where(wrapped, .92, .62 - .22 * nail + .10 * dirt), np.where(wrapped, BANDAGE, SKIN)

# ---------------------------------------------------------------- boot (left)
FOOT, SHIN_ = J["footL"].astype(float), J["shinL"].astype(float); BOOT_X = FOOT[0]; BOOT_HIGH = .205
def dashes(s, across, pitch=.0052, wide=.00085):
    """Thread: short raised stitches with a hole between two of them."""
    t = (s / pitch) % 1 - .5; return np.exp(-(across / wide) ** 2) * smoothstep(.40, .28, np.abs(t)), np.exp(-((np.abs(t) - .5) * pitch / .0007) ** 2 - (across / .0009) ** 2)
def boot_parts(p, fine=True):
    p = np.asarray(p, float); c = np.array([BOOT_X, 0, 0]); y = p[:, 1]; flat = p.copy(); flat[:, 1] = 0; turn = np.arctan2(p[:, 2] - .0, p[:, 0] - c[0])
    outline = lambda grow: bulge(flat, [c + [0, 0, -.044], c + [.004, 0, .04], c + [.004, 0, .118], c + [-.006, 0, .168]], [.034 + grow, .031 + grow, .045 + grow, .034 + grow], .03)
    upper = bulge(p, [c + [0, .05, -.04], c + [0, .066, .02], c + [.002, .046, .085], c + [0, .033, .13], c + [-.005, .028, .168]], [.036, .041, .04, .036, .03], .03)
    upper = smin(upper, bulge(p, [c + [0, .06, -.012], FOOT + [0, .05, -.006], between(SHIN_, FOOT, .66) + [0, 0, -.003]], [.042, .043, .054], .02), .03)
    # Worn-in creases: across the instep where it bends, and rings where the shaft has sagged. Sharp valleys, soft backs.
    bend = noise(p, .03, 14); wave = lambda x: 1 - np.abs(np.sin(x)) ** .6; shaft = wave((y - .1) * 74 + 1.7 * np.sin(turn + .6) + 1.2 * noise(p, .05, 14)) * smoothstep(.066, .09, y) * smoothstep(.172, .15, y)
    instep = wave((p[:, 2] - .10 + .22 * (y - .05)) * 150 + 1.6 * bend + 1.2 * np.abs(p[:, 0] - c[0]) * 40) * smoothstep(.055, .075, p[:, 2]) * smoothstep(.135, .115, p[:, 2]) * smoothstep(.030, .048, y)
    # The straps pull the shaft taut. Space their stitches by arc length.
    clearance = np.minimum(np.abs(y - .092 - (p[:, 2] - .01) * .10), np.abs(y - .131 - (p[:, 2] - .01) * .02))
    shaft *= smoothstep(.009, .022, clearance)
    upper = upper - .0070 * shaft - .0022 * instep + .0014 * noise(p, .035, 16)
    top = BOOT_HIGH + .008 * np.sin(turn * 2 + 1) + .0035 * np.sin(turn * 5 + .4); fold = y - top + .017; upper = upper - .0065 * (1 - smoothstep(.0145, .0195, np.abs(fold))) - .0018 * noise(p, .03, 19) * smoothstep(.16, .18, y); upper = smax(upper, y - top, .004); upper = smax(upper, outline(.004) - 1.1 * np.clip(y - .040, 0, 1), .012); upper = smax(upper, .013 + .010 * smoothstep(.10, .20, p[:, 2]) - y, .004)
    # Pieces of leather: toe cap, heel counter; both overlap the vamp by their own thickness.
    side = p[:, 0] - c[0]; cap_line = p[:, 2] - .134 + 7 * side ** 2; heel_line = -(p[:, 2] + .012) - .30 * (y - .03) * -1; height_line = y - .098; heel_line = np.minimum(heel_line, -height_line)
    capped = smoothstep(-.0006, .0006, cap_line); heeled = smoothstep(-.0006, .0006, heel_line); upper = upper - .0014 * np.maximum(capped, heeled)
    straps = []
    for base, lean in ((.092, .10), (.131, .02)): s = (y - base) - (p[:, 2] - .01) * lean; on = (1 - smoothstep(.0088, .0098, np.abs(s))); straps.append((s, on)); upper = upper - .0030 * on * 1.0
    pale = np.zeros(len(p)); mark = np.zeros(len(p)); strap_on = np.maximum(straps[0][1], straps[1][1])
    if fine:
        for line, along_, on in ((cap_line - .0036, side, 1 - strap_on), (heel_line - .0036, np.where(-height_line < heel_line + .0001, p[:, 2], y), 1 - strap_on), (straps[0][0] - .0066, turn * .048, strap_on), (straps[0][0] + .0066, turn * .048, strap_on), (straps[1][0] - .0066, turn * .048, strap_on), (straps[1][0] + .0066, turn * .048, strap_on), (fold + .013, turn * .055, np.ones(len(p)))):
            up, hole = dashes(along_, line); upper = upper - (.0005 * up - .0005 * hole) * on; pale = np.maximum(pale, up * on); mark = np.maximum(mark, hole * on)
        upper = upper + .0009 * groove(np.where(p[:, 2] < -.02, side, 1), .0009)          # back seam
        upper = upper + .00035 * noise(p, .005, 21) + .0006 * np.clip(noise(p * [1, 2.2, 1], .010, 22), 0, 1)
    welt = np.abs(y - .0255); upper = upper + .0030 * (1 - smoothstep(0, .005, welt))
    lift = .010 * smoothstep(.012, .03, p[:, 2]) * smoothstep(.085, .06, p[:, 2]) + .008 * smoothstep(.15, .21, p[:, 2]); edge = outline(.0045); sole = smax(edge, np.maximum(y - .0225, lift + .001 - y), .0035)
    if fine:
        run = np.where(np.abs(side) > .030, p[:, 2], side); up, hole = dashes(run, edge + .0055, .0070, .0011); top_face = smoothstep(.0205, .0222, y) * (y < .0240); sole = sole - .0007 * up * top_face + .0006 * hole * top_face; pale = np.maximum(pale, up * top_face)
        rim = smoothstep(-.004, -.001, edge); sole = sole + (.0007 * groove(y - .0135, .0012) + .0004 * noise(p * [1, 3, 1], .006, 23) + .0014 * np.clip(noise(p, .012, 24) - .25, 0, 1)) * rim + .0016 * smoothstep(.3, .5, np.abs(((p[:, 2] + .3) / .016) % 1 - .5) * 2) * (y < .012) * (edge < -.006)
    buckles = np.minimum(*(frame_buckle(p, base) for base in (.0040, .0422))); return upper, sole, buckles, dict(shaft=shaft, instep=instep, strap=strap_on, pale=pale, mark=mark, capped=np.maximum(capped, heeled), fold=smoothstep(-.02, -.012, fold), edge=edge)
def frame_buckle(p, up):
    q = p - (FOOT + [.0475 + up * .02, .010 + up * 1.02, .010 + .0]); q = q @ euler(-.08, 0, .02 - up * .9); o = box(q, [0, 0, 0], [.0022, .0108, .0088], .0012); o = smax(o, -box(q, [0, 0, 0], [.01, .0080, .0060], .001), .0012); return np.minimum(o, capsule(q, [.0012, 0, -.0075], [.0024, .0008, .0082], .0012, .0009))
def boot_field(p, fine=True): u, s, b, _ = boot_parts(p, fine); return np.minimum(smin(u, s, .0015), b)
def boot_paint(p, n):
    u, s, b, f = boot_parts(p); material = np.where(b < np.minimum(u, s) + .0002, METAL, np.where(s < u, SOLE, LEATHER)); y = p[:, 1]; worn = np.clip(.35 + .55 * noise(p, .03, 31) + .35 * noise(p, .008, 32) - .9 * f["shaft"] * .0, 0, 1)
    leather = COLOUR[LEATHER] * (.86 + .22 * noise(p, .05, 33) + .12 * noise(p, .007, 34))[:, None]; hollow = np.maximum(f["shaft"], f["instep"]); ridge = np.clip(1 - hollow * 2.2, 0, 1); leather = leather * (.70 + .45 * ridge)[:, None]
    scuff = worn * np.maximum(np.maximum(smoothstep(.13, .19, p[:, 2]), smoothstep(-.05, -.075, p[:, 2])), .30) * ridge; leather = mix(leather, rgb("8a6a4b"), .75 * scuff); leather = mix(leather, leather * .72, f["strap"] * .8); leather = mix(leather, rgb("8d7a5c"), .8 * f["pale"]); leather = leather * (1 - .6 * f["mark"])[:, None]
    sole_ = COLOUR[SOLE] * (1 + .3 * noise(p, .01, 35))[:, None]; sole_ = mix(sole_, rgb("8d7a5c"), .7 * f["pale"]); dust = np.clip(smoothstep(.10, .0, y) * .75 + .35 * noise(p, .025, 36) * smoothstep(.16, .02, y), 0, 1); base = np.where((material == SOLE)[:, None], sole_, np.where((material == METAL)[:, None], COLOUR[METAL] * .8, leather))
    return mix(base, rgb("8f7a5c"), .50 * dust), np.where(material == METAL, .42, np.clip(.62 - .16 * ridge + .16 * worn + .25 * dust, .3, .95)), material

# ---------------------------------------------------------------- mask, clasp, buckle, pouch, knot
FACE = J["head"].astype(float) + [0, .082, .014]
def mask_parts(p, fine=True):
    q = np.asarray(p, float) - FACE; x, y, z = q.T; wide = curve(y, [-.11, -.08, -.03, .03, .08, .115], [.030, .044, .061, .067, .058, .036])
    d = (np.hypot(x / wide, z / .072) - 1) * .058; d = smax(d, np.hypot(y / .112, np.clip(z, 0, 1) / .16) * .112 - .108, .018)
    d = smin(d, capsule(q, [0, .070, .060], [0, -.050, .066], .010, .0075), .045); # one faint ridge down the middle
    slit = box(q, [0, .004, .088], [.0021, .043, .05], .0020); crack = np.zeros(len(q))
    if fine:
        lines = np.minimum(np.abs(noise(q * [1, .6, 1], .050, 41) + .12), 1); where = smoothstep(.0, .35, noise(q, .06, 42)); crack = groove(lines, .018) * where; d = d + .0010 * crack + .00022 * noise(q, .016, 43) + .00005 * noise(q, .0025, 44)
    d = smax(d, -slit, .0016); d = smax(d, -(z - .004), .003); return d, slit, crack, q
def mask_field(p, fine=True): return mask_parts(p, fine)[0]
def mask_paint(p, n):
    d, slit, crack, q = mask_parts(p); base = COLOUR[BONE] * (.90 + .10 * noise(p, .03, 45) + .06 * noise(p, .006, 46))[:, None]; stain = np.clip(.25 + .7 * noise(p * [1, .4, 1], .02, 47), 0, 1) * smoothstep(.02, -.09, q[:, 1]) + .35 * smoothstep(.045, .066, np.abs(q[:, 0]))
    base = mix(base, rgb("8a7355"), .5 * np.clip(stain, 0, 1)); base = mix(base, rgb("3b2c20"), .8 * crack); inside = slit < .0012; return np.where(inside[:, None], COLOUR[VOID], base), np.where(inside, .95, .50 + .12 * noise(p, .01, 48)), np.where(inside, VOID, BONE)

def clasp_field(p, fine=True):
    n = np.array([-.42, -.12, .9]); n /= np.linalg.norm(n); q = (np.asarray(p, float) - CLASP) @ axes(n); r, a = np.hypot(q[:, 0], q[:, 2]), np.arctan2(q[:, 2], q[:, 0]); d = np.maximum(np.abs(q[:, 1] - .001) - .0042, r - .0215) - .001; d = smin(d, np.hypot(r - .0185, q[:, 1] - .0055) - .0028, .002)
    if fine: d = d - .0012 * np.exp(-((r - .0125) / .004) ** 2) * (.5 + .5 * np.cos(a * 7)) - .0005 * np.cos(a * 36) * smoothstep(.0165, .018, r) + .0003 * noise(p, .003, 51)
    return smin(d, ellipsoid(q, [0, .0055, 0], [.0068, .0045, .0068]), .0015)
def metal_paint(p, n):
    wear = np.clip(.5 + .8 * noise(p, .012, 52) + .5 * noise(p, .004, 53), 0, 1); return mix(COLOUR[METAL], COLOUR[METAL] * [.42, .40, .42], wear * .8), .34 + .28 * wear, np.full(len(p), METAL)

BUCKLE = np.array([-.036, WAIST - .0035, .1105])
def buckle_field(p, fine=True):
    q = np.asarray(p, float) - BUCKLE; q[:, 2] += q[:, 0] ** 2 * 3.2 - .10 * q[:, 0] * -1; o = box(q, [0, 0, 0], [.0215, .0185, .0030], .0022); o = smax(o, -box(q, [.001, 0, 0], [.0150, .0125, .02], .003), .002); o = np.minimum(o, capsule(q, [.0165, 0, .0026], [-.0195, .0006, .0036], .0021, .0014)); return o + (.0003 * noise(p, .004, 54) if fine else 0)

POUCH = np.array([-.108, .985, -.112]); POUCH_FRAME = axes([.05, 1, .10], [-.62, 0, -.78])
def pouch_parts(p, fine=True):
    q = (np.asarray(p, float) - POUCH) @ POUCH_FRAME; x, y, z = q.T; sag = 1 + .16 * smoothstep(.03, -.04, y); d = box(q / [1, 1, 1], [0, 0, 0], [.034, .040, .017], .013); d = d - .006 * smoothstep(.02, -.03, y) + .003 * noise(q, .03, 55); flap_line = y + .004 + .012 * np.cos(np.clip(x / .034, -1, 1) * 1.4) * -1
    flap = smax(d - .0032, -(flap_line), .002); flap = smax(flap, -z - .012, .003) if False else flap; pale = np.zeros(len(q)); mark = np.zeros(len(q))
    if fine:
        up, hole = dashes(x, flap_line - .0045); pale = up * (flap < d); mark = hole * (flap < d); flap = flap - .0004 * up + .0004 * hole; side = np.abs(z + .0) ; d = d + .0010 * groove(side, .0012) + .0008 * np.clip(noise(q, .012, 56), 0, 1); flap = flap + .0007 * np.abs(noise(q * [1, 2, 1], .016, 57))
    toggle = capsule(q, [-.0085, -.0105, .0245], [.0085, -.0100, .0245], .0036, .0036); return d, flap, toggle, pale, mark
def pouch_field(p, fine=True): d, flap, toggle, *_ = pouch_parts(p, fine); return np.minimum(np.minimum(d, flap), toggle)
def pouch_paint(p, n):
    d, flap, toggle, pale, mark = pouch_parts(p); base = COLOUR[LEATHER] * [1.25, 1.12, 1.0] * (.85 + .28 * noise(p, .03, 58) + .14 * noise(p, .006, 59))[:, None]; base = mix(base, rgb("9a7a58"), .4 * np.clip(noise(p, .012, 60), 0, 1)); base = mix(base, rgb("9a8767"), .8 * pale) * (1 - .6 * mark)[:, None]
    wood = toggle < np.minimum(d, flap); return np.where(wood[:, None], COLOUR[BONE] * .75, base), np.where(wood, .5, .60 + .15 * noise(p, .01, 61)), np.where(wood, BONE, LEATHER)

KNOT = np.array([.058, WAIST - .004, .103])
def knot_field(p, fine=True):
    """The end goes over the sash and down through its own loop: two folded lengths of cloth crossing."""
    q = np.asarray(p, float) - KNOT
    def length_of_cloth(points, half, thick, seed):
        points = spline(points, 48); d, along_, across_ = np.full(len(q), 9.), np.zeros(len(q)), np.zeros(len(q))
        for i in range(len(points) - 1):
            a, e = points[i], points[i + 1] - points[i]; l = np.linalg.norm(e); e = e / l; up = np.array([0, 0, 1.]) - e[2] * e; up /= np.linalg.norm(up); side = np.cross(e, up); h = np.clip((q - a) @ e, 0, l); o = q - a - h[:, None] * e; u, w = o @ side, o @ up; k = np.hypot(u / half, w / thick); one = np.maximum((k - 1) * thick, np.abs((q - a) @ e - h) - .002)
            near = one < d; d = np.where(near, one, d); along_ = np.where(near, i + h / l, along_); across_ = np.where(near, np.arctan2(w / thick, u / half), across_)
        return d - .0013 * (1 - np.abs(np.sin(across_ * 3.5 + along_ * .22 + seed)) ** .7) if fine else d - .0012
    down = length_of_cloth([[-.010, .022, -.010], [-.003, .013, .008], [.004, -.002, .011], [.008, -.020, .004], [.011, -.036, -.006]], .0135, .0070, 1.); over = length_of_cloth([[-.034, .004, -.012], [-.018, .004, .004], [.002, .000, .0135], [.022, -.004, .005], [.034, -.006, -.010]], .0110, .0062, 2.)
    return smin(down, over, .0025) + (.0004 * noise(p, .006, 62) if fine else 0)
def sash_paint(p, n): return COLOUR[SASH] * (.85 + .2 * noise(p, .02, 63) + .1 * noise(p, .005, 64))[:, None], np.full(len(p), .9), np.full(len(p), SASH)

# ---------------------------------------------------------------- the crook, in its own space (see ringer.py)
def key_parts(p, fine=True):
    p = np.asarray(p, float); x, y, z = p.T; a = np.arctan2(z, x); r = np.hypot(x, z); facet = np.cos((a + .12 * np.sin(y * 9)) % (np.pi / 4) - np.pi / 8); radius = np.interp(y, [-.52, -.4, .1, .42], [.0108, .0116, .0112, .0100]); shaft = np.maximum(r * facet / np.cos(np.pi / 8) * .97 - radius, np.abs(y + .045) - .475) * .9
    for at, wide, tall in ((-.445, .0185, .010), (-.12, .0160, .0075), (.14, .0160, .0075), (.392, .0190, .012)): ringed = np.maximum(np.hypot(np.maximum(r - wide + .0045, 0), 0) - .0045, np.abs(y - at) - tall) * .9; ringed = ringed + .0016 * groove(y - at, .0016) if fine else ringed; shaft = smin(shaft, ringed, .004)
    points = spline([[0, .4, 0], [-.012, .5, 0], [.018, .59, 0], [.085, .615, 0], [.138, .57, 0], [.14, .5, 0], [.112, .468, 0]], 30); hook = polyline(p, points, np.concatenate([np.linspace(.0118, .0128, 12), np.linspace(.0128, .0052, 18)])); hook = smin(hook, sphere(p, points[-1], .0085), .004)
    bow = torus(p, [0, -.572, 0], [0, 0, 1], .062, .0098); bow = smin(bow, sphere(p, [0, -.636, 0], .0135), .006)
    bits = smin(box(p, [.034, .3, 0], [.030, .0115, .0055], .002), box(p, [.028, .255, 0], [.022, .0085, .0055], .002), .003); bits = smax(bits, -box(p, [.050, .300, 0], [.006, .0045, .02], .001), .001)
    grip_on = smoothstep(.115, .112, np.abs(y + .275)); turns = y / .0135 + a / (2 * np.pi); f = turns % 1; wrap = r - (.0135 + .0022 * np.sqrt(np.clip(1 - (2 * f - 1) ** 2, 0, 1)) - .0012 * groove(np.minimum(f, 1 - f), .06)); wrap = np.maximum(wrap * .8, np.abs(y + .275) - .113)
    metal = smin(smin(shaft, hook, .010), smin(bow, bits, .003), .007)
    if fine: metal = metal + .0006 * noise(p, .014, 71) + .00045 * np.clip(noise(p, .006, 72), -.2, 1) + .0009 * np.clip(noise(p, .02, 73) - .55, 0, 1); wrap = wrap + .0003 * noise(p, .004, 74)
    return metal, wrap, f
def key_field(p, fine=True): m, w, _ = key_parts(p, fine); return np.minimum(m, w)
def key_paint(p, n):
    m, w, f = key_parts(p); leather = w < m; y = p[:, 1]; worn = np.clip(.45 + .7 * noise(p, .035, 75) + .4 * noise(p, .009, 76), 0, 1); rubbed = np.clip(np.exp(-((y + .02) / .10) ** 2) + np.exp(-((y - .57) / .06) ** 2) * .8 + np.exp(-((y + .60) / .05) ** 2) * .6, 0, 1); dark = np.clip(worn - .6 * rubbed, 0, 1)
    metal = mix(COLOUR[METAL] * 1.05, rgb("4a3a26"), dark * .85); metal = mix(metal, rgb("4f6a58"), .55 * smoothstep(.62, .95, worn) * (1 - rubbed)); hide = COLOUR[LEATHER] * .9 * (.75 + .5 * np.sqrt(np.clip(1 - (2 * f - 1) ** 2, 0, 1)) + .15 * noise(p, .008, 77))[:, None]
    return np.where(leather[:, None], hide, metal), np.where(leather, .60, .30 + .38 * dark), np.where(leather, LEATHER, METAL)

if __name__ == "__main__":
    from look import look
    from PIL import Image
    def mesh(field, lo, hi, voxel, paint):
        v, q = surface_nets(lambda p: field(p, True).astype(np.float32), lo, hi, voxel)
        for _ in range(2): v = v - gradient(field, v, voxel * .5) * np.clip(field(v), -voxel, voxel)[:, None] * .7
        n = gradient(field, v, voxel * .4); return v, np.concatenate([q[:, :3], q[:, [0, 2, 3]]]), paint(v, n)[0], n
    which = sys.argv[1]; out = sys.argv[2]; angles = [float(a) for a in sys.argv[3].split(",")]
    jobs = dict(hand=(hand_field, WRIST + [-.09, -.19, -.075], WRIST + [.17, .05, .09], .0009, hand_paint, .20), boot=(boot_field, [.09, -.01, -.10], [.24, .235, .23], .0013, boot_paint, .33), mask=(mask_field, FACE + [-.09, -.13, -.02], FACE + [.09, .14, .10], .0011, mask_paint, .30),
                clasp=(clasp_field, CLASP - .03, CLASP + .03, .0005, metal_paint, .07), buckle=(buckle_field, BUCKLE - .035, BUCKLE + .035, .0006, metal_paint, .08), pouch=(pouch_field, POUCH - .07, POUCH + .07, .001, pouch_paint, .13), knot=(knot_field, KNOT - .05, KNOT + .05, .0008, sash_paint, .10), key=(key_field, [-.1, .2, -.05], [.2, .66, .05], .0012, key_paint, .5))
    field, lo, hi, voxel, paint, span = jobs[which]; look([mesh(field, lo, hi, voxel, paint)], out, angles, (np.asarray(lo) + np.asarray(hi)) / 2, span, (700, 800))

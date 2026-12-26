from stone import *


def handprint(p):
    # Negative relief where the thumb and three splayed fingers polish the masonry.
    hollow = ellipsoid(p, [6.77, 42, 0], [1.97, 2.18, 2.11])
    for a, b in [
        ([6, 42, 1.1], [6.16, 45.3, 2.19]),
        ([6.5, 42, 0], [6.5, 46.24, 0.31]),
        ([6.39, 42, -1], [6.18, 45.68, -1.59]),
        ([6.4, 41, -0.85], [5.58, 42.18, -3.19]),
    ]:
        hollow = smin(hollow, capsule(p, a, b, 1.12, 0.68), 0.39)
    return hollow


def _tower_eval(p, i):
    x, y, z = p.T
    a = np.arctan2(x, z)
    r = hypot(x, z)
    flanking = joint(a, pi / 4.0) * 6.0
    # Crisp flat-faced vertical pilasters and bevelled horizontal string courses every 6 m
    pilaster = 0.28 * (1.0 - smoothstep(0.38, 0.48, flanking))
    band_u = joint(y - 1.0, 6.0)
    string_course = 0.24 * (1.0 - smoothstep(0.14, 0.22, band_u)) + 0.08 * (1.0 - smoothstep(0.22, 0.34, band_u))
    radius = 6.12 + pilaster + string_course

    u = joint(a - pi / 8.0, pi / 4.0) * 6.0
    h = y - 18.0 * i

    # Crisp coursed ashlar continuous across all 3 tower sections (same seed & world y!)
    ash, fresh = ashlar(
        a * 6.15,
        y,
        r,
        course=0.80,
        length=2.05,
        joint_w=0.028,
        depth=0.062,
        relief=0.024,
        slip=0.048,
        chip=0.045,
        missing=0.020,
        seed=1409,
        return_fresh=True,
    )
    # Keep string courses slightly cleaner so horizontal mouldings read sharply
    ash_mask = smoothstep(0.10, 0.28, band_u)
    d = r - radius + ash * ash_mask
    fresh = fresh * ash_mask * 0.65

    # Crisp pointed arch bay frames, lancet windows, oculus vents, and doorway
    frame = mx(arch(u, h, 1.28, 12.0), 2.2 - h)
    d = mn(d, mx(abs(frame) - 0.16, r - 6.36))
    window = mx(arch(u, h, 0.34, 11.7), 9.4 - h)
    vent = hypot(u, h - 15.5) - 0.77
    window = mn(window, mn(vent, mx(arch(u, h, 0.43, 5.86), 4.26 - h)))
    if i == 2:
        window = mx(window, mn(x - 2.0, 3.9 - abs(z)))
    door = mx(arch(abs(a) * 6.0, h, 0.64, 1.23), -h)
    d = mn(d, mx(abs(door) - 0.29, r - 6.58))
    d = mx(d, -mn(mx(window, 4.86 - r), mx(door, 4.26 - r)))

    # Exterior spiral stair: preserve exact check.py geometry, crisp flat treads + chipped outer rim
    t = a * (50.0 / pi)
    t += 100.0 * np.rint((y / 0.18 - t) / 100.0)
    local = t % 100.0
    gap = 1.12 - abs(local - 47.0) * 0.44
    run = t - local + profile(local, [(0.0, 0.0), (44.5, 47.0), (49.5, 47.0), (100.0, 100.0)])
    rise = 0.18 * clip(np.floor(run) + 1.0, 0.0, 272.0)
    stairs = mx(
        mx(r - 8.05, 5.94 - r),
        mx(mx(-t * 0.4, (run - 273.0) * 0.4), mx(gap, mx(y - rise, run * 0.18 - y - 0.78))),
    )
    # Subtle chipped arris on outer stair lip only (r > 7.72, never affecting r = 7.26 walking line!)
    stair_rim = smoothstep(7.72, 8.02, r) * smoothstep(0.12, 0.0, abs(stairs))
    st_spall = edge_spall(p, stair_rim, scale=0.55, depth=0.10, chance=0.28, seed=1451)
    stairs = stairs + st_spall

    if i == 2:
        # Clean platform top at y = 48.96 (the parapet above +48.96 lives in tower_crown so it can collapse!)
        d = mx(d, y - 48.96)
        # Subtle pale mortar-bed trace around the parapet ring at y = 48.96, revealed once the crown falls
        in_gap = mn(-x, 2.47 - abs(z + 1.27))
        bed_ring = (
            smoothstep(0.10, 0.0, abs(y - 48.96))
            * smoothstep(4.45, 4.65, r)
            * smoothstep(6.28, 6.08, r)
            * smoothstep(0.0, 0.18, -in_gap)
        )
        # Tenor's giant handprint depression pressed into the east wall: smooth worn rock inside, cracked around rim
        hp = handprint(p)
        d = carve(d, hp, 0.22)
        fresh = mx(fresh, bed_ring * 0.62)

    whole = mn(d, stairs)
    # Keep flat horizontal stair treads crisp by masking fresh stone to wall/crown/rim
    d = mx(whole, mx([-1.5, 17.91, 35.91][i] - y, y - [18.06, 36.06, 49.10][i]))
    return d, fresh


for i, name in enumerate(["base", "mid", "top"]):
    add(
        "campanile",
        "tower_" + name,
        lambda p, i=i: _tower_eval(p, i)[0],
        (8.2, 8.2),
        [18.2, 36.2, 49.5][i],
        "Stack all three at identical origin. Start +Z toward +X. Platform +48.96.",
        voxel=0.092,
        bottom=[-1.5, 17.9, 35.9][i],
        collision=0.22,
        paint=fresh_paint(lambda p, n, i=i: _tower_eval(p, i)[1]),
        wear=0.25,
        share=0.44,
        single=True,
    )


# ------------------------------------------------------------------ Campanile parapet crown & 19 fracture wedge blocks
# Shared exact SDF for both standing tower_crown and the 19 falling wedge blocks (tower_crown_00..18).
# Course 0 (y = 48.96..49.88): 9 curved sill wedge blocks around the 300-deg perimeter.
# Course 1 (y = 49.88..52.15): 7 crenellation pier blocks.
# Course 2 (y = 50.90..52.15): 3 arch lintel / keystone blocks bridging bays 0, +45, +135 deg.

_CROWN_H_SPLIT = 49.88
_CROWN_C0_SEAMS = [
    (-44.0, 1501),
    (-10.0, 1502),
    (24.0, 1503),
    (58.0, 1504),
    (92.0, 1505),
    (126.0, 1506),
    (160.0, 1507),
    (194.0, 1508),
]
_CROWN_C1_SEAMS = [
    (-11.5, 1521),
    (11.5, 1522),
    (33.5, 1523),
    (56.5, 1524),
    (123.5, 1525),
    (146.5, 1526),
]

# (course, a0_deg, a1_deg, s0_seed_or_None, s1_seed_or_None)
# None on a boundary seed means that side faces open air (stair gap or open embrasure bay), not a fractured mate.
_CROWN_BLOCKS = [
    # Course 0: 9 sill wedge blocks (running bond, staggered against the piers above)
    (0, -82.0, -44.0, None, 1501),
    (0, -44.0, -10.0, 1501, 1502),
    (0, -10.0, 24.0, 1502, 1503),
    (0, 24.0, 58.0, 1503, 1504),
    (0, 58.0, 92.0, 1504, 1505),
    (0, 92.0, 126.0, 1505, 1506),
    (0, 126.0, 160.0, 1506, 1507),
    (0, 160.0, 194.0, 1507, 1508),
    (0, 194.0, 238.0, 1508, None),
    # Course 1: 7 crenellation piers
    (1, -82.0, -54.0, None, None),
    (1, -36.0, -11.5, None, 1521),
    (1, 11.5, 33.5, 1522, 1523),
    (1, 56.5, 82.0, 1524, None),
    (1, 98.0, 123.5, None, 1525),
    (1, 146.5, 172.0, 1526, None),
    (1, 188.0, 222.0, None, None),
    # Course 2: 3 bridged arch lintel / keystone blocks (bays 0, +45, +135 deg)
    (2, -11.5, 11.5, 1521, 1522),
    (2, 33.5, 56.5, 1523, 1524),
    (2, 123.5, 146.5, 1525, 1526),
]


def _crown_h_cut(p):
    """Shared faceted horizontal mortar-bed cleavage between Course 0 sill and Course 1 piers."""
    return (p[:, 1] - _CROWN_H_SPLIT) + facets(p, scale=0.65, depth=0.055, tilt=0.32, seed=1491)


def _crown_r_cut(p, deg, seed):
    """Shared faceted radial cleavage plane at azimuth `deg` (positive on the +angle side)."""
    th = np.radians(deg)
    c, s = np.float32(np.cos(th)), np.float32(np.sin(th))
    # Signed distance in the +angle tangent direction: r * sin(a - th)
    base = p[:, 0] * c - p[:, 2] * s
    if seed is None:
        return base
    return base + facets(p, scale=0.62, depth=0.068, tilt=0.38, seed=seed)


def _crown_base_sdf(p):
    """Standing parapet ring above +48.96, shared verbatim by tower_crown and tower_crown_00..18."""
    x, y, z = p.T
    a = np.arctan2(x, z)
    r = hypot(x, z)
    flanking = joint(a, pi / 4.0) * 6.0

    # Same ashlar coursing as the campanile shaft below (continuous vertical rhythm)
    ash, fresh = ashlar(
        a * 6.15,
        y,
        r,
        course=0.80,
        length=2.05,
        joint_w=0.028,
        depth=0.060,
        relief=0.024,
        slip=0.044,
        chip=0.042,
        missing=0.0,
        seed=1409,
        return_fresh=True,
    )
    fresh = fresh * 0.65

    # Course-stepped broken belfry crown heights per bay/pier
    pier_a = np.rint(a / (pi / 4.0)) * (pi / 4.0)
    crown_h = 49.6 + np.floor((2.1 + 1.15 * sin(pier_a * 3.0) + 0.55 * cos(pier_a * 5.0)) / 0.72) * 0.72
    # Slightly raise bridged bays (0, +45, +135 deg) so arch lintels are sturdy ~1.0 m stones, never thin slivers
    crown_h = np.where(crown_h >= 51.6, mx(crown_h, np.float32(52.10)), crown_h).astype(F)
    broken_top = y - crown_h + facets(p, scale=0.72, depth=0.18, tilt=0.45, seed=1483)

    # Pointed embrasure arches above the continuous y = 49.84 sill ring
    arch_cut = mx(mx(arch(flanking, y, 1.24, 50.30), 49.84 - y), y - 51.20)
    # Bays where crown_h < 51.6 stay open to the sky above the sill
    open_slot = mn(arch_cut, np.where(crown_h < 51.6, mx(abs(flanking) - 1.24, 49.84 - y), 10.0).astype(F))

    # Parapet ring (r = 5.38 +/- 0.85, y = 48.96..52.20)
    ring = mx(abs(r - 5.38) - 0.85, mx(48.96 - y, y - 52.20))
    crown_wall = mx(ring, -open_slot) + ash * 0.78
    crown = mx(crown_wall, broken_top)
    # Keep the west stair landing entrance completely clear
    crown = mx(crown, mn(-x, 2.47 - abs(z + 1.27)))

    # Shared subtle stone wear so standing crown and falling blocks match identically
    if not draft:
        near = abs(crown) < 0.35
        if near.any():
            crown = crown.copy()
            crown[near] += 0.18 * damage(p[near], 1499)

    is_top_brk = smoothstep(0.11, 0.0, abs(crown - broken_top)) * (broken_top > crown_wall - 0.04) * (y > 49.6)
    fresh = mx(fresh, is_top_brk * 0.92)
    return crown, fresh


def _crown_standing_eval(p):
    """Standing tower_crown: identical geometry with crisp 3.5 cm mortar grooves along the exact fracture seams."""
    d, fresh = _crown_base_sdf(p)
    x, y, z = p.T
    hc = _crown_h_cut(p)
    # Hairline horizontal bed seam at y ~ 49.88
    groove = 0.036 * (1.0 - smoothstep(0.0, 0.042, abs(hc)))
    # Course-0 radial seams (below hc)
    in_c0 = smoothstep(0.05, -0.05, hc)
    for deg, seed in _CROWN_C0_SEAMS:
        th = np.radians(deg)
        half_side = x * np.sin(th) + z * np.cos(th)
        rc = _crown_r_cut(p, deg, seed)
        g = 0.034 * (1.0 - smoothstep(0.0, 0.040, abs(rc))) * smoothstep(0.0, 1.0, half_side) * in_c0
        groove = mx(groove, g)
    # Course-1/2 radial seams between piers and arch lintels (above hc)
    in_c1 = smoothstep(-0.05, 0.05, hc)
    for deg, seed in _CROWN_C1_SEAMS:
        th = np.radians(deg)
        half_side = x * np.sin(th) + z * np.cos(th)
        rc = _crown_r_cut(p, deg, seed)
        g = 0.034 * (1.0 - smoothstep(0.0, 0.040, abs(rc))) * smoothstep(0.0, 1.0, half_side) * in_c1
        groove = mx(groove, g)
    return d + groove, fresh


def _crown_block_eval(p, course, a0_deg, a1_deg, s0, s1):
    """One of the 19 fractured wedge blocks carved directly from _crown_base_sdf with fresh BONE break faces."""
    d_base, fresh = _crown_base_sdf(p)
    hc = _crown_h_cut(p)
    # Slight 5 mm inset on shared internal cut planes so packed blocks never z-fight on swap
    eps = np.float32(0.005)
    # Horizontal split
    h_side = (hc + eps) if course == 0 else (-hc + eps)
    # Radial half-plane cuts (keep a0 <= a <= a1)
    c0 = -_crown_r_cut(p, a0_deg, s0) + (eps if s0 is not None else np.float32(0.0))
    c1 = _crown_r_cut(p, a1_deg, s1) + (eps if s1 is not None else np.float32(0.0))

    # Track internal cleavage cuts separately so only broken joints (not open-air bay faces) get pale BONE stone
    internal = h_side
    if s0 is not None:
        internal = mx(internal, c0)
    if s1 is not None:
        internal = mx(internal, c1)
    # Also paint the sheared underside bed joint at y = 48.96 for Course 0 blocks
    if course == 0:
        bed_cut = 48.96 - p[:, 1]
        internal = mx(internal, bed_cut)

    all_cuts = mx(h_side, mx(c0, c1))
    d = mx(d_base, all_cuts)
    is_brk = smoothstep(0.075, 0.0, abs(d - internal)) * (internal > d_base - 0.03)
    fresh = mx(fresh, is_brk * 0.96)
    return d, fresh


def _crown_block_bounds(course, a0_deg, a1_deg):
    """Tight tower-local AABB around one wedge block for crisp, fast Surface Nets baking."""
    ang = np.radians(np.linspace(a0_deg - 4.0, a1_deg + 4.0, 17))
    xs = np.concatenate([4.25 * np.sin(ang), 6.55 * np.sin(ang)])
    zs = np.concatenate([4.25 * np.cos(ang), 6.55 * np.cos(ang)])
    y0 = 48.55 if course == 0 else 49.45
    y1 = 50.35 if course == 0 else 52.60
    pad = 0.35
    return [float(xs.min() - pad), y0, float(zs.min() - pad)], [float(xs.max() + pad), y1, float(zs.max() + pad)]


# Register standing tower_crown
_crown_part = Part(
    "tower_crown",
    lambda p: _crown_standing_eval(p)[0],
    [-6.9, 48.4, -6.9],
    [6.9, 52.8, 6.9],
    0.15 if draft else 0.082,
    0.22,
    ao_radius=4.0,
    paint=fresh_paint(lambda p, n: _crown_standing_eval(p)[1]),
)
groups.setdefault("campanile", []).append(_crown_part)
notes["tower_crown"] = "Standing campanile parapet above +48.96. Stack at tower origin."
part_options["tower_crown"] = dict(share=0.45, collision_share=0.75, single=True)

# Register the 19 matching fractured wedge blocks (tower_crown_00..18)
for _bi, (_course, _a0, _a1, _s0, _s1) in enumerate(_CROWN_BLOCKS):
    _bname = f"tower_crown_{_bi:02d}"
    _lo, _hi = _crown_block_bounds(_course, _a0, _a1)
    _bpart = Part(
        _bname,
        lambda p, c=_course, a0=_a0, a1=_a1, s0=_s0, s1=_s1: _crown_block_eval(p, c, a0, a1, s0, s1)[0],
        _lo,
        _hi,
        0.14 if draft else 0.072,
        0.22,
        ao_radius=2.5,
        paint=fresh_paint(lambda p, n, c=_course, a0=_a0, a1=_a1, s0=_s0, s1=_s1: _crown_block_eval(p, c, a0, a1, s0, s1)[1]),
    )
    groups.setdefault("campanile", []).append(_bpart)
    notes[_bname] = f"Campanile crown wedge block {_bi:02d} (course {_course}, {_a0:.1f}..{_a1:.1f} deg)."
    part_options[_bname] = dict(share=0.48, collision_share=0.55, single=True)


def _rubble_eval(p, i):
    """Fallen curved masonry fragments from the campanile crown: matching ashlar courses, string course, and arch fragment."""
    x, y, z = p.T
    # Curved tower wall slab (radius ~6.1 m centered at z = -6.1) so it unmistakably fell from the campanile!
    rc = hypot(x, z + 6.1)
    ac = np.arctan2(x, z + 6.1)
    # Curved wall shell ~1.5 m thick with matching 0.80 m ashlar courses and a string-course moulding rib
    half_x = 1.9 + i * 0.95
    wall_shell = mx(abs(rc - 6.1) - 0.85, mx(abs(x) - half_x, mx(-1.5 - y, y - 3.3)))
    # Projecting string course moulding band at y = 1.35 matching the tower
    mould = mx(abs(rc - 6.95) - 0.26, mx(abs(y - 1.35) - 0.22, abs(x) - half_x))
    d = mn(wall_shell, mould)

    # Matching 0.80 m coursed ashlar masonry
    ash, a_fr = ashlar(
        ac * 6.15 + i * 1.7,
        y + 0.35 * i,
        rc,
        course=0.80,
        length=1.95,
        joint_w=0.028,
        depth=0.062,
        relief=0.025,
        slip=0.055,
        chip=0.05,
        missing=0.0,
        seed=1511 + i * 29,
        return_fresh=True,
    )
    d = d + ash

    # On chunks b and c, carve a broken half-lancet window arch so the fragment tells where it fell from!
    if i >= 1:
        win = arch(x - 0.65 * i, y + 1.1, 0.72, 2.2)
        d = mx(d, -win)

    # Sharp faceted cleavage planes shearing the top and sides off like broken masonry
    c1 = split(p, [0.0, 2.25 + 0.18 * i, 0.0], [0.36 if i % 2 == 0 else -0.34, 0.88, 0.28], scale=0.65, depth=0.22, seed=1531 + i * 17, tilt=0.55)
    c2 = split(p, [half_x - 0.35, 1.2, 0.0], [0.85, 0.42, -0.28], scale=0.62, depth=0.18, seed=1549 + i * 19, tilt=0.5)
    c3 = split(p, [-half_x + 0.35, 1.2, 0.0], [-0.84, 0.45, 0.30], scale=0.62, depth=0.18, seed=1567 + i * 23, tilt=0.5)
    cuts = mx(c1, mx(c2, c3))
    d_new = mx(d, cuts)
    is_brk = smoothstep(0.10, 0.0, abs(d_new - cuts)) * (cuts > d - 0.04) * (y > -0.3)
    return d_new, mx(a_fr * 0.5, is_brk * 0.94)


for i, s in enumerate("abc"):
    add(
        "campanile",
        "tower_chunk_" + s,
        lambda p, i=i: _rubble_eval(p, i)[0],
        (2.05 + i, 2.55 if i == 2 else 2.0),
        3.5,
        "Scatter at tower foot.",
        voxel=0.058,
        collision=0.24,
        paint=fresh_paint(lambda p, n, i=i: _rubble_eval(p, i)[1]),
        wear=0.32,
        share=0.45,
    )


def _gate_eval(p, sign):
    x, y, z = p.T
    xs = x * sign
    u = abs(xs)
    v = abs(z)
    # Crisp stepped monumental plinth and crown cornice trim
    trim = profile(
        y,
        [
            (-1.5, 0.65),
            (3.0, 0.65),
            (3.35, 0.0),
            (5.5, 0.0),
            (5.8, 0.42),
            (6.5, 0.42),
            (6.8, 0.0),
            (57.2, 0.0),
            (57.8, 0.95),
            (60.4, 0.95),
            (60.8, 0.22),
            (63.2, 0.22),
            (63.8, 1.65),
            (68.4, 1.65),
            (69.0, 1.05),
            (70.0, 1.05),
        ],
    )
    depth = 6.88 - y * 0.049 + trim
    width = 9.4 - y * 0.063 + trim
    d = mx(u - width, v - depth)
    # Crisp 45-degree corner chamfer
    d = mx(d, (u - width + v - depth + 1.56) * 0.7071)

    # Monumental coursed ashlar with tight joints, slipped blocks, chipped arrises, and rare missing blocks
    ash, fresh = ashlar(
        xs + 0.62 * z,
        y,
        z,
        course=1.28,
        length=3.15,
        joint_w=0.038,
        depth=0.088,
        relief=0.034,
        slip=0.082,
        chip=0.065,
        missing=0.022,
        seed=1601 + (0 if sign > 0 else 43),
        return_fresh=True,
    )
    # Keep flat top of pylon and deep plinth bevel slightly calmer
    ash_m = smoothstep(69.8, 68.8, y)
    d = d + ash * ash_m
    fresh = fresh * ash_m * 0.65

    # Deep pointed bell chamber panel, twin vertical recessed channels, and crisp flanking shafts
    panel = mx(arch(xs, y, 4.96, 49.0), 6.0 - y)
    d = mx(d, mn(-panel, v - depth + 1.27))
    channel = mx(abs(u - 3.47) - 0.64, abs(y - 24.0) - 15.0)
    d = mx(d, mn(-channel, v - depth + 2.51))
    shaft = mx(abs(u - 5.84) - 0.50, abs(y - 28.0) - 23.0)
    d = mn(d, mx(shaft, v - depth - 0.52) + ash * 0.45)

    # Crisp recessed lunar disc medallion at y = 47 with sharp bevelled rim & deep horizontal eye-slit
    moon = hypot(xs, y - 47.0)
    d = mx(d, mn(6.64 - moon, v - depth + 2.18))
    d = mn(d, mx(moon - 5.92, v - depth - 0.08))
    d = mn(d, disc(xs, y - 47.0, v - depth - 0.37, 6.15))
    d = mx(d, mn(0.22 - abs(y - 47.0), mn(5.1 - u, v - depth + 0.05)))
    d = mn(d, mx(abs(moon - 6.60) - 0.24, abs(v - depth) - 0.26))

    # Belfry vent & human-scaled arched portal at grade
    vent = mx(arch(xs, y, 1.59, 56.84), 54.0 - y)
    d = mx(d, -vent)
    portal = mx(arch(xs, y, 1.21, 1.67), -y)
    d = mn(d, mx(portal, v - depth - 0.55))
    d = mx(d, -mx(arch(xs, y, 0.68, 1.25), mx(3.55 - v, -y)))

    # Chipped vertical corner arrises
    corner_prox = smoothstep(0.65, 0.0, abs((u - width) - (v - depth))) * smoothstep(-0.3, 0.1, mx(u - width, v - depth))
    c_spall = edge_spall(p, corner_prox, scale=1.25, depth=0.22, chance=0.30, seed=1657 + (0 if sign > 0 else 29))
    d = d + c_spall
    fresh = mx(fresh, smoothstep(0.13, 0.18, c_spall) * 0.85)

    d = mx(d, mx(-1.5 - y, y - 70.0))

    # Broken inward-projecting gate lintel stub (y = 63.4..68.6) with stepped architrave profile & faceted cleavage end!
    stub_w = profile(y, [(63.4, 3.15), (64.0, 3.15), (64.2, 2.75), (67.6, 2.75), (67.9, 3.32), (68.6, 3.32)])
    stub_body = mx(mx(4.0 - xs, xs - (15.8 + sign * 2.0)), mx(abs(y - 66.0) - 2.60, v - stub_w))
    # Recessed horizontal frieze channel along the stub matching the fallen gate lintel blocks!
    stub_body = mx(stub_body, mn(v - 2.45, 0.55 - abs(y - 65.9)))
    stub_body = stub_body + ash * 0.75
    # Stepped course cleavage plane at the broken inward end of the stub
    end_x = 14.8 + sign * 2.0
    s_brk = split(
        p,
        [sign * end_x, 66.0, 0.0],
        [sign * 0.88, -0.34, 0.33 if sign > 0 else -0.33],
        scale=1.15,
        depth=0.45,
        seed=1693 + (0 if sign > 0 else 19),
        tilt=0.58,
    )
    stub = mx(stub_body, s_brk)
    is_stub_brk = smoothstep(0.22, 0.0, abs(stub - s_brk)) * (s_brk > stub_body - 0.08) * (xs > 11.0)
    d = mn(d, stub)
    fresh = mx(fresh, is_stub_brk * 0.96)
    return d, fresh


for sign, name in [(1, "left"), (-1, "right")]:
    add(
        "gate",
        "pylon_" + name,
        lambda p, s=sign: _gate_eval(p, s)[0],
        (19.2, 8.2),
        70.2,
        "Front +Z. Stub points inward toward " + ("+X" if sign == 1 else "-X") + ".",
        voxel=0.148,
        collision=0.30,
        paint=fresh_paint(lambda p, n, s=sign: _gate_eval(p, s)[1]),
        wear=0.55,
        share=0.42,
    )


def _gate_fallen_eval(p, i):
    """Massive fallen sections of the gate's broken lintel: matching architrave trim, frieze channel, and cleaved ends."""
    x, y, z = p.T
    az = abs(z)
    half_x = 8.8 if i == 0 else 3.9
    # Match the gate lintel stub's exact cross-section (stepped cornice + recessed frieze channel + monumental ashlar)
    w_prof = profile(y, [(-1.5, 2.95), (0.2, 2.95), (0.5, 2.65), (2.55, 2.65), (2.8, 3.12), (3.55, 3.12)])
    d = mx(abs(x) - half_x, mx(az - w_prof, mx(-1.5 - y, y - 3.55)))
    # Recessed horizontal frieze channel matching the pylon stubs!
    d = mx(d, mn(az - 2.38, 0.48 - abs(y - 1.55)))
    # Matching monumental ashlar courses
    ash, a_fr = ashlar(
        x + 0.5 * z,
        y + 0.4 * i,
        z,
        course=1.24,
        length=2.85,
        joint_w=0.036,
        depth=0.078,
        relief=0.032,
        slip=0.06,
        chip=0.055,
        missing=0.0,
        seed=1721 + i * 31,
        return_fresh=True,
    )
    d = d + ash * smoothstep(3.45, 3.1, y)
    # Dramatic faceted cleavage breaks at BOTH ends so they visually match the shattered lintel stubs 66m above
    c_pos = split(p, [half_x - 0.65, 1.4, 0.0], [0.85, 0.44, 0.28], scale=0.88, depth=0.32, seed=1747 + i * 17, tilt=0.55)
    c_neg = split(p, [-half_x + 0.65, 1.4, 0.0], [-0.84, 0.46, -0.28], scale=0.88, depth=0.32, seed=1759 + i * 17, tilt=0.55)
    cuts = mx(c_pos, c_neg)
    d_new = mx(d, cuts)
    is_brk = smoothstep(0.14, 0.0, abs(d_new - cuts)) * (cuts > d - 0.05) * (abs(x) > half_x - 2.2)
    return d_new, mx(a_fr * 0.5, is_brk * 0.95)


for i, name in enumerate(["lintel_gate_broken", "fallen_gate_block"]):
    add(
        "gate",
        name,
        lambda p, i=i: _gate_fallen_eval(p, i)[0],
        (9.1 if i == 0 else 4.2, 3.25),
        3.6,
        "Fallen masonry, long axis X.",
        voxel=0.088,
        collision=0.28,
        paint=fresh_paint(lambda p, n, i=i: _gate_fallen_eval(p, i)[1]),
        wear=0.38,
        share=0.44,
    )

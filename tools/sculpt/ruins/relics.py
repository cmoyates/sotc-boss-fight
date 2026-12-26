from stone import *
from anatomy import BONES, EYES


def radius(name):
    return BONES[name]["radius"]


def span(name):
    b = BONES[name]
    return np.linalg.norm(np.subtract(b["tail"], b["head"]))


def digit(p, a, b, r, end, seed=0):
    """Crisp chamfered architectural stone finger armour plates with tight transverse seams & chipped arrises."""
    basis = axes(np.subtract(b, a)).astype(F)
    x, t, z = ((p - np.array(a, F)) @ basis).T
    h = np.linalg.norm(np.subtract(b, a))
    width = r + (end - r) * clip(t / h, 0.0, 1.0)
    edge = mn(t, h - t)
    # Crisp stepped collar mouldings at the knuckle and tip joints
    mould = profile(edge, [(0.0, 0.22), (0.14, 0.0), (0.34, 0.0), (0.42, 0.14), (0.58, 0.04)])
    radial = mx(mx(abs(x), abs(z)), (abs(x) + abs(z)) * 0.7071)
    d = mx(-edge, radial - width + mould)
    # Tight horizontal masonry joint seams along the finger phalanx
    ph_joint = joint(t - h * 0.5, max(0.85, h * 0.34))
    d = d + 0.042 * (1.0 - smoothstep(0.014, 0.036, ph_joint)) * smoothstep(0.35, 0.65, edge)
    # Crisp recessed architectural panel on the outer face
    hollow = mx(abs(x) - 0.42 * width, abs(t - h * 0.51) - 0.27 * h)
    d = mx(d, mn(-hollow, abs(z) - width + 0.24))
    # Chipped chamfer arrises along the octagonal edges
    chamf_edge = smoothstep(0.24, 0.0, abs(abs(x) - abs(z))) * smoothstep(0.2, 0.5, edge)
    d = d + edge_spall(p, chamf_edge, scale=0.65, depth=0.11, chance=0.28, seed=1801 + seed)
    # Recessed cylindrical stone pivot axle at the knuckle
    return mn(d, mx(hypot(t, z) - 0.81 * r, abs(x) - 1.08 * r))


def _hand_eval(p):
    x, y, z = p.T
    # Organic weathered palm slab with an irregular perimeter that sinks naturally under the earth
    ang = np.arctan2(z, x)
    rim_var = 0.48 * fnoise(np.stack([x, x * 0.0, z], 1).astype(F), 2.1, 1811) + 0.22 * fnoise(
        np.stack([x, x * 0.0, z], 1).astype(F), 0.85, 1813
    )
    # Keep the buried palm slightly wider on the north/wrist edge so it slopes down into the soil with no hard circular step
    palm = ellipsoid(p, [0, -1.72, 0.15], [5.85, 2.62, 6.25]) + rim_var * smoothstep(2.4, 4.2, hypot(x, z)) * 0.55
    hollow_r = hypot(x, z) - (3.35 + 0.42 * rim_var)
    hollow = mx(hollow_r, -y)
    d = carve(palm, hollow, 0.72)

    # Broken, irregular stone palm border: fractured into weathered segments that dip unevenly into the soil
    rim_r = hypot(x, z) - (3.58 + 0.24 * rim_var)
    rim_h = 0.20 + 0.14 * fnoise(p, 1.9, 1819) - 0.36 * smoothstep(-1.2, -3.4, z)  # sinks softly toward -Z open view
    lunar_rim = mx(abs(rim_r) - 0.24, abs(y - rim_h) - 0.19)
    lunar_rim = mx(lunar_rim, (abs(rim_r) + abs(y - rim_h) - 0.33) * 0.7071)
    # Break the border into irregular blocks with gaps where chunks weathered away
    rim_gap = smoothstep(0.15, 0.40, fnoise(p, 1.35, 1823))
    lunar_rim = lunar_rim + rim_gap * 0.45
    d = mn(d, lunar_rim)

    # Buried wrist cuff sloping organically beneath the soil toward -Z (no boxy horizontal ledge in front of spawn!)
    wrist = cylinder(p, [0, -2.75, -7.2], [0, -1.72, -2.5], 3.15, 3.25, 0.24)
    d = smin(d, wrist, 0.42)
    wrist_slope = y - (0.08 - 0.22 * mx(0.0, -z - 2.35) + 0.10 * fnoise(p, 1.4, 1829) - 0.10 * abs(x))
    d = mx(d, mn(-z - 2.25, wrist_slope))

    # Subtle anatomical palm creases and two shallow stone splits across the floor (<= 2.8 cm deep so walking stays smooth!)
    in_palm = smoothstep(3.8, 2.2, hypot(x, z)) * smoothstep(0.35, -0.05, abs(y))
    # Life-line & head-line curves across the giant stone palm
    crease_a = abs(z - 0.35 + 0.22 * x - 0.08 * x * x + 0.18 * fnoise(p, 1.2, 1831))
    crease_b = abs(x + 0.65 - 0.32 * z + 0.14 * fnoise(p, 1.1, 1833))
    split_a = abs(x * 0.72 + z * 0.69 - 0.85 + 0.22 * fnoise(p, 0.9, 1837))
    split_b = abs(x * 0.55 - z * 0.83 - 1.25 + 0.18 * fnoise(p, 0.85, 1839))
    palm_grooves = (
        0.024 * (1.0 - smoothstep(0.02, 0.09, crease_a))
        + 0.022 * (1.0 - smoothstep(0.02, 0.085, crease_b))
        + 0.032 * (1.0 - smoothstep(0.012, 0.055, split_a)) * smoothstep(0.9, 1.5, hypot(x, z))
        + 0.028 * (1.0 - smoothstep(0.012, 0.05, split_b)) * smoothstep(1.1, 1.7, hypot(x, z))
    )
    d = d + palm_grooves * in_palm

    # Loose angular limestone chips resting near the outer palm border & wrist (well clear of central 2.3 m walking area!)
    for c_i, (cx, cy, cz, sx, sy, sz, yaw) in enumerate(
        [
            (-2.65, 0.04, -2.35, 0.26, 0.09, 0.19, 0.4),
            (2.85, 0.03, -2.10, 0.32, 0.11, 0.22, -0.7),
            (-3.45, 0.06, -0.55, 0.28, 0.12, 0.21, 1.1),
            (3.30, 0.05, 0.45, 0.24, 0.10, 0.18, 0.25),
            (1.65, 0.02, -3.45, 0.22, 0.08, 0.17, -1.2),
            (-1.25, 0.02, -3.65, 0.19, 0.075, 0.15, 0.85),
        ]
    ):
        chip = box(p, [cx, cy, cz], [sx, sy, sz], 0.022, euler(y=yaw, x=0.08, z=-0.06))
        d = mn(d, chip)

    for i, key in enumerate("ABC"):
        length1 = span("finger" + key + "1L")
        length2 = span("finger" + key + "2L")
        lateral = (i - 1) * 2.64
        h = length1 + 1.67
        knuckle = [lateral, 1.64, 5.85 - abs(i - 1) * 0.65]
        hinge = [lateral * 1.26, h, 6.62 - i * 0.62]
        tip = [lateral * 1.12, h + length2, 4.37 - i * 0.59]
        d = smin(d, capsule(p, [lateral, -1.6, 2.9], knuckle, 1.43, 1.22), 0.28)
        d = mn(d, digit(p, knuckle, hinge, 1.19, 1.06, seed=i * 19 + 1))
        d = mn(d, digit(p, hinge, tip, 1.04, 0.74, seed=i * 19 + 7))

    thumb = mn(
        digit(p, [-5.0, -0.32, -0.42], [-7.0, 3.54, 0.71], 1.38, 1.16, seed=71),
        digit(p, [-7.0, 3.54, 0.71], [-6.12, 5.85, 2.25], 1.08, 0.78, seed=79),
    )

    # Broken pinky finger stump: dramatic faceted cleavage fracture exposing fresh broken limestone!
    stump_body = digit(p, [3.44, -0.8, 1.85], [5.76, 3.6, 4.12], 1.21, 1.02, seed=97)
    stump_brk = split(p, [4.65, 2.35, 3.15], [0.22, 0.88, 0.42], scale=0.62, depth=0.22, seed=1847, tilt=0.55)
    stump = mx(stump_body, stump_brk)
    is_stump_brk = smoothstep(0.11, 0.0, abs(stump - stump_brk)) * (stump_brk > stump_body - 0.05) * (x > 2.4) * (y > 1.2)

    d = smin(d, mn(thumb, stump), 0.36)
    return d, is_stump_brk * 0.94


def garden(p, n, ao, cavity):
    """Moss grows in organic tongues along the palm creases, rim hollows, and finger roots, leaving bare worn stone between."""
    q = np.ascontiguousarray(p, F)
    x, y, z = p.T
    r = hypot(x, z)
    base = plant(p, n, ao, cavity)["moss"]
    # Elongated moss tongues creeping inward from the rim and pooling in hollows/creases (inspired by plinth.py)
    tongues = (
        ffbm(q * np.array([0.85, 1.0, 0.55], F), 1.45, 3, seed=1861)
        + 0.42 * fnoise(q, 0.48, 1867)
        + 0.45 * (0.52 - cavity)
        + 0.55 * (1.0 - ao)
    )
    # Ring of damp moss near the outer rim & finger bases, bare worn limestone across the center footpath
    rim_band = smoothstep(1.35, 3.15, r) * smoothstep(5.4, 3.8, r)
    crease_moss = smoothstep(0.47, 0.36, cavity) * smoothstep(3.6, 0.4, r)
    palm_moss = mx(
        smoothstep(0.12, 0.48, tongues + 0.35 * rim_band - 0.28),
        crease_moss * 0.82,
    ) * clip(n[:, 1], 0.0, 1.0)
    # Keep flat spawn center mostly bare worn limestone with moss only tucked into crevices & tongues
    in_floor = smoothstep(0.85, 0.20, abs(y)) * smoothstep(4.2, 2.8, r)
    moss = base * (1.0 - in_floor) + palm_moss * in_floor
    return dict(moss=clip(moss, 0.0, 0.92))


hand_roots = [
    (
        [
            [-3.0, 4.0, 5.8],
            [-2.0, 3.3, 5.0],
            [-1.96, 1.72, 4.21],
            [-2.48, 0.55, 3.11],
            [-2.0, 0.27, 2.97],
            [-2.69, -0.02, 1.6],
        ],
        0.21,
    ),
    ([[-2.0, 1.72, 4.21], [-1.0, 0.72, 4.18], [-0.22, 0.49, 3.46], [0.6, 0.04, 2.4]], 0.13),
    ([[4.7, 1.1, 3.35], [4.64, 0.48, 2.63], [4.27, -0.25, 1.15], [4.92, -0.91, 0.72]], 0.18),
]

palm_base, patina = rooted(
    lambda p: _hand_eval(p)[0],
    hand_roots,
    fresh_paint(lambda p, n: _hand_eval(p)[1], base=garden),
)


def worn_palm(p):
    # Centuries of feet have polished the spawn hollow level (keeps spawn floor exact for palm.test.ts & check.py).
    d = palm_base(p)
    x, y, z = p.T
    nearby = abs(d) < 0.42
    if nearby.any():
        strength = 0.60 * smoothstep(2.05, 3.35, hypot(x[nearby], z[nearby]))
        d = d.copy()
        d[nearby] += strength * damage(p[nearby], 189)
    return d


add(
    "dead_hand",
    "dead_hand",
    worn_palm,
    (8.7, 8.5),
    11.0,
    "Origin on hollow floor. Open view -Z. Fingers +Z, thumb -X.",
    voxel=0.076,
    bottom=-6.0,
    collision=0.22,
    paint=patina,
    wear=0.0,
    share=0.44,
    single=False,
)


def _face_eval(p):
    q = p @ euler(x=-0.92).astype(F)
    x, y, z = q.T
    r = radius("head")
    # Crisp monumental carved stone lunar disc head
    d = mn(
        cylinder(q, [0, 0, -3], [0, 0, 0.74], r, r - 0.29, 0.18),
        mx(abs(hypot(x, y) - (r - 0.18)) - 0.32, abs(z - 0.23) - 0.30),
    )
    d = mn(d, ellipsoid(q, [0, 0, 0], [4.0, 4.0, 1.48]))
    # Crisp bevelled double lunar halo ring
    halo_r = hypot(x, y) - 3.84
    halo = mx(abs(halo_r) - 0.14, abs(z - 0.71) - 0.14)
    halo = mx(halo, (abs(halo_r) + abs(z - 0.71) - 0.21) * 0.7071)
    d = mn(d, halo)

    # Deep carved eye sockets, crisp lower lid ridge, and razor-sharp horizontal eye seam
    eye = ellipsoid(mirror_x(q), [EYES[0][0], 0.23, 1.0], [1.32, 1.34, 2.32])
    d = carve(d, eye, 0.12)
    rim = hypot(abs(x) - EYES[0][0], y - 0.23)
    lid = hypot(rim - 1.30, z - 1.19 + 0.13 * (abs(x) - 1.4)) - 0.155
    d = mn(d, mx(lid, -y + 0.21))
    seam = mx(abs(y - 0.21) - 0.055, 0.40 - z)
    d = mx(d, -seam)

    # Faceted cleavage breaks: sheared lower chin rim & broken left cheek corner exposing fresh stone
    loss = split(q, [0.0, -3.72, 0.0], [0.18, -0.96, 0.19], scale=0.72, depth=0.22, seed=1901, tilt=0.55)
    chip = split(q, [-2.25, -2.15, 0.2], [-0.68, -0.64, 0.36], scale=0.65, depth=0.20, seed=1913, tilt=0.55)
    cuts = mx(loss, -mx(-chip, -(x + 1.2)))  # clean corner fracture on -X, -Y side
    # Actually simple clean intersection with both cleavage planes:
    brk = mx(loss, split(q, [-2.55, -2.45, 0.5], [-0.72, -0.66, 0.22], scale=0.65, depth=0.22, seed=1913, tilt=0.55))
    d_new = mx(d, brk)
    is_brk = smoothstep(0.11, 0.0, abs(d_new - brk)) * (brk > d - 0.04)
    return d_new, is_brk * 0.94


add(
    "dead_face",
    "dead_face",
    lambda p: _face_eval(p)[0],
    (5.0, 6.0),
    5.0,
    "At water level facing +Z and sky.",
    voxel=0.064,
    bottom=-6.0,
    collision=0.25,
    paint=fresh_paint(lambda p, n: _face_eval(p)[1]),
    wear=0.42,
    share=0.44,
    single=True,
)


def _ribs_eval(p):
    x, y, z = p.T
    along = z + 0.073 * (y - 15.0) + 0.92 * sin(y * 0.184)
    u = joint(along, 5.16)
    # Segmented stone vertebral spine with crisp transverse drum joints
    d = capsule(p, [-8.0, 14.0, -11.0], [-8.0, 21.0, 11.0], radius("spine2"))
    d = d + 0.18 * (1.0 - smoothstep(0.04, 0.12, joint(z, 2.91)))

    # Gothic rib arches with crisp bevelled masonry blocks and climbable step ledges
    curve = hypot(x + 0.119 * (y - 15.0), (y - 14.0 - 0.25 * z) * 0.61) - 10.0 + 0.018 * (z - 2.0) ** 2
    ledge = joint(y + 0.1 * z + 0.22 * sin(z), 2.76)
    archway = mx(abs(curve) - 1.09, u - 1.17)
    archway = mx(archway, (abs(curve) + u - 1.75) * 0.7071)
    # Tight crisp voussoir joints along each rib + crisp climbable step ledges
    archway = archway + 0.10 * (1.0 - smoothstep(0.025, 0.075, ledge)) - 0.34 * (
        1.0 - smoothstep(0.14, 0.32, ledge - 0.32)
    ) * clip(0.21 * x + 0.22, 0.0, 1.0)

    # Faceted cleavage breaks snapping off the last two pairs of ribs cleanly
    rib_brk = split(p, [2.0, 14.0, -3.0], [0.22, 0.88, -0.42], scale=1.05, depth=0.35, seed=1951, tilt=0.55)
    fracture = mn(-z - 3.0, mn(x - 2.0, rib_brk))
    ribs_part = mx(archway, mx(fracture, mx(-1.52 - y, abs(along) - 12.0)))
    is_rib_brk = smoothstep(0.18, 0.0, abs(ribs_part - rib_brk)) * (rib_brk > archway - 0.06) * (z < -2.2)

    d = mn(d, ribs_part)
    d = mn(d, capsule(p, [-2.0, 26.0, -11.0], [-2.0, 32.0, 11.0], 1.62))
    # Shoulder joint ball + crisp bearing collar
    d = mn(d, ellipsoid(p, [2.0, 29.6, 10.0], [5.63, 4.44, 5.51]))
    d = mn(d, mx(abs(hypot(x - 2.0, z - 10.0) - 4.94) - 0.78, abs(y - 31.1) - 0.75))

    # Climbable reclining stone arm with crisp architectural plates and clean step ledges
    elbow = [13.0, 19.0, 13.0]
    upper = digit(p, [3.0, 30.0, 11.0], elbow, radius("upperArmL") * 1.35, 2.11, seed=211)
    arm = digit(p, elbow, [21.0, 3.0, 6.0], radius("forearmL") * 1.26, 3.22, seed=223)
    steps = 0.28 * (1.0 - smoothstep(0.18, 0.38, joint(y, 1.97)))
    d = mn(d, mn(upper, arm) - steps)
    return d, is_rib_brk * 0.94


add(
    "dead_ribs",
    "dead_ribs",
    lambda p: _ribs_eval(p)[0],
    (26.0, 18.0),
    37.0,
    "Cliff behind -X. Arm descends to +X, +Z.",
    voxel=0.155,
    bottom=-3.0,
    collision=0.30,
    paint=fresh_paint(lambda p, n: _ribs_eval(p)[1]),
    wear=0.45,
    share=0.44,
    single=True,
)


def effigy(p):
    q = mirror_x(p)
    x, y, z = q.T
    d = capsule(p, [0, 9, -2], [0, 25, -2], radius("pelvis"), 3.1)
    d = mn(d, capsule(q, [4, 10, -3], [6, 2, 7], radius("thighL")))
    d = mn(d, capsule(q, [6, 2, 7], [6, 1, -6], radius("shinL")))
    d = mn(d, capsule(q, [1, 25, 1], [10, 24, 2], radius("clavL")))
    d = mn(d, capsule(q, [10, 24, 2], [14, 12, 4], radius("upperArmL")))
    d = mn(d, capsule(q, [14, 12, 4], [6, 1, 13], radius("forearmL")))
    d = mn(d, ellipsoid(q, [6, 0.5, 13], [3, 2.18, 3.74]))
    d = mn(d, cylinder(p, [0, 24, 1], [0, 22, 8], 4.0, 4.54, 0.35))
    d = mx(d, -sphere(q, [1.68, 22, 8], 1.22))
    d = mn(d, cylinder(p, [0, 10, 3], [0, 18, 3], 4.0, 2.22))
    yoke = mx(
        hypot(hypot(x, y - 39) - 14, z + 1) - clip(2.8 - 0.17 * (y - 26), 0.8, 2.8),
        mx(y - 40, mn(p[:, 0], y - 33)),
    )
    return mn(d, yoke)


add(
    "dead_kneeling",
    "dead_kneeling",
    effigy,
    (18.0, 18.0),
    41.0,
    "Far ridges only. Face +Z, disable collision.",
    voxel=0.36,
    bottom=-2.0,
    collision=0.55,
    wear=0.28,
    share=0.55,
    single=True,
)


def key(p):
    """Cast bronze hook-key resting beside the kneeling Ringer's knees."""
    x, y, z = p.T
    shaft = capsule(p, [-0.41, 0.039, 0.54], [0.28, 0.039, 0.54], 0.023)
    ring = torus(p, [-0.46, 0.039, 0.54], [0, 1, 0], 0.058, 0.017)
    hook = mx(hypot(hypot(x - 0.28, z - 0.64) - 0.10, y - 0.039) - 0.024, mn(x - 0.31, 0.62 - z))
    return mn(shaft, mn(ring, hook))


def pilgrim(p, i):
    """Hand-carved weathered limestone votive figure with crisp mantle folds, hood bevel, slit mask, and bronze key."""
    x, y, z = p.T
    q = mirror_x(p)
    lean = 0.044 * i
    hood = (p - np.array([0.043 * (i - 1), 1.039 - lean, 0.158 + 1.26 * lean], F)) @ euler(
        x=0.28 + i * 0.19, y=(i - 1) * 0.29
    ).astype(F)
    hx, hy, hz = hood.T
    hips = ellipsoid(p, [0, 0.36, -0.032], [0.245, 0.26, 0.21])
    d = smin(hips, capsule(p, [0, 0.34, -0.1], [0, 0.8 - lean, 0.091 + lean], 0.172, 0.202), 0.068)
    shin = capsule(q, [0.142, 0.093, -0.43], [0.156, 0.115, 0.291], 0.083, 0.112)
    thigh = capsule(q, [0.132, 0.332, -0.137], [0.157, 0.159, 0.276], 0.122, 0.123)
    d = mn(d, smin(shin, thigh, 0.032))
    # Crisp carved drapery pleats flaring behind the heels
    phi = np.arctan2(x, z + 0.091)
    fold = 0.020 * cos(12 * phi + 5 * y) + 0.008 * sin(19 * phi - 7 * y)
    skirt = mx(
        hypot(x, (z + 0.11) * 0.82) - 0.32 + 0.25 * y + fold,
        mx(y - 0.49, 0.035 - y + 0.020 * sin(phi * 6)),
    )
    d = smin(d, skirt, 0.018)
    d = mn(
        d,
        polyline(
            q,
            [[0.214, 0.744 - lean, 0.077], [0.272, 0.48, 0.139], [0.073, 0.316, 0.278]],
            [0.097, 0.085, 0.057],
        ),
    )
    d = mn(d, capsule(q, [0.076, 0.326, 0.275], [0.047, 0.245, 0.345], 0.059, 0.036))
    # Stiff short mantle with crisp carved hem border
    mantle = hypot(x * 0.84, z - 0.058 - lean) - 0.274 + 0.39 * (y - 0.62) + 0.46 * fold
    hem = 0.578 - lean + 0.061 * cos(2 * phi) + 0.017 * cos(7 * phi)
    d = mn(d, mx(mantle, mx(y - 0.89 + lean, hem - y)))
    mantle_edge = mx(mantle - 0.022, mx(y - hem - 0.036, hem - y))
    d = mn(d, mantle_edge)
    # Crisp hood cowl + recessed bone-white mask with sharp vertical slit
    cowl = ellipsoid(hood, [0, 0, 0], [0.199, 0.237, 0.229])
    peak = capsule(hood, [0, 0.075, -0.088], [0, 0.163, -0.229], 0.139, 0.042)
    cowl = smin(cowl, peak, 0.055)
    recess = ellipsoid(hood, [0, -0.032, 0.193], [0.139, 0.188, 0.155])
    mask = ellipsoid(hood, [0, -0.033, 0.143], [0.111, 0.144, 0.083])
    slit = mx(abs(hx) - 0.015, mx(abs(hy + 0.021) - 0.083, 0.165 - hz))
    d = mn(d, mn(carve(cowl, recess, 0.014), mx(mask, -slit)))
    # Subtle chipped limestone wear on the carved figure
    chip = edge_spall(p, smoothstep(0.08, 0.45, y) * smoothstep(0.72, 0.45, y), scale=0.18, depth=0.028, chance=0.22, seed=2011 + i * 17)
    return mn(d + 0.0028 * fnoise(p, 0.045, 13 + i) + chip, key(p))


def votive(p, n, ao, cavity):
    return dict(material=np.where(key(p) < 0.009, BRONZE, STONE), moss=clip(0.27 - p[:, 1], 0.0, 0.34))


for i, k in enumerate("abc"):
    add(
        "figures",
        "kneeler_" + k,
        lambda p, i=i: pilgrim(p, i),
        (0.58, 0.88),
        1.32,
        "Face +Z. Set on level ground.",
        voxel=0.016,
        bottom=-0.1,
        collision=0.095,
        paint=votive,
        wear=0.0,
        share=0.45,
    )


def bell(p):
    """Fallen cast bronze bell with crisp raised inscription bands, sound bow mouldings, and a chipped mouth notch."""
    x, y, z = p.T
    h = y - 0.445 - 0.19 * z
    r = hypot(x, h)
    outer = profile(
        z,
        [
            (-0.56, 0.165),
            (-0.48, 0.271),
            (-0.38, 0.30),
            (-0.35, 0.326),
            (-0.324, 0.301),
            (0.12, 0.341),
            (0.28, 0.397),
            (0.36, 0.468),
            (0.41, 0.465),
            (0.46, 0.532),
            (0.53, 0.54),
        ],
    )
    # Raised twin cast-bronze inscription bands around the waist & sound bow
    band_a = 0.016 * (1.0 - smoothstep(0.008, 0.022, abs(z + 0.18)))
    band_b = 0.016 * (1.0 - smoothstep(0.008, 0.022, abs(z - 0.24)))
    body = mx(abs(r - (outer + band_a + band_b) + 0.024) - 0.024, mx(-z - 0.56, z - 0.53))
    # Subtle hairline casting crack & small chipped notch on the upper lip of the bell mouth
    notch = mx(0.47 - z, mx(abs(x - 0.14) - 0.045, 0.42 - h))
    body = mx(body, -notch)
    cap = mx(r - 0.226, abs(z + 0.537) - 0.046)
    loop = hypot(hypot(x, z + 0.62) - 0.109, h) - 0.036
    tongue = capsule(p, [0, 0.461, -0.52], [0, 0.082, 0.352], 0.031)
    return union(body, cap, loop, tongue, sphere(p, [0, 0.082, 0.352], 0.083))


add(
    "figures",
    "fallen_bell_small",
    bell,
    (0.62, 0.82),
    1.12,
    "Mouth +Z.",
    voxel=0.016,
    bottom=-0.15,
    collision=0.068,
    paint=lambda *args: dict(material=BRONZE),
    wear=0.0,
    share=0.45,
)

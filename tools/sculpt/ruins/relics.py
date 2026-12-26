from stone import *
from anatomy import BONES, EYES


def radius(name):
    return BONES[name]["radius"]


def span(name):
    b = BONES[name]
    return np.linalg.norm(np.subtract(b["tail"], b["head"]))


def digit(p, a, b, r, end):
    # Chamfered stone scales step back from the recessed pivot.
    basis = axes(np.subtract(b, a)).astype(F)
    x, t, z = ((p - np.array(a, F)) @ basis).T
    h = np.linalg.norm(np.subtract(b, a))
    width = r + (end - r) * clip(t / h, 0, 1)
    edge = mn(t, h - t)
    mould = profile(edge, [(0, 0.24), (0.19, 0), (0.4, 0), (0.52, 0.16), (0.69, 0.04)])
    radial = mx(mx(abs(x), abs(z)), (abs(x) + abs(z)) * 0.704)
    d = mx(-edge, radial - width + mould)
    hollow = mx(abs(x) - 0.41 * width, abs(t - h * 0.51) - 0.26 * h)
    d = mx(d, mn(-hollow, abs(z) - width + 0.25))
    return mn(d, mx(hypot(t, z) - 0.81 * r, abs(x) - 1.09 * r))


def hand(p):
    x, y, z = p.T
    palm = ellipsoid(p, [0, -1.68, 0], [5.68, 2.59, 6.14])
    hollow = mx(hypot(x, z) - 3.31, -y)
    d = carve(palm, hollow, 0.81)
    # Inlaid lunar border and a split cuff at the buried wrist.
    d = mn(d, hypot(hypot(x, z) - 3.54, y - 0.23) - 0.26)
    d = smin(d, cylinder(p, [0, -2.53, -7], [0, -1.61, -3], 3.12, 3.28, 0.34), 0.36)
    d = mx(d, mn(-z - 3, y - 0.39 - 0.16 * abs(x)))
    for i, key in enumerate("ABC"):
        length1 = span("finger" + key + "1L")
        length2 = span("finger" + key + "2L")
        lateral = (i - 1) * 2.64
        h = length1 + 1.67
        knuckle = [lateral, 1.64, 5.85 - abs(i - 1) * 0.65]
        hinge = [lateral * 1.26, h, 6.62 - i * 0.62]
        tip = [lateral * 1.12, h + length2, 4.37 - i * 0.59]
        d = smin(d, capsule(p, [lateral, -1.6, 2.9], knuckle, 1.43, 1.22), 0.32)
        d = mn(d, digit(p, knuckle, hinge, 1.19, 1.06))
        d = mn(d, digit(p, hinge, tip, 1.04, 0.74))
    thumb = mn(
        digit(p, [-5, -0.32, -0.42], [-7, 3.54, 0.71], 1.38, 1.16),
        digit(p, [-7, 3.54, 0.71], [-6.12, 5.85, 2.25], 1.08, 0.78),
    )
    stump = mx(capsule(p, [3.44, -1, 1.85], [5.76, 3.6, 4.12], 1.21), y - 2.65 + 0.29 * z + 0.31 * sin(x * 5))
    return smin(d, mn(thumb, stump), 0.41)


def garden(p, n, ao, cavity):
    result = plant(p, n, ao, cavity)
    result["moss"] = mx(
        result["moss"], 0.84 * smoothstep(3.9, 2, hypot(p[:, 0], p[:, 2])) * clip(n[:, 1], 0, 1)
    )
    return result


palm, patina = rooted(
    hand,
    [
        (
            [
                [-3, 4, 5.8],
                [-2, 3.3, 5],
                [-1.96, 1.72, 4.21],
                [-2.48, 0.55, 3.11],
                [-2, 0.27, 2.97],
                [-2.69, -0.02, 1.6],
            ],
            0.21,
        ),
        ([[-2, 1.72, 4.21], [-1, 0.72, 4.18], [-0.22, 0.49, 3.46], [0.6, 0.04, 2.4]], 0.13),
        ([[4.7, 1.1, 3.35], [4.64, 0.48, 2.63], [4.27, -0.25, 1.15], [4.92, -0.91, 0.72]], 0.18),
    ],
    garden,
)


def worn_palm(p):
    # Centuries of feet have polished the spawn hollow level.
    d = palm(p)
    x, y, z = p.T
    nearby = abs(d) < 0.48
    strength = 0.72 * smoothstep(1.91, 3.19, hypot(x[nearby], z[nearby]))
    d[nearby] += strength * damage(p[nearby], 189)
    return d


add(
    "dead_hand",
    "dead_hand",
    worn_palm,
    (8.7, 8.5),
    11,
    "Origin on hollow floor. Open view -Z. Fingers +Z, thumb -X.",
    0.102,
    -6,
    0.22,
    patina,
    0,
)


def face(p):
    q = p @ euler(x=-0.92).astype(F)
    x, y, z = q.T
    r = radius("head")
    d = mn(
        cylinder(q, [0, 0, -3], [0, 0, 0.74], r, r - 0.29, 0.43),
        torus(q, [0, 0, 0.23], [0, 0, 1], r - 0.18, 0.34),
    )
    d = mn(d, ellipsoid(q, [0, 0, 0], [4, 4, 1.48]))
    # Double halo, broad cheek planes and the surviving lower lid.
    d = mn(d, torus(q, [0, 0, 0.71], [0, 0, 1], 3.84, 0.14))
    eye = ellipsoid(mirror_x(q), [EYES[0][0], 0.23, 1], [1.32, 1.34, 2.32])
    d = carve(d, eye, 0.19)
    rim = hypot(abs(x) - EYES[0][0], y - 0.23)
    lid = hypot(rim - 1.3, z - 1.19 + 0.13 * (abs(x) - 1.4)) - 0.165
    d = mn(d, mx(lid, -y + 0.21))
    seam = mx(abs(y - 0.21) - 0.068, 0.4 - z)
    chip = mx(x + 2.27, y + 2.17 + 0.27 * x + 0.24 * sin(z * 4))
    # Sheared lower rim, with surviving fragments of the second halo.
    loss = -y - 3.73 + 0.19 * x + 0.16 * cos(3 * x)
    return mx(d, mx(loss, mx(-seam, -chip)))


add("dead_face", "dead_face", face, (5, 6), 5, "At water level facing +Z and sky.", 0.084, -6)


def ribs(p):
    x, y, z = p.T
    # The ribs spring from a segmented spine. The sternum is tilted
    # downhill and the last two pairs have snapped under their load.
    along = z + 0.073 * (y - 15) + 0.92 * sin(y * 0.184)
    u = joint(along, 5.16)
    d = capsule(p, [-8, 14, -11], [-8, 21, 11], radius("spine2"))
    d += 0.27 * smoothstep(0.37, 0.04, joint(z, 2.91))
    curve = hypot(x + 0.119 * (y - 15), (y - 14 - 0.25 * z) * 0.61) - 10 + 0.018 * (z - 2) ** 2
    ledge = joint(y + 0.1 * z + 0.37 * sin(z), 2.76)
    archway = mx(abs(curve) - 1.09, u - 1.17)
    archway = mx(archway, (abs(curve) + u - 1.75) * 0.71)
    archway += 0.16 * smoothstep(0.22, 0.03, ledge) - 0.38 * smoothstep(0.45, 0.12, ledge - 0.32) * clip(
        0.21 * x + 0.22, 0, 1
    )
    fracture = mn(-z - 3, mn(x - 2, y - 14 - 0.39 * z + sin(z * 3)))
    d = mn(d, mx(archway, mx(fracture, mx(-1.52 - y, abs(along) - 12))))
    d = mn(d, capsule(p, [-2, 26, -11], [-2, 32, 11], 1.62))
    d = mn(d, ellipsoid(p, [2, 29.6, 10], [5.63, 4.44, 5.51]))
    d = mn(d, hypot(hypot(x - 2, z - 10) - 4.94, y - 31.1) - 0.81)
    elbow = [13, 19, 13]
    upper = digit(p, [3, 30, 11], elbow, radius("upperArmL") * 1.35, 2.11)
    arm = digit(p, elbow, [21, 3, 6], radius("forearmL") * 1.26, 3.22)
    steps = 0.32 * smoothstep(0.58, 0.23, joint(y, 1.97))
    return mn(d, mn(upper, arm) - steps)


add("dead_ribs", "dead_ribs", ribs, (26, 18), 37, "Cliff behind -X. Arm descends to +X, +Z.", 0.2, -3, 0.3)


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
    d = mn(d, cylinder(p, [0, 24, 1], [0, 22, 8], 4, 4.54, 0.57))
    d = mx(d, -sphere(q, [1.68, 22, 8], 1.22))
    d = mn(d, cylinder(p, [0, 10, 3], [0, 18, 3], 4, 2.22))
    yoke = mx(
        hypot(hypot(x, y - 39) - 14, z + 1) - clip(2.8 - 0.17 * (y - 26), 0.8, 2.8),
        mx(y - 40, mn(p[:, 0], y - 33)),
    )
    return mn(d, yoke)


add(
    "dead_kneeling",
    "dead_kneeling",
    effigy,
    (18, 18),
    41,
    "Far ridges only. Face +Z, disable collision.",
    0.4,
    -2,
    0.55,
    wear=0.32,
)


def key(p):
    x, y, z = p.T
    return mn(
        capsule(p, [-0.41, 0.039, 0.54], [0.28, 0.039, 0.54], 0.024),
        mx(hypot(hypot(x - 0.28, z - 0.64) - 0.1, y - 0.039) - 0.026, mn(x - 0.31, 0.62 - z)),
    )


def pilgrim(p, i):
    x, y, z = p.T
    q = mirror_x(p)
    lean = 0.044 * i
    hood = (p - np.array([0.043 * (i - 1), 1.039 - lean, 0.158 + 1.26 * lean], F)) @ euler(
        x=0.28 + i * 0.19, y=(i - 1) * 0.29
    ).astype(F)
    hx, hy, hz = hood.T
    hips = ellipsoid(p, [0, 0.36, -0.032], [0.245, 0.26, 0.21])
    d = smin(hips, capsule(p, [0, 0.34, -0.1], [0, 0.8 - lean, 0.091 + lean], 0.172, 0.202), 0.074)
    shin = capsule(q, [0.142, 0.093, -0.43], [0.156, 0.115, 0.291], 0.083, 0.112)
    thigh = capsule(q, [0.132, 0.332, -0.137], [0.157, 0.159, 0.276], 0.122, 0.123)
    d = mn(d, smin(shin, thigh, 0.036))
    # Gathered robe flares behind the heels, separate from the stiff mantle.
    phi = np.arctan2(x, z + 0.091)
    fold = 0.018 * cos(12 * phi + 5 * y) + 0.007 * sin(19 * phi - 7 * y)
    skirt = mx(
        hypot(x, (z + 0.11) * 0.82) - 0.32 + 0.25 * y + fold, mx(y - 0.49, 0.035 - y + 0.022 * sin(phi * 6))
    )
    d = smin(d, skirt, 0.02)
    d = mn(
        d,
        polyline(
            q,
            [[0.214, 0.744 - lean, 0.077], [0.272, 0.48, 0.139], [0.073, 0.316, 0.278]],
            [0.097, 0.085, 0.057],
        ),
    )
    d = mn(d, capsule(q, [0.076, 0.326, 0.275], [0.047, 0.245, 0.345], 0.059, 0.036))
    mantle = hypot(x * 0.84, z - 0.058 - lean) - 0.274 + 0.39 * (y - 0.62) + 0.44 * fold
    hem = 0.578 - lean + 0.061 * cos(2 * phi) + 0.017 * cos(7 * phi)
    d = mn(d, mx(mantle, mx(y - 0.89 + lean, hem - y)))
    mantle_edge = mx(mantle - 0.022, mx(y - hem - 0.039, hem - y))
    d = mn(d, mantle_edge)
    cowl = ellipsoid(hood, [0, 0, 0], [0.199, 0.237, 0.229])
    peak = capsule(hood, [0, 0.075, -0.088], [0, 0.163, -0.229], 0.139, 0.042)
    cowl = smin(cowl, peak, 0.062)
    recess = ellipsoid(hood, [0, -0.032, 0.193], [0.139, 0.188, 0.155])
    mask = ellipsoid(hood, [0, -0.033, 0.143], [0.111, 0.144, 0.083])
    slit = mx(abs(hx) - 0.016, mx(abs(hy + 0.021) - 0.083, 0.165 - hz))
    d = mn(d, mn(carve(cowl, recess, 0.018), mx(mask, -slit)))
    return mn(d + 0.0038 * noise(p, 0.048, 13), key(p))


def votive(p, n, ao, cavity):
    return dict(material=np.where(key(p) < 0.009, BRONZE, STONE), moss=clip(0.27 - p[:, 1], 0, 0.32))


for i, k in enumerate("abc"):
    add(
        "figures",
        "kneeler_" + k,
        lambda p, i=i: pilgrim(p, i),
        (0.55, 0.85),
        1.3,
        "Face +Z. Set on level ground.",
        0.02,
        -0.1,
        0.095,
        votive,
        0,
    )


def bell(p):
    x, y, z = p.T
    h = y - 0.445 - 0.19 * z
    r = hypot(x, h)
    outer = profile(
        z,
        [
            (-0.56, 0.165),
            (-0.48, 0.271),
            (-0.38, 0.3),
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
    body = mx(abs(r - outer + 0.024) - 0.024, mx(-z - 0.56, z - 0.53))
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
    0.02,
    -0.15,
    0.068,
    lambda *args: dict(material=BRONZE),
    0,
)

from stone import *


def column(p, h, variant):
    x, y, z = p.T
    a = np.arctan2(z, x)
    r = hypot(x, z)
    radius = profile(
        y,
        [
            (0, 1.72),
            (0.75, 1.69),
            (0.94, 1.49),
            (1.1, 1.56),
            (1.29, 1.32),
            (2, 1.26),
            (13, 1.16),
            (24, 1.03),
            (24.25, 1.24),
            (24.48, 1.08),
            (25, 1.14),
            (26.65, 1.84),
            (27, 1.65),
            (27.23, 1.94),
            (28, 1.94),
        ],
    )
    flutes = mx(0, cos((14 + variant * 2) * a)) * 0.142 * clip(mn(y - 1.7, 24 - y) * 2, 0, 1)
    bands = joint(y - 2.2, 3.58 + variant * 0.29)
    shaft = r - radius + flutes + 0.105 * smoothstep(0.13, 0.01, bands)
    d = mx(shaft, mx(-1.5 - y, y - 28))
    # Eight suspended leaves, a rope moulding and recessed sound holes.
    leaf = joint(a, pi / 4) * 1.62
    d = mn(d, mx(r - 1.83 + 0.38 * (26.68 - y), mx(leaf - 0.33, mx(25.2 - y, y - 26.8))))
    d = mx(d, mn(r - 0.86, 0.234 - hypot(leaf, y - 26.27)))
    d = mn(d, hypot(r - 1.31, y - 1.62 - 0.067 * sin(12 * a)) - 0.118)
    d = mn(d, hypot(r - 1.21, y - 23.77 - 0.054 * cos(14 * a)) - 0.119)
    d = mn(d, box(p, [0, 27.62, 0], [1.94, 0.38, 1.94], 0.13))
    d = mn(d, disc(joint(a, pi / 2) * 1.7, y - 26.34, r - 1.79, 0.55))
    if h < 28:
        d = mx(d, y - h + 0.87 * x - 0.35 * z + 0.32 * sin(z * 5 + variant) + 0.23 * cos(x * 7))
    return d


for i, (name, h) in enumerate(zip(["a", "b", "broken_a", "broken_b"], [28, 28, 17, 9])):
    add(
        "pillars",
        "pillar_" + name,
        lambda p, h=h, i=i: column(p, h, i % 2),
        (2, 2),
        h + 2 if h < 28 else h,
        "Seat base at grade. Capital meets lintel at +28." if h == 28 else "Fractured shaft, seat at grade.",
        0.094,
    )


def fallen(p, count):
    x, y, z = p.T

    r = hypot(y - 1, z)
    u = joint(x + 4.5 * count, 9)
    rib = mx(0, cos(14 * np.arctan2(z, y - 1)))
    drum = mx(0.116 - u, mx(y - 2.08, r - 1.24 + 0.13 * rib - 0.17 * smoothstep(0.6, 0.34, u)))
    return mx(abs(x) - 4.5 * count, drum)


for name, count in [("pillar_fallen", 3), ("pillar_drum", 1)]:
    add(
        "pillars",
        name,
        lambda p, c=count: fallen(p, c),
        (4.5 * count, 1.5),
        2.2,
        "Long axis +X. Flat worn path at +2.08. Tilt around Z.",
        0.105 if count == 3 else 0.08,
    )


def lintel(p, i):
    x, y, z = p.T
    width = profile(
        y, [(0, 1.51), (0.34, 1.5), (0.52, 1.17), (2.24, 1.18), (2.48, 1.5), (2.64, 1.33), (2.79, 1.5)]
    )
    d = mx(abs(x) - 7.5, mx(abs(z) - width, mx(-y, y - 3)))
    glyph = joint(x, 3.06 + 0.81 * i)
    d = mx(d, mn(0.93 - hypot(glyph, y - 1.39), abs(z) - 0.89))
    d = mn(d, disc(glyph, y - 1.39, abs(z) - 1.13, 0.81))
    d = mn(d, mx(hypot(glyph, y - 1.39) - 0.79, abs(z) - 1.03))
    d = mx(d, mn(abs(z) - 0.85, 0.081 - abs(y - 1.39)))
    d = mn(d, mx(joint(x, 0.68) - 0.15, mx(abs(y - 2.19) - 0.145, abs(z) - 1.39)))
    d = mx(d, abs(x) - 7.5)
    if i == 2:
        d = mx(d, x - 1 + 0.65 * y + 0.29 * sin(z * 4))
    return d


for i, name in enumerate(["a", "b", "broken"]):
    add(
        "pillars",
        "lintel_" + name,
        lambda p, i=i: lintel(p, i),
        (7.5, 1.6),
        3,
        "Seat at +28 along X between column centres. Broken retains -X end.",
        0.087,
        0,
    )


def road(p, i):
    x, y, z = p.T
    row = np.floor((z + 3) / 1.5)
    u = x + 0.39 * sin(z * 1.15 + i) + row * 1.25 + i
    v = z + 0.13 * sin(x * 2 + i)
    edge = mn(4 - abs(x), 3 - abs(z)) + 0.22 * sin(3 * x + 1.7 * z + i * 2)
    jointline = mn(joint(u, 2.64), joint(v, 1.5))
    return mx(mx(-edge, 0.047 - jointline), abs(y + 0.155 + 0.047 * sin(row + np.floor(u / 2.64) * 3)) - 0.25)


for i, s in enumerate("abcd"):
    add(
        "road",
        "paving_" + s,
        lambda p, i=i: road(p, i),
        (4.3, 3.3),
        0.25,
        "Crown 0.1 above grade. Road runs Z.",
        0.076,
        -0.65,
        0.22,
        wear=0.44,
    )


def step(p):
    x, y, z = p.T
    stairs = clip(np.ceil((2 - z) * 2.25), 1, 9) * 1.6 / 9
    base = box(p, [0, 0.05, 0], [7, 1.55, 2], 0.085)
    base += 0.09 * smoothstep(0.12, 0.03, joint(x + 0.34, 2.43)) * clip(1.54 - y, 0, 1)
    base = mx(base, mn(0.085 - abs(y - 1.23), z - 1.82))
    base = mn(base, disc(x + 0.9, y - 0.7, z - 1.99, 0.46))
    return mx(base, mn(x - 5.15, y - stairs))


add(
    "road",
    "giant_step",
    step,
    (7, 2),
    1.6,
    "Ascend toward -Z on +X edge. Stack every 4 m with 1.6 rise.",
    0.075,
    collision=0.22,
    wear=0.27,
)
add(
    "road",
    "causeway_segment",
    lambda p: box(p, [0, -0.7, 0], [4, 0.8, 6], 0.14) + bond(p[:, 0], p[:, 1] - 0.5),
    (4, 6),
    0.15,
    "Run along Z at 12 m pitch.",
    0.096,
)
for i in range(4):

    def rail(p, i=i):
        x, y, z = p.T
        if i < 2:
            return mx(box(p, [0, -0.19, 0], [0.45, 0.58, 2.95], 0.115), z - 3 + i * (1 + 0.5 * x))
        d = box(p, [0, -0.27, 0], [0.38, 0.5, 3], 0.08)
        d = mn(d, mx(abs(z) - 3, mx(abs(x) - 0.24, mx(joint(z, 0.96) - 0.17, abs(y - 0.51) - 0.39))))
        d = mn(d, box(p, [0, 0.91, 0], [0.34, 0.115, 3], 0.065))
        return mx(d, z + 1.9 * y - 1 + 0.25 * sin(7 * z)) if i == 3 else d

    add(
        "road",
        ["kerb_a", "kerb_b", "balustrade_a", "balustrade_broken"][i],
        rail,
        (0.6, 3.2),
        1.12,
        "Run along Z at road edge, 6 m pitch.",
        0.068,
        -0.93,
        0.22,
        wear=0.52,
    )


def wall(p, i):
    x, y, z = p.T
    u = joint(x, 6.55) if i == 4 else abs(x)
    outer = 10 if i == 4 else 6
    width = profile(
        y, [(0, 1.25), (0.6, 1.2), (0.85, 0.91), (5.94, 0.91), (6.24, 1.14), (6.5, 0.98), (6.68, 1.21)]
    )
    d = mx(abs(z) - width, abs(x) - outer)
    if i == 2:
        d = mn(mx(d, -x - 1.2), mx(abs(x) - width, mx(-z - 1.2, z - 6)))
    d = mx(d, mx(y - 7, -1.5 - y))
    if i in (1, 4):
        opening = mx(arch(u, y, 2.1, 3.23), -y - 0.32)
        d = mn(d, mx(abs(opening) - 0.49, mx(abs(z) - 1.29, -y)))
        d = mx(abs(x) - outer, mx(d, -opening))
    if i == 3:
        d = mx(d, y - 1.32 - 0.14 * x * x - 0.54 * sin(2.3 * x + z) - 0.28 * sin(6 * z + x))
    d += bond(x + 0.87 * z, y) * 0.84
    if i == 0:
        # Blind bell niches retain an integral carving of a suspended bell.
        recess = mx(arch(u, y, 1.32, 4.39), 1.43 - y)
        d = mx(d, mn(-recess, abs(z) - 0.31))
        d = mn(d, mx(abs(recess) - 0.17, mx(abs(z) - 1.14, abs(x) - outer)))
        bell = profile(y, [(2, 0.79), (2.19, 0.83), (2.42, 0.57), (3.57, 0.44), (3.86, 0.14), (5.72, 0.11)])
        glyph = mx(u - bell, mx(2 - y, y - 5.99))
        d = mn(d, mx(mn(glyph, hypot(u, y - 2) - 0.28), abs(z) - 0.78))
    if i in (1, 4):
        d = mn(d, mx(abs(opening) - 0.22, mx(abs(z) - 1.45, 0.1 - y)))
        d = mx(d, -opening)
        d = mx(d, abs(x) - outer)
    return d


ivy = [
    (
        [
            [-4.1, 6.8, 1.13],
            [-4.36, 6.2, 1.23],
            [-4.88, 5.6, 1],
            [-4.9, 4.8, 0.99],
            [-4.38, 4.37, 1.05],
            [-4.41, 3.1, 0.86],
        ],
        0.21,
    ),
    ([[-4.9, 4.9, 1], [-5.27, 4.72, 1], [-5.55, 3.9, 0.9]], 0.16),
    ([[-4.41, 6.33, 1.1], [-4.21, 5.1, 1.05], [-3.75, 4.63, 0.83]], 0.11),
]
for i, s in enumerate(["wall_straight", "wall_arch", "wall_corner", "wall_collapsed", "arcade"]):
    field, paint = rooted(lambda p, i=i: wall(p, i), ivy if i in (0, 1) else [])
    add(
        "wall",
        s,
        field,
        (10 if i == 4 else 6, 6 if i == 2 else 1.5),
        7,
        "Return legs extend +X and +Z from elbow." if i == 2 else "Run along X, front +Z.",
        0.124 if i == 4 else 0.099,
        paint=paint,
        wear=0.74,
    )
add(
    "wall",
    "buttress",
    lambda p: mx(box(p, [0, 2.5, 0], [1, 4, 1.63], 0.15), p[:, 2] + p[:, 1] * 0.35 - 1.66),
    (1.1, 1.7),
    6.5,
    "Back -Z against wall.",
    0.082,
)


def giant(p):
    x, y, z = p.T
    curve = arch(x, y, 7.6, 14.8)
    upper = mx(abs(z) - 2, mx(-curve, mx(curve - 2.92, mx(-y - 1.5, y - 26))))
    upper += bond(x + 0.64 * z, y, 1.8)
    upper = mn(upper, mx(abs(curve - 0.43) - 0.29, mx(abs(z) - 2.37, -1.5 - y)))
    slab = box(p, [4, 1.99, 0], [4.9, 0.88, 1.82], 0.13, euler(z=-0.012))
    bearing = box(p, [-0.06, -0.08, 0.2], [0.92, 1.42, 1.04], 0.26, euler(y=0.27, z=-0.19))
    slab = mn(slab, bearing)
    torn = 1.41 - abs(x - 3 + 0.41 * (y - 23) + 0.25 * sin(z * 4))
    return mn(mx(upper, mn(torn, y - 19)), slab)


add("wall", "arch_giant", giant, (11, 2.5), 26, "Pass along Z under fallen slab on +X.", 0.163, wear=0.52)


def theatre(p):
    x, y, z = p.T
    radius = hypot(x, z + 21)
    run = radius - 15
    row = clip(np.ceil(run / 2.4), 1, 5)
    cap = y - row * 1.2
    seam = joint(np.arctan2(x, z + 21) * 21 + 0.96 * row, 2.31)
    return mx(mx(-run, run - 12), mx(abs(x) - 0.364 * (z + 21), mx(-1.5 - y, cap))) + 0.11 * smoothstep(
        0.12, 0.02, seam
    )


add(
    "wall",
    "amphitheatre_terrace",
    theatre,
    (9.5, 8),
    6,
    "Arc centre (0,0,-21), rotate copies 40 degrees there. Ascend outward.",
    0.142,
)

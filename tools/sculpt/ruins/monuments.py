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


def tower(p, i):
    x, y, z = p.T
    a = np.arctan2(x, z)
    r = hypot(x, z)
    flanking = joint(a, pi / 4) * 6
    radius = 6.12 + 0.29 * smoothstep(0.72, 0.35, flanking) + 0.24 * smoothstep(0.44, 0.13, joint(y - 1, 6))
    u = joint(a - pi / 8, pi / 4) * 6
    h = y - 18 * i
    d = r - radius + bond(a * 6, y)
    frame = mx(arch(u, h, 1.28, 12), 2.2 - h)
    d = mn(d, mx(abs(frame) - 0.16, r - 6.34))
    window = mx(arch(u, h, 0.34, 11.7), 9.4 - h)
    vent = hypot(u, h - 15.5) - 0.77
    window = mn(window, mn(vent, mx(arch(u, h, 0.43, 5.86), 4.26 - h)))
    if i == 2:
        window = mx(window, mn(x - 2, 3.9 - abs(z)))
    door = mx(arch(abs(a) * 6, h, 0.64, 1.23), -h)
    d = mn(d, mx(abs(door) - 0.29, r - 6.58))
    d = mx(d, -mn(mx(window, 4.86 - r), mx(door, 4.26 - r)))
    # One revolution per storey. The nearest winding owns each sample.
    t = a * (50 / pi)
    t += 100 * np.rint((y / 0.18 - t) / 100)
    # A level takeoff and landing either side of the missing steps.
    local = t % 100
    gap = 1.12 - abs(local - 47) * 0.44
    run = t - local + profile(local, [(0, 0), (44.5, 47), (49.5, 47), (100, 100)])
    rise = 0.18 * clip(np.floor(run) + 1, 0, 272)
    stairs = mx(
        mx(r - 8.05, 5.94 - r),
        mx(mx(-t * 0.4, (run - 273) * 0.4), mx(gap, mx(y - rise, run * 0.18 - y - 0.78))),
    )

    if i == 2:
        broken = 52 - y + 1.8 * sin(a * 3) + 0.42 * sin(a * 11)
        crown = mx(mx(abs(r - 5.38) - 0.85, y - 52), mx(-broken, -arch(flanking, y, 1.37, 50.5)))
        crown = mx(crown, mn(-x, 2.47 - abs(z + 1.27)))
        d = mn(mx(d, y - 48.96), mx(crown, 48.4 - y))
        d = carve(d, handprint(p), 0.24)
    return mx(mn(d, stairs), mx([-1.5, 17.91, 35.91][i] - y, y - [18.06, 36.06, 52][i]))


for i, name in enumerate(["base", "mid", "top"]):
    add(
        "campanile",
        "tower_" + name,
        lambda p, i=i: tower(p, i),
        (8.2, 8.2),
        18 * (i + 1),
        "Stack all three at identical origin. Start +Z toward +X. Platform +48.96.",
        0.114,
        [-1.5, 17.9, 35.9][i],
        0.22,
        wear=0.35,
    )


def rubble(p, i):
    x, y, z = p.T
    return mx(
        box(p, [0, 1, 0], [2 + i, 2.5, 1.7], 0.2),
        y - 2 + 0.37 * x + 0.41 * sin(z * 3 + i) + 0.31 * cos(x * 2),
    )


for i, s in enumerate("abc"):
    add(
        "campanile",
        "tower_chunk_" + s,
        lambda p, i=i: rubble(p, i),
        (2 + i, 1.8),
        3.5,
        "Scatter at tower foot.",
        0.08,
    )


def gate(p, sign):
    x, y, z = p.T
    x = x * sign
    u = abs(x)
    v = abs(z)
    trim = profile(
        y,
        [
            (-1.5, 0.65),
            (3, 0.6),
            (4, 0),
            (6, 0.38),
            (7, 0),
            (57, 0),
            (60, 1),
            (61, 0.2),
            (64, 1.7),
            (68, 1.6),
            (70, 1),
        ],
    )
    depth = 6.88 - y * 0.049 + trim
    width = 9.4 - y * 0.063 + trim
    d = mx(u - width, v - depth)
    d = mx(d, (u - width + v - depth + 1.58) * 0.71)
    # Deep twin channels converge in a recessed pointed bell chamber.
    panel = mx(arch(x, y, 4.96, 49), 6 - y)
    d = mx(d, mn(-panel, v - depth + 1.27))
    d += bond(x + 0.62 * z, y, 1.62)
    channel = mx(abs(u - 3.47) - 0.64, abs(y - 24) - 15)
    d = mx(d, mn(-channel, v - depth + 2.51))
    shaft = mx(abs(u - 5.84) - 0.52, abs(y - 28) - 23)
    d = mn(d, mx(shaft, v - depth - 0.53))
    # A socket of shadow around the floating lid and its two retaining rails.
    moon = hypot(x, y - 47)
    d = mx(d, mn(6.64 - moon, v - depth + 2.18))
    d = mn(d, mx(moon - 5.92, v - depth - 0.08))
    d = mn(d, disc(x, y - 47, v - depth - 0.37, 6.15))
    d = mx(d, mn(0.21 - abs(y - 47), mn(5.1 - u, v - depth + 0.02)))
    d = mn(d, hypot(moon - 6.61, v - depth) - 0.25)
    vent = mx(arch(x, y, 1.59, 56.84), 54 - y)
    d = mx(d, -vent)
    portal = mx(arch(x, y, 1.21, 1.67), -y)
    d = mn(d, mx(portal, v - depth - 0.55))
    d = mx(d, -mx(arch(x, y, 0.68, 1.25), mx(3.55 - v, -y)))
    d = mx(d, mx(-1.5 - y, y - 70))

    stub = mx(mx(4 - x, x - 15 - sign * 2 + 0.34 * (y - 66) + sin(1.6 * z)), mx(abs(y - 66) - 2.55, v - 3.3))
    return mn(d, stub)


for sign, name in [(1, "left"), (-1, "right")]:
    add(
        "gate",
        "pylon_" + name,
        lambda p, s=sign: gate(p, s),
        (19, 8),
        70,
        "Front +Z. Stub points inward toward " + ("+X" if sign == 1 else "-X") + ".",
        0.2,
        collision=0.3,
        wear=1.17,
    )
for i, name in enumerate(["lintel_gate_broken", "fallen_gate_block"]):
    add(
        "gate",
        name,
        lambda p, i=i: mx(
            box(p, [0, 1, 0], [9 - i * 5, 2.5, 3], 0.26),
            abs(p[:, 0]) - (8 - 5 * i) + 0.52 * p[:, 1] + 0.29 * sin(p[:, 2] * 3),
        ),
        (9, 3),
        3.5,
        "Fallen masonry, long axis X.",
        0.12,
    )

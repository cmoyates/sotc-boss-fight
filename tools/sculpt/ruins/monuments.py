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
        # Course-stepped broken belfry crown (y = 48.96..52.0): one clean stepped height per pier so no floating arch slivers!
        pier_a = np.rint(a / (pi / 4.0)) * (pi / 4.0)
        crown_h = 49.6 + np.floor((2.1 + 1.15 * sin(pier_a * 3.0) + 0.55 * cos(pier_a * 5.0)) / 0.72) * 0.72
        broken_top = y - crown_h + facets(p, scale=0.72, depth=0.20, tilt=0.5, seed=1483)
        # Open-topped crenellation arches between the 8 piers (u = 0 at bay centers, piers at flanking = 0)
        arch_cut = mx(arch(flanking, y, 1.32, 50.2), y - 51.9)
        # Keep openings open to the sky where crown_h < 51.6 so no thin detached arch bridge can float
        open_slot = mn(arch_cut, np.where(crown_h < 51.6, abs(flanking) - 1.32, 10.0).astype(F))
        crown_wall = mx(abs(r - 5.38) - 0.85, mx(y - 52.0, -open_slot))
        crown_wall = crown_wall + ash * 0.80
        crown = mx(crown_wall, broken_top)
        crown = mx(crown, mn(-x, 2.47 - abs(z + 1.27)))
        is_crown_brk = smoothstep(0.12, 0.0, abs(crown - broken_top)) * (broken_top > crown_wall - 0.04) * (y > 49.3)
        d = mn(mx(d, y - 48.96), mx(crown, 48.4 - y))
        # Tenor's giant handprint depression pressed into the east wall: smooth worn rock inside, cracked around rim
        hp = handprint(p)
        d = carve(d, hp, 0.22)
        fresh = mx(fresh, is_crown_brk * 0.94)

    whole = mn(d, stairs)
    # Keep flat horizontal stair treads crisp by masking fresh stone to wall/crown/rim
    d = mx(whole, mx([-1.5, 17.91, 35.91][i] - y, y - [18.06, 36.06, 52.0][i]))
    return d, fresh


for i, name in enumerate(["base", "mid", "top"]):
    add(
        "campanile",
        "tower_" + name,
        lambda p, i=i: _tower_eval(p, i)[0],
        (8.2, 8.2),
        18 * (i + 1),
        "Stack all three at identical origin. Start +Z toward +X. Platform +48.96.",
        voxel=0.092,
        bottom=[-1.5, 17.9, 35.9][i],
        collision=0.22,
        paint=fresh_paint(lambda p, n, i=i: _tower_eval(p, i)[1]),
        wear=0.25,
        share=0.44,
        single=True,
    )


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

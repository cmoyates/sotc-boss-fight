"""Human-scale traces of the people who lived under the seven Tenors.

Six quiet environmental stories, built with the same fractured-stone, weathered
timber (WOOD = 10), rope/charcoal (ROOT = 9), soot-dark stone (ROCK = 3),
verdigris bronze (BRONZE = 8), and fresh broken limestone (BONE = 11) vocabulary.
"""

from stone import *
from stone import _h, _n, _ss, jit


def _bowl(p, center, radius, height, rot=None):
    """Hollow hammered bronze offering bowl."""
    q = p - np.asarray(center, F)
    if rot is not None:
        q = q @ np.asarray(rot, F)
    x, y, z = q.T
    r = hypot(x, z)
    # Shallow flared bowl profile from base to rim
    t = clip(y / height, 0.0, 1.0)
    wall_r = radius * (0.52 + 0.48 * np.sqrt(t))
    wall = mx(abs(r - wall_r) - 0.014, mx(-y, y - height))
    base = mx(r - radius * 0.56, mx(-y, y - 0.022))
    rim = torus(q, [0, height, 0], [0, 1, 0], radius, 0.016)
    return mn(mn(wall, base), rim)


def _vigil_eval(p):
    """Semicircle of 5 worn dished kneeling slabs facing +Z, around a low altar with 3 bronze offering bowls."""
    x, y, z = p.T
    d_stone = np.full(len(p), 10.0, F)
    fresh = np.zeros(len(p), F)

    # 5 hand-dressed kneeling slabs arranged in a gentle arc (radius ~1.75 m, open toward +Z/north-lake)
    for k, deg in enumerate([-62, -31, 0, 31, 62]):
        ang = np.radians(deg)
        cx = sin(ang) * 1.72
        cz = -cos(ang) * 1.48 + 0.55
        rot = euler(y=ang * 0.92).astype(F)
        q = (p - np.array([cx, 0.0, cz], F)) @ rot
        # Dressed limestone slab seated into ground (-0.25..+0.11)
        slab = box(q, [0, -0.07, 0], [0.44, 0.18, 0.27], 0.018)
        # Twin knee-worn shallow depressions polished smooth into the top face
        dish_l = ellipsoid(q, [-0.15, 0.16, 0.02], [0.15, 0.085, 0.14])
        dish_r = ellipsoid(q, [0.15, 0.16, 0.02], [0.15, 0.085, 0.14])
        slab = carve(slab, mn(dish_l, dish_r), 0.02)
        # Subtle chipped edge on alternating slabs
        if k in (1, 3):
            sp = edge_spall(q, smoothstep(0.05, 0.11, q[:, 1]), scale=0.22, depth=0.045, chance=0.32, seed=2101 + k * 13)
            slab = slab + sp
            fresh = mx(fresh, smoothstep(0.028, 0.04, sp) * 0.85)
        d_stone = mn(d_stone, slab)

    # Low dressed stone offering plinth at the focus of the arc (0, 0, 0.72)
    altar = box(p, [0.0, 0.04, 0.72], [0.48, 0.24, 0.34], 0.018)
    altar = mx(altar, (abs(x) - 0.48 + (y - 0.28) + 0.045) * 0.7071)
    # Clean corner chip on the altar plinth
    a_cut = split(p, [0.38, 0.22, 0.96], [0.64, 0.48, 0.60], scale=0.28, depth=0.045, seed=2141)
    altar_new = mx(altar, a_cut)
    is_ac = smoothstep(0.035, 0.0, abs(altar_new - a_cut)) * (a_cut > altar - 0.02)
    fresh = mx(fresh, is_ac * 0.92)
    d_stone = mn(d_stone, altar_new)

    # Three weathered verdigris bronze offering bowls: two upright on the altar, one tipped on the dirt beside it
    b1 = _bowl(p, [-0.16, 0.275, 0.70], 0.145, 0.085)
    b2 = _bowl(p, [0.14, 0.275, 0.64], 0.115, 0.068)
    b3 = _bowl(p, [0.56, 0.085, 0.92], 0.13, 0.075, rot=euler(x=1.22, z=-0.45))
    d_bronze = mn(b1, mn(b2, b3))

    return mn(d_stone, d_bronze), d_bronze, fresh


def _vigil_paint(p, n, ao, cavity):
    res = plant(p, n, ao, cavity)
    _, d_bronze, fresh = _vigil_eval(p)
    mat = np.full(len(p), STONE, np.uint8)
    mat = np.where(fresh > 0.5, BONE, mat)
    mat = np.where(d_bronze < 0.018, BRONZE, mat)
    moss = res["moss"] * np.where(d_bronze < 0.025, 0.0, 0.65) * (1.0 - 0.85 * smoothstep(0.4, 0.7, fresh))
    return dict(material=mat, moss=moss)


add(
    "stories",
    "vigil_circle",
    lambda p: _vigil_eval(p)[0],
    (2.35, 1.55),
    0.55,
    "Arc of worn kneeling slabs and bronze offering bowls. Open side faces +Z.",
    voxel=0.022,
    bottom=-0.35,
    collision=0.12,
    paint=_vigil_paint,
    wear=0.14,
    share=0.45,
)


def _tally_eval(p):
    """Upright human-scale limestone tally stele counting the tolls in carved five-stroke groups, with small cairn."""
    x, y, z = p.T
    # Socket base stone seated into earth
    plinth = box(p, [0.0, -0.04, 0.0], [0.46, 0.24, 0.30], 0.02)

    # Tapered upright limestone stele (1.58 m tall, 0.60 m wide, 0.22 m thick)
    w = 0.31 - 0.04 * clip(y / 1.6, 0.0, 1.0)
    t = 0.12 - 0.015 * clip(y / 1.6, 0.0, 1.0)
    stele = mx(abs(x) - w, mx(abs(z) - t, mx(-0.2 - y, y - 1.58)))
    # Chamfered vertical arrises
    stele = mx(stele, (abs(x) - w + abs(z) - t + 0.045) * 0.7071)

    # Cleaved upper right shoulder exposing fresh broken limestone (BONE = 11)
    sh_cut = split(p, [0.16, 1.44, 0.0], [0.58, 0.79, 0.20], scale=0.35, depth=0.06, seed=2207)
    stele_new = mx(stele, sh_cut)
    fresh = smoothstep(0.04, 0.0, abs(stele_new - sh_cut)) * (sh_cut > stele - 0.02) * (y > 1.15) * 0.94
    stele = stele_new

    # Carved small crescent-yoke & bell emblem near top (+Z face)
    in_front = z > 0.04
    yoke = mx(abs(hypot(x, y - 1.30) - 0.11) - 0.016, mx(y - 1.33, 0.075 - z))
    bell_dot = mx(hypot(x, y - 1.24) - 0.028, 0.078 - z)
    stele = mx(stele, -mn(yoke, bell_dot))

    # Four horizontal rows of carved five-stroke tally marks on the +Z face (y = 0.42..1.08)
    tally_cut = np.full(len(p), 10.0, F)
    for row_i, ry in enumerate([1.02, 0.84, 0.66, 0.48]):
        n_groups = 3 if row_i < 3 else 2
        for g in range(n_groups):
            gx = -0.17 + g * 0.17
            # 4 vertical chisel strokes
            for k in range(4):
                sx = gx + (k - 1.5) * 0.032
                stroke = mx(abs(x - sx) - 0.008, mx(abs(y - ry) - 0.058, 0.082 - z))
                tally_cut = mn(tally_cut, stroke)
            # Diagonal 5th cross-stroke
            diag = abs((x - gx) * 0.72 - (y - ry) * 0.69) - 0.009
            slash = mx(diag, mx(abs(x - gx) - 0.062, mx(abs(y - ry) - 0.052, 0.080 - z)))
            tally_cut = mn(tally_cut, slash)
    stele = mx(stele, -tally_cut)

    # Small flat stacked stone cairn + tiny weathered bronze votive disc at the stele's foot
    c1 = ellipsoid(p, [-0.46, 0.05, 0.24], [0.16, 0.07, 0.14])
    c2 = ellipsoid(p, [-0.45, 0.14, 0.23], [0.12, 0.055, 0.11])
    c3 = ellipsoid(p, [-0.47, 0.21, 0.24], [0.085, 0.04, 0.08])
    c4 = ellipsoid(p, [-0.46, 0.26, 0.23], [0.055, 0.03, 0.05])
    cairn = mn(mn(c1, c2), mn(c3, c4))
    votive_disc = cylinder(p, [0.34, 0.0, 0.26], [0.34, 0.032, 0.26], 0.075, 0.075, 0.008)

    d_stone = mn(mn(plinth, stele), cairn)
    return mn(d_stone, votive_disc), cairn, votive_disc, fresh


def _tally_paint(p, n, ao, cavity):
    res = plant(p, n, ao, cavity)
    _, cairn, vdisc, fresh = _tally_eval(p)
    mat = np.full(len(p), STONE, np.uint8)
    mat = np.where(cairn < 0.015, ROCK, mat)
    mat = np.where(fresh > 0.5, BONE, mat)
    mat = np.where(vdisc < 0.015, BRONZE, mat)
    moss = res["moss"] * smoothstep(0.65, 0.15, p[:, 1]) * np.where(vdisc < 0.02, 0.0, 0.8)
    return dict(material=mat, moss=moss)


add(
    "stories",
    "tally_stele",
    lambda p: _tally_eval(p)[0],
    (0.75, 0.55),
    1.68,
    "Upright tally stele counting tolls, facing +Z toward the road.",
    voxel=0.016,
    bottom=-0.30,
    collision=0.10,
    paint=_tally_paint,
    wear=0.08,
    share=0.45,
)


def _child_bell_eval(p):
    """A child's small hand-cast bronze bell hung from a weathered wooden A-frame beside a tiny stone cairn."""
    # Low weathered wooden frame (two forked stakes + crossbar, ~0.72 m tall)
    post_l = capsule(p, [-0.28, -0.15, 0.0], [-0.24, 0.72, 0.0], 0.028, 0.022)
    post_r = capsule(p, [0.28, -0.15, 0.0], [0.24, 0.72, 0.0], 0.028, 0.022)
    brace_l = capsule(p, [-0.36, -0.15, -0.18], [-0.25, 0.56, 0.0], 0.022, 0.018)
    brace_r = capsule(p, [0.36, -0.15, 0.16], [0.25, 0.56, 0.0], 0.022, 0.018)
    crossbar = capsule(p, [-0.34, 0.65, 0.0], [0.34, 0.67, 0.0], 0.024, 0.022)
    d_wood = union(post_l, post_r, brace_l, brace_r, crossbar)

    # Rope lashings at the two joints + suspension cord holding the tiny bell
    lash_l = torus(p, [-0.24, 0.65, 0.0], [1, 0.4, 0], 0.032, 0.015)
    lash_r = torus(p, [0.24, 0.66, 0.0], [1, -0.4, 0], 0.032, 0.015)
    cord = capsule(p, [0.0, 0.66, 0.0], [0.02, 0.46, 0.01], 0.011)
    d_rope = union(lash_l, lash_r, cord)

    # Small tilted cast bronze child's bell (~24 cm tall, mouth radius 11 cm, with tiny clapper!)
    q = (p - np.array([0.02, 0.34, 0.01], F)) @ euler(z=0.14, x=-0.06).astype(F)
    qx, qy, qz = q.T
    qr = hypot(qx, qz)
    b_r = profile(qy, [(-0.12, 0.115), (-0.09, 0.098), (0.04, 0.072), (0.10, 0.058), (0.12, 0.032)])
    b_shell = mx(abs(qr - b_r) - 0.014, mx(-0.12 - qy, qy - 0.12))
    b_cap = mx(qr - 0.056, abs(qy - 0.115) - 0.018)
    b_loop = torus(q, [0, 0.145, 0], [0, 0, 1], 0.026, 0.011)
    clapper = mn(capsule(q, [0, 0.08, 0], [0.02, -0.135, 0], 0.009), sphere(q, [0.02, -0.135, 0], 0.022))
    d_bronze = union(b_shell, b_cap, b_loop, clapper)

    # Flat limestone base slab + miniature stacked pebble tower beside the frame
    slab = box(p, [0.04, -0.04, 0.02], [0.56, 0.08, 0.38], 0.015)
    t1 = ellipsoid(p, [0.42, 0.06, 0.16], [0.11, 0.045, 0.10])
    t2 = ellipsoid(p, [0.43, 0.125, 0.15], [0.085, 0.038, 0.08])
    t3 = ellipsoid(p, [0.41, 0.18, 0.16], [0.062, 0.030, 0.06])
    t4 = ellipsoid(p, [0.42, 0.225, 0.15], [0.040, 0.022, 0.04])
    d_stone = union(slab, t1, t2, t3, t4)

    return union(d_wood, d_rope, d_bronze, d_stone), d_wood, d_rope, d_bronze


def _child_bell_paint(p, n, ao, cavity):
    res = plant(p, n, ao, cavity)
    _, d_wood, d_rope, d_bronze = _child_bell_eval(p)
    mat = np.full(len(p), STONE, np.uint8)
    mat = np.where(d_wood < 0.015, WOOD, mat)
    mat = np.where(d_rope < 0.014, ROOT, mat)
    mat = np.where(d_bronze < 0.015, BRONZE, mat)
    moss = res["moss"] * np.where((d_bronze < 0.02) | (d_wood < 0.02) | (d_rope < 0.02), 0.0, 0.6)
    return dict(material=mat, moss=moss)


add(
    "stories",
    "child_bell",
    lambda p: _child_bell_eval(p)[0],
    (0.70, 0.52),
    0.84,
    "Child's small hanging bronze bell on a wooden frame beside a tiny cairn.",
    voxel=0.013,
    bottom=-0.22,
    collision=0.09,
    paint=_child_bell_paint,
    wear=0.04,
    share=0.45,
)


def _hearth_eval(p):
    """Sheltered cooking hearth: ring of angular soot-darkened field stones, charred logs, bronze kettle, and bench."""
    # Ring of 9 irregular angular dark field/river stones around (0, 0, 0)
    d_rock = np.full(len(p), 10.0, F)
    for k in range(9):
        ang = k * (2.0 * pi / 9.0) + 0.14 * sin(k * 3.7)
        r = 0.58 + 0.06 * cos(k * 2.9)
        cx, cz = cos(ang) * r, sin(ang) * r
        rot = euler(y=ang + 0.6 * k, x=0.18 * sin(k * 2.1), z=0.15 * cos(k * 1.7)).astype(F)
        q = (p - np.array([cx, 0.05, cz], F)) @ rot
        # Organic flat-topped irregular cobble with faceted rock faces
        st = ellipsoid(q, [0, 0, 0], [0.19 + 0.04 * (k % 2), 0.125 + 0.025 * (k % 3), 0.155])
        st = mx(st, q[:, 1] - (0.095 + 0.02 * (k % 2))) + 0.022 * facets(q, scale=0.22, depth=0.65, seed=2281 + k)
        d_rock = mn(d_rock, st)

    # Crossed charred logs in the center of the hearth
    log1 = capsule(p, [-0.34, 0.05, -0.18], [0.28, 0.11, 0.22], 0.055, 0.045)
    log2 = capsule(p, [0.26, 0.06, -0.26], [-0.24, 0.13, 0.24], 0.052, 0.040)
    log3 = capsule(p, [-0.10, 0.04, 0.30], [0.14, 0.09, -0.28], 0.045, 0.038)
    d_char = union(log1, log2, log3)

    # Solid-walled tipped verdigris bronze cooking kettle resting against the hearth stones
    kq = (p - np.array([0.28, 0.18, 0.22], F)) @ euler(x=1.08, z=-0.52).astype(F)
    kr = hypot(kq[:, 0], kq[:, 2])
    ky = kq[:, 1]
    pot_r = profile(ky, [(-0.15, 0.145), (-0.06, 0.20), (0.08, 0.18), (0.14, 0.15), (0.17, 0.17)])
    pot = mx(abs(kr - pot_r) - 0.025, mx(-0.15 - ky, ky - 0.17))
    pot_base = mx(kr - 0.15, abs(ky + 0.145) - 0.025)
    handle = torus(kq, [0, 0.17, 0], [0, 0, 1], 0.178, 0.015)
    handle = mx(handle, -ky + 0.14)
    d_bronze = union(pot, pot_base, handle)

    # Dressed limestone sitting bench slab resting on two support blocks beside the hearth (z = -1.15)
    leg_l = box(p, [-0.54, 0.05, -1.15], [0.18, 0.22, 0.24], 0.018)
    leg_r = box(p, [0.54, 0.05, -1.15], [0.18, 0.22, 0.24], 0.018)
    seat = box(p, [0.0, 0.34, -1.15], [0.76, 0.10, 0.27], 0.018)
    # Clean corner chip on the bench slab
    s_cut = split(p, [0.64, 0.36, -0.96], [0.64, 0.45, 0.62], scale=0.28, depth=0.05, seed=2311)
    seat_new = mx(seat, s_cut)
    fresh = smoothstep(0.035, 0.0, abs(seat_new - s_cut)) * (s_cut > seat - 0.02) * 0.92
    d_stone = union(leg_l, leg_r, seat_new)

    return union(d_rock, d_char, d_bronze, d_stone), d_rock, d_char, d_bronze, fresh


def _hearth_paint(p, n, ao, cavity):
    res = plant(p, n, ao, cavity)
    _, d_rock, d_char, d_bronze, fresh = _hearth_eval(p)
    mat = np.full(len(p), STONE, np.uint8)
    mat = np.where(d_rock < 0.018, ROCK, mat)
    mat = np.where(d_char < 0.016, ROOT, mat)
    mat = np.where(fresh > 0.5, BONE, mat)
    mat = np.where(d_bronze < 0.018, BRONZE, mat)
    moss = res["moss"] * np.where((d_bronze < 0.025) | (d_char < 0.025) | (d_rock < 0.025), 0.0, 0.55)
    return dict(material=mat, moss=moss)


add(
    "stories",
    "cooking_hearth",
    lambda p: _hearth_eval(p)[0],
    (1.15, 1.65),
    0.65,
    "Ring of dark hearth stones, charred logs, tipped bronze kettle, and stone bench.",
    voxel=0.020,
    bottom=-0.30,
    collision=0.12,
    paint=_hearth_paint,
    wear=0.12,
    share=0.45,
)


def _ladder_eval(p):
    """Broken wooden ladder leaning toward +X against a stone wall, with snapped rungs and coiled climbing rope."""
    # Ladder leans toward +X at 18 degrees from vertical: bottom foot at (-0.42, 0, 0), top rests at (+0.85, 3.85, 0)
    lean = euler(z=-0.315).astype(F)
    q = (p - np.array([-0.42, 0.0, 0.0], F)) @ lean
    qx, qy, qz = q.T

    # Two weathered timber rails (0.58 m apart along Z, 4.05 m long); right rail snapped shorter at top!
    rail_l = box(q, [0.0, 2.02, -0.29], [0.042, 2.04, 0.036], 0.008)
    rail_r = box(q, [0.0, 1.78, 0.29], [0.042, 1.80, 0.036], 0.008)
    # Jagged diagonal splinter break on top of right rail
    r_brk = split(q, [0.0, 3.45, 0.29], [0.35, 0.85, 0.38], scale=0.18, depth=0.05, seed=2411)
    rail_r = mx(rail_r, r_brk)
    d_wood = mn(rail_l, rail_r)

    d_rope = np.full(len(p), 10.0, F)
    # 9 wooden rungs spaced every 0.39 m; rungs 4 & 5 are snapped cleanly in the middle!
    for k in range(9):
        ry = 0.36 + k * 0.39
        if k == 4:
            # Snapped rung stubs
            r1 = capsule(q, [0.0, ry, -0.31], [0.01, ry - 0.03, -0.09], 0.023, 0.017)
            r2 = capsule(q, [0.0, ry, 0.31], [-0.01, ry + 0.02, 0.11], 0.023, 0.017)
            d_wood = mn(d_wood, mn(r1, r2))
        elif k == 5:
            # One stub left dangling slightly downward
            r1 = capsule(q, [0.0, ry, -0.31], [0.02, ry - 0.08, -0.06], 0.022, 0.016)
            d_wood = mn(d_wood, r1)
        elif k == 8:
            # Top rung only partially intact on the unbroken rail
            r1 = capsule(q, [0.0, ry, -0.31], [0.0, ry - 0.02, 0.04], 0.022, 0.015)
            d_wood = mn(d_wood, r1)
        else:
            rung = capsule(q, [0.0, ry, -0.31], [0.0, ry, 0.31], 0.023)
            d_wood = mn(d_wood, rung)
        # Rope bindings at both rail joints
        if k < 8:
            d_rope = mn(d_rope, torus(q, [0.0, ry, -0.29], [1, 0, 0.2], 0.042, 0.016))
            d_rope = mn(d_rope, torus(q, [0.0, ry, 0.29], [1, 0, -0.2], 0.042, 0.016))

    # Heavy coil of climbing rope resting on the ground at the ladder's foot (-0.68, 0.05, 0.52)
    for ring_i, (r_rad, ry) in enumerate([(0.24, 0.038), (0.21, 0.088), (0.18, 0.132)]):
        coil = torus(p, [-0.68 + 0.015 * ring_i, ry, 0.52 - 0.01 * ring_i], [0.05 * ring_i, 1.0, 0.04], r_rad, 0.028)
        d_rope = mn(d_rope, coil)
    # Loose tail of rope trailing from the coil toward the wall
    tail = polyline(p, [[-0.50, 0.04, 0.42], [-0.15, 0.035, 0.32], [0.22, 0.03, 0.48], [0.46, 0.03, 0.34]], [0.026, 0.025, 0.024, 0.020])
    d_rope = mn(d_rope, tail)

    # Dropped cast bronze climbing peg / piton lying beside the rope coil
    piton = mn(
        capsule(p, [-0.28, 0.026, 0.68], [-0.04, 0.026, 0.74], 0.016, 0.011),
        torus(p, [-0.31, 0.026, 0.67], [0, 1, 0], 0.035, 0.012),
    )

    return union(d_wood, d_rope, piton), d_wood, d_rope, piton


def _ladder_paint(p, n, ao, cavity):
    _, d_wood, d_rope, piton = _ladder_eval(p)
    mat = np.full(len(p), WOOD, np.uint8)
    mat = np.where(d_rope < 0.018, ROOT, mat)
    mat = np.where(piton < 0.015, BRONZE, mat)
    moss = clip(0.18 - p[:, 1], 0.0, 0.25)
    return dict(material=mat, moss=moss)


add(
    "stories",
    "broken_ladder",
    lambda p: _ladder_eval(p)[0],
    (1.15, 1.05),
    4.05,
    "Broken wooden ladder leaning toward +X against a stone wall, with coiled rope.",
    voxel=0.018,
    bottom=-0.25,
    collision=0.065,
    paint=_ladder_paint,
    wear=0.03,
    share=0.45,
)


def _cairns_eval(p):
    """Quiet row of three small hand-stacked stone cairns along a path edge."""
    d_limestone = np.full(len(p), 10.0, F)
    d_dark = np.full(len(p), 10.0, F)

    # Three cairns arranged in a gentle natural arc (~2.4 m span along X) made of flat balanced river/limestone slabs
    stacks = [
        (-0.98, 0.14, [0.24, 0.19, 0.15, 0.105, 0.068]),
        (0.02, -0.06, [0.29, 0.24, 0.20, 0.16, 0.125, 0.09, 0.058]),
        (0.95, 0.18, [0.25, 0.20, 0.16, 0.115, 0.078, 0.05]),
    ]
    for s_i, (sx, sz, radii) in enumerate(stacks):
        cy = 0.0
        for k, rad in enumerate(radii):
            th = 0.042 + 0.022 * (rad / 0.29)
            ox = sx + 0.022 * sin(s_i * 5.1 + k * 2.7)
            oz = sz + 0.022 * cos(s_i * 3.9 + k * 3.1)
            rot = euler(y=k * 1.15 + s_i, x=0.05 * sin(k * 2.3), z=0.05 * cos(k * 1.9)).astype(F)
            q = (p - np.array([ox, cy + th * 0.72, oz], F)) @ rot
            # Flat elliptical river-slab stone slightly pinched top & bottom so it balances naturally
            stone = ellipsoid(q, [0, 0, 0], [rad, th * 1.15, rad * (0.78 + 0.18 * ((k + s_i) % 2))])
            stone = mx(stone, abs(q[:, 1]) - th * 0.88) + 0.014 * fnoise(q, 0.24, 2501 + s_i * 19 + k)
            if (k + s_i) % 3 == 0:
                d_dark = mn(d_dark, stone)
            else:
                d_limestone = mn(d_limestone, stone)
            cy += th * 1.56

    # Three loose flat stones laid on the ground around the cairns
    for lx, lz, lr in [(-0.48, 0.28, 0.11), (0.48, -0.22, 0.13), (0.18, 0.34, 0.09)]:
        st = ellipsoid(p, [lx, 0.03, lz], [lr, 0.045, lr * 0.85])
        d_dark = mn(d_dark, st)

    return mn(d_limestone, d_dark), d_dark


def _cairns_paint(p, n, ao, cavity):
    res = plant(p, n, ao, cavity)
    _, d_dark = _cairns_eval(p)
    mat = np.where(d_dark < 0.016, ROCK, STONE).astype(np.uint8)
    moss = res["moss"] * smoothstep(0.55, 0.05, p[:, 1]) * 0.65
    return dict(material=mat, moss=moss)


add(
    "stories",
    "wayfarer_cairns",
    lambda p: _cairns_eval(p)[0],
    (1.45, 0.68),
    1.12,
    "Row of three hand-stacked stone cairns along X.",
    voxel=0.016,
    bottom=-0.18,
    collision=0.10,
    paint=_cairns_paint,
    wear=0.08,
    share=0.45,
)

from stone import *
from stone import _h, _n, _ss, jit


def _flute_profile(angle, n_flutes, depth):
    """Crisp Doric/Ionic concave flutes separated by flat fillets (sharp vertical arrises)."""
    sector = pi / n_flutes
    u = abs((angle + sector) % (2.0 * sector) - sector) / sector  # 0 at flute center, 1 at fillet center
    fillet = 0.78
    # Semicircular concave groove inside [0, fillet], flat 0 on fillet [fillet, 1]
    t = clip(u / fillet, 0.0, 1.0)
    groove = depth * np.sqrt(mx(0.0, 1.0 - t * t))
    arris_mask = smoothstep(0.58, 0.82, u)
    return groove, arris_mask


def _drum_coords(p, variant, drum_h):
    """Per-drum lateral seismic slip and slight rotational misalignment."""
    x, y, z = p.T
    # Keep base drum (k <= 0) and top drum (k >= 6) aligned with plinth/capital
    k = np.floor((y - 1.85) / drum_h).astype(np.int32)
    slip_active = (k >= 1) & (k <= 5)
    # Deterministic per-drum offsets (up to 7 cm slip, 2.2 deg twist)
    seed = 73 + variant * 41
    h1 = np.sin(k * 12.9898 + seed * 78.233) * 43758.5453
    h1 = h1 - np.floor(h1)
    h2 = np.sin(k * 93.989 + seed * 19.19) * 24634.6345
    h2 = h2 - np.floor(h2)
    h3 = np.sin(k * 41.231 + seed * 53.71) * 19283.123
    h3 = h3 - np.floor(h3)
    # Only about half the drums have noticeable slip
    mag = np.where(slip_active & (h1 < 0.58), 0.045 + 0.045 * h2, 0.0).astype(F)
    ang = (h3 * 2.0 * pi).astype(F)
    dx = mag * cos(ang)
    dz = mag * sin(ang)
    # Smoothly transition slip right inside the tight horizontal bed joint (3 cm band)
    fy = (y - 1.85) / drum_h - k
    ey = mn(fy, 1.0 - fy) * drum_h
    twist = np.where(slip_active & (h2 < 0.65), (h3 - 0.5) * 0.055, 0.0).astype(F)
    return x - dx, z - dz, ey, k, twist


def _column_eval(p, h, variant):
    x, y, z = p.T
    drum_h = 3.22 + variant * 0.24
    sx, sz, ey, drum_k, twist = _drum_coords(p, variant, drum_h)
    a = np.arctan2(sz, sx) + twist
    r = hypot(sx, sz)
    a_raw = np.arctan2(z, x)
    r_raw = hypot(x, z)
    n_flutes = 16 if variant == 0 else 14

    # Crisp architectural shaft taper
    radius = profile(
        y,
        [
            (0.0, 1.66),
            (0.82, 1.66),
            (0.88, 1.48),
            (1.18, 1.54),
            (1.36, 1.32),
            (1.62, 1.38),
            (1.78, 1.27),
            (2.15, 1.25),
            (13.0, 1.15),
            (23.85, 1.04),
            (24.08, 1.18),
            (24.30, 1.07),
            (24.55, 1.13),
            (26.75, 1.82),
            (27.08, 1.68),
            (27.22, 1.94),
            (28.0, 1.94),
        ],
    )

    flute_fade = smoothstep(1.78, 2.08, y) * smoothstep(23.95, 23.62, y)
    groove, arris_mask = _flute_profile(a, n_flutes, 0.115)
    flutes = groove * flute_fade

    # Tight horizontal drum bed joints with slight bevelled rim
    in_shaft = (y > 1.95) & (y < 23.75)
    bed_groove = np.where(in_shaft, 0.072 * (1.0 - smoothstep(0.014, 0.038, ey)), 0.0).astype(F)
    bed_chamfer = np.where(in_shaft, 0.018 * (1.0 - smoothstep(0.025, 0.075, ey)), 0.0).astype(F)

    # Localized spalled fluting: calm, intact stretches of crisp flutes punctuated by sharp angular spall scars
    rim_prox = np.where(in_shaft, 1.0 - smoothstep(0.02, 0.28, ey), 0.0).astype(F)
    scar_cluster = smoothstep(0.08, 0.48, fnoise(p, 2.3, 131 + variant * 17))
    spall_zone = mx(arris_mask * flute_fade * scar_cluster, rim_prox * 0.95)
    spall = edge_spall(p, spall_zone, scale=0.68, depth=0.175, chance=0.34, seed=101 + variant * 37)
    fresh = smoothstep(0.075, 0.115, spall) * 0.90

    shaft = r - radius + flutes + bed_groove + bed_chamfer + spall

    # Two clean diagonal drum-edge cleavage scars on the shaft exposing fresh broken stone
    for sc_i, (sy, ang, s_rad) in enumerate(
        [(5.3, -2.2, 0.58), (14.7, 0.95, 0.62)] if variant == 0 else [(8.6, -1.8, 0.60), (18.2, 2.35, 0.56)]
    ):
        if sy < h - 1.5:
            cx, cz = cos(ang) * 1.15, sin(ang) * 1.15
            local_box = hypot(x - cx, z - cz) < s_rad + 0.35
            in_band = local_box & (abs(y - sy) < 0.72)
            if in_band.any():
                # Plane cuts obliquely across 2-3 flutes right at a drum corner
                cut = split(
                    p,
                    [cx * 0.86, sy, cz * 0.86],
                    [cos(ang) * 0.82, -0.45 if sc_i == 0 else 0.42, sin(ang) * 0.82],
                    scale=0.48,
                    depth=0.085,
                    seed=157 + variant * 29 + sc_i * 13,
                )
                # Blend cleanly into the shaft outside the scar pocket
                pocket = mx(cut, hypot(p[:, 0] - cx, p[:, 2] - cz) - s_rad)
                pocket = mx(pocket, abs(y - sy) - 0.55)
                scar_cut = mn(cut, -(hypot(p[:, 0] - cx, p[:, 2] - cz) - s_rad))
                # Only clip where inside the scar cylinder
                inside_scar = (hypot(x - cx, z - cz) < s_rad) & (abs(y - sy) < 0.52)
                new_shaft = np.where(inside_scar, mx(shaft, cut), shaft)
                hit_scar = inside_scar & (cut > shaft - 0.025) & (abs(new_shaft) < 0.14)
                fresh = np.where(hit_scar, mx(fresh, 0.95), fresh)
                shaft = new_shaft

    d = mx(shaft, mx(-1.5 - y, y - 28.0))

    # Stepped square plinth base (y = -1.5..0.85) with crisp chamfered arrises and one chipped corner
    plinth = box(p, [0, -0.32, 0], [1.86, 1.18, 1.86], 0.035)
    plinth_step = box(p, [0, 0.96, 0], [1.62, 0.16, 1.62], 0.03)
    base_torus = hypot(r_raw - 1.44, y - 1.24) - 0.14
    neck_ring_lo = mx(abs(r_raw - 1.29) - 0.06, abs(y - 1.72) - 0.075)
    neck_ring_hi = mx(abs(r_raw - 1.14) - 0.08, abs(y - 24.16) - 0.085)
    neck_fillet = mx(abs(r_raw - 1.10) - 0.055, abs(y - 24.42) - 0.05)

    # Cleave one visible corner of the plinth cleanly off with a faceted fracture plane
    corner_cut = split(
        p,
        [-1.38 if variant == 0 else 1.38, 0.58, 1.38],
        [-0.64 if variant == 0 else 0.64, 0.42, 0.64],
        scale=0.52,
        depth=0.08,
        seed=211 + variant * 19,
    )
    plinth_new = mx(plinth, corner_cut)
    plinth_fresh = smoothstep(0.07, 0.0, abs(plinth_new - corner_cut)) * (corner_cut > plinth - 0.04) * (abs(plinth_new) < 0.16)
    plinth = plinth_new
    fresh = mx(fresh, plinth_fresh * 0.95)

    d = mn(d, plinth)
    d = mn(d, plinth_step)
    d = mn(d, base_torus)
    d = mn(d, neck_ring_lo)
    d = mn(d, neck_ring_hi)

    if h == 28:
        d = mn(d, neck_fillet)
        # Crisp bell-echinus capital (y = 24.5..27.18) with octagonal bevels, 8 sharp brackets, 4 bold lunar discs
        ech_r = profile(y, [(24.45, 1.09), (25.1, 1.22), (26.2, 1.58), (26.85, 1.80), (27.18, 1.84)])
        ech_oct = mx(mx(abs(x), abs(z)), (abs(x) + abs(z)) * 0.7071)
        echinus = mx(mn(r_raw - ech_r, ech_oct - ech_r * 0.94), mx(24.5 - y, y - 27.18))

        # Eight crisp chamfered vertical ribs/brackets hugging the echinus (at 45 deg intervals)
        leaf_u = joint(a_raw - pi / 8.0, pi / 4.0) * 1.52
        ribs = mx(r_raw - (ech_r + 0.14), mx(leaf_u - 0.15, mx(24.8 - y, y - 27.08)))
        echinus = mn(echinus, ribs)

        # Recessed circular sockets + bold carved lunar disc medallions on the 4 cardinal faces
        med_u = joint(a_raw, pi / 2.0) * 1.66
        med_face_r = ech_r * 0.95
        med_socket = mx(hypot(med_u, y - 26.12) - 0.58, r_raw - (med_face_r + 0.25))
        echinus = mx(echinus, -mx(med_socket, -(r_raw - (med_face_r - 0.14))))
        med = disc(med_u, y - 26.12, r_raw - (med_face_r - 0.02), 0.54)
        echinus = mn(echinus, mx(med, mx(25.3 - y, y - 27.0)))

        # Crisp stepped square abacus (y = 27.16..28.0) with fascia step & one cleaved corner
        abacus = box(p, [0, 27.58, 0], [1.94, 0.42, 1.94], 0.03)
        ab_trim = box(p, [0, 27.86, 0], [1.99, 0.14, 1.99], 0.025)
        abacus = mn(abacus, ab_trim)
        ab_edge = smoothstep(1.66, 1.94, mx(abs(x), abs(z))) * smoothstep(27.08, 27.28, y)
        ab_spall = edge_spall(p, ab_edge, scale=0.55, depth=0.14, chance=0.32, seed=307 + variant * 23)
        abacus = abacus + ab_spall
        # Bold cleaved corner off the abacus exposing fresh broken limestone (central 2.7m lintel seat intact)
        ab_cut = split(
            p,
            [-1.42 if variant == 0 else 1.42, 27.58, 1.42],
            [-0.68 if variant == 0 else 0.68, 0.30, 0.67],
            scale=0.50,
            depth=0.09,
            seed=331 + variant * 17,
        )
        ab_new = mx(abacus, ab_cut)
        ab_fresh = smoothstep(0.07, 0.0, abs(ab_new - ab_cut)) * (ab_cut > abacus - 0.04) * (abs(ab_new) < 0.16)
        abacus = ab_new
        fresh = mx(fresh, mx(ab_fresh * 0.95, smoothstep(0.07, 0.11, ab_spall) * 0.85))

        d = mn(d, mn(echinus, abacus))
    else:
        # Broken shaft: stepped drum bed + bold diagonal faceted cleavage + exposed square dowel mortise!
        bed_y = 1.85 + np.round((h - 1.85) / drum_h) * drum_h
        plane_a = split(
            p,
            [0.0, bed_y + 0.35, 0.0],
            [0.64 if variant == 0 else -0.60, 0.68, -0.35 if variant == 0 else 0.38],
            scale=0.68,
            depth=0.22,
            seed=419 + variant * 31,
            tilt=0.55,
        )
        # Stepped horizontal bed shelf on the lower side of the diagonal break
        bed_shelf = y - (bed_y - 0.02) + 0.025 * facets(p, scale=0.6, depth=0.05, seed=423 + variant * 31)
        break_cut = mn(plane_a, mx(bed_shelf, x * (1.0 if variant == 0 else -1.0) - 0.25))
        d = mx(d, break_cut)
        # Square central dowel socket carved into the exposed drum bed
        dowel = box(p, [0, bed_y - 0.02, 0], [0.22, 0.24, 0.22], 0.015)
        d = mx(d, -dowel)
        is_break = smoothstep(0.11, 0.0, abs(d - break_cut)) * smoothstep(bed_y - 2.4, bed_y - 1.0, y)
        is_dowel = smoothstep(0.08, 0.0, abs(d + dowel)) * (y > bed_y - 0.35)
        fresh = mx(fresh, mx(is_break * 0.96, is_dowel * 0.85))

    return d, fresh


def column(p, h, variant):
    return _column_eval(p, h, variant)[0]


def column_paint(h, variant):
    return fresh_paint(lambda p, n: _column_eval(p, h, variant)[1])


for i, (name, h) in enumerate(zip(["a", "b", "broken_a", "broken_b"], [28, 28, 17, 9])):
    add(
        "pillars",
        "pillar_" + name,
        lambda p, h=h, i=i: column(p, h, i % 2),
        (2.05, 2.05),
        h + 2.2 if h < 28 else h,
        "Seat base at grade. Capital meets lintel at +28." if h == 28 else "Fractured shaft, seat at grade.",
        voxel=0.064,
        collision=0.26,
        paint=column_paint(h, i % 2),
        wear=0.65,
        share=0.40,
    )


def _fallen_eval(p, count):
    x, y, z = p.T
    # Match pillar_a's crisp 16-flute cross section, laying horizontally along +X
    drum_len = 9.0
    drum_idx = np.floor((x + 4.5 * count) / drum_len).astype(np.int32)
    # Slight radial slip between fallen drums (middle drum shifted 5 cm in Z)
    z_slip = np.where((count == 3) & (drum_idx == 1), 0.055, 0.0).astype(F)
    yc = y - 1.0
    zc = z - z_slip
    r = hypot(yc, zc)
    a = np.arctan2(zc, yc) + np.where((count == 3) & (drum_idx == 1), 0.04, 0.0).astype(F)

    groove, arris_mask = _flute_profile(a, 16, 0.115)
    u = joint(x + 4.5 * count, drum_len)
    # Tight crisp drum joint groove (instead of wide 0.23m slot)
    in_body = abs(x) < (4.5 * count - 0.18)
    bed_groove = np.where(in_body, 0.065 * (1.0 - smoothstep(0.015, 0.045, u)), 0.0).astype(F)
    bed_chamfer = np.where(in_body, 0.022 * (1.0 - smoothstep(0.03, 0.10, u)), 0.0).astype(F)

    spall_zone = mx(arris_mask, np.where(in_body, 1.0 - smoothstep(0.02, 0.25, u), 0.0).astype(F))
    spall = edge_spall(p, spall_zone, scale=0.62, depth=0.14, chance=0.30, seed=503 + count * 17)
    fresh = smoothstep(0.075, 0.11, spall) * 0.85

    # Keep the flat worn walking path at +2.08 (critical for colonnade ramp!)
    shaft = r - 1.24 + groove + bed_groove + bed_chamfer + spall
    top_flat = y - 2.08
    drum = mx(top_flat, shaft)

    # Cleaved faceted drum ends + carved square central dowel mortise on exposed end faces
    end_pos = split(p, [4.5 * count - 0.05, 1.0, 0.0], [0.94, 0.24, 0.24], scale=0.68, depth=0.18, seed=521 + count)
    end_neg = split(p, [-4.5 * count + 0.05, 1.0, 0.0], [-0.95, 0.22, -0.22], scale=0.68, depth=0.18, seed=547 + count)
    ends = mx(end_pos, end_neg)
    d = mx(drum, ends)

    # Exposed square dowel socket on the -X end (matching the broken column top!)
    dowel_neg = box(p, [-4.5 * count + 0.08, 1.0, 0.0], [0.24, 0.22, 0.22], 0.015)
    dowel_pos = box(p, [4.5 * count - 0.08, 1.0, 0.0], [0.24, 0.22, 0.22], 0.015)
    d = mx(d, -mn(dowel_neg, dowel_pos))

    is_end = smoothstep(0.09, 0.0, abs(d - ends)) * (abs(x) > 4.5 * count - 0.65)
    fresh = mx(fresh, is_end * 0.92)
    return d, fresh


for name, count in [("pillar_fallen", 3), ("pillar_drum", 1)]:
    add(
        "pillars",
        name,
        lambda p, c=count: _fallen_eval(p, c)[0],
        (4.5 * count + 0.1, 1.5),
        2.2,
        "Long axis +X. Flat worn path at +2.08. Tilt around Z.",
        voxel=0.072 if count == 3 else 0.060,
        collision=0.25,
        paint=fresh_paint(lambda p, n, c=count: _fallen_eval(p, c)[1]),
        wear=0.60,
        share=0.45,
    )


def _lintel_eval(p, i):
    x, y, z = p.T
    az = abs(z)
    # Crisp architectural architrave-frieze-cornice profile with sharp horizontal steps
    width = profile(
        y,
        [
            (0.0, 1.48),
            (0.36, 1.48),
            (0.42, 1.38),
            (0.50, 1.38),
            (0.55, 1.16),
            (2.26, 1.16),
            (2.33, 1.34),
            (2.48, 1.50),
            (2.60, 1.38),
            (2.68, 1.54),
            (3.00, 1.54),
        ],
    )
    d = mx(abs(x) - 7.5, mx(az - width, mx(-y, y - 3.0)))

    # Tight vertical architrave block joints at x = ±2.55 (3 massive fitted stone blocks)
    v_joint = mn(abs(x - 2.55), abs(x + 2.55))
    d = d + 0.052 * (1.0 - smoothstep(0.014, 0.038, v_joint)) * smoothstep(0.05, 0.15, y)

    # Crisp recessed coffer panels and carved lunar disc medallions along the frieze (y = 0.7..2.05)
    pitch = 3.0 if i != 1 else 3.75
    gx = joint(x, pitch)
    # Rectangular coffer frame
    coffer = mx(gx - 0.96, abs(y - 1.38) - 0.56)
    d = mx(d, mn(-coffer, az - 0.96))
    # Crisp carved lunar disc inside each coffer
    med = disc(gx, y - 1.38, az - 1.10, 0.54)
    d = mn(d, mx(med, abs(x) - 7.35))
    # Crisp horizontal recessed eye-channel connecting coffers
    d = mx(d, mn(az - 0.98, 0.055 - abs(y - 1.38)))

    # Crisp square dentil blocks under the cornice overhang (y = 2.08..2.34)
    dentil = mx(joint(x, 0.56) - 0.16, mx(abs(y - 2.20) - 0.13, az - 1.38))
    d = mn(d, mx(dentil, abs(x) - 7.45))

    # Chipped arrises along cornice top lip and bottom beam corners (keep dentils clean)
    cornice_edge = smoothstep(1.32, 1.54, az) * (smoothstep(2.58, 2.95, y) + smoothstep(0.36, 0.05, y))
    spall = edge_spall(p, clip(cornice_edge, 0.0, 1.0), scale=0.64, depth=0.14, chance=0.30, seed=613 + i * 29)
    d = d + spall
    fresh = smoothstep(0.095, 0.128, spall) * 0.85

    # Vertical structural crack near midspan (without splitting the mesh)
    crack_x = abs(x - (0.45 if i == 0 else -0.85) + 0.12 * fnoise(p, 0.9, 641 + i))
    d = d + 0.055 * (1.0 - smoothstep(0.008, 0.032, crack_x)) * smoothstep(2.6, 0.4, y)

    d = mx(d, abs(x) - 7.52)

    if i == 2:
        # Dramatic stepped cleavage break on lintel_broken (retaining -X end, broken around x = 0.6..1.1)
        brk1 = split(p, [0.55, 1.5, 0.0], [0.84, 0.48, 0.24], scale=0.78, depth=0.24, seed=677, tilt=0.55)
        brk2 = split(p, [1.05, 0.4, 0.0], [0.96, -0.22, -0.18], scale=0.72, depth=0.20, seed=691, tilt=0.5)
        brk = mn(brk1, mx(brk2, y - 1.45))
        d = mx(d, brk)
        is_brk = smoothstep(0.10, 0.0, abs(d - brk)) * (x > -0.8)
        fresh = mx(fresh, is_brk * 0.95)
    return d, fresh


for i, name in enumerate(["a", "b", "broken"]):
    add(
        "pillars",
        "lintel_" + name,
        lambda p, i=i: _lintel_eval(p, i)[0],
        (7.55, 1.62),
        3.05,
        "Seat at +28 along X between column centres. Broken retains -X end.",
        voxel=0.058,
        bottom=0.0,
        collision=0.24,
        paint=fresh_paint(lambda p, n, i=i: _lintel_eval(p, i)[1]),
        wear=0.55,
        share=0.40,
    )


@jit
def _flagstones_kernel(x, y, z, seed, d_out, fresh_out):
    """Fitted dressed paving flagstones with tight joints, settled tilt, chipped arrises, and stepped outer edges."""
    for i in range(len(x)):
        # Exact 4 rows across [-3.0, +3.0] so no thin sliver ever forms at tile edges
        row_h = 1.50
        r = int(np.floor((z[i] + 3.0) / row_h))
        fz = (z[i] + 3.0) / row_h - r
        ez = min(fz, 1.0 - fz) * row_h

        # Slight per-row length variation and staggered bond
        col_w = 1.85 + 0.50 * _h(r, 3, 1, seed)
        off = _h(r, 7, 2, seed) * 3.0 + (r & 1) * 0.5
        c = int(np.floor(x[i] / col_w + off))
        fx = (x[i] / col_w + off) - c
        ex = min(fx, 1.0 - fx) * col_w

        # Drop outer edge stones cleanly along real stone boundaries instead of a wavy sine line
        ax = abs(x[i])
        az = abs(z[i])
        drop_h = _h(r, c, 11, seed)
        outer_x = 3.96 - (0.78 if drop_h < 0.28 else 0.0) - (0.35 if drop_h > 0.78 else 0.0)
        outer_z = 2.98
        edge_bound = max(ax - outer_x, az - outer_z)

        # Per-flagstone settle height & slight planar tilt
        settle = (_h(r, c, 5, seed) - 0.5) * 0.065
        tilt_x = (_h(r, c, 6, seed) - 0.5) * 0.045
        tilt_z = (_h(r, c, 8, seed) - 0.5) * 0.045
        top_y = 0.095 + settle + (fx - 0.5) * tilt_x + (fz - 0.5) * tilt_z

        # Crisp tight joint between flagstones (3.5 cm) with slight bevelled arris
        e = min(ex, ez)
        joint_cut = 0.042 - e
        bevel = (1.0 - _ss(0.035, 0.11, e)) * 0.022

        # Occasional diagonal stress crack through a single flagstone
        crk = 0.0
        if _h(r, c, 19, seed) < 0.25:
            diag = abs((fx - 0.5) * 0.85 + (fz - 0.5) * (0.7 if _h(r, c, 20, seed) > 0.5 else -0.7))
            crk = 0.035 * (1.0 - _ss(0.008, 0.028, diag))

        # Edge chipping along flagstone arrises
        chip = 0.0
        is_fresh = 0.0
        if e < 0.16:
            ch = _h(int(np.floor(x[i] * 4.0)), r, int(np.floor(z[i] * 4.0)), seed + 23)
            if ch < 0.28:
                chip = (1.0 - ch / 0.28) * (1.0 - _ss(0.03, 0.15, e)) * 0.055
                if chip > 0.036:
                    is_fresh = 0.65

        slab = max(y[i] - (top_y - bevel - crk - chip), -0.46 - y[i])
        d_out[i] = max(max(edge_bound, joint_cut), slab)
        fresh_out[i] = is_fresh


def _road_eval(p, i):
    x, y, z = p.T
    d = np.empty(len(p), F)
    fresh = np.empty(len(p), F)
    _flagstones_kernel(
        np.ascontiguousarray(x, F),
        np.ascontiguousarray(y, F),
        np.ascontiguousarray(z, F),
        701 + i * 43,
        d,
        fresh,
    )
    return d, fresh


for i, s in enumerate("abcd"):
    add(
        "road",
        "paving_" + s,
        lambda p, i=i: _road_eval(p, i)[0],
        (4.3, 3.3),
        0.25,
        "Crown 0.1 above grade. Road runs Z.",
        voxel=0.058,
        bottom=-0.65,
        collision=0.22,
        paint=fresh_paint(lambda p, n, i=i: _road_eval(p, i)[1]),
        wear=0.28,
        share=0.45,
    )


def _step_eval(p):
    x, y, z = p.T
    # Preserve exact 9-riser human stair geometry on x > 5.15 (validated by check.py!)
    stairs = clip(np.ceil((2.0 - z) * 2.25), 1, 9) * (1.6 / 9.0)
    base = box(p, [0, 0.05, 0], [7.0, 1.55, 2.0], 0.025)

    # Massive dressed stone blocks on the giant step body (x < 5.10) with tight vertical joints & slight settle
    body_mask = smoothstep(5.18, 4.95, x)
    v_blocks, b_fresh = ashlar(
        x + 0.45,
        y * 0.5,
        z,
        course=1.65,
        length=2.35,
        joint_w=0.032,
        depth=0.068,
        relief=0.022,
        slip=0.04,
        chip=0.05,
        missing=0.0,
        seed=811,
        return_fresh=True,
    )
    base = base + v_blocks * body_mask * smoothstep(1.56, 1.38, y)

    # Crisp horizontal relief groove and bevelled lunar medallion on front riser (+Z)
    base = mx(base, mn(0.055 - abs(y - 1.24), z - 1.86))
    base = mn(base, mx(disc(x + 0.9, y - 0.72, z - 1.98, 0.46), x - 4.7))

    # Chipped front nosing arris along the top front edge (away from the human stair)
    nosing = body_mask * smoothstep(1.38, 1.58, y) * smoothstep(1.75, 1.98, z)
    nosing_spall = edge_spall(p, nosing, scale=0.65, depth=0.14, chance=0.34, seed=829)
    base = base + nosing_spall

    # One clean cleaved corner on the -X front edge showing fresh broken stone
    c_cut = split(p, [-6.55, 1.35, 1.78], [-0.55, 0.58, 0.60], scale=0.52, depth=0.08, seed=853)
    base_new = mx(base, c_cut)
    c_fresh = smoothstep(0.07, 0.0, abs(base_new - c_cut)) * (c_cut > base - 0.04) * (abs(base_new) < 0.14)
    base = base_new

    d = mx(base, mn(x - 5.15, y - stairs))
    fresh = mx(mx(b_fresh * body_mask * 0.6, smoothstep(0.078, 0.115, nosing_spall) * 0.85), c_fresh * 0.95)
    return d, fresh


add(
    "road",
    "giant_step",
    lambda p: _step_eval(p)[0],
    (7.05, 2.05),
    1.65,
    "Ascend toward -Z on +X edge. Stack every 4 m with 1.6 rise.",
    voxel=0.058,
    collision=0.22,
    paint=fresh_paint(lambda p, n: _step_eval(p)[1]),
    wear=0.25,
    share=0.44,
)


def _causeway_eval(p):
    x, y, z = p.T
    base = box(p, [0, -0.7, 0], [4.0, 0.82, 6.0], 0.03)
    # Side ashlar courses on ±X faces
    side_mask = smoothstep(3.4, 3.85, abs(x)) * smoothstep(0.05, -0.15, y)
    sides = ashlar(z, y, x, course=0.72, length=2.0, joint_w=0.03, depth=0.065, relief=0.025, slip=0.045, chip=0.045, missing=0.02, seed=877)
    # Top flagstones along the causeway deck
    top_mask = smoothstep(-0.08, 0.06, y)
    top_u = joint(x + np.floor((z + 6.0) / 1.5) * 0.9, 1.95)
    top_v = joint(z + 6.0, 1.5)
    deck_joint = 0.048 * (1.0 - smoothstep(0.014, 0.04, mn(top_u, top_v)))
    edge_m = smoothstep(3.6, 3.98, abs(x)) * smoothstep(-0.15, 0.12, y)
    spall = edge_spall(p, edge_m, scale=0.68, depth=0.15, chance=0.32, seed=883)
    d = base + sides * side_mask + deck_joint * top_mask + spall
    fresh = smoothstep(0.085, 0.125, spall) * 0.85
    return d, fresh


add(
    "road",
    "causeway_segment",
    lambda p: _causeway_eval(p)[0],
    (4.05, 6.05),
    0.2,
    "Run along Z at 12 m pitch.",
    voxel=0.072,
    collision=0.25,
    paint=fresh_paint(lambda p, n: _causeway_eval(p)[1]),
    wear=0.42,
    share=0.48,
)


def _rail_eval(p, i):
    x, y, z = p.T
    fresh = np.zeros(len(p), F)
    if i < 2:
        # Dressed stone kerb in 3 fitted 2m blocks with tight vertical joints, slight settle & chamfered top arris
        blk = np.floor((z + 3.0) / 1.98).astype(np.int32)
        h_s = np.sin(blk * 19.3 + (i + 1) * 41.7) * 43758.5453
        h_s = (h_s - np.floor(h_s) - 0.5) * 0.04
        d = box(p, [0, -0.20, 0], [0.44, 0.58, 2.96], 0.025)
        # Bevelled top outer arris
        d = mx(d, (abs(x) - 0.44 + (y - 0.38) + 0.09) * 0.7071)
        # Tight joints between kerb stones (only interior joints at z ≈ ±1.0, never near end faces!)
        vz = mn(abs(z - 1.0), abs(z + 1.0))
        d = d + 0.048 * (1.0 - smoothstep(0.014, 0.036, vz)) + h_s * smoothstep(0.02, 0.08, vz)
        # Chipped kerb edge
        k_edge = smoothstep(0.28, 0.43, abs(x)) * smoothstep(0.18, 0.38, y)
        sp = edge_spall(p, k_edge, scale=0.48, depth=0.11, chance=0.34, seed=911 + i * 29)
        d = d + sp
        fresh = smoothstep(0.062, 0.092, sp) * 0.85
        if i == 1:
            # Dramatic diagonal faceted break shearing off the +Z end of the kerb block
            brk = split(p, [0.0, 0.08, 1.88], [0.58, 0.52, 0.63], scale=0.42, depth=0.20, seed=937, tilt=0.6)
            d_new = mx(d, brk)
            is_b = smoothstep(0.06, 0.0, abs(d_new - brk)) * (brk > d - 0.03) * (z > 1.25)
            d = d_new
            fresh = mx(fresh, is_b * 0.92)
        return d, fresh

    # Balustrade: crisp dressed stone plinth, chamfered square balusters with collars, bevelled handrail
    plinth = box(p, [0, -0.27, 0], [0.38, 0.50, 3.0], 0.02)
    plinth = mx(plinth, (abs(x) - 0.38 + (y - 0.23) + 0.07) * 0.7071)
    # Tight vertical block joints in plinth (interior only at z = ±1.0)
    plinth = plinth + 0.04 * (1.0 - smoothstep(0.012, 0.032, mn(abs(z - 1.0), abs(z + 1.0))))

    # Crisp square-chamfered stone balusters at 0.96 m pitch
    uz = joint(z, 0.96)
    shaft = mx(abs(x) - 0.16, mx(uz - 0.14, (abs(x) + uz - 0.25) * 0.7071))
    collar_lo = mx(abs(x) - 0.21, mx(uz - 0.19, abs(y - 0.25) - 0.06))
    collar_hi = mx(abs(x) - 0.21, mx(uz - 0.19, abs(y - 0.77) - 0.06))
    baluster = mx(mn(mx(shaft, abs(y - 0.51) - 0.32), mn(collar_lo, collar_hi)), abs(z) - 2.95)

    # Bevelled top coping rail
    rail = box(p, [0, 0.92, 0], [0.34, 0.115, 3.0], 0.02)
    rail = mx(rail, (abs(x) - 0.34 + (y - 1.035) + 0.06) * 0.7071)
    rail = rail + 0.036 * (1.0 - smoothstep(0.012, 0.028, mn(abs(z - 1.0), abs(z + 1.0))))

    d = mn(plinth, mn(baluster, rail))
    r_edge = smoothstep(0.22, 0.34, abs(x)) * smoothstep(0.78, 1.03, y)
    sp = edge_spall(p, r_edge, scale=0.45, depth=0.095, chance=0.30, seed=967 + i * 19)
    d = d + sp
    fresh = smoothstep(0.055, 0.082, sp) * 0.85

    if i == 3:
        # Dramatic faceted break snapping off the +Z half of the rail and last balusters
        brk = split(p, [0.0, 0.55, 0.25], [0.18, 0.68, 0.71], scale=0.55, depth=0.16, seed=991)
        d_new = mx(d, brk)
        is_b = smoothstep(0.08, 0.0, abs(d_new - brk)) * (z > -0.6)
        d = d_new
        fresh = mx(fresh, is_b * 0.95)
    return d, fresh


for i in range(4):
    add(
        "road",
        ["kerb_a", "kerb_b", "balustrade_a", "balustrade_broken"][i],
        lambda p, i=i: _rail_eval(p, i)[0],
        (0.6, 3.2),
        1.12,
        "Run along Z at road edge, 6 m pitch.",
        voxel=0.048,
        bottom=-0.93,
        collision=0.22,
        paint=fresh_paint(lambda p, n, i=i: _rail_eval(p, i)[1]),
        wear=0.30,
        share=0.45,
    )


def _wall_eval(p, i):
    x, y, z = p.T
    u = joint(x, 6.55) if i == 4 else abs(x)
    outer = 10.0 if i == 4 else 6.0
    # Crisp stepped plinth, vertical dressed wall, and double-stepped projecting cornice
    width = profile(
        y,
        [
            (0.0, 1.24),
            (0.66, 1.24),
            (0.76, 1.08),
            (0.84, 1.08),
            (0.92, 0.90),
            (5.96, 0.90),
            (6.08, 1.06),
            (6.24, 1.15),
            (6.48, 1.02),
            (6.58, 1.22),
            (7.00, 1.22),
        ],
    )
    d = mx(abs(z) - width, abs(x) - outer)
    if i == 2:
        d = mn(mx(d, -x - 1.22), mx(abs(x) - width, mx(-z - 1.22, z - 6.0)))
    d = mx(d, mx(y - 7.0, -1.5 - y))

    # Crisp coursed ashlar with tight joints, slipped blocks, chipped arrises, and occasional missing block
    wall_u = (x + 0.87 * z) if i != 2 else (x + z)
    ash, fresh = ashlar(
        wall_u,
        y,
        z,
        course=0.78,
        length=2.12,
        joint_w=0.028,
        depth=0.066,
        relief=0.025,
        slip=0.055,
        chip=0.048,
        missing=0.022,
        seed=1009 + i * 37,
        return_fresh=True,
    )
    # Mask ashlar cleanly off the top cornice deck so flat tops stay crisp
    d = d + ash * smoothstep(6.95, 6.65, y)
    fresh = fresh * 0.72 * smoothstep(6.95, 6.65, y)

    if i in (1, 4):
        opening = mx(arch(u, y, 2.1, 3.23), -y - 0.32)
        # Crisp projecting arch surround + radial wedge voussoir joints around the pointed arch!
        arch_ring = mx(abs(opening) - 0.46, mx(abs(z) - 1.26, -y))
        arch_lip = mx(abs(opening) - 0.19, mx(abs(z) - 1.40, 0.1 - y))
        ang = np.arctan2(mx(0.0, y - 3.23), u + 0.32 * 2.1)
        voussoir = joint(ang, pi / 18.0) * 2.4
        v_groove = 0.048 * (1.0 - smoothstep(0.012, 0.036, voussoir)) * smoothstep(3.0, 3.3, y)
        ring_d = mn(arch_ring, arch_lip) + v_groove
        d = mn(d, ring_d)
        d = mx(abs(x) - outer, mx(d, -opening))

    if i == 0:
        # Crisp blind bell niche with bevelled frame and sharp carved suspended bell relief
        recess = mx(arch(u, y, 1.32, 4.39), 1.43 - y)
        d = mx(d, mn(-recess, abs(z) - 0.34))
        d = mn(d, mx(abs(recess) - 0.16, mx(abs(z) - 1.12, abs(x) - outer)))
        bell = profile(y, [(2.0, 0.78), (2.18, 0.82), (2.42, 0.56), (3.57, 0.43), (3.86, 0.13), (5.72, 0.10)])
        glyph = mx(u - bell, mx(2.0 - y, y - 5.99))
        d = mn(d, mx(mn(glyph, hypot(u, y - 2.0) - 0.27), abs(z) - 0.76))

    # Chipped cornice arrises
    c_edge = smoothstep(0.95, 1.22, abs(z)) * smoothstep(6.48, 6.98, y)
    sp = edge_spall(p, c_edge, scale=0.65, depth=0.14, chance=0.32, seed=1061 + i * 23)
    d = d + sp
    fresh = mx(fresh, smoothstep(0.082, 0.118, sp) * 0.88)

    if i == 3:
        # Course-stepped masonry breach: blocks fell away course-by-course with faceted cleavage planes!
        bx = np.floor((x + 6.0) / 1.45) * 1.45 - 6.0 + 0.725
        # Parabolic breach snapped to 0.78 m masonry courses
        step_h = np.floor((1.15 + 0.155 * bx * bx + 0.45 * fnoise(np.stack([bx, bx * 0, z * 0], 1).astype(F), 2.5, 1103)) / 0.78) * 0.78 + 0.45
        breach = y - step_h + facets(p, scale=0.68, depth=0.20, tilt=0.5, seed=1117)
        d_new = mx(d, breach)
        is_brk = smoothstep(0.09, 0.0, abs(d_new - breach)) * (breach > d - 0.04) * (y > 0.6)
        d = d_new
        fresh = mx(fresh, is_brk * 0.94)

    return d, fresh


ivy = [
    (
        [
            [-4.1, 6.8, 1.13],
            [-4.36, 6.2, 1.23],
            [-4.88, 5.6, 1.0],
            [-4.9, 4.8, 0.99],
            [-4.38, 4.37, 1.05],
            [-4.41, 3.1, 0.86],
        ],
        0.21,
    ),
    ([[-4.9, 4.9, 1.0], [-5.27, 4.72, 1.0], [-5.55, 3.9, 0.9]], 0.16),
    ([[-4.41, 6.33, 1.1], [-4.21, 5.1, 1.05], [-3.75, 4.63, 0.83]], 0.11),
]
for i, s in enumerate(["wall_straight", "wall_arch", "wall_corner", "wall_collapsed", "arcade"]):
    base_paint = fresh_paint(lambda p, n, i=i: _wall_eval(p, i)[1])
    field, paint = rooted(lambda p, i=i: _wall_eval(p, i)[0], ivy if i in (0, 1) else [], base=base_paint)
    add(
        "wall",
        s,
        field,
        (10.05 if i == 4 else 6.05, 6.05 if i == 2 else 1.55),
        7.05,
        "Return legs extend +X and +Z from elbow." if i == 2 else "Run along X, front +Z.",
        voxel=0.088 if i == 4 else 0.072,
        collision=0.26,
        paint=paint,
        wear=0.45,
        share=0.42,
    )


def _buttress_eval(p):
    x, y, z = p.T
    # Two crisp architectural set-off stages with bevelled weatherings + tight ashlar courses
    lower = mx(box(p, [0, 1.1, 0], [1.02, 2.6, 1.65], 0.025), z + (y - 2.6) * 0.65 - 1.35)
    upper = mx(box(p, [0, 4.5, -0.35], [0.88, 2.1, 1.28], 0.025), z + (y - 6.1) * 0.65 - 0.55)
    cap_lo = box(p, [0, 2.72, 0.0], [1.09, 0.14, 1.50], 0.02)
    d = mn(mn(lower, upper), cap_lo)
    d = mx(d, mx(-1.5 - y, y - 6.55))
    ash, fresh = ashlar(x + 0.9 * z, y, z, course=0.74, length=1.6, joint_w=0.026, depth=0.06, relief=0.022, slip=0.04, chip=0.045, missing=0.0, seed=1151, return_fresh=True)
    d = d + ash
    c_cut = split(p, [0.82, 5.85, 0.72], [0.65, 0.45, 0.61], scale=0.48, depth=0.08, seed=1163)
    d_new = mx(d, c_cut)
    c_fr = smoothstep(0.07, 0.0, abs(d_new - c_cut)) * (c_cut > d - 0.03)
    return d_new, mx(fresh * 0.65, c_fr * 0.95)


add(
    "wall",
    "buttress",
    lambda p: _buttress_eval(p)[0],
    (1.12, 1.72),
    6.6,
    "Back -Z against wall.",
    voxel=0.058,
    collision=0.25,
    paint=fresh_paint(lambda p, n: _buttress_eval(p)[1]),
    wear=0.38,
    share=0.45,
)


def _giant_eval(p):
    x, y, z = p.T
    curve = arch(x, y, 7.6, 14.8)
    upper = mx(abs(z) - 2.0, mx(-curve, mx(curve - 2.92, mx(-y - 1.5, y - 26.0))))

    # Coursed ashlar on the vertical piers transitioning to radial wedge voussoirs above the springing (y > 14.5)
    pier_ash, p_fresh = ashlar(
        x + 0.64 * z,
        y,
        z,
        course=1.35,
        length=3.1,
        joint_w=0.038,
        depth=0.088,
        relief=0.035,
        slip=0.075,
        chip=0.065,
        missing=0.018,
        seed=1201,
        return_fresh=True,
    )
    # Monumental radial voussoir wedge joints above y = 14.5
    ang = np.arctan2(mx(0.0, y - 14.8), abs(x) + 0.32 * 7.6)
    v_joint = joint(ang, pi / 14.0) * 9.5
    r_joint = joint(curve, 1.55)
    voussoir_g = 0.085 * (1.0 - smoothstep(0.018, 0.052, mn(v_joint, r_joint)))
    # Per-voussoir subtle proudness
    v_idx = np.floor(ang / (pi / 14.0))
    v_rel = np.sin(v_idx * 17.3 + 4.1) * 43758.5453
    v_rel = ((v_rel - np.floor(v_rel)) - 0.5) * 0.055 * smoothstep(0.02, 0.08, v_joint)
    above_spring = smoothstep(14.0, 15.2, y)
    upper = upper + pier_ash * (1.0 - above_spring) + (voussoir_g + v_rel) * above_spring

    # Crisp projecting chamfered arch moulding ribs on ±Z faces
    rib = mx(abs(curve - 0.42) - 0.27, mx(abs(z) - 2.34, -1.5 - y))
    rib = rib + voussoir_g * above_spring * 0.8 + pier_ash * (1.0 - above_spring) * 0.5
    upper = mn(upper, rib)

    # Stepped voussoir cleavage fracture at the broken apex (near x=3, y=23) exposing fresh stone
    # brk_l > 0 to right of x=1.55, brk_r > 0 to left of x=4.35 -> mn(brk_l, brk_r) > 0 inside the broken gap!
    brk_l = split(p, [1.55, 23.2, 0.0], [0.86, 0.46, 0.21], scale=0.88, depth=0.28, seed=1237, tilt=0.55)
    brk_r = split(p, [4.35, 22.6, 0.0], [-0.84, 0.50, -0.20], scale=0.88, depth=0.28, seed=1249, tilt=0.55)
    gap = mn(brk_l, brk_r)
    upper_broken = mx(upper, mn(gap, y - 19.0))
    is_apex_brk = (
        smoothstep(0.16, 0.0, abs(upper_broken - mn(gap, y - 19.0)))
        * (y > 19.5)
        * (mn(gap, y - 19.0) > upper - 0.05)
    )

    # Fallen crown slab at base: MUST keep underside at x=3.5, z in [-1.55, 1.6] cleanly at y ≈ 1.10 for slide!
    slab = box(p, [4.0, 1.99, 0.0], [4.9, 0.88, 1.82], 0.035, euler(z=-0.012))
    # Dress the fallen slab with matching voussoir joints & top bevels (mask off underside where player slides!)
    slab_top_mask = smoothstep(1.32, 1.65, y)
    slab_j = 0.065 * (1.0 - smoothstep(0.016, 0.045, joint(x - 1.0, 1.55))) * slab_top_mask
    slab_sp = edge_spall(p, slab_top_mask * smoothstep(1.45, 1.82, abs(z)), scale=0.68, depth=0.14, chance=0.35, seed=1277)
    slab = slab + slab_j + slab_sp
    # Cleaved +X and -X ends of the fallen slab (away from x=3.5 slide corridor!)
    s_end_l = split(p, [-0.55, 2.0, 0.0], [-0.88, 0.42, 0.22], scale=0.68, depth=0.22, seed=1283)
    s_end_r = split(p, [8.65, 2.0, 0.0], [0.85, 0.48, -0.21], scale=0.68, depth=0.22, seed=1291)
    slab_cut = mx(slab, mx(s_end_l, s_end_r))
    is_slab_end = (
        smoothstep(0.12, 0.0, abs(slab_cut - mx(s_end_l, s_end_r)))
        * (abs(x - 4.0) > 3.6)
        * (mx(s_end_l, s_end_r) > slab - 0.05)
    )
    bearing = box(p, [-0.06, -0.08, 0.2], [0.92, 1.42, 1.04], 0.08, euler(y=0.27, z=-0.19))
    slab_whole = mn(slab_cut, bearing)

    d = mn(upper_broken, slab_whole)
    fresh = mx(
        mx(p_fresh * (1.0 - above_spring) * 0.6, is_apex_brk * 0.96),
        mx(is_slab_end * 0.94, smoothstep(0.08, 0.12, slab_sp) * 0.8),
    )
    return d, fresh


add(
    "wall",
    "arch_giant",
    lambda p: _giant_eval(p)[0],
    (11.0, 2.55),
    26.1,
    "Pass along Z under fallen slab on +X.",
    voxel=0.115,
    collision=0.26,
    paint=fresh_paint(lambda p, n: _giant_eval(p)[1]),
    wear=0.38,
    share=0.42,
)


def _theatre_eval(p):
    x, y, z = p.T
    radius = hypot(x, z + 21.0)
    run = radius - 15.0
    row = clip(np.ceil(run / 2.4), 1.0, 5.0)
    ang = np.arctan2(x, z + 21.0)
    arc_x = ang * 21.0 + 0.96 * row
    # Per-block slight settle height (2 cm) along seating tiers
    blk_c = np.floor(arc_x / 2.25)
    settle = np.sin(blk_c * 13.7 + row * 29.1) * 43758.5453
    settle = ((settle - np.floor(settle)) - 0.5) * 0.045
    cap = y - (row * 1.2 + settle)
    # Tight radial joints between terrace seat blocks
    seam = joint(arc_x, 2.25)
    j_groove = 0.062 * (1.0 - smoothstep(0.015, 0.045, seam))
    # Chipped front nosing arrises along each tier step
    tier_edge = joint(run, 2.4)
    nosing = smoothstep(0.28, 0.02, tier_edge) * smoothstep(0.28, 0.02, abs(y - row * 1.2))
    sp = edge_spall(p, nosing, scale=0.68, depth=0.16, chance=0.34, seed=1307)
    d = mx(mx(-run, run - 12.0), mx(abs(x) - 0.364 * (z + 21.0), mx(-1.5 - y, cap))) + j_groove + sp
    fresh = smoothstep(0.095, 0.135, sp) * 0.85
    return d, fresh


add(
    "wall",
    "amphitheatre_terrace",
    lambda p: _theatre_eval(p)[0],
    (9.5, 8.0),
    6.1,
    "Arc centre (0,0,-21), rotate copies 40 degrees there. Ascend outward.",
    voxel=0.095,
    collision=0.27,
    paint=fresh_paint(lambda p, n: _theatre_eval(p)[1]),
    wear=0.42,
    share=0.44,
)

"""Run from the repository root with .venv/bin/python tools/terrain/generate.py."""

import gzip
import json
from itertools import pairwise
from pathlib import Path

import numpy as np
from scipy.interpolate import CubicHermiteSpline
from scipy.ndimage import gaussian_filter as blur
from scipy.ndimage import laplace, map_coordinates

OUT = Path("public/assets/terrain")
CIRCUIT = [
    (-70, -120),
    (0, -135),
    (70, -110),
    (72, -20),
    (62, 60),
    (-10, 88),
    (-85, 72),
    (-128, 10),
    (-100, -60),
]
LINES = {
    "West fan": [(-94, 226), (-87, 200), (-71, 162), (-83, 135), (-74, 102), (-68, 50)],
    "Pilgrim": [(18, 232), (18, 205), (18, 173), (12, 144), (5, 111), (-4, 82), (-7, 47)],
    "Half pipe": [
        (61, 224),
        (70, 190),
        (56, 168),
        (35, 156),
        (15, 130),
        (-14, 104),
        (-40, 70),
        (-41, 52),
    ],
    "East spur": [(116, 225), (108, 195), (89, 162), (84, 125), (55, 98), (32, 71), (25, 37)],
}


def ramp(a, b, v):
    t = np.clip((v - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    return a + (b - a) * t


def hill(v):
    return np.exp(-v * v)


def noise(n, scale, seed):
    rng = np.random.default_rng(seed)
    samples = int(n / scale) + 4
    coords = np.arange(n) / scale + 1
    return map_coordinates(
        rng.standard_normal((samples, samples), dtype=np.float32),
        np.array(np.meshgrid(coords, coords)),
        order=3,
    )


def erode(h, spacing, steps):
    """Rain on a grid. Route suspended load downhill, deposit as capacity drops.
    Split flux along the four faces. Relax dry talus separately after the storm."""
    directions = [(0, 1), (1, 1), (0, -1), (1, -1)]
    water = np.zeros_like(h)
    load = np.zeros_like(h)
    flow = np.zeros_like(h)
    for _ in range(steps):
        water += 0.012 * spacing
        surface = h + water
        drops = [np.maximum(surface - np.roll(surface, d, axis), 0) for axis, d in directions]
        for drop, (axis, d) in zip(drops, directions):
            if axis:
                drop[:, 0 if d == 1 else -1] = 0
            else:
                drop[0 if d == 1 else -1] = 0
        total = sum(drops) + 1e-7
        speed = np.maximum.reduce(drops)
        flux = np.minimum(water * 0.85, speed * 0.45)
        flow += flux
        capacity = 0.38 * flux * np.sqrt(np.minimum(speed / spacing, 2))
        exchange = 0.35 * (capacity - load)
        h -= exchange
        load += exchange
        carried = load * flux / (water + 1e-7)
        water -= flux
        load -= carried
        for drop, (axis, d) in zip(drops, directions):
            fraction = drop / total
            water += np.roll(fraction * flux, -d, axis)
            load += np.roll(fraction * carried, -d, axis)
        water *= 0.90
    h += load
    for _ in range(5):
        for axis in (0, 1):
            delta = np.diff(h, axis=axis)
            flux = 0.18 * np.sign(delta) * np.maximum(abs(delta) - spacing * 0.84, 0)
            h += np.diff(flux, axis=axis, prepend=np.float32(0), append=np.float32(0))
    return h, flow / (steps * spacing)


def incise(h):
    """Recompute drainage after each storm. Route contributing area by
    doubling the downstream distance each pass, stopping at internal sinks."""
    ids = np.arange(h.size, dtype=np.int32).reshape(h.shape)
    for _ in range(4):
        receiver = ids.copy()
        grade = np.zeros_like(h)
        for dz, dx in [(0, 1), (1, 0), (0, -1), (-1, 0), (1, 1), (1, -1), (-1, 1), (-1, -1)]:
            fall = (h - np.roll(h, (dz, dx), (0, 1))) / (12 * np.hypot(dx, dz))
            steeper = fall > grade
            receiver[steeper] = ids[steeper] - dz * h.shape[1] - dx
            grade[steeper] = fall[steeper]
        receiver[[0, -1], :] = ids[[0, -1], :]
        receiver[:, [0, -1]] = ids[:, [0, -1]]
        downstream = receiver.ravel()
        area = np.ones(h.size, dtype="f")
        for _ in range(9):
            active = downstream != ids.ravel()
            area += np.bincount(downstream[active], area[active], minlength=h.size)
            downstream = downstream[downstream]
        # Stream power cuts tributaries. Sediment spreads at breaks of slope.
        power = np.log1p(area.reshape(h.shape)) * np.sqrt(grade)
        cut = 3.8 * np.clip(power - 0.9, 0, 4)
        fans = blur(cut, 4) * ramp(0.64, 0.06, grade)
        h += fans - 0.42 * blur(cut, 1) - 0.58 * blur(cut, 2.8)
    return h


def far_field():
    n = 1025
    x, z = np.meshgrid(np.linspace(-6144, 6144, n, dtype="f"), np.linspace(-6144, 6144, n, dtype="f"))
    radius = np.hypot(x, z)
    h = 46 + 13 * noise(n, 22, 81)
    # Offset successive divides across the valley. The broken lower folds
    # run obliquely into the basin, well below the long glacial headwall.
    east = x + 74 * noise(n, 42, 12) + 21 * noise(n, 10, 17)
    south = z + 108 * noise(n, 48, 23) + 32 * noise(n, 12, 29)
    for width, divide in [
        (
            1060,
            [
                (-5500, -2450, 770),
                (-3600, -3150, 970),
                (-2770, -4060, 1210),
                (-1860, -4290, 1360),
                (-1370, -4180, 1240),
                (-550, -4520, 830),
                (330, -4650, 550),
                (1500, -4190, 900),
                (2420, -3930, 1270),
                (3800, -4390, 1020),
                (4950, -3160, 810),
            ],
        ),
        (
            640,
            [
                (-4230, -1530, 650),
                (-2510, -2310, 690),
                (-1680, -2640, 950),
                (-1370, -2780, 1110),
                (-900, -3120, 895),
                (-480, -3210, 540),
                (125, -3570, 440),
            ],
        ),
        (
            750,
            [
                (450, -3710, 510),
                (1280, -2980, 690),
                (1950, -2690, 845),
                (2750, -2120, 570),
                (3210, -2090, 820),
                (4600, -1230, 560),
            ],
        ),
        (
            400,
            [
                (-2780, -590, 530),
                (-1520, -1350, 510),
                (-960, -1310, 425),
                (-312, -1608, 400),
                (155, -2260, 215),
            ],
        ),
        (420, [(380, -2250, 250), (980, -1930, 450), (1690, -1360, 520), (2350, -1200, 490)]),
        (
            310,
            [
                (1850, -370, 350),
                (1150, -850, 273),
                (875, -1040, 280),
                (624, -1044, 265),
                (420, -1460, 235),
            ],
        ),
        (270, [(-1490, 170, 295), (-830, -580, 260), (-320, -835, 175), (-100, -1110, 145)]),
        (
            1180,
            [
                (-3650, -3100, 810),
                (-3840, 0, 1160),
                (-2850, 1960, 920),
                (-1850, 3200, 1230),
                (1250, 3830, 980),
                (2980, 2450, 1100),
                (3700, 0, 840),
                (4000, -2700, 970),
            ],
        ),
        (
            580,
            [
                (-2700, -1420, 620),
                (-1650, 530, 490),
                (-2100, 1300, 700),
                (-680, 1760, 435),
                (1050, 2530, 640),
                (1790, 1260, 590),
                (1510, 130, 410),
                (2040, -1100, 610),
            ],
        ),
    ]:
        for (ax, az, ay), (bx, bz, by) in pairwise(divide):
            dx, dz = bx - ax, bz - az
            t = np.clip(((east - ax) * dx + (south - az) * dz) / (dx * dx + dz * dz), 0, 1)
            distance = np.hypot(east - ax - dx * t, south - az - dz * t)
            crest = ay + (by - ay) * t - 0.075 * width * np.sin(t * np.pi)
            h = np.maximum(h, crest * np.exp(-((distance / width) ** 1.45)))
    # Branching ribs lose relief as they spread into the troughs.
    ribs = 0.56 - abs(noise(n, 18, 351))
    h += (h**0.74) * (0.76 * ribs + 0.25 * noise(n, 8, 33) + 0.11 * noise(n, 3, 32))
    # Buttresses under the two distant vigils, extending down strike.
    for px, pz, peak, grade in [(-312, -1608, 385, -0.42), (624, -1044, 331, 0.27)]:
        span = x - px
        offset = z - pz - grade * span + 19 * noise(n, 12, 401)
        shoulder = peak - 0.26 * abs(span) - 0.72 * abs(offset) - 0.05 * span
        h = np.maximum(h, shoulder + 8 * ribs)
    h = incise(h)
    # Align the low pass with the moon as observed from the palm. Attenuate
    # relief smoothly instead of clipping summit heights along a sight plane.
    distance = np.hypot(x - 18, z - 232)
    angle = abs(np.degrees(np.arctan2(x - 18, 232 - z)) - 4)
    pass_height = 18 + distance * (0.051 + 0.006 * angle)
    # Let the left ridge come forward while the right recedes in haze.
    pass_width = 19 + 2.4 * np.tanh((x - 18) / 240)
    h = mix(h, 0.14 * h + 0.78 * pass_height, ramp(pass_width, 0, angle))
    h = np.maximum(h, 270 * ramp(4100, 5200, radius))
    h = mix(h, 6, ramp(5330, 6050, np.maximum(abs(x), abs(z))))
    h = mix(
        50 + 11 * noise(n, 11, 44) - 38 * hill((x - 52) / 80) * ramp(-150, -360, z),
        h,
        ramp(550, 715, radius),
    )
    h = erode(h.astype("f"), 12, 23)[0]
    for px, pz in [(-312, -1608), (624, -1044)]:
        summit = h[512 + pz // 12, 512 + px // 12]
        h = mix(h, summit, ramp(83, 24, np.hypot(x - px, z - pz)))
    h = np.minimum(h, 1280) + 140 * np.tanh(np.maximum(h - 1280, 0) / 140)
    return np.maximum(h, 4)


def resample_border(far):
    # Catmull-Rom, matching the runtime sampler even between coarse vertices.
    grid = np.arange(-6144, 6145, 12)
    fine = np.arange(-384, 384.1, 0.5)
    for axis in (0, 1):
        far = CubicHermiteSpline(grid, far, np.gradient(far, 12, axis=axis), axis=axis)(fine)
    return far.astype("f")


def road_x(z):
    return np.interp(z, [-262, -90, -20, 55, 172], [45, 6, -10, -7, 18]).astype("f")


def gate_spur(h, x, z, broad, mid, fine):
    """Inclined resistant beds break back at the ravines on both sides of the cut."""
    side = np.sign(x - 46)
    along = abs(x - 46) + side * (z + 260) * 0.12
    # Bound the edit to the spur. Leave the foundations and approach unchanged.
    mask = ramp(43, 65, along) * ramp(164, 113, along) * ramp(-186, -212, z) * ramp(-335, -296, z)
    crest = 90 + 6 * broad + 7 * np.sin(along * 0.066 + side) - 16 * ramp(112, 160, along)
    strike = along + (0.21 * side + 0.12 * np.sin(along / 13)) * (z + 265) + 1.7 * mid
    runnels = np.zeros_like(x)
    for centre, depth, width in [(62, 10, 4), (79, 17, 6), (99, 19, 4), (116, 9, 3), (142, 12, 7)]:
        runnels += depth * hill((strike - centre - side * 3) / width)
    # The head scarp, return wall and talus share a set of joints.
    face = -z - 217 + 7 * side + 5 * broad + 2.4 * mid + 0.72 * fine
    cut = np.minimum(face, (along - 55) * 1.19 + 1.9 * mid) - 0.65 * runnels
    bench = 18 + 15 * ramp(-29, 6, cut)
    for i, (base, lift, width) in enumerate([(0, 18, 5), (11, 13, 3.7), (19, 21, 6), (32, 10, 4)]):
        dip = 2.3 * np.sin(0.12 * along + i + side) + 0.067 * (along - 92) + 0.64 * mid
        ledge = ramp(base, base + width, cut + dip)
        bench += lift * ledge
    crest += 5 * np.sin(strike * 0.14 + side) - side * 0.12 * (along - 76)
    cliff = np.minimum(bench, crest) - runnels * ramp(-4, 24, cut)
    cliff += (1.4 * mid + 0.8 * fine) * ramp(-17, 13, cut)
    fan = 6 * hill((face + 7) / 14) * ramp(1, 12, runnels)
    return mix(h, blur(cliff + fan, 1.6), mask)


def core_field(far):
    n = 1537
    grid = np.linspace(-384, 384, n, dtype="f")
    x, z = np.meshgrid(grid, grid)

    def mound(cx, cz, w, d):
        return hill((x - cx) / w) * hill((z - cz) / d)

    broad, mid, fine = [noise(n, s, s) for s in (72, 21, 6)]
    rough = 0.34 * mid + 0.086 * fine + 0.023 * noise(n, 2.6, 4)
    lake = (
        (np.hypot((x + 25) / 110, (z + 15) / 75) - 1) * 82
        + 2.8 * broad
        + 0.61 * mid
        + 2 * np.sin(x * 0.07 + z * 0.038)
    )
    h = 0.098 * np.maximum(lake, 0) + 1.12 * broad
    meadow = ramp(55, 112, z) * ramp(240, 184, z)
    h += meadow * (1.7 * np.sin(z * 0.137 + x * 0.037) + 1.3 * np.sin(x * 0.109 - z * 0.075))
    for cx, cz, w, d, amount in [
        (-70, 153, 28, 10, 3),
        (-82, 110, 22, 8, 2.6),
        (83, 136, 25, 9, 3.6),
        (46, 99, 19, 7, 2.4),
        (-123, 119, 23, 32, 4),
    ]:
        h += amount * mound(cx, cz, w, d)
    # Arcing banks flank a smooth invert. Low bars interrupt each wall.
    t = (z - 70) / 120
    bank = (x + 40 - 110 * t - 4 * np.sin(t * 6.28)) * 0.74
    channel = ramp(53, 85, z) * ramp(213, 184, z)
    bed = 1 + 17 * t + 5.1 * (1 - hill(bank / 11)) + 0.87 * np.sin((z - 190) * 0.18) * hill(bank / 9)
    h = mix(h, bed, channel * ramp(34, 12, abs(bank)))
    # Shallow takeoffs across the fan and a double crest on the eastern spur.
    for cx, cz, width, skew in [(-75, 144, 15, -0.12), (85, 122, 14, 0.29), (36, 81, 12, 0.28)]:
        along = z - cz - skew * (x - cx)
        h += hill((x - cx) / width) * (1.12 * hill(along / 3.2) - 0.58 * hill((along - 6) / 5))
    terrace = ramp(176, 215, z + 3 * broad)
    h = mix(h, 26 + 1.1 * broad + 0.05 * (z - 221), terrace)
    # Eroded limestone beds and cones of debris below the escarpment.
    west = -x - 181 + 4 * broad + 1.1 * mid + 3 * np.sin(z * 0.069)
    cliff = ramp(-245, -165, z) * ramp(239, 152, z)
    h += cliff * 6 * ramp(-27, 3, west)
    for i, (rise, start, width) in enumerate(
        [(9, 0, 5), (12, 9, 5), (10, 20, 6), (11, 31, 4), (8, 40, 8)]
    ):
        # Beds peter out in the talus, re-emerging further along strike.
        cut = west + 3.6 * np.sin(z * 0.049 + i * 2) + 0.93 * noise(n, 33, 82 + i)
        intact = ramp(-0.9, 0.45, np.sin(0.035 * z + i * 1.3) + 0.36 * broad)
        bed = mix(ramp(start - 15, start + 20, cut), ramp(start, start + width, cut), intact)
        h += cliff * rise * bed
    h += cliff * (1.24 * mid + 0.38 * fine) * ramp(-9, 36, west)
    h += 6 * mound(-166, -38, 17, 31) + 4 * mound(-154, 65, 24, 18)
    h += 22 * ramp(160, 283, x) + 13 * mound(196, 81, 26, 53)
    crag = ramp(-182, -268, z) * ramp(21, 86, abs(x - 46 + 6 * broad))
    h += crag * (56 + 9 * broad + 2 * mid) + 32 * mound(-67, -248, 32, 48)
    h += ramp(240, 343, np.hypot(x, np.maximum(z, 0))) * (30 + 6 * broad)
    rugged = ramp(15, 68, h) * (1 - terrace * 0.88)
    h += rough * (1 + 2.2 * rugged)
    h = gate_spur(h, x, z, broad, mid, fine)
    h, flow = erode(h, 0.5, 22)

    # Restore constructed grades and protected surfaces after erosion.
    stair = np.clip((z - 173) * 0.4 + 11.6, 11.6, 24.4)
    road = abs(x - road_x(z))
    grade = np.interp(
        z, [-262, -100, -87, 55, 112, 173, 205], [18, 1, 0.1, 0.12, 5.7, 11.6, 24.4]
    ).astype("f")
    h = mix(h, grade + 0.09 * mid, ramp(18, 4, road) * ramp(-291, -248, z) * ramp(219, 199, z))
    h = mix(h, stair, ramp(17, 7, road) * ramp(160, 174, z) * ramp(210, 205, z))
    # Leave a view over the stair to the water even at standing eye height.
    apron = 24.4 + 1.6 * ramp(205, 225, z)
    h = mix(h, apron, ramp(45, 10, abs(x - 18)) * ramp(200, 205, z) * ramp(254, 234, z))
    h = mix(h, 26, ramp(15, 7, np.hypot(x - 18, z - 232)))
    shelf = -0.27 - 0.46 * ramp(-3, -26, lake) + 0.074 * broad + 0.032 * mid + 0.009 * fine
    shelf += 0.28 * ramp(-6, 0, lake) + 0.089 * np.maximum(lake, 0)
    h = mix(shelf, h, ramp(4, 26, lake))
    island = np.hypot(x + 10, z + 20) + 0.6 * mid
    h += 2.45 * ramp(16, 5, island)
    h = mix(h, 1.65 + 0.005 * z, ramp(28, 18, abs(x - 107)) * ramp(-106, -79, z) * ramp(90, 62, z))
    for cx, cz, y, inner, outer in [
        (-125, -98, 7, 12, 37),
        (15, -262, 18, 13, 38),
        (75, -250, 18, 13, 38),
    ]:
        h = mix(h, y, ramp(outer, inner, np.hypot(x - cx, z - cz)))
    distance = np.full_like(h, 500)
    for (a, b), (c, d) in zip(CIRCUIT, CIRCUIT[1:] + CIRCUIT[:1]):
        u = np.clip(((x - a) * (c - a) + (z - b) * (d - b)) / ((c - a) ** 2 + (d - b) ** 2), 0, 1)
        distance = np.minimum(distance, np.hypot(x - a - u * (c - a), z - b - u * (d - b)))
    # Leave room for a spline to bow outward along the southern bend.
    margin = 7 * ramp(47, 72, z)
    h = mix(h, blur(h, 16), ramp(27 + margin, 10 + margin, distance))
    h = mix(h, 18, ramp(7, 1, np.hypot(x - 70, z - 190)))
    h -= (h[908, 688] - 1) * mound(-40, 70, 17, 19)
    h = np.maximum(h, -0.89)
    h = np.minimum(h, 85) + 24 * np.tanh(np.maximum(h - 85, 0) / 24)
    join = 1 - (1 - ramp(294, 373, abs(x))) * (1 - ramp(294, 373, abs(z)))
    h = mix(blur(h, 0.81), resample_border(far), join)
    return h, road, flow, broad, mid, z


def joints(x, z, size, seed):
    """Jittered blocks: distance to the nearest joint in metres and a random value per block."""
    u, v = x / size, z / size
    i, j = np.floor(u).astype("i4"), np.floor(v).astype("i4")
    rng = np.random.default_rng(seed)
    table = rng.random((3, 256, 256), dtype="f")
    first, second = np.full_like(u, 9), np.full_like(u, 9)
    value = np.zeros_like(u)
    for di in (-1, 0, 1):
        for dj in (-1, 0, 1):
            a, b = (i + di) & 255, (j + dj) & 255
            away = np.hypot(i + di + 0.12 + 0.76 * table[0, a, b] - u, j + dj + 0.12 + 0.76 * table[1, a, b] - v)
            closer = away < first
            second = np.where(closer, first, np.minimum(second, away))
            value = np.where(closer, table[2, a, b], value)
            first = np.where(closer, away, first)
    return (second - first) * size * 0.5, value


def fracture(h, x, z, props):
    """Break steep rock along dipping beds and vertical joints, so that cliffs have ledges in the mesh and in the
    collision alike. Everything built, walked on by the creature or used as a running line keeps its ground."""
    n = len(h)
    slope = np.hypot(*np.gradient(blur(h, 3), 0.5))
    cliff = blur(ramp(0.56, 1.0, slope) * ramp(4, 10, h), 2)
    keep = ramp(378, 352, np.maximum(abs(x), abs(z)))
    keep *= 1 - ramp(-150, -126, x) * ramp(170, 146, x) * ramp(28, 48, z) * ramp(262, 246, z)
    circuit = np.full_like(h, 500)
    for (a, b), (c, d) in zip(CIRCUIT, CIRCUIT[1:] + CIRCUIT[:1]):
        u = np.clip(((x - a) * (c - a) + (z - b) * (d - b)) / ((c - a) ** 2 + (d - b) ** 2), 0, 1)
        circuit = np.minimum(circuit, np.hypot(x - a - u * (c - a), z - b - u * (d - b)))
    keep *= ramp(17, 30, circuit) * ramp(11, 22, abs(x - road_x(z)))
    large = {"dead_ribs": 25, "amphitheatre_terrace": 12, "tower_base": 15}
    for prop in props:
        px, _, pz = prop["position"]
        if max(abs(px), abs(pz)) > 380:
            continue
        nature = "/nature/" in prop["asset"]
        radius = 2.5 if nature else large.get(prop["part"], 15 if prop["part"].startswith("pylon") else 9)
        fade = 3 if nature else 9
        i, j, r = round(768 + 2 * px), round(768 + 2 * pz), 2 * int(radius + fade) + 2
        window = slice(max(0, j - r), j + r + 1), slice(max(0, i - r), i + r + 1)
        keep[window] *= ramp(radius, radius + fade, np.hypot(x[window] - px, z[window] - pz))

    bend = 2.2 * noise(n, 150, 701) + 0.7 * noise(n, 38, 702)
    wander_x, wander_z = x + 1.3 * noise(n, 14, 703), z + 1.3 * noise(n, 14, 704)
    # Joints run across and along the strike, so blocks are longer than they are deep.
    along, across = 0.83 * wander_x + 0.56 * wander_z, -0.56 * wander_x + 0.83 * wander_z
    edge, block = joints(along * 0.72, across, 8.5, 705)
    chip_edge, chip = joints(along, across * 0.8, 3.1, 706)
    bedding = h + 0.10 * x - 0.06 * z + bend + 2.6 * (block - 0.5) + 0.7 * (chip - 0.5)
    rng = np.random.default_rng(707)
    beds = np.cumsum(rng.uniform(1.5, 5.6, 90)) - 90
    tread = rng.uniform(0.34, 0.62, 90)
    index = np.clip(np.searchsorted(beds, bedding.ravel(), "right") - 1, 0, 88).reshape(h.shape)
    thickness = (beds[index + 1] - beds[index]).astype("f")
    t = ((bedding - beds[index]) / thickness).astype("f")
    flat = tread[index].astype("f")
    # A gently sloping tread, then a riser that leans back only at its top.
    step = np.where(t < flat, 0.14 * t / flat, 0.14 + 0.86 * np.sin(np.clip((t - flat) / (1 - flat), 0, 1) * np.pi / 2) ** 0.9)
    relief = thickness * (step - t)
    relief -= 0.85 * hill(edge / 0.55) + 0.30 * hill(chip_edge / 0.4)
    # On a wall a shift in height barely shows. Set whole beds and blocks back into the face instead, metres deep.
    strike = 0.83 * wander_x + 0.56 * wander_z + (0.7 * wander_x - 0.6 * wander_z) * 0.4
    span = 3.5 + 6.5 * rng.random(90)[index]
    chunk = rng.random((90, 512))[index, np.floor(strike / span + 9 * index).astype("i4") & 511]
    wall = np.minimum(slope, 3.2) * ramp(0.9, 1.5, slope)
    relief -= wall * (1.5 * rng.random(90)[index] + 1.3 * chunk + 0.9 * (chip > 0.8) - 1.2).astype("f")
    relief += 0.9 * (block - 0.5) + 0.16 * noise(n, 2.2, 708)
    relief = blur(relief, 0.55)
    # Blocks shed by the face lie on the slope below it.
    foot = ramp(0.02, 0.35, blur(cliff, 13)) * ramp(0.75, 0.45, slope) * ramp(0.16, 0.34, slope)
    stone_edge, stone = joints(wander_x, wander_z, 1.9, 709)
    scree = foot * ramp(0.48, 0.8, stone) * ramp(0.02, 0.5, stone_edge) * (0.25 + 0.8 * stone)
    result = h + keep * (cliff * relief + scree)
    return result.astype("f")


def splat(h, road, flow, broad, mid, z, props):
    slope = np.hypot(*np.gradient(h, 0.5))
    curvature = laplace(blur(h, 3)) * 4
    rock = ramp(0.46, 0.87, slope + 0.082 * mid - 0.42 * curvature)
    # A broken verge narrows to the worn trail at the palm. Short-scale
    # variation stops the soil/grass threshold from outlining the slabs.
    wear = np.tanh(0.67 * mid + 0.83 * noise(len(h), 4.6, 611) + 0.36 * noise(len(h), 1.9, 613))
    half_width = 4.0 + 3 * ramp(167, 174, z) * ramp(210, 204, z)
    half_width *= 0.35 + 0.65 * ramp(220, 206, z)
    verge = road + (1.18 * wear - 0.55 * slope) * ramp(0, 4, road)
    path = (
        ramp(half_width + 1.2, half_width - 0.4, verge)
        * ramp(-276, -254, z)
        * ramp(230, 205, z)
        * ramp(-0.4, 0.4, h)
    )
    sand = ramp(1.28, 0.22, h + 0.18 * mid)
    grass = np.clip(0.72 + 0.21 * broad + 0.11 * mid + flow * 2 + curvature * 0.34, 0, 1)
    grass *= ramp(49, 13, h) * ramp(0.58, 0.21, slope)
    # Clear ground footprints in local coordinates, including long spans.
    footprints = {
        "giant_step": (7, 2),
        "dead_hand": (5.4, 5.8),
        "stay_plinth": (1.55, 1.5),
        "dead_ribs": (13, 18),
        "arch_giant": (13, 3),
        "arcade": (10, 3),
        "pillar_fallen": (14, 2),
        "wall_straight": (6, 2),
        "wall_arch": (6, 2),
        "wall_collapsed": (6, 4),
        "amphitheatre_terrace": (9, 4),
        "tower_base": (10, 10),
    }
    for prop in props:
        if "/ruins/" not in prop["asset"] and prop["part"] != "stay_plinth":
            continue
        x, _, pz = prop["position"]
        part = prop["part"]
        w, d = footprints.get(part, (10, 10) if part.startswith("pylon") else (3, 3))
        if part.startswith("kneeler"):
            w, d = 0.75, 1.05
        r = 19 if part == "dead_hand" else int(np.hypot(w, d)) + 6
        i, j = round(768 + 2 * x), round(768 + 2 * pz)
        if max(abs(x), abs(pz)) > 360:
            continue
        window = slice(j - 2 * r, j + 2 * r + 1), slice(i - 2 * r, i + 2 * r + 1)
        v = np.arange(-2 * r, 2 * r + 1) * 0.5
        yaw = 2 * np.arctan2(prop["quaternion"][1], prop["quaternion"][3])
        u = v * np.cos(yaw) - v[:, None] * np.sin(yaw)
        t = v * np.sin(yaw) + v[:, None] * np.cos(yaw)
        # Rounded contact patches in metres. The hand has a separate
        # thumb, wrist and footpath worn from the fingers to the vigil.
        edge = (np.hypot(u / w, t / d) - 1) * min(w, d)
        if part == "dead_hand":
            edge = np.minimum(edge, np.hypot(u + 5.4, t) - 1.6)
            edge = np.minimum(edge, np.hypot(u, t + 5.5) - 2.1)
            edge = np.minimum(edge, np.hypot(u - 0.7, (t - 8.1) * 0.32) - 0.88)
        irregular = wear[window] - 0.38 * slope[window]
        if part == "stay_plinth":
            # Turf against the face cushions a missed hold.
            turf = ramp(1.35, 1.9, t) * ramp(3.6, 2.5, t) * ramp(1.85, 1.05, abs(u))
            grass[window] = np.maximum(grass[window], 0.58 * turf)
            edge = np.maximum(abs(u) - 1.6, abs(t) - 1.54)
            grass[window] *= ramp(-0.05, 0.45, edge + 0.09 * irregular)
        else:
            grass[window] *= ramp(-0.1, 2.6, edge + irregular * min(1.35, w * 0.42, d * 0.42))
    # The trampled lip below the palm leaves a band of water in view.
    easting = (np.arange(len(h)) - 768) * 0.5
    grass *= 1 - 0.84 * ramp(18, 6, abs(easting - 16) + 2 * mid) * ramp(197, 205, z) * ramp(225, 218, z)
    grass *= ramp(0.35, 0.02, np.maximum.reduce([rock, path, sand]))
    return np.rint(np.stack([grass, rock, path, sand], -1) * 255).astype("u1")


def save(name, data):
    (OUT / name).write_bytes(gzip.compress(data.tobytes(), compresslevel=5, mtime=0))


if __name__ == "__main__":
    from layout import compose

    OUT.mkdir(parents=True, exist_ok=True)
    meta = {"flowLines": LINES}

    def encode(name, h, low, high):
        print(name, h.min(), h.max(), flush=True)
        meta[name] = {"min": low, "max": high, "size": len(h)}
        q = np.rint(np.clip((h - low) / (high - low), 0, 1) * 65535).astype("<u2")
        save(name + ".height.u16.gz", q)
        return q.astype("f") * ((high - low) / 65535) + low

    far = encode("far", far_field(), -12, 1420)
    h, *fields = core_field(far)
    h = encode("core", h, -12, 110)
    layout = compose(h, far, CIRCUIT, road_x)
    grid = np.linspace(-384, 384, len(h), dtype="f")
    h = encode("core", fracture(h, *np.meshgrid(grid, grid), layout["props"]), -12, 110)
    save("core.splat.rgba.gz", splat(h, *fields, layout["props"]))
    (OUT / "meta.json").write_text(json.dumps(meta, indent=2) + "\n")
    (OUT.parent / "layout.json").write_text(json.dumps(layout, indent=2) + "\n")

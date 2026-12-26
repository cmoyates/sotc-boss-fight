"""Blocking conventions: Y up, local +Z faces the viewer, spans along X."""

from math import atan2, cos, hypot, pi, sin
from random import Random

from scipy.spatial.transform import Rotation


def compose(core, far, circuit, road_x):
    rng = Random(142)
    rand = rng.uniform
    props, birds, trees, obstacles = [], [], [], []

    def ground(x, z):
        field, step = (far, 12) if max(abs(x), abs(z)) > 384 else (core, 0.5)
        a, b = x / step + len(field) // 2, z / step + len(field) // 2
        i, j = int(a), int(b)
        u, v = a - i, b - j
        return float(
            (1 - v) * ((1 - u) * field[j, i] + u * field[j, i + 1])
            + v * ((1 - u) * field[j + 1, i] + u * field[j + 1, i + 1])
        )

    def add(
        asset, part, x, z, yaw=0, *, y=None, pitch=0, roll=0, scale=1, collide=True, radius=0, perch=0
    ):
        nature = asset in ("rocks", "trees")
        folder = "terrain" if asset == "plinth" else "nature" if nature else "ruins"
        if y is None:
            y = ground(x, z)
        position = [round(float(k), 3) for k in (x, y, z)]
        quat = Rotation.from_euler("YXZ", [yaw, pitch, roll]).as_quat().round(7).tolist()
        size = [scale] * 3 if isinstance(scale, (float, int)) else scale
        props.append(
            {
                "asset": f"/assets/{folder}/{asset}.tmsh.gz",
                "part": part,
                "position": position,
                "quaternion": quat,
                "scale": [round(s, 4) for s in size],
                "collide": collide,
            }
        )
        if radius:
            obstacles.append({"x": position[0], "z": position[2], "r": radius})
        if perch:
            birds.append([position[0], round(float(y + perch), 3), position[2]])
        if asset == "trees":
            trees.append(position)

    # Five bodies and a bell. A pair of distant silhouettes closes the valley.
    vigils = [
        ("hand", 18, 232, 19, 244),
        ("ribs", -178, 20, -158, 27),
        ("face", -85, 5, -69, 14),
        ("kneeling", -312, -1608, -145, -171),
        ("kneeling", 624, -1044, 151, -156),
    ]
    for i, (body, x, z, a, b) in enumerate(vigils):
        add(
            "dead_" + body,
            "dead_" + body,
            x,
            z,
            [0, 0.98, 0.34, 0.51, -0.54][i],
            collide=i < 3,
            radius=9 if i < 3 else 0,
        )
        add("figures", "kneeler_" + "abc"[i % 3], a, b, atan2(x - a, z - b), radius=1)
    add("figures", "fallen_bell_small", -13, -21, 0.86, radius=3)
    add("figures", "kneeler_c", -6, -15, atan2(-7, -6), radius=1)

    for i in range(8):
        z = 203 - 4 * i
        # The flight for people and the carved front face the lake, where visitors come from.
        add("road", "giant_step", 18, z, pi, y=ground(18, z) - (0.8 if i else 1.05))
        for side in [-1, 1]:
            if i in (0, 1, 3, 6):
                add("road", "balustrade_a" if i < 2 else "balustrade_broken", 18 + 7 * side, z)
    # Set longitudinal pitch to the grade through each slab.
    for start, count, length in [(170, 19, 6), (50, 5, 12), (-38, 5, 12), (-101, 26, 6)]:
        for i in range(count):
            z = start - i * length
            x = float(road_x(z))
            if z in (146, 104, 74, 14, -62, -137, -143, -203):
                continue
            dx = float(road_x(z + 3) - road_x(z - 3))
            slope = (ground(x + dx / 2, z + 3) - ground(x - dx / 2, z - 3)) / 6
            yaw = atan2(dx, 6)
            part = "causeway_segment" if length == 12 else "paving_" + rng.choice("abcd")
            add("road", part, x, z, yaw, pitch=-atan2(slope, 1))
            if i % 4 == 1:
                for side in (-1, 1):
                    add(
                        "road",
                        rng.choice(["kerb_a", "kerb_b"]),
                        x + 4 * side,
                        z,
                        yaw,
                        pitch=-atan2(slope, 1),
                    )
    for i in range(9):
        if i in (2, 7):
            continue
        a = i * 2 * pi / 9
        add(
            "pillars",
            "pillar_" + rng.choice(["drum", "broken_a", "broken_b"]),
            -10 + 8 * cos(a),
            -20 + 8 * sin(a),
            a,
            scale=0.53,
            radius=1.2,
        )

    for x, pattern in [(92, "abXabLabXa"), (122, "aabbXXbaba")]:
        for i, key in enumerate(pattern):
            z = 60 - 15 * i
            part = {"a": "pillar_a", "b": "pillar_b", "L": "pillar_b", "X": "pillar_broken_a"}[key]
            add(
                "pillars",
                part,
                x,
                z,
                roll=-0.13 if key == "L" else 0,
                radius=3,
                perch=28 if key in "ab" else 0,
            )
            if key in "ab" and pattern[i + 1 : i + 2] in ("a", "b"):
                add("pillars", "lintel_" + "ab"[i % 2], x, z - 7.5, pi / 2, y=ground(x, z - 7.5) + 28)
    add("pillars", "lintel_broken", 113, 1, 0.32)
    add("pillars", "pillar_fallen", 135, -19, 0.67)
    # Tilt the fallen shaft onto the south lintel, with its foot at the origin.
    rise = ground(122, 60) + 28 - ground(122, 83)
    add(
        "pillars",
        "pillar_fallen",
        122,
        83,
        pi / 2,
        roll=atan2(rise, 23),
        scale=[hypot(rise, 23) / 28, 1, 1],
    )
    for part in ["tower_base", "tower_mid", "tower_top"]:
        add(
            "campanile",
            part,
            -125,
            -98,
            radius=11 if part == "tower_base" else 0,
            perch=52 if part == "tower_top" else 0,
        )
    for i, (x, z) in enumerate([(-142, -88), (-132, -78), (-146, -106)]):
        add("campanile", "tower_chunk_" + "abc"[i], x, z, rand(-2, 2), radius=4)
    add("gate", "pylon_left", 15, -262, -0.197, radius=12, perch=70)
    add("gate", "pylon_right", 75, -250, -0.197, radius=12, perch=70)
    for x, z in [(28, -247), (23, -239), (62, -246), (74, -229)]:
        add("gate", "fallen_gate_block", x, z, rand(-1, 1), radius=4)
    for part, x, z, a in [
        ("arch_giant", 41, -222, -0.2),
        ("arcade", -144, 125, 0.78),
        ("arcade", -158, 111, 0.78),
        ("wall_straight", -133, 137, 0.78),
        ("wall_corner", -126, 142, 0.78),
        ("wall_arch", -37, 217, 0.1),
        ("wall_collapsed", -22, 216, 0.1),
        ("buttress", -44, 220, 0.1),
        ("wall_straight", -51, 218, 0.1),
        ("wall_collapsed", 69, 225, -0.43),
    ]:
        add("wall", part, x, z, a, radius=4 if part != "arch_giant" else 0)
    # A second broken arch closes the return axis behind the upraised hand.
    add("wall", "arch_giant", 19, 249, pi, scale=[1.38, 0.86, 1], perch=22)
    # The collapsed west aisle crosses the sightline to the drinking bend.
    add("wall", "wall_arch", -9, 152, 1.32, scale=0.83, radius=4)
    add("wall", "wall_collapsed", -14, 142, 0.95, radius=4)
    # A fallen drum briefly cuts the east ford out of the descent.
    add("pillars", "pillar_drum", 12, 95, 1.35, radius=3)
    for i in range(4):
        a = (i - 1.5) * 0.7
        add("wall", "amphitheatre_terrace", -142 - 24 * cos(a), -28 + 24 * sin(a), pi / 2 + a)

    for x, z, count in [
        (51, 214, 6),
        (-44, 222, 5),
        (-98, 145, 7),
        (115, 104, 5),
        (-148, -64, 6),
        (147, -89, 7),
        (87, -165, 6),
        (-59, -183, 4),
        (55, 70, 1),
        (-85, 85, 1),
        (-128, -56, 1),
        (79, -69, 1),
    ]:
        group = []
        while len(group) < count:
            a, b = (x + rng.gauss(0, 7), z + rng.gauss(0, 6)) if count > 1 else (x, z)
            if any((a - u) ** 2 + (b - v) ** 2 < 18 for u, v in group):
                continue
            group.append((a, b))
            add(
                "trees",
                rng.choice(["tree_a", "tree_b", "tree_c", "dead_tree"]),
                a,
                b,
                rand(-0.55, 0.55),
                scale=rand(0.78, 1.19),
                radius=1,
            )

    for x, z in [(-170, i) for i in range(-150, 165, 26)] + [
        (52, 148),
        (73, 165),
        (12, 151),
        (-37, 98),
        (-47, 97),
        (-124, 126),
        (156, 14),
        (129, -10),
        (104, 29),
        (89, -58),
        (-140, -87),
        (25, -241),
        (73, -233),
        (-93, 37),
        (145, 147),
        (153, -134),
        (-106, 167),
        (-60, 196),
    ]:
        for i in range(rng.randrange(7, 12)):
            a, b = x + rng.gauss(0, 4), z + rng.gauss(0, 5)
            if abs(a - road_x(b)) < 6:
                continue
            part = (
                rng.choice(["boulder_" + rng.choice("abcde"), "slab_" + rng.choice("abc")])
                if i < 2
                else ("scree_patch" if i == 2 else "rock_small_" + rng.choice("abcd"))
            )
            pitch = -atan2(ground(a, b + 0.5) - ground(a, b - 0.5), 1)
            roll = atan2(ground(a + 0.5, b) - ground(a - 0.5, b), 1)
            add(
                "rocks",
                part,
                a,
                b,
                rand(-0.24, 0.24),
                pitch=pitch,
                roll=roll,
                scale=rand(0.6, 1.2),
                collide=i < 2,
                radius=2 if i < 2 else 0,
            )
    # An open line from the palm to the south face. The socket sits just
    # beyond the crown so holding grip up the wall leads straight into draw.
    x, z = 23, 223
    yaw = atan2(18 - x, 232 - z)
    add("plinth", "stay_plinth", x, z, yaw, radius=2)
    socket = [x - 0.5 * sin(yaw), ground(x, z) + 3.46, z - 0.5 * cos(yaw)]
    practice = {"position": [round(v, 3) for v in socket], "direction": [0, 1, 0]}
    print(len(props), "props,", len(trees), "trees")
    return {
        "practiceStay": practice,
        "props": props,
        "circuit": circuit,
        "birds": birds,
        "trees": trees,
        "obstacles": obstacles,
    }

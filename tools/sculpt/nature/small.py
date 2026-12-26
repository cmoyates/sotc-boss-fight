import numpy as np
from kit import BRONZE, WOOD, ROOT, STONE
from mesh import Mesh, save


def turn(m, profile, material, deform=None, closed=True):
    a = np.linspace(0, 2 * np.pi, 20 if m.coarse else 88, endpoint=False)
    r, y = np.array(profile).T[:, :, None]
    y = y + a * 0
    if deform:
        r, y = deform(r, y, a)
    m.grid(np.stack([r * np.cos(a), y, -r * np.sin(a)], 2), material, closed=closed)


def ring(m, r, y, gauge, mat):
    a = np.linspace(0, 2 * np.pi, 6 if m.coarse else 16, endpoint=False)
    turn(m, np.stack([r + gauge * np.cos(a), y + gauge * np.sin(a)], 1), mat)


def bell(coarse):
    m = Mesh(coarse)
    turn(
        m,
        [
            (0.083, 0),
            (0.086, 0.003),
            (0.086, 0.006),
            (0.082, 0.011),
            (0.071, 0.02),
            (0.061, 0.04),
            (0.055, 0.066),
            (0.051, 0.101),
            (0.048, 0.112),
            (0.043, 0.119),
            (0.035, 0.124),
            (0.017, 0.129),
            (0.016, 0.138),
            (0.01, 0.14),
            (0.009, 0.118),
            (0.036, 0.112),
            (0.043, 0.102),
            (0.05, 0.045),
            (0.059, 0.02),
            (0.075, 0),
        ],
        BRONZE,
    )
    for r, y in [(0.079, 0.014), (0.075, 0.017), (0.051, 0.095), (0.05, 0.101), (0.021, 0.129)]:
        ring(m, r, y, 0.0018, BRONZE)
    turn(
        m,
        [
            (0.001, 0.122),
            (0.012, 0.122),
            (0.013, 0.15),
            (0.009, 0.162),
            (0.008, 0.193),
            (0.014, 0.206),
            (0.014, 0.212),
            (0.001, 0.213),
        ],
        WOOD,
    )
    for y in [0.149, 0.154, 0.196, 0.201]:
        ring(m, 0.011, y, 0.00165, BRONZE)
    a = np.linspace(0, 2 * np.pi, 32)
    m.tube(np.stack([0.018 * np.sin(a), 0.23 + 0.018 * np.cos(a), a * 0], 1), 0.004, BRONZE, 48)
    turn(
        m,
        [
            (0.0002, 0.006),
            (0.011, 0.01),
            (0.015, 0.02),
            (0.011, 0.03),
            (0.004, 0.033),
            (0.003, 0.123),
            (0.0002, 0.123),
        ],
        BRONZE,
    )
    return m


def jar(coarse, i):
    m = Mesh(coarse)

    def fracture(r, y, a):
        jag = 0.009 * np.sin(9 * a) + 0.005 * np.sin(23 * a + 0.4) + 0.004 * np.sin(a * 37)
        rim = 0.238 + 0.088 * np.cos(a + 1.7) + 0.03 * np.sin(4 * a) + jag
        if i:
            rim = 0.33 + 0.12 * np.cos(a + 0.8) + 0.019 * np.sin(5 * a) + jag
        rim -= 0.052 * np.maximum(0, 1 - abs(np.sin(a - 0.68)) * 6)
        # Vary the cut along the wheel profile, retaining the lip where unbroken.
        y = 0.022 + (y - 0.022) * np.minimum(1, (rim + 0.025 * i - 0.022) / 0.378)
        r = (
            np.interp(
                y,
                [0, 0.027, 0.072, 0.15, 0.225, 0.305, 0.346, 0.375, 0.387, 0.4],
                [0.088, 0.09, 0.134, 0.166, 0.17, 0.143, 0.087, 0.081, 0.094, 0.092],
            )
            + r
        )
        return (r * (1 + 0.013 * np.sin(3 * a + y * 5)) * (1 - 0.21 * i), y * (1 + 0.28 * i))

    levels = np.linspace(0.022, 0.4, 42 if not coarse else 14)
    turn(m, [(0, y) for y in levels] + [(-0.013, y) for y in levels[::-1]], STONE, fracture)
    turn(
        m,
        [(0.001, 0), (0.087, 0), (0.093, 0.01), (0.09, 0.032), (0.001, 0.032)],
        STONE,
        lambda r, y, a: (r * (1 - 0.21 * i), y * (1 + 0.28 * i)),
    )
    for y, r in [(0.067, 0.131), (0.08, 0.141), (0.084, 0.143)]:
        ring(m, r * (1 - 0.21 * i), y * (1 + 0.28 * i), 0.0038, STONE)
    if i:
        m.tube(
            [[0.095, 0.377, 0], [0.142, 0.38, 0], [0.16, 0.318, 0], [0.148, 0.259, 0], [0.125, 0.239, 0]],
            0.014,
            STONE,
            29,
            14,
        )
    return m


def stake(coarse):
    m = Mesh(coarse)

    def split(r, y, a):
        return r * (1 + 0.033 * np.sin(a * 9 + 2 * y) + 0.026 * np.sin(17 * a - y)), y + 0.022 * np.sin(
            4 * a
        ) * np.maximum(0, y - 1)

    turn(
        m,
        [
            (0.001, -0.23),
            (0.062, -0.09),
            (0.068, 0.03),
            (0.054, 0.73),
            (0.047, 1.37),
            (0.055, 1.75),
            (0.051, 1.88),
            (0.023, 1.98),
            (0.001, 2),
        ],
        WOOD,
        split,
    )
    for y in [1.54, 1.76, 1.84]:
        turn(m, [(0.046, y), (0.059, y), (0.06, y + 0.036), (0.044, y + 0.036)], BRONZE)
        ring(m, 0.06, y + 0.006, 0.003, BRONZE)
    a = np.linspace(0, 2 * np.pi, 48)
    m.tube(
        [[0, 1.75, 0], [0.09, 1.75, 0], [0.121, 1.72, 0], [0.09, 1.69, 0], [0, 1.69, 0]], 0.014, BRONZE
    )
    m.tube(
        np.stack([a * 0 + 0.095, 1.595 + 0.13 * np.cos(a), 0.13 * np.sin(a)], 1), 0.012, BRONZE, 66, 16
    )
    t = np.linspace(0, 9 * np.pi, 85)
    m.tube(
        np.stack([0.056 * np.sin(t), 1.35 + 0.004 * t, 0.056 * np.cos(t)], 1),
        0.01,
        ROOT,
        240,
        12,
        0.1,
        72,
    )
    return m


def coil(coarse):
    m = Mesh(coarse)
    t = np.linspace(0, 12 * np.pi, 245)
    r = 0.092 + 0.0056 * t + 0.006 * np.sin(3 * t)
    path = np.stack([r * np.cos(t), 0.018 + 0.003 * np.cos(2 * t), 0.88 * r * np.sin(t)], 1)
    tail = [
        [0.29, 0.019, 0.105],
        [0.237, 0.025, 0.228],
        [0.14, 0.056, 0.213],
        [0.08, 0.057, 0.11],
        [-0.035, 0.037, 0.041],
    ]
    m.tube(np.vstack([path, tail]), 0.016, ROOT, 1080, 18, 0.14, 50)
    return m


def cairn(coarse):
    m = Mesh(coarse)
    rng = np.random.default_rng(54)
    base = 0
    for j, (width, height) in enumerate(
        [(0.37, 0.19), (0.27, 0.145), (0.31, 0.093), (0.195, 0.13), (0.147, 0.071), (0.086, 0.128)]
    ):
        phase = rng.uniform(0, 6)

        def shape(r, y, a):
            return (
                r
                * width
                * (
                    1
                    + 0.09 * np.cos(3 * a + phase)
                    + 0.052 * np.sin(5 * a)
                    + 0.06 * np.sin(a * 2 + phase)
                ),
                base + height * (y + 0.056 * r * np.cos(3 * a + phase) + 0.04 * r * np.sin(6 * a)),
            )

        turn(
            m,
            [
                (0.006, 0),
                (0.55, 0),
                (0.82, 0.12),
                (0.99, 0.36),
                (1, 0.55),
                (0.92, 0.71),
                (0.69, 0.92),
                (0.42, 1),
                (0.006, 1),
            ],
            3,
            shape,
        )
        v, n, attr, t = m.groups[-1]
        v[:, 2] *= 0.69
        n[:, 2] /= 0.69
        n /= np.linalg.norm(n, axis=1, keepdims=True)
        v[:, 1] += 0.085 * v[:, 0] * np.cos(j * 2)
        v[:, 0] += np.sin(j * 2) * 0.036
        attr[:, 2] = np.maximum(n[:, 1], 0) * 98
        base += height * 0.92
    return m


if __name__ == "__main__":
    save(
        "small",
        dict(
            handbell=bell,
            rope_coil=coil,
            broken_jar_a=lambda c: jar(c, 0),
            broken_jar_b=lambda c: jar(c, 1),
            prayer_stake=stake,
            cairn_a=cairn,
        ),
    )

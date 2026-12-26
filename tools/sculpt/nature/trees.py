import json
import numpy as np
from kit import spline
from mesh import asset, Mesh, save, unit

wind = np.array([0.64, 0, 0.77])
across = np.array([0.77, 0, -0.64])
up = np.array([0, 1, 0])
foliage = {}
names = ["tree_a", "tree_b", "tree_c", "dead_tree"]


def tree(i, coarse):
    rng = np.random.default_rng(431 + i)
    rand = rng.uniform
    dead = i == 3
    h = [5.3, 6.65, 7.73, 5.7][i]
    lean = [0.65, 0.33, 0.5, 0.35][i]
    m = Mesh(coarse)
    cards = []

    def branch(path, radii, n, k):
        m.tube(
            np.array(path) * h, np.array(radii) * h, segments=n, sides=k, bark=0.12 if k >= 24 else 0.05
        )

    trunk = [
        up * y + wind * x * lean + across * z
        for x, y, z in [
            (0, -0.06, 0),
            (0, 0.045, 0),
            (0.08, 0.2, 0.04),
            (0.16, 0.32, 0.01),
            (0.39, 0.46, -0.025),
            (0.47, 0.61, 0.014),
            (0.60, 0.74, 0.02),
            (0.76, 0.86, 0.06),
            (1, 0.92, 0.035),
        ]
    ]
    if i == 1:
        trunk[2:6] = [
            up * y + wind * x + across * z
            for x, y, z in [
                (-0.061, 0.17, 0.01),
                (-0.035, 0.31, 0.07),
                (0.068, 0.41, 0.065),
                (0.08, 0.6, 0.094),
            ]
        ]
    if i == 2:
        trunk[2:6] = [
            up * y + wind * x + across * z
            for x, y, z in [
                (0.03, 0.19, -0.035),
                (0.014, 0.35, -0.072),
                (0.085, 0.46, -0.061),
                (0.216, 0.54, -0.031),
            ]
        ]
    if dead:
        trunk[3:6] = [
            up * y + wind * x + across * z
            for x, y, z in [(0.13, 0.29, -0.056), (0.18, 0.48, -0.07), (0.124, 0.64, -0.016)]
        ]
    branch(trunk, [0.067, 0.052, 0.041, 0.037, 0.032, 0.025, 0.018, 0.009, 0.003], 87, 44)
    for a in np.arange(7) * 0.898:
        ray = wind * np.cos(a) + across * np.sin(a)
        branch(
            [
                trunk[1] * 0.5 + trunk[2] * 0.5,
                ray * 0.033 + up * 0.076,
                ray * 0.09 + up * 0.014,
                ray * rand(0.15, 0.26) - up * 0.024,
            ],
            [0.02, 0.035, 0.021, 0.003],
            22,
            18,
        )
    spine = spline(trunk, 81)
    for j in range(8 if dead else 12):
        start = spine[27 + (5 if dead else 3) * j]
        side = (-1) ** j * rand(0.13, 0.39)
        end = (
            wind * (lean + rand(-0.37, 0.49))
            + across * side
            + up * (0.755 + 0.014 * j + rand(-0.048, 0.029))
        )
        if dead:
            end = start + (end - start) * rand(0.3, 0.95)
        delta = end - start
        arm = [
            start,
            start + 0.23 * delta + up * rand(-0.035, 0.068) - wind * 0.046,
            start + 0.54 * delta + across * side * 0.22 - wind * 0.047,
            end - 0.22 * delta + up * rand(-0.05, 0.026) - wind * 0.041,
            end,
        ]
        thick = 0.021 - 0.00095 * j
        branch(arm, [thick, thick * 0.75, thick * 0.51, thick * 0.26, 0.006 if dead else 0.0015], 29, 20)
        limb = spline(arm, 31)
        for k in range(2 if dead else 7):
            base = limb[14 + (8 if dead else 2) * k]
            reach = wind * rand(0.065, 0.18) + across * rand(-0.15, 0.15)
            tip = base + reach + up * rand(0.029, 0.092)
            fork = [base, base + 0.28 * reach + up * 0.036, tip - wind * 0.055 - up * 0.015, tip]
            if not coarse:
                branch(fork, [0.006, 0.004, 0.002, 0.0007], 11, 8)
            for sign in [-1, 1]:
                bud = fork[2] + wind * 0.034 + sign * 0.038 * across + up * rand(-0.03, 0.034)
                if not coarse:
                    branch([fork[1], fork[2] * 0.6 + bud * 0.4, bud], [0.002, 0.001, 0.00045], 6, 6)
                if dead:
                    continue
                for f in range(3):
                    pos = h * (
                        bud
                        + rand(-0.045, 0.045) * across
                        + rand(-0.017, 0.025) * up
                        + wind * rand(-0.01, 0.064)
                    )
                    normal = unit(rng.normal(size=3) * [0.54, 0.32, 0.54] + up * 0.77)
                    cards.append(
                        np.round([*pos, *normal, rand(0.047, 0.087) * h, rand(0, 6.283)], 5).tolist()
                    )
    if not coarse:
        foliage[names[i]] = cards
    return m


if __name__ == "__main__":
    save("trees", {name: lambda c, i=i: tree(i, c) for i, name in enumerate(names)})
    (asset("foliage.json")).write_text(json.dumps(foliage, separators=(",", ":")))

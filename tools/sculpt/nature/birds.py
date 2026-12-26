"""White tern. Bind pose looking up the valley (-Z)."""

import json
import numpy as np
from mesh import asset


def bird():
    vertices, indices, wing, side = [], [], [], []

    def strip(rings, sign, tail=False):
        start = len(wing)
        reverse = (sign < 0) != tail
        count = len(rings[0])
        for base, flip in [(start, True), (start + count * (len(rings) - 1), False)]:
            for i in range(1, count - 1):
                face = [base, base + i, base + i + 1]
                indices.extend(face[::-1] if reverse != flip else face)
        for j, ring in enumerate(rings):
            for k, p in enumerate(ring):
                vertices.extend(np.round(p, 5).tolist())
                wing.append(round(max(0, (abs(p[0]) - 0.038) / 0.662), 4) if sign else 0)
                side.append(sign)
                if j:
                    a = start + (j - 1) * len(ring) + k
                    b = start + (j - 1) * len(ring) + (k + 1) % len(ring)
                    face = [a, b, b + len(ring), a, b + len(ring), a + len(ring)]
                    indices.extend(face[::-1] if reverse else face)

    strip(
        [
            [(r * np.cos(t), y + r * 0.94 * np.sin(t), z) for t in np.arange(7) * np.pi * 2 / 7]
            for z, y, r in [
                (-0.32, 0.028, 0.001),
                (-0.218, 0.044, 0.019),
                (-0.175, 0.052, 0.044),
                (-0.111, 0.021, 0.046),
                (-0.026, 0.003, 0.072),
                (0.093, 0.003, 0.049),
                (0.21, 0.024, 0.009),
            ]
        ],
        0,
    )
    for s in [-1, 1]:
        strip(
            [
                [
                    (s * x, y + dy, z + dz * w)
                    for dy, dz in [(0, -0.5), (0.017, 0.0), (0, 0.5), (-0.009, -0.14)]
                ]
                for x, y, z, w in [
                    (0.035, 0, 0.015, 0.176),
                    (0.19, 0.057, -0.021, 0.19),
                    (0.33, 0.074, -0.069, 0.158),
                    (0.48, 0.044, -0.032, 0.139),
                    (0.625, 0.013, 0.055, 0.09),
                    (0.7, 0.021, 0.141, 0.006),
                ]
            ],
            s,
        )
        strip(
            [
                [
                    (s * x, y, z)
                    for x, y, z in [(0, 0.016, 0.09), (0.06, 0.012, 0.11), (0.035, 0.002, 0.1)]
                ],
                [(s * 0.012, 0.021, 0.236), (s * 0.122, 0.048, 0.36), (s * 0.11, 0.039, 0.344)],
            ],
            s,
            tail=True,
        )
        wing[-6:] = [0] * 6
    return dict(vertices=vertices, indices=indices, wing=wing, side=side, color=[1, 1, 1])


if __name__ == "__main__":
    (asset("birds.json")).write_text(json.dumps(bird(), separators=(",", ":")))

"""Settle a short, asymmetric wool mantle on the shoulders. The coarse rest
grid retains the cut and pleats for the game solver. Run from repository root.
"""
from pathlib import Path
import numpy as np
from drape import _links, _advance
from garments import smoothstep, J

columns, rows = 64, 14
across, down = np.meshgrid(np.linspace(0, 1, columns), np.linspace(0, 1, rows), indexing="ij")
# Overlap at the clasp. The short panel falls open over the right hand.
angle = -.46 + 1.08 * down ** .85 + across * (2 * np.pi + .16 - 1.66 * down ** .85)
side, front = np.sin(angle), np.cos(angle)
shoulder = smoothstep(0, .39, down)
length = .204 + .218 * smoothstep(.55, -.66, front) + .115 * smoothstep(.1, 1, side) - .062 * smoothstep(-.2, -1, side)
drop = .038 * shoulder + length * smoothstep(.13, 1.03, down)
# Broad bias folds run diagonally from the neck, breaking into finer tucks below.
phase = 10.5 * angle + 2.3 * down + .77 * np.sin(4 * angle + 3 * down)
pleats = (.013 * np.sin(phase) + .005 * np.cos(1.8 * phase + .7) + .008 * np.sin(6 * angle - 4 * down))
ease = .011 * smoothstep(.18, .04, across) + pleats * (.16 + .84 * shoulder)
width = .093 + (.177 + .035 * down) * shoulder + ease
depth = .092 + (.052 + .026 * down) * shoulder + ease
x = side * width
y = 1.458 + .018 * smoothstep(.05, -.92, front) + .030 * side ** 2 * (1 - down) - drop + ease * (1 - shoulder) * .7
z = -.017 + front * depth + .028 * shoulder * smoothstep(.25, .95, front)
# Let the cloth fall into the hollow under each shoulder.
x *= 1 - .125 * smoothstep(.6, 1, down)
start = np.stack((x, y, z), -1).reshape(-1, 3)
grid = np.arange(columns * rows).reshape(columns, rows)
links = []
for dc, dr, stiffness in [(1, 0, 1), (0, 1, 1), (1, 1, .4), (1, -1, .4), (2, 0, .29), (0, 2, .32)]:
    first = grid[:columns-dc, max(0,-dr):rows-max(0,dr)].ravel()
    last = first + dc * rows + dr
    distance = np.linalg.norm(start[first] - start[last], axis=1)
    if dc == 1 and dr == 0: distance *= 1 + .035 * down.ravel()[first]
    links.append((first, last, distance, np.full(len(first), stiffness)))
constraints = [np.concatenate(group) for group in zip(*links)]
weight = smoothstep(.13, .42, down.ravel())
positions = start.copy()
previous = positions.copy()
gravity = np.array([0., -2., 0.])
push = np.zeros_like(start)
for step in range(240):
    _advance(positions, previous, weight, gravity, .92, .006, push)
    for iteration in range(6):
        _links(positions, weight, *constraints)
    positions += .002 * (start - positions)
    # Leave clearance for the crook on the back.
    positions[:, 2] = np.maximum(positions[:, 2], -.183)
assert np.isfinite(positions).all()
rest = np.rint((positions - J["spine3"]) * 10000).astype("<i2")
Path("public/assets/player/mantle.bin").write_bytes(rest.tobytes())

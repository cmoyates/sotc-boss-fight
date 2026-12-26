"""Shared carving vocabulary. Distance helpers take metre coordinates."""

from kit import *
from numpy import minimum as mn, maximum as mx, hypot, sin, cos, pi, clip

groups = {}
notes = {}
draft = os.getenv("DRAFT") == "1"


def joint(u, period):
    return abs(u - period * np.rint(u / period))


def profile(t, knots):
    return np.interp(t, *zip(*knots)).astype(F)


def arch(x, y, radius, spring):
    # Inward foot below the widest point, two intersecting circles above it.
    h = (y - spring) / radius
    return radius * (hypot(abs(x) / radius + 0.32, mx(h, -0.48)) - 1.32)


def disc(x, y, z, r):
    radial = hypot(x, y)
    rim = hypot(radial - 0.94 * r, z) - 0.063 * r
    core = mx(radial - 0.83 * r, abs(z) - 0.115 * r + 0.055 * radial)
    return mn(rim, mx(core, 0.038 * r - abs(y)))


def damage(p, seed):
    x, y, z = p.T
    # Bedding, local losses and a wandering fracture across several courses.
    grit = noise(p, 0.23, seed)
    bed = noise(p, 0.83, seed + 3)
    strike = 0.51 * sin(seed * 2.364)
    fault = joint(
        x + strike * y - 0.57 * z + 0.49 * bed + 0.1 * grit + seed + 1.4 * noise(p, 3, seed + 4), 10.7
    )
    return (
        0.039 * grit
        + 0.067 * bed
        + 0.33 * mx(0, bed + 0.38 * grit - 0.44)
        + 0.16 * smoothstep(0.128, 0.012, fault)
    )


def bond(x, y, scale=1):
    row = np.floor(y / (0.82 * scale))
    seam = mn(joint(y, 0.82 * scale), joint(x + row * 1.37 * scale, 2.19 * scale))
    return 0.106 * scale * smoothstep(0.112 * scale, 0.014 * scale, seam)


def plant(p, n, ao, cavity):
    wet = noise(p, 1.8, 8) * 0.53 + noise(p, 0.38, 7) * 0.31
    moss = smoothstep(0.27, 0.98, 0.79 * n[:, 1] + wet + 0.76 * (1 - ao) + 0.32 * (0.5 - cavity))
    return dict(moss=moss)


def add(group, name, field, half, top, note, voxel=0.1, bottom=-1.5, collision=0.27, paint=plant, wear=1):
    def stone(p):
        d = field(p)
        if wear and not draft:
            near = abs(d) < 0.57 * wear
            d[near] += wear * damage(p[near], sum(map(ord, name)))
        return d

    width, depth = half
    gap = max(0.55, 2 * voxel)
    part = Part(
        name,
        stone,
        [-width - gap, bottom - gap, -depth - gap],
        [width + gap, top + gap, depth + gap],
        max(voxel * 1.85, collision) if draft else voxel,
        collision,
        paint=paint,
    )
    groups.setdefault(group, []).append(part)
    notes[name] = note


def rootwork(p, paths):
    """Evaluate only near root bundles. Each path tapers from its first node."""
    d = np.full(len(p), 10, F)
    for points, r in paths:
        coords = np.asarray(points, F)
        inside = ((p > coords.min(0) - r - 0.15) & (p < coords.max(0) + r + 0.15)).all(1)
        if inside.any():
            d[inside] = mn(d[inside], polyline(p[inside], coords, np.linspace(r, 0.038, len(coords))))
    return d


def rooted(field, paths, base=plant):
    def shape(p):
        return smin(field(p), rootwork(p, paths), 0.055)

    def paint(p, n, ao, cavity):
        result = base(p, n, ao, cavity)
        result["material"] = np.where(rootwork(p, paths) < 0.045, ROOT, result.get("material", STONE))
        return result

    return shape, paint

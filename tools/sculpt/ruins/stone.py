"""Shared fractured-stone and masonry sculpting vocabulary for TOLL ruins.

Self-contained Numba kernels give crisp planes of fracture, tight coursed ashlar
joints, slipped blocks, chipped arrises, and clean broken-stone masks (BONE = 11)
without depending on other sculpting packages.
"""

from __future__ import annotations

import os
import numpy as np
from numba import njit
from numpy import clip, cos, hypot, maximum as mx, minimum as mn, pi, sin

from kit import *  # noqa: F401, F403

ROCK = 3  # dark graphite stone (charred hearth stones, cairn stones)

groups: dict[str, list[Part]] = {}
notes: dict[str, str] = {}
part_options: dict[str, dict] = {}
draft = os.getenv("DRAFT") == "1"

jit = njit(cache=True, fastmath=True, nogil=True)


# ------------------------------------------------------------------ Numba noise & hash
@njit(cache=True, fastmath=True, inline="always")
def _h(i, j, k, seed):
    h = (i * 374761393 + j * 668265263 + k * 1440662683 + seed * 1274126177) & 0xFFFFFFFF
    h = ((h ^ (h >> 13)) * 1274126177) & 0xFFFFFFFF
    h = ((h ^ (h >> 16)) * 2246822519) & 0xFFFFFFFF
    return F((h ^ (h >> 15)) * 2.3283064e-10)


@njit(cache=True, fastmath=True, inline="always")
def _n(x, y, z, seed):
    i, j, k = int(np.floor(x)), int(np.floor(y)), int(np.floor(z))
    x -= i
    y -= j
    z -= k
    u = x * x * x * (x * (x * 6.0 - 15.0) + 10.0)
    v = y * y * y * (y * (y * 6.0 - 15.0) + 10.0)
    w = z * z * z * (z * (z * 6.0 - 15.0) + 10.0)
    a = (_h(i, j, k, seed) * (1.0 - u) + _h(i + 1, j, k, seed) * u) * (1.0 - v) + (
        _h(i, j + 1, k, seed) * (1.0 - u) + _h(i + 1, j + 1, k, seed) * u
    ) * v
    b = (_h(i, j, k + 1, seed) * (1.0 - u) + _h(i + 1, j, k + 1, seed) * u) * (1.0 - v) + (
        _h(i, j + 1, k + 1, seed) * (1.0 - u) + _h(i + 1, j + 1, k + 1, seed) * u
    ) * v
    return (a * (1.0 - w) + b * w) * 2.0 - 1.0


@njit(cache=True, fastmath=True, inline="always")
def _ss(a, b, x):
    t = (x - a) / (b - a)
    if t < 0.0:
        t = 0.0
    elif t > 1.0:
        t = 1.0
    return t * t * (3.0 - 2.0 * t)


@jit
def _noise_arr(p, sx, sy, sz, octaves, gain, seed, out):
    total = 0.0
    a = 1.0
    for _ in range(octaves):
        total += a
        a *= gain
    inv = 1.0 / total
    for i in range(len(p)):
        x, y, z = p[i, 0] / sx, p[i, 1] / sy, p[i, 2] / sz
        r = 0.0
        a = 1.0
        for o in range(octaves):
            r += a * _n(x + o * 17.3, y + o * 9.1, z + o * 5.7, seed + o)
            a *= gain
            x *= 2.03
            y *= 2.03
            z *= 2.03
        out[i] = r * inv


def fnoise(p, scale=1.0, seed=0):
    out = np.empty(len(p), F)
    s = (scale, scale, scale) if np.isscalar(scale) else scale
    _noise_arr(np.ascontiguousarray(p, F), float(s[0]), float(s[1]), float(s[2]), 1, 0.5, int(seed), out)
    return out


def ffbm(p, scale=1.0, octaves=3, gain=0.5, seed=0):
    out = np.empty(len(p), F)
    s = (scale, scale, scale) if np.isscalar(scale) else scale
    _noise_arr(
        np.ascontiguousarray(p, F), float(s[0]), float(s[1]), float(s[2]), int(octaves), float(gain), int(seed), out
    )
    return out


# ------------------------------------------------------------------ Fracture planes & facets
@jit
def _facets_kernel(p, scale, depth, tilt, seed, out):
    """Piecewise-planar Voronoi cleavage facets with subtle stepped heights and tilts."""
    inv_s = 1.0 / scale
    for n in range(len(p)):
        x = p[n, 0] * inv_s
        y = p[n, 1] * inv_s
        z = p[n, 2] * inv_s
        # Subtle warp so facets aren't grid-aligned
        wx = _n(x * 0.65, y * 0.65, z * 0.65, seed + 13) * 0.14
        wy = _n(x * 0.65 + 4.1, y * 0.65, z * 0.65, seed + 14) * 0.14
        wz = _n(x * 0.65, y * 0.65 + 4.1, z * 0.65, seed + 15) * 0.14
        x += wx
        y += wy
        z += wz
        i, j, k = int(np.floor(x)), int(np.floor(y)), int(np.floor(z))
        best = 1e9
        second = 1e9
        bi = bj = bk = 0
        bdx = bdy = bdz = 0.0
        for dx in range(-1, 2):
            for dy in range(-1, 2):
                for dz in range(-1, 2):
                    ii, jj, kk = i + dx, j + dy, k + dz
                    sx = ii + _h(ii, jj, kk, seed) * 0.86 + 0.07
                    sy = jj + _h(ii, jj, kk, seed + 1) * 0.86 + 0.07
                    sz = kk + _h(ii, jj, kk, seed + 2) * 0.86 + 0.07
                    rx, ry, rz = x - sx, y - sy, z - sz
                    d2 = rx * rx + ry * ry + rz * rz
                    if d2 < best:
                        second = best
                        best = d2
                        bi, bj, bk = ii, jj, kk
                        bdx, bdy, bdz = rx, ry, rz
                    elif d2 < second:
                        second = d2
        # Step height per cell + tilted planar face within the cell
        step = (_h(bi, bj, bk, seed + 3) - 0.5) * 2.0
        tx = (_h(bi, bj, bk, seed + 4) - 0.5) * 2.0
        ty = (_h(bi, bj, bk, seed + 5) - 0.5) * 2.0
        tz = (_h(bi, bj, bk, seed + 6) - 0.5) * 2.0
        plane = step * 0.65 + (bdx * tx + bdy * ty + bdz * tz) * tilt
        # Slight crisp seam groove along cell boundaries
        edge = (np.sqrt(second) - np.sqrt(best)) * 0.5
        seam = 1.0 - _ss(0.0, 0.06, edge)
        out[n] = (plane + seam * 0.09) * depth


def facets(p, scale=0.85, depth=0.18, tilt=0.45, seed=0):
    """Planar cleavage facets in metres. Positive = recessed into the stone."""
    out = np.empty(len(p), F)
    _facets_kernel(np.ascontiguousarray(p, F), float(scale), float(depth), float(tilt), int(seed), out)
    return out


def split(p, point, normal, scale=0.9, depth=0.22, seed=0, tilt=0.5):
    """A faceted stone cleavage plane: negative on the kept side, positive on the sheared-off side."""
    n = np.asarray(normal, F)
    n = n / np.linalg.norm(n)
    base = (p - np.asarray(point, F)) @ n
    return base + facets(p, scale, depth, tilt, seed) + 0.015 * fnoise(p, max(0.14, scale * 0.22), seed + 31)


@jit
def _voronoi_seam_kernel(p, scale, warp, seed, edge_out, cell_out):
    inv_s = 1.0 / scale
    for n in range(len(p)):
        x = p[n, 0] * inv_s
        y = p[n, 1] * inv_s
        z = p[n, 2] * inv_s
        if warp > 0.0:
            x += warp * _n(x * 1.5, y * 1.5, z * 1.5, seed + 5)
            y += warp * _n(x * 1.5 + 3.7, y * 1.5, z * 1.5, seed + 6)
            z += warp * _n(x * 1.5, y * 1.5 + 3.7, z * 1.5, seed + 7)
        i, j, k = int(np.floor(x)), int(np.floor(y)), int(np.floor(z))
        a = 9.0
        b = 9.0
        c = 0.0
        for dx in range(-1, 2):
            for dy in range(-1, 2):
                for dz in range(-1, 2):
                    ii, jj, kk = i + dx, j + dy, k + dz
                    rx = ii + _h(ii, jj, kk, seed) * 0.88 + 0.06 - x
                    ry = jj + _h(ii, jj, kk, seed + 1) * 0.88 + 0.06 - y
                    rz = kk + _h(ii, jj, kk, seed + 2) * 0.88 + 0.06 - z
                    d = np.sqrt(rx * rx + ry * ry + rz * rz)
                    if d < a:
                        b = a
                        a = d
                        c = _h(ii, jj, kk, seed + 3)
                    elif d < b:
                        b = d
        edge_out[n] = (b - a) * scale * 0.5
        cell_out[n] = c


def fissures(p, scale=2.8, depth=0.055, width=0.032, seed=0, coverage=0.45):
    """Sparse, crisp structural cracks that start and stop rather than covering every surface."""
    edge = np.empty(len(p), F)
    cell = np.empty(len(p), F)
    q = np.ascontiguousarray(p, F)
    _voronoi_seam_kernel(q, float(scale), 0.22, int(seed), edge, cell)
    gate = smoothstep(0.55 - coverage, 0.78 - coverage, fnoise(q, scale * 1.7, seed + 19) * 0.5 + 0.5)
    return depth * gate * (1.0 - smoothstep(0.0, width, edge))


@jit
def _edge_spall_kernel(p, edge_mask, scale, depth, chance, seed, out):
    """Angular faceted chips knocked off exposed arrises (flute ridges, cornice lips, corners)."""
    inv_s = 1.0 / scale
    for n in range(len(p)):
        m = edge_mask[n]
        if m <= 0.005:
            out[n] = 0.0
            continue
        x = p[n, 0] * inv_s
        y = p[n, 1] * inv_s
        z = p[n, 2] * inv_s
        i, j, k = int(np.floor(x)), int(np.floor(y)), int(np.floor(z))
        best = 1e9
        bi = bj = bk = 0
        bdx = bdy = bdz = 0.0
        for dx in range(-1, 2):
            for dy in range(-1, 2):
                for dz in range(-1, 2):
                    ii, jj, kk = i + dx, j + dy, k + dz
                    sx = ii + _h(ii, jj, kk, seed) * 0.85 + 0.075
                    sy = jj + _h(ii, jj, kk, seed + 1) * 0.85 + 0.075
                    sz = kk + _h(ii, jj, kk, seed + 2) * 0.85 + 0.075
                    rx, ry, rz = x - sx, y - sy, z - sz
                    d2 = rx * rx + ry * ry + rz * rz
                    if d2 < best:
                        best = d2
                        bi, bj, bk = ii, jj, kk
                        bdx, bdy, bdz = rx, ry, rz
        r = _h(bi, bj, bk, seed + 3)
        if r >= chance:
            out[n] = 0.0
            continue
        # Angular planar wedge cut into the edge
        strength = 0.45 + 0.55 * (1.0 - r / chance)
        tx = (_h(bi, bj, bk, seed + 4) - 0.5) * 1.4
        ty = (_h(bi, bj, bk, seed + 5) - 0.5) * 1.4
        tz = (_h(bi, bj, bk, seed + 6) - 0.5) * 1.4
        dist = np.sqrt(best)
        wedge = max(0.0, 0.72 - dist + 0.25 * (bdx * tx + bdy * ty + bdz * tz))
        out[n] = m * depth * strength * min(1.0, wedge * 1.8)


def edge_spall(p, edge_mask, scale=0.65, depth=0.14, chance=0.32, seed=0):
    """Returns positive inward spall depth along edges where edge_mask > 0."""
    out = np.empty(len(p), F)
    _edge_spall_kernel(
        np.ascontiguousarray(p, F),
        np.ascontiguousarray(edge_mask, F),
        float(scale),
        float(depth),
        float(chance),
        int(seed),
        out,
    )
    return out


# ------------------------------------------------------------------ Coursed ashlar masonry
@jit
def _ashlar_kernel(x, y, z, course, length, joint_w, depth, relief, slip, chip, missing, seed, out, fresh):
    """Crisp dressed stone courses with tight joints, settled/slipped blocks, and chipped arrises."""
    for i in range(len(x)):
        # Very slight organic course settle (never wavy bread!)
        yy = y[i] / course + 0.035 * _n(x[i] * 0.09, y[i] * 0.09, z[i] * 0.09, seed + 1)
        row = int(np.floor(yy))
        fy = yy - row
        ey = min(fy, 1.0 - fy) * course

        # Vary block length per course and stagger running bond
        row_scale = 0.85 + 0.35 * _h(row, 3, 1, seed)
        xx = x[i] / (length * row_scale) + _h(row, 11, 5, seed) * 5.0 + (row & 1) * 0.5
        col = int(np.floor(xx))
        fx = xx - col
        ex = min(fx, 1.0 - fx) * (length * row_scale)

        e = min(ex, ey)
        # Tight recessed mortar joint with crisp chamfered arris (not pillowy!)
        g = 1.0 - _ss(joint_w * 0.35, joint_w * 1.15, e)
        chamfer = (1.0 - _ss(joint_w * 0.8, joint_w * 2.4, e)) * (depth * 0.22)

        # Individual block settle/proudness & occasional slipped block
        b_hash = _h(row, col, 2, seed)
        settle = (_h(row, col, 9, seed) - 0.5) * 2.0 * relief
        # Occasional block pushed out or receded noticeably (seismic slip)
        slip_h = _h(row, col, 17, seed)
        slipped = 0.0
        if slip > 0.0 and slip_h < 0.09:
            slipped = (1.0 if _h(row, col, 18, seed) > 0.45 else -1.0) * slip * (0.5 + 0.5 * (1.0 - slip_h / 0.09))

        # Slight planar tilt across the face of each dressed block
        tilt = ((fx - 0.5) * (_h(row, col, 21, seed) - 0.5) + (fy - 0.5) * (_h(row, col, 22, seed) - 0.5)) * (
            relief * 0.9
        )

        # Chipped arrises: angular spalls along block edges and especially corners
        corner_prox = 1.0 - _ss(0.0, 0.22, max(ex, ey))
        edge_prox = 1.0 - _ss(joint_w * 0.5, 0.16, e)
        spall = 0.0
        is_fresh = 0.0
        if chip > 0.0 and edge_prox > 0.01:
            # Fine Voronoi-like hash along the edge for discrete chipped bites
            cx = int(np.floor(x[i] * 2.8))
            cy = int(np.floor(y[i] * 2.8))
            cz = int(np.floor(z[i] * 2.8))
            ch = _h(cx, cy, cz, seed + 29)
            thresh = 0.22 + 0.28 * corner_prox
            if ch < thresh:
                bit = (1.0 - ch / thresh) * (0.55 + 0.45 * _n(x[i] * 5.2, y[i] * 5.2, z[i] * 5.2, seed + 30))
                spall = chip * edge_prox * max(0.0, bit)
                if spall > chip * 0.42:
                    is_fresh = 0.7

        d = (settle + slipped + tilt) * (1.0 - g) + g * depth + chamfer + spall

        # Occasional fallen/missing block leaving a crisp dark stone pocket with broken backing
        if missing > 0.0 and b_hash < missing:
            pocket = 0.22 + 0.18 * (b_hash / missing)
            back_grain = 0.045 * _n(x[i] * 3.1, y[i] * 3.1, z[i] * 3.1, seed + 41)
            d += (1.0 - g) * (pocket + back_grain)
            is_fresh = max(is_fresh, (1.0 - g) * 0.85)

        out[i] = d
        fresh[i] = is_fresh


def ashlar(
    x,
    y,
    z,
    course=0.82,
    length=2.1,
    joint_w=0.032,
    depth=0.072,
    relief=0.028,
    slip=0.06,
    chip=0.055,
    missing=0.025,
    seed=0,
    return_fresh=False,
):
    """Crisp coursed ashlar displacement (positive = recessed). Optionally returns fresh-stone mask."""
    out = np.empty(len(x), F)
    fresh = np.empty(len(x), F)
    _ashlar_kernel(
        np.ascontiguousarray(x, F),
        np.ascontiguousarray(y, F),
        np.ascontiguousarray(z, F),
        float(course),
        float(length),
        float(joint_w),
        float(depth),
        float(relief),
        float(slip),
        float(chip),
        float(missing),
        int(seed),
        out,
        fresh,
    )
    return (out, fresh) if return_fresh else out


# ------------------------------------------------------------------ Shared helpers
def joint(u, period):
    return abs(u - period * np.rint(u / period))


def profile(t, knots):
    return np.interp(t, *zip(*knots)).astype(F)


def arch(x, y, radius, spring):
    # Inward foot below the widest point, two intersecting circles above it.
    h = (y - spring) / radius
    return radius * (hypot(abs(x) / radius + 0.32, mx(h, -0.48)) - 1.32)


def disc(x, y, z, r):
    """Crisp bevelled lunar disc medallion with recessed center slit."""
    radial = hypot(x, y)
    rim = mx(abs(radial - 0.89 * r) - 0.105 * r, abs(z) - 0.11 * r)
    rim = mx(rim, (abs(radial - 0.89 * r) + abs(z) - 0.165 * r) * 0.707)
    core = mx(radial - 0.78 * r, abs(z) - 0.095 * r + 0.025 * radial)
    slit = mx(0.052 * r - abs(y), radial - 0.76 * r)
    return mn(rim, mx(core, slit))


def bond(x, y, scale=1.0, z=None, seed=17, missing=0.022):
    """Drop-in crisp replacement for old puffy bond()."""
    zz = np.zeros_like(x) if z is None else z
    return ashlar(
        x,
        y,
        zz,
        course=0.82 * scale,
        length=2.15 * scale,
        joint_w=0.030 * scale,
        depth=0.068 * scale,
        relief=0.026 * scale,
        slip=0.055 * scale,
        chip=0.048 * scale,
        missing=missing,
        seed=seed,
    )


def damage(p, seed):
    """Restrained, crisp limestone weathering: subtle bedding + fine grain + sparse cracks.

    Deliberately keeps amplitudes small so dressed stone planes stay planar and
    the scanned PBR stone textures carry fine surface detail without melting geometry.
    """
    q = np.ascontiguousarray(p, F)
    # Horizontal limestone strata + subtle fine tool/weathering grain
    strata = fnoise(q, (2.2, 0.38, 2.2), seed + 3)
    fine = fnoise(q, 0.24, seed)
    broad = fnoise(q, 2.6, seed + 7)
    crk = fissures(q, scale=3.1, depth=0.048, width=0.026, seed=seed + 11, coverage=0.42)
    return 0.011 * fine + 0.014 * strata + 0.016 * broad + crk


def plant(p, n, ao, cavity):
    """Default moss distribution: settles on upward ledges, damp crevices, and shaded joints."""
    q = np.ascontiguousarray(p, F)
    wet = fnoise(q, 1.8, 8) * 0.50 + fnoise(q, 0.42, 7) * 0.28
    moss = smoothstep(0.32, 0.96, 0.76 * n[:, 1] + wet + 0.68 * (1.0 - ao) + 0.35 * (0.5 - cavity))
    return dict(moss=moss)


def fresh_paint(fresh_fn, base=plant, moss_cut=0.85):
    """Wrap a paint function so freshly fractured stone gets BONE (11) and suppresses moss."""

    def paint(p, n, ao, cavity):
        res = base(p, n, ao, cavity)
        f = clip(fresh_fn(p, n), 0.0, 1.0)
        mat = np.broadcast_to(res.get("material", STONE), (len(p),)).copy()
        mat = np.where(f > 0.5, BONE, mat)
        moss = np.broadcast_to(res.get("moss", 0.0), (len(p),)).copy()
        moss = moss * (1.0 - moss_cut * smoothstep(0.35, 0.65, f))
        res["material"] = mat
        res["moss"] = moss
        return res

    return paint


def add(
    group,
    name,
    field,
    half,
    top,
    note,
    voxel=0.1,
    bottom=-1.5,
    collision=0.27,
    paint=plant,
    wear=1.0,
    share=1.0,
    ao_radius=4.0,
    collision_share=0.75,
    single=False,
):
    def stone(p):
        d = field(p)
        if wear and not draft:
            near = abs(d) < max(0.35, 0.45 * wear)
            if near.any():
                d = d.copy()
                d[near] += wear * damage(p[near], sum(map(ord, name)))
        return d

    width, depth = half
    gap = max(0.55, 2.5 * voxel)
    part = Part(
        name,
        stone,
        [-width - gap, bottom - gap, -depth - gap],
        [width + gap, top + gap, depth + gap],
        max(voxel * 1.85, collision) if draft else voxel,
        collision,
        ao_radius=ao_radius,
        paint=paint,
    )
    groups.setdefault(group, []).append(part)
    notes[name] = note
    part_options[name] = dict(share=share, collision_share=collision_share, single=single)


def rootwork(p, paths):
    """Evaluate only near root bundles. Each path tapers from its first node."""
    d = np.full(len(p), 10.0, F)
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
        mat = np.broadcast_to(result.get("material", STONE), (len(p),)).copy()
        result["material"] = np.where(rootwork(p, paths) < 0.045, ROOT, mat)
        return result

    return shape, paint


# ------------------------------------------------------------------ Fast trilinear AO grid
@jit
def _sample_grid(p, lo, step, v, out):
    nx, ny, nz = v.shape
    for i in range(len(p)):
        x = (p[i, 0] - lo[0]) / step
        y = (p[i, 1] - lo[1]) / step
        z = (p[i, 2] - lo[2]) / step
        cx = min(max(x, 0.0), nx - 1.001)
        cy = min(max(y, 0.0), ny - 1.001)
        cz = min(max(z, 0.0), nz - 1.001)
        extra = (abs(x - cx) + abs(y - cy) + abs(z - cz)) * step
        a, b, c = int(cx), int(cy), int(cz)
        fx, fy, fz = cx - a, cy - b, cz - c
        lowx = (v[a, b, c] * (1.0 - fx) + v[a + 1, b, c] * fx) * (1.0 - fy) + (
            v[a, b + 1, c] * (1.0 - fx) + v[a + 1, b + 1, c] * fx
        ) * fy
        high = (v[a, b, c + 1] * (1.0 - fx) + v[a + 1, b, c + 1] * fx) * (1.0 - fy) + (
            v[a, b + 1, c + 1] * (1.0 - fx) + v[a + 1, b + 1, c + 1] * fx
        ) * fy
        out[i] = lowx * (1.0 - fz) + high * fz + extra


class AOGrid:
    """Fast Numba trilinearly interpolated distance volume for short AO rays."""

    def __init__(self, field, lo, hi, step):
        self.lo = np.asarray(lo, F)
        self.step = float(step)
        self.n = np.ceil((np.asarray(hi, F) - self.lo) / self.step).astype(int) + 1
        xs = [np.arange(k, dtype=F) * self.step + l for k, l in zip(self.n, self.lo)]
        slabs = [
            np.stack(np.meshgrid(x, xs[1], xs[2], indexing="ij"), -1).reshape(-1, 3).astype(F)
            for x in np.array_split(xs[0], max(1, int(self.n[0]) // 16))
        ]
        self.v = np.concatenate([field(np.ascontiguousarray(s)) for s in slabs]).reshape(self.n).astype(F)

    def __call__(self, p):
        out = np.empty(len(p), F)
        _sample_grid(np.ascontiguousarray(p, F), self.lo, F(self.step), self.v, out)
        return out

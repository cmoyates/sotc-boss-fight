"""Compiled twins of kit.py's primitives plus the few shapes the Tenor needs. A body made of several hundred primitives
is only pleasant to iterate on at a few nanoseconds per point, so the hot loops are numba kernels. Same conventions as
kit.py: p is (N,3) float32, results are metres, negative inside."""
from __future__ import annotations
import pathlib, sys
import numpy as np
from numba import njit

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import kit
from kit import F, STONE, MOSS, BRONZE, ROOT, WOOD, BONE, Part, euler, axes, spline, smoothstep, parallel  # noqa: F401

jit = njit(cache=True, fastmath=True, nogil=True)
def _a(v): return np.asarray(v, F)

# ---------------------------------------------------------------- operators
@jit
def _smin(a, b, k, out):
    for i in range(len(a)):
        x, y = a[i], b[i]; h = k - abs(x - y)
        out[i] = min(x, y) - (h * h / k * F(.25) if h > 0 else F(0))
def smin(a, b, k):
    a = _a(a); b = np.broadcast_to(_a(b), a.shape); out = np.empty_like(a); _smin(a, b, F(k), out); return out
def smax(a, b, k): return -smin(-_a(a), -_a(b), k)
def carve(a, b, k=.1): return smax(a, -_a(b), k)
def union(*ds): return np.minimum.reduce(ds)
def inter(*ds): return np.maximum.reduce(ds)

# ---------------------------------------------------------------- primitives
@jit
def _capsule(p, a, ba, ra, rb, out):
    inv = F(1) / (ba[0] * ba[0] + ba[1] * ba[1] + ba[2] * ba[2] + F(1e-12))
    for i in range(len(p)):
        x, y, z = p[i, 0] - a[0], p[i, 1] - a[1], p[i, 2] - a[2]
        h = min(max((x * ba[0] + y * ba[1] + z * ba[2]) * inv, F(0)), F(1))
        x -= h * ba[0]; y -= h * ba[1]; z -= h * ba[2]
        out[i] = np.sqrt(x * x + y * y + z * z) - (ra + (rb - ra) * h)
def capsule(p, a, b, ra, rb=None):
    a = _a(a); out = np.empty(len(p), F); _capsule(p, a, _a(b) - a, F(ra), F(ra if rb is None else rb), out); return out
def sphere(p, c, r): return capsule(p, c, c, r)
@jit
def _ellipsoid(p, c, r, out):
    for i in range(len(p)):
        x, y, z = (p[i, 0] - c[0]) / r[0], (p[i, 1] - c[1]) / r[1], (p[i, 2] - c[2]) / r[2]
        k0 = np.sqrt(x * x + y * y + z * z); x /= r[0]; y /= r[1]; z /= r[2]
        out[i] = k0 * (k0 - F(1)) / max(np.sqrt(x * x + y * y + z * z), F(1e-5))
def ellipsoid(p, c, r):
    out = np.empty(len(p), F); _ellipsoid(p, _a(c), _a(r), out); return out
@jit
def _cylinder(p, a, u, L, r, rb, rnd, out):
    for i in range(len(p)):
        x, y, z = p[i, 0] - a[0], p[i, 1] - a[1], p[i, 2] - a[2]; t = x * u[0] + y * u[1] + z * u[2]
        x -= t * u[0]; y -= t * u[1]; z -= t * u[2]
        dr = np.sqrt(x * x + y * y + z * z) - (r + (rb - r) * min(max(t / L, F(0)), F(1))) + rnd
        dy = abs(t - L * F(.5)) - L * F(.5) + rnd; mr = max(dr, F(0)); my = max(dy, F(0))
        out[i] = min(max(dr, dy), F(0)) + np.sqrt(mr * mr + my * my) - rnd
def cylinder(p, a, b, r, rb=None, round=0.0):
    a = _a(a); ba = _a(b) - a; L = float(np.linalg.norm(ba)); out = np.empty(len(p), F)
    _cylinder(p, a, ba / F(L), F(L), F(r), F(r if rb is None else rb), F(round), out); return out
@jit
def _box(p, c, half, rnd, R, out):
    for i in range(len(p)):
        x, y, z = p[i, 0] - c[0], p[i, 1] - c[1], p[i, 2] - c[2]
        a = abs(x * R[0, 0] + y * R[1, 0] + z * R[2, 0]) - half[0] + rnd
        b = abs(x * R[0, 1] + y * R[1, 1] + z * R[2, 1]) - half[1] + rnd
        d = abs(x * R[0, 2] + y * R[1, 2] + z * R[2, 2]) - half[2] + rnd
        ma, mb, md = max(a, F(0)), max(b, F(0)), max(d, F(0))
        out[i] = np.sqrt(ma * ma + mb * mb + md * md) + min(max(a, max(b, d)), F(0)) - rnd
def box(p, c, half, round=0.0, rot=None):
    out = np.empty(len(p), F); _box(p, _a(c), _a(half), F(round), np.ascontiguousarray(np.eye(3) if rot is None else rot, F), out); return out
@jit
def _torus(p, c, a, R, r, out):
    for i in range(len(p)):
        x, y, z = p[i, 0] - c[0], p[i, 1] - c[1], p[i, 2] - c[2]; t = x * a[0] + y * a[1] + z * a[2]
        x -= t * a[0]; y -= t * a[1]; z -= t * a[2]; q = np.sqrt(x * x + y * y + z * z) - R
        out[i] = np.sqrt(q * q + t * t) - r
def torus(p, c, axis, R, r):
    a = _a(axis); out = np.empty(len(p), F); _torus(p, _a(c), a / np.linalg.norm(a), F(R), F(r), out); return out
def halfspace(p, point, normal):
    n = _a(normal); return (p - _a(point)) @ (n / np.linalg.norm(n))
@jit
def _aabb(p, lo, hi, out):
    for i in range(len(p)):
        s = F(0)
        for k in range(3):
            e = max(lo[k] - p[i, k], p[i, k] - hi[k]); e = max(e, F(0)); s += e * e
        out[i] = np.sqrt(s)
def aabb(p, lo, hi): out = np.empty(len(p), F); _aabb(p, _a(lo), _a(hi), out); return out
def mirror_x(p): q = p.copy(); np.abs(q[:, 0], out=q[:, 0]); return q
def mirrored(p): q = p.copy(); q[:, 0] *= -1; return q

# ---------------------------------------------------------------- noise
@njit(cache=True, fastmath=True, inline="always")
def _h(i, j, k, seed):
    h = (i * 374761393 + j * 668265263 + k * 1440662683 + seed * 1274126177) & 0xFFFFFFFF
    h = ((h ^ (h >> 13)) * 1274126177) & 0xFFFFFFFF; h = ((h ^ (h >> 16)) * 2246822519) & 0xFFFFFFFF
    return F((h ^ (h >> 15)) * 2.3283064e-10)
@njit(cache=True, fastmath=True)
def _n(x, y, z, seed):
    i, j, k = int(np.floor(x)), int(np.floor(y)), int(np.floor(z)); x -= i; y -= j; z -= k
    u = x * x * x * (x * (x * 6 - 15) + 10); v = y * y * y * (y * (y * 6 - 15) + 10); w = z * z * z * (z * (z * 6 - 15) + 10)
    a = (_h(i, j, k, seed) * (1 - u) + _h(i + 1, j, k, seed) * u) * (1 - v) + (_h(i, j + 1, k, seed) * (1 - u) + _h(i + 1, j + 1, k, seed) * u) * v
    b = (_h(i, j, k + 1, seed) * (1 - u) + _h(i + 1, j, k + 1, seed) * u) * (1 - v) + (_h(i, j + 1, k + 1, seed) * (1 - u) + _h(i + 1, j + 1, k + 1, seed) * u) * v
    return (a * (1 - w) + b * w) * 2 - 1
@jit
def _fbm(p, sx, sy, sz, octaves, gain, seed, ridge, out):
    total = 0.; a = 1.
    for o in range(octaves): total += a; a *= gain
    for i in range(len(p)):
        x, y, z = p[i, 0] / sx, p[i, 1] / sy, p[i, 2] / sz; r = 0.; a = 1.
        for o in range(octaves):
            n = _n(x + o * 17.3, y + o * 9.1, z + o * 5.7, seed + o); r += a * ((1 - abs(n)) ** 2 if ridge else n); a *= gain; x *= 2.03; y *= 2.03; z *= 2.03
        out[i] = r / total
def _s3(s): return (s, s, s) if np.isscalar(s) else s
def fbm(p, scale=1.0, octaves=4, gain=.5, seed=0): out = np.empty(len(p), F); _fbm(p, *map(float, _s3(scale)), octaves, gain, int(seed), False, out); return out
def noise(p, scale=1.0, seed=0): return fbm(p, scale, 1, .5, seed)
def ridged(p, scale=1.0, octaves=4, seed=0): out = np.empty(len(p), F); _fbm(p, *map(float, _s3(scale)), octaves, .5, int(seed), True, out); return out
def erosion(p, scale=2.0, seed=0): return .55 * fbm(p, scale, 4, seed=seed + 3) + .45 * noise(p, (scale * 2, scale * .3, scale * 2), seed)
@jit
def _voronoi(p, s, seed, jitter, warp, f1o, edge, cid):
    for n in range(len(p)):
        x, y, z = p[n, 0] / s, p[n, 1] / s, p[n, 2] / s
        if warp > 0:
            wx, wy, wz = _n(x * 1.7, y * 1.7, z * 1.7, seed + 5), _n(x * 1.7, y * 1.7, z * 1.7, seed + 6), _n(x * 1.7, y * 1.7, z * 1.7, seed + 7)
            x += warp * wx; y += warp * wy; z += warp * wz
        i, j, k = int(np.floor(x)), int(np.floor(y)), int(np.floor(z)); a = 9.; b = 9.; c = 0.
        for dx in range(-1, 2):
            for dy in range(-1, 2):
                for dz in range(-1, 2):
                    ii, jj, kk = i + dx, j + dy, k + dz
                    ex = ii + _h(ii, jj, kk, seed) * jitter + (1 - jitter) * .5 - x; ey = jj + _h(ii, jj, kk, seed + 1) * jitter + (1 - jitter) * .5 - y
                    ez = kk + _h(ii, jj, kk, seed + 2) * jitter + (1 - jitter) * .5 - z; d = np.sqrt(ex * ex + ey * ey + ez * ez)
                    if d < a: b = a; a = d; c = _h(ii, jj, kk, seed + 3)
                    elif d < b: b = d
        f1o[n] = a * s; edge[n] = (b - a) * s * .5; cid[n] = c
def voronoi(p, scale=1.0, seed=0, jitter=.9, warp=0.0):
    a, b, c = (np.empty(len(p), F) for _ in range(3)); _voronoi(p, float(scale), int(seed), float(jitter), float(warp), a, b, c); return a, b, c
def cracks(p, scale=2.0, depth=.08, width=.05, seed=0, warp=.25): return depth * (1 - smoothstep(0, width, voronoi(p, scale, seed, .9, warp)[1]))

# ---------------------------------------------------------------- lofts: a shaped tube along a spline, with wall space
@jit
def _loft(p, P, T, N, B, S, R, out):
    """out: s, theta, radius, section radius, distance, node parameter."""
    M = len(P)
    for i in range(len(p)):
        best = 1e18; bs = 0; bh = 0.
        for m in range(M - 1):
            ax, ay, az = P[m + 1, 0] - P[m, 0], P[m + 1, 1] - P[m, 1], P[m + 1, 2] - P[m, 2]
            x, y, z = p[i, 0] - P[m, 0], p[i, 1] - P[m, 1], p[i, 2] - P[m, 2]
            h = (x * ax + y * ay + z * az) / (ax * ax + ay * ay + az * az); h = min(max(h, 0.), 1.)
            x -= h * ax; y -= h * ay; z -= h * az; d = x * x + y * y + z * z
            if d < best: best = d; bs = m; bh = h
        m = bs; h = bh; g = 1. - h
        x = p[i, 0] - (P[m, 0] * g + P[m + 1, 0] * h); y = p[i, 1] - (P[m, 1] * g + P[m + 1, 1] * h); z = p[i, 2] - (P[m, 2] * g + P[m + 1, 2] * h)
        u = x * (N[m, 0] * g + N[m + 1, 0] * h) + y * (N[m, 1] * g + N[m + 1, 1] * h) + z * (N[m, 2] * g + N[m + 1, 2] * h)
        v = x * (B[m, 0] * g + B[m + 1, 0] * h) + y * (B[m, 1] * g + B[m + 1, 1] * h) + z * (B[m, 2] * g + B[m + 1, 2] * h)
        a = 0.
        if (m == 0 and h == 0.) or (m == M - 2 and h == 1.):
            k = 0 if h == 0. else M - 1; a = x * T[k, 0] + y * T[k, 1] + z * T[k, 2]
        ru = R[m, 0] * g + R[m + 1, 0] * h if u > 0 else R[m, 1] * g + R[m + 1, 1] * h
        rv = R[m, 2] * g + R[m + 1, 2] * h if v > 0 else R[m, 3] * g + R[m + 1, 3] * h
        e = R[m, 4] * g + R[m + 1, 4] * h; r = np.sqrt(u * u + v * v); q = max(r, 1e-6); cu, cv = abs(u) / q, abs(v) / q
        A = max(cu / ru, 1e-4) ** e; C = max(cv / rv, 1e-4) ** e; rad = (A + C) ** (-1. / e)
        # slope of the section in angle and along the axis keeps the distance honest on ellipses and tapers
        dth = (-A * cv / max(cu, 1e-3) + C * cu / max(cv, 1e-3)) / (A + C)
        along = 0.
        if a == 0.:
            L = S[m + 1] - S[m]; along = ((R[m + 1, 0] - R[m, 0]) * cu + (R[m + 1, 2] - R[m, 2]) * cv) / L
        else: r = np.sqrt(r * r + a * a)
        out[i, 0] = S[m] * g + S[m + 1] * h + a; out[i, 1] = np.arctan2(v, u); out[i, 2] = r; out[i, 3] = rad
        out[i, 4] = (r - rad) / np.sqrt(1. + min(dth * dth, 4.) + along * along); out[i, 5] = m + h

class Loft:
    """Tube through `points` (bottom to top) whose section is a superellipse. Section rows are
    (outer +u, inner -u, front +v, back -v, exponent), one per control point; exponent 2 is round, 4 is nearly square.
    +u follows `u_hint` (default +X, outward for left limbs) and +v follows `v_hint` (default +Z, front), so
    theta 0 = outer, 90 deg = front, 180 = inner, -90 = back. Ends are rounded. wall() turns the skin into a flat drawing
    board: x = metres round the limb, y = metres up it, z = metres out from the skin."""
    def __init__(self, points, sections, nodes=20, u_hint=(1, 0, 0), v_hint=(0, 0, 1)):
        points = np.asarray(points, float); sections = np.array([(*s, 2.2) if len(s) == 4 else s for s in sections], float)
        self.P = spline(points, nodes); knots = np.arange(len(points)); at = np.linspace(0, len(points) - 1, nodes)
        smooth = spline(np.hstack([sections, np.zeros((len(points), 1))]), nodes)[:, :5]; low, high = sections.min(0), sections.max(0)
        self.R = np.clip(smooth, low * .92, high * 1.05); del knots, at
        T = np.gradient(self.P, axis=0); self.T = T / np.linalg.norm(T, axis=1)[:, None]
        N = np.asarray(u_hint, float) - (self.T @ np.asarray(u_hint, float))[:, None] * self.T; self.N = N / np.linalg.norm(N, axis=1)[:, None]
        B = np.asarray(v_hint, float) - (self.T @ np.asarray(v_hint, float))[:, None] * self.T; B -= np.einsum("ij,ij->i", B, self.N)[:, None] * self.N
        self.B = B / np.linalg.norm(B, axis=1)[:, None]; self.S = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(self.P, axis=0), axis=1))])
        self.length = self.S[-1]; self.args = [np.ascontiguousarray(x, np.float64) for x in (self.P, self.T, self.N, self.B, self.S, self.R)]
    def coords(self, p): out = np.empty((len(p), 6), F); _loft(p, *self.args, out); return Wall(out)
    def __call__(self, p): return self.coords(p).d
    def at(self, y, theta_deg, out=0.0):
        """World position on the skin at height y, angle theta, `out` metres proud."""
        i = np.searchsorted(self.S, np.clip(y, 0, self.length - 1e-6), "right") - 1; h = (y - self.S[i]) / (self.S[i + 1] - self.S[i]); mix = lambda a: a[i] * (1 - h) + a[i + 1] * h
        t = np.radians(theta_deg); c, s = np.cos(t), np.sin(t); r = mix(self.R); ru, rv = r[0 if c > 0 else 1], r[2 if s > 0 else 3]
        radius = (max(abs(c) / ru, 1e-4) ** r[4] + max(abs(s) / rv, 1e-4) ** r[4]) ** (-1 / r[4]) + out
        return mix(self.P) + (mix(self.N) * c + mix(self.B) * s) * radius
    def path(self, stations):
        """Smooth curve over the skin through (y, theta_deg, out) stations; for roots and ropes."""
        s = np.array(stations, float); t = spline(s, max(8, len(s) * 6)); return np.array([self.at(*row) for row in t])
class Wall:
    def __init__(self, out): self.s, self.theta, self.r, self.R, self.d, self.node = out.T
    def q(self, theta_deg=0.0, d=None):
        """Wall-space points centred on an angle."""
        a = self.theta - F(np.radians(theta_deg)); a = a - F(2 * np.pi) * np.round(a / F(2 * np.pi)); return np.stack([a * self.R, self.s, self.d if d is None else d], 1).astype(F)
    def take(self, m): w = object.__new__(Wall); [setattr(w, k, v[m]) for k, v in self.__dict__.items()]; return w

@jit
def _rope(p, P, S, N, B, r, strands, twist, thin, out):
    M = len(P); sector = 2 * np.pi / strands
    for i in range(len(p)):
        best = 1e18; bs = 0; bh = 0.
        for m in range(M - 1):
            ax, ay, az = P[m + 1, 0] - P[m, 0], P[m + 1, 1] - P[m, 1], P[m + 1, 2] - P[m, 2]
            x, y, z = p[i, 0] - P[m, 0], p[i, 1] - P[m, 1], p[i, 2] - P[m, 2]
            h = (x * ax + y * ay + z * az) / (ax * ax + ay * ay + az * az); h = min(max(h, 0.), 1.)
            x -= h * ax; y -= h * ay; z -= h * az; d = x * x + y * y + z * z
            if d < best: best = d; bs = m; bh = h
        m = bs; h = bh; g = 1 - h; rad = r[m] * g + r[m + 1] * h; dist = np.sqrt(best)
        if dist > rad * 2.5: out[i] = dist - rad; continue
        x = p[i, 0] - (P[m, 0] * g + P[m + 1, 0] * h); y = p[i, 1] - (P[m, 1] * g + P[m + 1, 1] * h); z = p[i, 2] - (P[m, 2] * g + P[m + 1, 2] * h)
        u = x * (N[m, 0] * g + N[m + 1, 0] * h) + y * (N[m, 1] * g + N[m + 1, 1] * h) + z * (N[m, 2] * g + N[m + 1, 2] * h)
        v = x * (B[m, 0] * g + B[m + 1, 0] * h) + y * (B[m, 1] * g + B[m + 1, 1] * h) + z * (B[m, 2] * g + B[m + 1, 2] * h)
        s = S[m] * g + S[m + 1] * h; a = np.arctan2(v, u) - twist * s; a -= sector * np.round(a / sector); q = np.sqrt(u * u + v * v)
        cx = rad * (1 - thin); x = q * np.cos(a) - cx; y = q * np.sin(a); out[i] = min(np.sqrt(x * x + y * y + max(0., dist - q) ** 2) - rad * thin, dist - rad * (1 - thin))
def rope(p, points, radius, strands=5, twist=.9, thin=.42, bound=True):
    """Bundle of twisted strands along a curve (already smooth, see Loft.path / spline)."""
    P = np.ascontiguousarray(points, np.float64); r = np.ascontiguousarray(np.broadcast_to(radius, (len(P),)), np.float64)
    big = float(r.max()); far = aabb(p, P.min(0) - big, P.max(0) + big); near = far < .8; out = far + F(.2)
    if near.any():
        T = np.gradient(P, axis=0); T /= np.linalg.norm(T, axis=1)[:, None]; n = np.cross(T[0], [.31, .77, .55]); frames = []
        for t in T: n = n - (n @ t) * t; n = n / np.linalg.norm(n); frames.append(n)
        N = np.array(frames); S = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))]); part = np.empty(int(near.sum()), F)
        _rope(np.ascontiguousarray(p[near]), P, S, N, np.cross(T, N), r, strands, float(twist), float(thin), part); out[near] = part
    return out
def tube(p, points, radii): return rope(p, points, radii, 1, 0, 1.0)

# ---------------------------------------------------------------- composition with culling
def add(d, p, lo, hi, make, k=.08, pad=.6):
    """d = smin(d, make(p), k), evaluated only near the box lo..hi. Outside, the box distance stands in."""
    far = aabb(p, _a(lo), _a(hi)); near = far < pad; d = np.minimum(d, far + F(.35 * pad)) if pad else d.copy()
    if near.any():
        q = np.ascontiguousarray(p[near]); value = make(q); base = d[near]; d[near] = smin(base, value, k) if k else np.minimum(base, value)
    return d
def cut(d, p, lo, hi, make, k=.08):
    """d = carve(d, make(p), k), evaluated only inside the box lo..hi."""
    near = aabb(p, _a(lo) - .3, _a(hi) + .3) <= 0; d = d.copy()
    if near.any(): d[near] = carve(d[near], make(np.ascontiguousarray(p[near])), k)
    return d
def refine(d, p, band, make):
    """Replace d by make(p, d) only where |d| < band. Everything finer than `band` belongs in here."""
    near = np.abs(d) < band; d = d.copy()
    if near.any(): d[near] = make(np.ascontiguousarray(p[near]), d[near], near)
    return d

class Grid:
    """A field sampled once, then looked up trilinearly. Used for occlusion, which needs a hundred lookups per vertex."""
    def __init__(self, field, lo, hi, step):
        self.lo = _a(lo); self.step = step; self.n = np.ceil((_a(hi) - self.lo) / step).astype(int) + 1; xs = [np.arange(k) * step + l for k, l in zip(self.n, self.lo)]
        slabs = [np.stack(np.meshgrid(x, xs[1], xs[2], indexing="ij"), -1).reshape(-1, 3).astype(F) for x in np.array_split(xs[0], max(1, self.n[0] // 24))]
        self.v = np.concatenate([field(np.ascontiguousarray(s)) for s in slabs]).reshape(self.n).astype(F)
    def __call__(self, p): out = np.empty(len(p), F); _sample(np.ascontiguousarray(p, F), self.lo, F(self.step), self.v, out); return out
@jit
def _sample(p, lo, step, v, out):
    nx, ny, nz = v.shape
    for i in range(len(p)):
        x, y, z = (p[i, 0] - lo[0]) / step, (p[i, 1] - lo[1]) / step, (p[i, 2] - lo[2]) / step; cx, cy, cz = min(max(x, 0.), nx - 1.001), min(max(y, 0.), ny - 1.001), min(max(z, 0.), nz - 1.001)
        extra = (abs(x - cx) + abs(y - cy) + abs(z - cz)) * step; a, b, c = int(cx), int(cy), int(cz); x, y, z = cx - a, cy - b, cz - c
        lowx = (v[a, b, c] * (1 - x) + v[a + 1, b, c] * x) * (1 - y) + (v[a, b + 1, c] * (1 - x) + v[a + 1, b + 1, c] * x) * y
        high = (v[a, b, c + 1] * (1 - x) + v[a + 1, b, c + 1] * x) * (1 - y) + (v[a, b + 1, c + 1] * (1 - x) + v[a + 1, b + 1, c + 1] * x) * y
        out[i] = lowx * (1 - z) + high * z + extra

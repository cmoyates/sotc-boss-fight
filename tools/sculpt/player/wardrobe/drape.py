"""
Drapes garments over the Ringer's body: position-based cloth on a structured sheet, solved coarse to fine.

A garment is a sheet of `columns` x `rows` particles (columns run round the limb and close on themselves if `wrap`). Its pattern says how
wide and how long the cloth is; where that is more than the body needs, it buckles, and those are the folds. Nothing here is drawn by hand.
"""
import numpy as np
from numba import njit

F = np.float64

class Solid:
    """A signed distance field sampled on a grid, so that the solver can ask it cheaply."""
    def __init__(self, field, low, high, step=.006):
        self.low, self.step = np.asarray(low, F), step; size = np.ceil((np.asarray(high, F) - self.low) / step).astype(int) + 1
        axes = [self.low[i] + np.arange(size[i]) * step for i in range(3)]; points = np.stack(np.meshgrid(*axes, indexing="ij"), -1).reshape(-1, 3).astype(np.float32)
        self.values = np.concatenate([field(part) for part in np.array_split(points, max(1, len(points) // 200000))]).reshape(size).astype(F)

@njit(cache=True, fastmath=True)
def _sample(values, low, step, x, y, z):
    gx, gy, gz = (x - low[0]) / step, (y - low[1]) / step, (z - low[2]) / step; nx, ny, nz = values.shape
    gx = min(max(gx, 0.), nx - 1.001); gy = min(max(gy, 0.), ny - 1.001); gz = min(max(gz, 0.), nz - 1.001); i, j, k = int(gx), int(gy), int(gz); a, b, c = gx - i, gy - j, gz - k
    v = values
    c00 = v[i, j, k] * (1 - a) + v[i + 1, j, k] * a; c10 = v[i, j + 1, k] * (1 - a) + v[i + 1, j + 1, k] * a; c01 = v[i, j, k + 1] * (1 - a) + v[i + 1, j, k + 1] * a; c11 = v[i, j + 1, k + 1] * (1 - a) + v[i + 1, j + 1, k + 1] * a
    return (c00 * (1 - b) + c10 * b) * (1 - c) + (c01 * (1 - b) + c11 * b) * c

@njit(cache=True, fastmath=True)
def _collide(p, q, free, values, low, step, gap, friction, wall):
    e = step
    for i in range(len(p)):
        if not free[i]: continue
        x, y, z = p[i]; d = _sample(values, low, step, x, y, z) - gap
        if d < 0:
            nx = _sample(values, low, step, x + e, y, z) - _sample(values, low, step, x - e, y, z); ny = _sample(values, low, step, x, y + e, z) - _sample(values, low, step, x, y - e, z); nz = _sample(values, low, step, x, y, z + e) - _sample(values, low, step, x, y, z - e)
            n = np.sqrt(nx * nx + ny * ny + nz * nz) + 1e-9; nx /= n; ny /= n; nz /= n; p[i, 0] -= nx * d; p[i, 1] -= ny * d; p[i, 2] -= nz * d
            for a in range(3): q[i, a] += (p[i, a] - q[i, a]) * friction
        if wall != 0 and p[i, 0] * wall < gap: p[i, 0] = gap * wall

@njit(cache=True, fastmath=True)
def _links(p, weight, a, b, rest, stiff):
    for k in range(len(a)):
        i, j = a[k], b[k]; w = weight[i] + weight[j]
        if w == 0: continue
        dx, dy, dz = p[j, 0] - p[i, 0], p[j, 1] - p[i, 1], p[j, 2] - p[i, 2]; d = np.sqrt(dx * dx + dy * dy + dz * dz) + 1e-9; c = (d - rest[k]) / d / w * stiff[k]
        p[i, 0] += dx * c * weight[i]; p[i, 1] += dy * c * weight[i]; p[i, 2] += dz * c * weight[i]; p[j, 0] -= dx * c * weight[j]; p[j, 1] -= dy * c * weight[j]; p[j, 2] -= dz * c * weight[j]

@njit(cache=True, fastmath=True)
def _apart(p, weight, columns, rows, wrap, reach):
    """Keeps layers of one sheet from passing through each other."""
    n = len(p); size = 1 << 17; head = np.full(size, -1, np.int64); following = np.full(n, -1, np.int64); cell = np.empty((n, 3), np.int64)
    for i in range(n):
        for a in range(3): cell[i, a] = int(np.floor(p[i, a] / reach))
        h = (cell[i, 0] * 73856093 ^ cell[i, 1] * 19349663 ^ cell[i, 2] * 83492791) & (size - 1); following[i] = head[h]; head[h] = i
    for i in range(n):
        ci, ri = i // rows, i % rows
        for dx in range(-1, 2):
            for dy in range(-1, 2):
                for dz in range(-1, 2):
                    h = ((cell[i, 0] + dx) * 73856093 ^ (cell[i, 1] + dy) * 19349663 ^ (cell[i, 2] + dz) * 83492791) & (size - 1); j = head[h]
                    while j >= 0:
                        if j > i:
                            cj, rj = j // rows, j % rows; dc = abs(ci - cj)
                            if wrap: dc = min(dc, columns - dc)
                            if dc > 2 or abs(ri - rj) > 2:
                                x, y, z = p[j, 0] - p[i, 0], p[j, 1] - p[i, 1], p[j, 2] - p[i, 2]; d = np.sqrt(x * x + y * y + z * z) + 1e-9; w = weight[i] + weight[j]
                                if d < reach and w > 0:
                                    c = (d - reach) / d / w * .5
                                    p[i, 0] += x * c * weight[i]; p[i, 1] += y * c * weight[i]; p[i, 2] += z * c * weight[i]; p[j, 0] -= x * c * weight[j]; p[j, 1] -= y * c * weight[j]; p[j, 2] -= z * c * weight[j]
                        j = following[j]

@njit(cache=True, fastmath=True)
def _advance(p, q, weight, gravity, keep, dt, push):
    for i in range(len(p)):
        if weight[i] == 0: continue
        for a in range(3):
            now = p[i, a]; p[i, a] = now + (now - q[i, a]) * keep + (gravity[a] + push[i, a]) * dt * dt; q[i, a] = now

def build_links(columns, rows, wrap, across, down, bend, slack=None, shear=.35):
    """across(row fraction) and down(column fraction, row fraction) are rest lengths in metres of one step of the sheet."""
    index = np.arange(columns * rows).reshape(columns, rows); groups = []
    v = np.linspace(0, 1, rows); u = np.arange(columns) / (columns if wrap else columns - 1); wide = np.broadcast_to(across(v) / (columns if wrap else columns - 1), (columns, rows)); long = down(u[:, None], v[None]) / (rows - 1) * np.ones((columns, rows))
    if slack is not None: wide, long = wide * slack, long * slack
    def add(shift_c, shift_r, rest, stiffness):
        c = np.arange(columns if wrap else columns - shift_c); r = np.arange(max(0, -shift_r), rows - max(0, shift_r)); a = index[np.ix_(c, r)]; b = index[np.ix_((c + shift_c) % columns, r + shift_r)]; rest = rest[np.ix_(c, r)]
        colour = (c // max(1, shift_c))[:, None] % 2 * 1 + ((r // max(1, abs(shift_r)))[None] % 2) * 2
        for k in range(4): m = np.broadcast_to(colour == k, a.shape); groups.append((a[m], b[m], rest[m], np.full(m.sum(), stiffness)))
    add(1, 0, wide, 1.); add(0, 1, long, 1.); diagonal = np.hypot(wide, long); add(1, 1, diagonal, shear); add(1, -1, diagonal, shear); add(2, 0, wide * 2, bend); add(0, 2, long * 2, bend); add(4, 0, wide * 4, bend * .5); add(0, 4, long * 4, bend * .5)
    return tuple(np.concatenate([g[i] for g in groups]) for i in range(4))

def refine(points, wrap):
    """Doubles the sheet with a smooth interpolation."""
    from scipy.ndimage import zoom
    def twice(p, axis, closed):
        p = np.moveaxis(p, axis, 0); n = len(p)
        if closed: a, b, c, d = np.roll(p, 1, 0), p, np.roll(p, -1, 0), np.roll(p, -2, 0); out = np.empty((2 * n,) + p.shape[1:]); out[::2] = p; out[1::2] = (-a + 9 * b + 9 * c - d) / 16
        else:
            e = np.concatenate([2 * p[:1] - p[1:2], p, 2 * p[-1:] - p[-2:-1]]); out = np.empty((2 * n - 1,) + p.shape[1:]); out[::2] = p; out[1::2] = (-e[:-3] + 9 * e[1:-2] + 9 * e[2:-1] - e[3:]) / 16
        return np.moveaxis(out, 0, axis)
    return twice(twice(points, 0, wrap), 1, False)

def drape(start, wrap, across, down, pins, solid, levels=(500, 260, 140), iterations=(24, 24, 24), bend=(.3, .3, .2), gap=.002, gravity=(0, -2.4, 0), friction=.35, wall=0, noise=.004, seed=1, thick=.0035, keep=.97, push=None, worn=.0):
    """
    start(u, v) gives the first guess at the coarsest level as an array; pins(u, v) -> (mask, positions) or None says what is sewn or tied down.
    Each level doubles the resolution of the one before.
    """
    p = np.asarray(start, F).copy(); rng = np.random.default_rng(seed); from scipy.ndimage import gaussian_filter
    p += np.stack([gaussian_filter(rng.normal(size=p.shape[:2]), 1.2, mode="wrap" if wrap else "nearest") for _ in range(3)], -1) * noise * 2.5
    # Worn cloth is not even: knees and elbows have pushed it out, other places have shrunk.
    from scipy.ndimage import zoom; patches = rng.normal(size=(12, 9)); patches = np.concatenate([patches, patches[:1]]) if wrap else patches
    for level, steps in enumerate(levels):
        if level: p = refine(p, wrap)
        columns, rows = p.shape[:2]; u = np.arange(columns) / (columns if wrap else columns - 1); v = np.linspace(0, 1, rows); mask, held = pins(u, v, p); weight = np.where(mask, 0., 1.).ravel(); flat = p.reshape(-1, 3).copy(); flat[mask.ravel()] = held[mask]
        a, b, rest, stiff = build_links(columns, rows, wrap, across, down, bend[level], 1 + worn * zoom(patches, (columns / patches.shape[0], rows / patches.shape[1]), order=3, mode="nearest", grid_mode=False)[:columns, :rows]); old = flat.copy(); dt = 1 / 110 / 2 ** level; wind = np.zeros_like(flat) if push is None else push(u, v).reshape(-1, 3)
        for step in range(steps):
            settle = step / steps; _advance(flat, old, weight, np.asarray(gravity, F), keep if settle < .75 else .8, dt, wind)
            for k in range(iterations[level]):
                _links(flat, weight, a, b, rest, stiff)
                if k % 3 == 2 or k == iterations[level] - 1: _collide(flat, old, weight > 0, solid.values, solid.low, solid.step, gap, friction, wall)
            if step % 3 == 0 and level: _apart(flat, weight, columns, rows, wrap, max(thick, min(.0085, rest[: 4].mean() * 1.4)))
        p = flat.reshape(columns, rows, 3)
    return p

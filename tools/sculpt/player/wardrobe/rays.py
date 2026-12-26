"""Ambient occlusion by short rays against triangles in a uniform grid."""
import numpy as np
from numba import njit, prange, set_num_threads
set_num_threads(6)

@njit(cache=True)
def _bin(low, high, size, cells):
    count = np.zeros(cells[0] * cells[1] * cells[2] + 1, np.int64)
    for turn in range(2):
        if turn: start = np.cumsum(count); start = np.concatenate((np.zeros(1, np.int64), start[:-1])); fill = start.copy(); items = np.empty(count.sum(), np.int64)
        for t in range(len(low)):
            for i in range(low[t, 0], high[t, 0] + 1):
                for j in range(low[t, 1], high[t, 1] + 1):
                    for k in range(low[t, 2], high[t, 2] + 1):
                        c = (i * cells[1] + j) * cells[2] + k
                        if turn: items[fill[c]] = t; fill[c] += 1
                        else: count[c] += 1
    return start, items

@njit(parallel=True, fastmath=True, cache=True)
def _trace(points, normals, directions, base, e1, e2, origin, size, cells, start, items, reach, lift):
    out = np.zeros(len(points), np.float32)
    for q in prange(len(points)):
        n0, n1, n2 = normals[q]; s = 1. if n2 >= 0 else -1.; a = -1. / (s + n2); b = n0 * n1 * a; t0, t1, t2 = 1 + s * n0 * n0 * a, s * b, -s * n0; b0, b1, b2 = b, s + n1 * n1 * a, -n1; turn = (q * 2.399963) % 6.2831853; ct, st = np.cos(turn), np.sin(turn); total = 0.
        for r in range(len(directions)):
            x, y, z = directions[r]; x, y = x * ct - y * st, x * st + y * ct; d0, d1, d2 = t0 * x + b0 * y + n0 * z, t1 * x + b1 * y + n1 * z, t2 * x + b2 * y + n2 * z
            o0, o1, o2 = points[q, 0] + n0 * lift, points[q, 1] + n1 * lift, points[q, 2] + n2 * lift; g0, g1, g2 = (o0 - origin[0]) / size, (o1 - origin[1]) / size, (o2 - origin[2]) / size; i, j, k = int(np.floor(g0)), int(np.floor(g1)), int(np.floor(g2))
            si, sj, sk = (1 if d0 > 0 else -1), (1 if d1 > 0 else -1), (1 if d2 > 0 else -1); f0, f1, f2 = size / max(abs(d0), 1e-9), size / max(abs(d1), 1e-9), size / max(abs(d2), 1e-9)
            m0, m1, m2 = ((i + (si > 0)) - g0) * si * f0, ((j + (sj > 0)) - g1) * sj * f1, ((k + (sk > 0)) - g2) * sk * f2; best = reach; travelled = 0.
            while travelled < best and 0 <= i < cells[0] and 0 <= j < cells[1] and 0 <= k < cells[2]:
                c = (i * cells[1] + j) * cells[2] + k
                for h in range(start[c], start[c + 1]):
                    t = items[h]; p0, p1, p2 = d1 * e2[t, 2] - d2 * e2[t, 1], d2 * e2[t, 0] - d0 * e2[t, 2], d0 * e2[t, 1] - d1 * e2[t, 0]; det = e1[t, 0] * p0 + e1[t, 1] * p1 + e1[t, 2] * p2
                    if abs(det) < 1e-14: continue
                    v0, v1, v2 = o0 - base[t, 0], o1 - base[t, 1], o2 - base[t, 2]; u = (v0 * p0 + v1 * p1 + v2 * p2) / det
                    if u < 0 or u > 1: continue
                    w0, w1, w2 = v1 * e1[t, 2] - v2 * e1[t, 1], v2 * e1[t, 0] - v0 * e1[t, 2], v0 * e1[t, 1] - v1 * e1[t, 0]; v = (d0 * w0 + d1 * w1 + d2 * w2) / det
                    if v < 0 or u + v > 1: continue
                    l = (e2[t, 0] * w0 + e2[t, 1] * w1 + e2[t, 2] * w2) / det
                    if 1e-6 < l < best: best = l
                if m0 < m1 and m0 < m2: travelled = m0; m0 += f0; i += si
                elif m1 < m2: travelled = m1; m1 += f1; j += sj
                else: travelled = m2; m2 += f2; k += sk
            total += min(1., (best / reach) ** .7)
        out[q] = total / len(directions)
    return out

class Occluder:
    def __init__(self, vertices, tris, size=.009):
        v = np.asarray(vertices, np.float64); corners = v[tris]; self.origin = v.min(0) - size; self.size = size; self.cells = np.ceil((v.max(0) + size - self.origin) / size).astype(np.int64) + 1; self.base, self.e1, self.e2 = corners[:, 0].copy(), corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0]
        self.start, self.items = _bin(((corners.min(1) - self.origin) / size).astype(np.int64), ((corners.max(1) - self.origin) / size).astype(np.int64), size, self.cells)
    def openness(self, points, normals, rays=36, reach=.11, lift=.0022):
        i = np.arange(rays) + .5; r, a = np.sqrt(i / rays), i * 2.399963; directions = np.stack([r * np.cos(a), r * np.sin(a), np.sqrt(1 - i / rays)], 1); return _trace(np.asarray(points, np.float64), np.asarray(normals, np.float64), directions, self.base, self.e1, self.e2, self.origin, self.size, self.cells, self.start, self.items, reach, lift)

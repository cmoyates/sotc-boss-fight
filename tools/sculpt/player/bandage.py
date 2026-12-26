"""
Bandages as real strips: a flat band wound round a smooth limb, each turn lying on the last, with crisp edges a voxel grid cannot hold.

A strip is laid on the surface of `limb` (a field) by marching out from the axis a->b. Every turn's upper edge lies on the turn before it
and throws a thin shadow there; the lower edge disappears below the next one.
"""
import numpy as np
F = np.float32

def frame(a, b, forward):
    axis = (b - a) / np.linalg.norm(b - a); side = np.cross(axis, forward); side /= np.linalg.norm(side); return axis, side, np.cross(side, axis)

def surface_radius(limb, origin, direction, far=.1):
    low, high = np.zeros(len(origin), F), np.full(len(origin), far, F)
    for _ in range(16):
        middle = (low + high) * .5; inside = limb((origin + direction * middle[:, None]).astype(F)) < 0
        low, high = np.where(inside, middle, low), np.where(inside, high, middle)
    return (low + high) * .5

class Strips:
    """Collects vertices, normals, shades and triangles."""
    def __init__(self): self.v, self.n, self.s, self.t, self.count = [], [], [], [], 0
    def grid(self, points, normals, shades):
        """points: rows x columns x 3. Faces look along the normals."""
        rows, columns = points.shape[:2]; index = np.arange(rows * columns).reshape(rows, columns) + self.count
        a, b, c, d = index[:-1, :-1].ravel(), index[:-1, 1:].ravel(), index[1:, 1:].ravel(), index[1:, :-1].ravel()
        facing = np.einsum("ij,ij->i", np.cross((points[:-1, 1:] - points[:-1, :-1]).reshape(-1, 3), (points[1:, :-1] - points[:-1, :-1]).reshape(-1, 3)), normals[:-1, :-1].reshape(-1, 3))
        flip = facing.sum() < 0; tris = np.concatenate([np.stack([a, b, c], 1), np.stack([a, c, d], 1)])
        self.t.append(tris[:, ::-1] if flip else tris); self.v.append(points.reshape(-1, 3)); self.n.append(normals.reshape(-1, 3)); self.s.append(np.broadcast_to(shades, (rows, columns)).ravel()); self.count += rows * columns
    def merged(self): return np.concatenate(self.v).astype(F), np.concatenate(self.n).astype(F), np.concatenate(self.s).astype(F), np.concatenate(self.t).astype(np.int64)

def wind(out: Strips, limb, a, b, forward, seed, width=.036, pitch=.0235, segments=20, tail=.085):
    """One long band from a to b, and a loose end where it stops."""
    axis, side, ahead = frame(a, b, forward); length = np.linalg.norm(b - a); rng = np.random.default_rng(seed)
    turns = length / pitch; angle = np.linspace(0, turns * 2 * np.pi, int(turns * segments) + 1); lap = angle / (2 * np.pi)
    # The hand that winds it is not a machine: tilt and spacing wander from turn to turn.
    knots = np.arange(int(turns) + 3); smooth = lambda amount: np.interp(lap, knots, rng.normal(0, amount, len(knots)))
    lean, phase, drift, tone = .30 + smooth(.16), .8 + smooth(.5), smooth(.0045), .80 + smooth(.11)
    direction = np.cos(angle)[:, None] * side + np.sin(angle)[:, None] * ahead
    rough = surface_radius(limb, a + axis * (lap * pitch)[:, None], direction)
    centre = lap * pitch + drift + lean * rough * np.cos(angle - phase); overlap = 1 - pitch / width
    # Across the band: folded edge, its lit rim, the body, the shadow of the next turn, and what lies below it.
    across = np.array([-.5, -.47, -.36, .0, .5 - overlap - .10, .5 - overlap - .01, .5]); lifted = np.array([.0032, .0034, .0032, .0024, .0017, .0014, .0012]); shade = np.array([.55, 1.0, .97, .95, .90, .34, .25])
    rows = len(angle); points = np.empty((rows, len(across), 3)); normals = np.empty_like(points)
    for column, (offset, lift) in enumerate(zip(across, lifted)):
        along = centre + offset * width; radius = surface_radius(limb, a + axis * along[:, None], direction); points[:, column] = a + axis * along[:, None] + direction * (radius + lift)[:, None]
    # Shade like the limb itself: the band is flat along its width and round about the leg.
    down = points[:, -1] - points[:, 1]; around = np.gradient(points[:, 3], axis=0); face = np.cross(down, around); face *= np.sign(np.einsum("ij,ij->i", face, direction))[:, None]; face /= np.linalg.norm(face, axis=1)[:, None]
    normals[:] = face[:, None]; tint = np.clip(shade[None] * tone[:, None], 0, 1); out.grid(points, normals, tint)
    # The cut upper edge, seen as a thin dark line.
    rim = np.stack([points[:, 0] - direction * .0026, points[:, 0]], 1); out.grid(rim, np.broadcast_to((-axis)[None, None], rim.shape), .18)
    if tail:
        # The loose end leaves tangentially, hangs and curls away a little.
        at = int(rows * .62) + int(rng.integers(0, segments)); start, outward = points[at, 3], direction[at]; tangent = around[at] / np.linalg.norm(around[at]); steps = np.linspace(0, 1, 7)[:, None]
        spine = start + outward * (.004 + .013 * steps ** 2) + tangent * tail * .55 * np.sin(steps * 1.3) + axis * tail * .8 * steps ** 1.6; half = width * .42 * (1 - .25 * steps); across_tail = np.cross(np.gradient(spine, axis=0), outward); across_tail /= np.linalg.norm(across_tail, axis=1)[:, None]
        sheet = np.stack([spine - across_tail * half, spine, spine + across_tail * half * .9], 1); up = np.broadcast_to(outward[None, None], sheet.shape)
        out.grid(sheet + outward * .0008, up, .95); out.grid(sheet - outward * .0008, -up, .4)

"""One rigid part of the Tenor: up to four material fields in creature space, moss, bounds. Everything the baker,
the viewer and the pose preview need to know about a part."""
from __future__ import annotations
import sys
from dataclasses import dataclass, field as dfield
from typing import Callable
import numpy as np
from fast import *
import anatomy

BIG = 1e6
def head(bone): return np.array(anatomy.BONES[bone]["head"], float)

@dataclass
class Piece:
    name: str
    bone: str
    lo: list
    hi: list
    stone: Callable | None = None
    bronze: Callable | None = None
    root: Callable | None = None
    wood: Callable | None = None
    voxel: float = .11
    #: 0 bare .. 1 lush
    moss: float = .5
    seed: int = 0
    origin: list | None = None
    #: R twins evaluate the L sculpt (with their own seed) through a mirror
    flip: bool = False
    collision_voxel: float = .28
    #: tops of blocks grow a cushion this thick
    cushion: float = .11
    #: [(polyline, radius)]: climbing routes. Moss hangs thick here even on sheer faces, so the way up looks holdable
    trails: list = dfield(default_factory=list)
    #: p -> 0..1, stone freshly broken (under fallen armour, inside sockets); painted as material BONE
    fresh: Callable | None = None
    #: p -> 0..1, kept clear of moss except along trails
    bare: Callable | None = None
    #: share of the fine mesh's triangles kept; None = the baker's default
    share: float | None = None
    #: nothing, not even moss, grows below this height (soles)
    floor: float | None = None

    def __post_init__(self):
        if self.origin is None: self.origin = head(self.bone).tolist()
        if self.flip: self.lo, self.hi = [-self.hi[0], *self.lo[1:]], [-self.lo[0], *self.hi[1:]]
    def _local(self, p): p = np.ascontiguousarray(p, F); return mirrored(p) if self.flip else p
    def _materials(self, q):
        return [(m, f(q)) for m, f in ((STONE, self._mossy), (BRONZE, self.bronze), (ROOT, self.root), (WOOD, self.wood)) if f and (m != STONE or self.stone)]
    def trail(self, q):
        t = np.zeros(len(q), F)
        for path, radius in self.trails:
            lo, hi = path.min(0) - radius, path.max(0) + radius; near = aabb(q, lo, hi) <= 0
            if near.any(): d = tube(np.ascontiguousarray(q[near]), path, .01); t[near] = np.maximum(t[near], 1 - smoothstep(radius * .45, radius, d))
        return t * np.clip(.72 + .75 * fbm(q, 1.1, 2, seed=self.seed + 96), 0, 1) if len(self.trails) else t
    def moss_mask(self, q, up, trail=0):
        """Moss likes ledges, hollows and the back of the creature, and comes in ragged patches."""
        patch = fbm(q, 2.6, 3, seed=self.seed + 90) + .35 * noise(q, .5, self.seed + 91); lee = np.clip(-q[:, 2] * .02, -.12, .14)
        if self.bare: lee = lee - self.bare(q) * 1.2 * (1 - np.minimum(trail * 1.4, 1))
        return smoothstep(.42, .72, up * .95 + patch * .42 + lee + (self.moss - .5) * .9 + trail * .85)
    def _mossy(self, q):
        d = self.stone(q)
        if self.moss <= 0 or not self.cushion: return d
        def grow(p, base, near):
            up = np.clip((self.stone(p + _up) - base) / .3, 0, 1); trail = self.trail(p); lump = .6 + .5 * noise(p, .45, self.seed + 92) + .35 * noise(p, 1.3, self.seed + 93)
            return base - self.cushion * self.moss_mask(p, up, trail) * np.maximum(smoothstep(.5, .9, up), trail * 1.5) * lump
        d = refine(d, q, .3, grow); return d if self.floor is None else np.maximum(d, self.floor - q[:, 1])
    def material(self, p):
        q = self._local(p); found = self._materials(q); return self._scarred(q, np.array([m for m, _ in found])[np.stack([d for _, d in found]).argmin(0)])
    def _scarred(self, q, ids): return np.where((self.fresh(q) > .5) & (ids == STONE), BONE, ids) if self.fresh else ids
    def seam(self, p):
        """Difference between stone and the nearest other material: zero where they meet."""
        found = self._materials(self._local(p)); stone = [d for m, d in found if m == STONE]; rest = [d for m, d in found if m != STONE]
        return (stone[0] - np.minimum.reduce(rest)).astype(F) if stone and rest else np.full(len(p), 9., F)
    def field(self, p):
        q = self._local(p); return np.minimum.reduce([d for _, d in self._materials(q)]).astype(F)
    def paint(self, p, n, ao, cavity):
        q = self._local(p); found = self._materials(q); values = np.stack([d for _, d in found]); ids = np.array([m for m, _ in found])[values.argmin(0)]
        up = np.clip(n[:, 1], 0, 1); trail = self.trail(q); moss = self.moss_mask(q, up, trail) * np.maximum(smoothstep(.15, .6, up), trail)
        drip = smoothstep(.25, .6, fbm(q, (.7, 5., .7), 3, seed=self.seed + 95) + .5 * (1 - ao) + np.clip(-q[:, 2] * .015, -.1, .12) + (self.moss - .75) * .8) * smoothstep(-.5, .1, n[:, 1]) * .42
        if self.bare: drip = drip * (1 - .7 * self.bare(q))
        moss = np.maximum(moss, drip) if self.moss > 0 else moss * 0
        ids = self._scarred(q, ids); moss = np.where(ids == BONE, 0, moss)
        return dict(material=ids, moss=np.where((ids == STONE) | (ids == BONE), moss, np.where(ids == BRONZE, moss * .08, moss * .5)))
_up = np.array([0, .3, 0], F)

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

    def __post_init__(self):
        if self.origin is None: self.origin = head(self.bone).tolist()
        if self.flip: self.lo, self.hi = [-self.hi[0], *self.lo[1:]], [-self.lo[0], *self.hi[1:]]
    def _local(self, p): p = np.ascontiguousarray(p, F); return mirrored(p) if self.flip else p
    def _materials(self, q):
        return [(m, f(q)) for m, f in ((STONE, self._mossy), (BRONZE, self.bronze), (ROOT, self.root), (WOOD, self.wood)) if f and (m != STONE or self.stone)]
    def moss_mask(self, q, up):
        """Moss likes ledges, hollows and the back of the creature, and comes in ragged patches."""
        patch = fbm(q, 2.6, 3, seed=self.seed + 90) + .35 * noise(q, .5, self.seed + 91); lee = np.clip(-q[:, 2] * .02, -.12, .14)
        return smoothstep(.42, .72, up * .95 + patch * .42 + lee + (self.moss - .5) * .9)
    def _mossy(self, q):
        d = self.stone(q)
        if self.moss <= 0 or not self.cushion: return d
        def grow(p, base, near):
            up = np.clip((self.stone(p + _up) - base) / .3, 0, 1); lump = .6 + .5 * noise(p, .45, self.seed + 92) + .35 * noise(p, 1.3, self.seed + 93)
            return base - self.cushion * self.moss_mask(p, up) * smoothstep(.5, .9, up) * lump
        return refine(d, q, .3, grow)
    def field(self, p):
        q = self._local(p); return np.minimum.reduce([d for _, d in self._materials(q)]).astype(F)
    def paint(self, p, n, ao, cavity):
        q = self._local(p); found = self._materials(q); values = np.stack([d for _, d in found]); ids = np.array([m for m, _ in found])[values.argmin(0)]
        up = np.clip(n[:, 1], 0, 1); moss = self.moss_mask(q, up) * smoothstep(.15, .6, up)
        drip = smoothstep(.25, .6, fbm(q, (.7, 5., .7), 3, seed=self.seed + 95) + .5 * (1 - ao) + np.clip(-q[:, 2] * .015, -.1, .12) + (self.moss - .75) * .8) * smoothstep(-.5, .1, n[:, 1]) * .55
        moss = np.maximum(moss, drip) if self.moss > 0 else moss * 0
        return dict(material=ids, moss=np.where(ids == STONE, moss, np.where(ids == BRONZE, moss * .08, moss * .5)))
_up = np.array([0, .3, 0], F)

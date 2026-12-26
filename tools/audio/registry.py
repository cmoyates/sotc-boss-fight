"""Catalogue of everything that gets rendered. A recipe is a function (rng, variant) -> samples."""
from __future__ import annotations

import inspect
import zlib
from dataclasses import dataclass, field
from typing import Callable

import numpy as np


@dataclass
class Recipe:
    group: str
    bank: str
    render: Callable
    variants: int = 1
    loop: bool = False
    #: Clips that share a family keep their relative levels: they are all measured against the loudest one.
    family: str | None = None
    tags: dict = field(default_factory=dict)

    def clip_names(self) -> list[str]:
        return [f"{self.group}/{i}" for i in range(self.variants)]

    def fingerprint(self) -> int:
        # The whole module: recipes lean on helpers beside them.
        return zlib.crc32(inspect.getsource(inspect.getmodule(self.render)).encode())


RECIPES: dict[str, Recipe] = {}


def sound(group: str, bank: str, variants: int = 1, loop: bool = False, family: str | None = None, **tags):
    def wrap(function):
        RECIPES[group] = Recipe(group, bank, function, variants, loop, family, tags)
        return function
    return wrap


def generator_for(name: str) -> np.random.Generator:
    return np.random.default_rng(zlib.crc32(name.encode()))

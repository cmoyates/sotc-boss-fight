"""Creature anatomy shared with the game (src/creature/anatomy.json), with R bones expanded from L."""
import json, pathlib

ROOT = pathlib.Path(__file__).resolve().parents[2]
RAW = json.loads((ROOT / "src/creature/anatomy.json").read_text())
BONES = {b["name"]: b for b in RAW["bones"]}
for _b in list(BONES.values()):
    if _b["name"].endswith("L"):
        parent = _b["parent"]
        name = _b["name"][:-1] + "R"
        BONES[name] = {**_b, "name": name, "parent": parent[:-1] + "R" if parent.endswith("L") else parent,
                       "head": [-_b["head"][0], *_b["head"][1:]], "tail": [-_b["tail"][0], *_b["tail"][1:]]}
STAYS = RAW["stays"]
EYES = RAW["eyes"]

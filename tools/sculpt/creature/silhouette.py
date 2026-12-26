"""Black on white test: does the outline alone say who this is, and which armour and stays are gone?
Captures front, side and back at 500, 200 and 60 m through a 55 degree lens at 1080p, whole and stripped, and crops each
at true pixel size (then enlarges the crop so it can be judged side by side).

    .venv/bin/python tools/sculpt/creature/silhouette.py [final|draft] [out.png]
"""
import os, pathlib, subprocess, sys
from PIL import Image, ImageOps

quality = sys.argv[1] if len(sys.argv) > 1 else "final"; out = sys.argv[2] if len(sys.argv) > 2 else "progress/tenor-silhouette.png"
sides, distances, states = ("front", "side", "back"), (500, 200, 60), ("plates", "drawn"); folder = pathlib.Path(".tmp/ink")
shots = [f"ink_{side}_{distance}:rest:ink:{state}" for state in states for distance in distances for side in sides]
url = f"http://127.0.0.1:5204/tools/sculpt/creature/viewer.html?capture&quality={quality}"
subprocess.run(["bun", "tools/capture.ts", "--url", url, "--scenario", "tools/sculpt/creature/shots.ts", "--out", str(folder), "--size", "1920x1080"], env={**os.environ, "SHOTS": ",".join(shots)}, check=True, capture_output=True)
tile = 330; sheet = Image.new("L", (tile * 6, tile * 3), 255)
for s, state in enumerate(states):
    for row, distance in enumerate(distances):
        for column, side in enumerate(sides):
            image = Image.open(folder / f"ink_{side}_{distance}-rest-ink-{state}.png").convert("L"); left, top, right, bottom = ImageOps.invert(image).getbbox(); half = max(right - left, bottom - top) // 2 + 3; cx, cy = (left + right) // 2, (top + bottom) // 2
            crop = image.crop((cx - half, cy - half, cx + half, cy + half)); print(state, distance, side, f"{bottom - top} px tall"); sheet.paste(crop.resize((tile - 8, tile - 8), Image.NEAREST if half * 2 < tile else Image.LANCZOS), ((s * 3 + column) * tile + 4, row * tile + 4))
sheet.save(out); print(out)

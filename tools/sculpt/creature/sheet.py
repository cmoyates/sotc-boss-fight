"""Captures a list of views through shots.ts and tiles them into one contact sheet (needs vite on port 5204).

    sheet.py draft 700x800 4 500 front,side:walk,face:rest:back [out.jpg]
             quality size columns tile-width shots
"""
import os, pathlib, subprocess, sys
from PIL import Image

quality, size, columns, width, shots = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4]), sys.argv[5]
out = sys.argv[6] if len(sys.argv) > 6 else ".tmp/sheet.jpg"
flags = "".join("&" + f for f in sys.argv[7:])
folder = pathlib.Path(".tmp/shots")
url = f"http://127.0.0.1:5204/tools/sculpt/creature/viewer.html?capture&quality={quality}{flags}"
result = subprocess.run(["bun", "tools/capture.ts", "--url", url, "--scenario", "tools/sculpt/creature/shots.ts", "--out", str(folder), "--size", size],
                        env={**os.environ, "SHOTS": shots}, capture_output=True, text=True)
print("\n".join(line for line in (result.stdout + result.stderr).splitlines() if not line.startswith("shot"))[:3000])
images = []
for item in shots.split(","):
    view, pose, light, plates = (item.split(":") + ["rest", "key", "plates"][item.count(":"):])[:4]
    image = Image.open(folder / f"{view}-{pose}-{light}-{plates}.png").convert("RGB")
    images.append(image.resize((width, round(image.height * width / image.width)), Image.LANCZOS))
height, rows = images[0].height, -(-len(images) // columns)
sheet = Image.new("RGB", (width * columns, height * rows))
for k, image in enumerate(images): sheet.paste(image, (k % columns * width, k // columns * height))
sheet.save(out, quality=90)

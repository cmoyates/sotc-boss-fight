"""preview.py <out.png> [angles] [centre y] [span]: everything that is cloth or strap, dressed on the figure, without a GPU."""
import sys
from sheets import *
from look import look
out = sys.argv[1]; angles = [float(a) for a in (sys.argv[2] if len(sys.argv) > 2 else "0,30,90,180").split(",")]; height, span = (float(sys.argv[i]) if len(sys.argv) > i else d for i, d in ((3, .95), (4, 2.)))
SHEETS = dict(sash=(sash_sheet, True, SASH), belt=(belt_sheet, True, LEATHER), strap=(strap_sheet, True, LEATHER), tail0=(lambda: tail_sheet(0), False, SASH), tail1=(lambda: tail_sheet(1), False, SASH), scarf=(scarf_sheet, False, WOOL), cuffL=(lambda: cuff_sheet("L"), True, LINEN), cuffR=(lambda: cuff_sheet("R"), True, LINEN)); meshes = []
for name, material in dict(tunic=LINEN, sleeveL=LINEN, sleeveR=LINEN, trousersL=TWILL, trousersR=TWILL, hood=WOOL).items(): SHEETS[name] = (lambda name=name: pull_in(garment(name), name), name != "hood", material)
for name, (make, wrap, material) in SHEETS.items():
    p = make(); p = p[0] if isinstance(p, tuple) else p; n = outward(p, wrap); facing = float((n * (p - p.mean((0, 1)))).sum(-1).mean()); print(name, p.shape, "outside" if facing > 0 else "INSIDE OUT"); meshes.append((p.reshape(-1, 3), sheet_triangles(*p.shape[:2], wrap), COLOUR[material] * 1.8, n.reshape(-1, 3)))
look(meshes, out, angles, (0, height, 0), span, (int(700 * min(1.2, max(.6, 1.1 / span))), 1000))

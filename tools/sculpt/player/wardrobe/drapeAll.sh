#!/bin/sh
# Drapes every garment at once, one process each.   tools/sculpt/player/wardrobe/drapeAll.sh [names…]
cd "$(dirname "$0")" || exit 1
for name in ${*:-tunic sleeveL sleeveR trousersL trousersR hood}; do ../../../../.venv/bin/python garments.py "$name" & done; wait

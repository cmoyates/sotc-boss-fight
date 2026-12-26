#!/bin/sh
# Pictures of the solid pieces, one process each:   lookPieces.sh <folder> "hand 60,-120" "boot 60,150" …
cd "$(dirname "$0")" || exit 1; out="$1"; shift
for job in "$@"; do set -- $job; ../../../../.venv/bin/python pieces.py "$1" "$out/p-$1.png" "$2" 2>&1 | tail -3 & done; wait

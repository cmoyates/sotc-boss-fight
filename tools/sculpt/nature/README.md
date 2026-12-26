# Nature assets

Run from the project root on Linux with Python 3.12. The checked-in assets are ready for the browser.

```sh
uv venv --python 3.12 .venv
uv pip install --python .venv numpy pillow scipy
export PYTHONPATH=tools/sculpt SCULPT_WORKERS=$(nproc) OPENBLAS_NUM_THREADS=1
for step in rocks trees small birds minerals cards catalog review; do
  .venv/bin/python "tools/sculpt/nature/$step.py" || break
done
```

Each generator can run independently. Run catalog after any changes to update dimensions and validate the package. Review reads the packed files and writes CPU contact sheets to progress. Its colours, foliage projection and lighting approximate the final materials. It also prints the ratio of mean edge difference to typical adjacent pixel difference by map axis and channel.

## Placement

- Bounds in index.json include material below the ground plane. Place local Y zero at grade. Slabs rise toward +X. The stack has offset shelves at roughly 1.5 m intervals.
- Keep trees aligned to the world wind (+0.64, 0, +0.77). Tree bounds cover wood only. Each foliage row gives the local card centre, unit normal, full width in metres and phase in radians. Choose any of the four atlas quadrants per instance. Use two-sided alpha-tested cards and inset UVs at the quadrant boundaries.
- Bird vertices are flat XYZ triples. Indices form triangles. Forward is −Z. Side is −1 on the left wing, +1 on the right, zero on the body. Wing weight is zero on the tail and body, approaching one at the tips. Apply opposite signed Z rotations on each side using the weight for flex.
- Load the three colour textures as sRGB with straight alpha. Both mineral maps are linear data with repeat wrapping. Use positive Z reconstruction for the limestone tangent normal. The green channel points up in texture space. The shared moss attribute carries lichen flecks below the grip threshold and stronger moss above it.
- The jars use stone (6) and the coil uses root (9). The current palette has no dedicated fired clay or hemp. Tint by part if desired. All mesh packs have #c companions. Thin shoots are omitted from tree collision.

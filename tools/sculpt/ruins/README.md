# TOLL ruins

From the repository root, with the sculpture environment in docs/ARCHITECTURE.md installed, run one batch at a time. The kit forks independent render and collision jobs. The last batch refreshes the measured catalogue.

```sh
export SCULPT_WORKERS=$(nproc) OPENBLAS_NUM_THREADS=1 PYTHONPATH=tools/sculpt
.venv/bin/python tools/sculpt/ruins/build.py pillars road wall
.venv/bin/python tools/sculpt/ruins/build.py gate campanile
.venv/bin/python tools/sculpt/ruins/build.py dead_hand dead_ribs dead_face dead_kneeling figures index
.venv/bin/python tools/sculpt/ruins/check.py
.venv/bin/python tools/sculpt/ruins/build.py view tower review 360
```

See views.py for camera names. The last command writes progress/ruins-tower-review.png. With DRAFT=1 a bake replaces the selected production files with coarse placement meshes without ambient occlusion. Use a clean worktree for drafts.

## Layout

The catalogue records actual XYZ extents including the foundation, displaced stone and projections. Use nominal pitch for snapping. Each part has a matching collision mesh with the suffix `#c`.

- Keep the palm origin at the player’s feet. The fingers frame the south and the open wrist points north.
- Use the same transform for all three campanile parts. Ascend from +Z towards +X. Each revolution gains 18 m. The last flight enters the west side of the platform at 48.96 m. The hand depression faces east.
- Pylons face +Z. The stubs project toward the central opening. Rotate the pair with the gate baseline.
- Put the ribs against the west cliff with the arm toward the meadow. The kneeling silhouette is for the distant ridges.
- Snap colonnade centres every 15 m. Lintels run along local X at +28 m. Tilt fallen drums around Z.
- Road runs along Z. Ascend giant steps toward -Z, with the human stair at +X. The slide line runs along Z near x=3.5 in arch_giant. Keep terrain at the origin height there.

The collision checks sample untransformed props. Final terrain heights, player movement and rendering need an in-game pass.

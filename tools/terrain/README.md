# Valley bake

From the root on Python 3.12 and Bun, with project dependencies installed

```sh
uv venv --python 3.12 .venv
uv pip install --python .venv numpy==2.5.5 scipy==1.18.1 pillow==12.3.0
.venv/bin/python tools/terrain/generate.py
.venv/bin/python tools/terrain/review.py
bun test tests/terrain
bun run typecheck
```

The generator writes both grids, surface channels, metadata and layout together.
Review reads the compressed results. The white strokes in the four CPU views are
height references at the pylon centres, tower and southernmost pair of columns.
The maps use cyan for the straight circuit. Tests also sweep a closed Three.js
Catmull–Rom spline with a 7.5 m radius to allow for turning feet.

## Integration assumptions

- `loadTerrain('/assets/terrain')` returns decoded metre grids and interleaved
  bytes. Height = min + u16 × (max − min) / 65535, little endian. Core and far
  descriptors in `meta.json` each contain size, min and max. Flow line vertices
  are [x,z] in travel order. For a texture lookup, centre the first and last
  vertices on texel centres. Keep +z increasing with the row index.
- Draw the core in place of the central far patch. The shared outer strip is
  sampled from the far Catmull–Rom surface. Stitch mismatched mesh subdivisions
  or skirt the far boundary if using linear triangles. The final rim at 5.25 km
  hides the outer edge.
- Layout asset paths are root-relative. Apply position, quaternion [x,y,z,w]
  and scale [x,y,z] directly. Bird and tree coordinates are [x,y,z], obstacle
  records are {x,z,r}. Trees also occur as props. The three tower parts share
  a transform. The leaning column is at (92,−15) in plan.
- Assumed sculpture conventions are local +Z forward, X spans, built-in buried
  footings, stairs anchored at the bottom of the riser, lintels at their seats
  and the ramp shaft extending 28 m along local +X from its foot. Validate these
  against final sculpt bounds. The placement tests check anchors and intended
  seats. The two distant kneelers have no collision.
- The spawn skyline test uses the renderer moon at 4° east and 14.5° up.
  The five specified remains have a kneeler each. A sixth kneeler faces the island bell.

## Renderer checks

`progress/terrain-places.png` shows the real spawn, road and lake cameras from
`tools/scenarios/places.ts`. For Linux software WebGL the local capture harness
used system Chromium with SwiftShader and advanced one frame per view.
The red capsule is the current player proxy.

`progress/terrain-strata.png` compares the original ranges after the hand turn.
The top row uses the production terrain shader. The bottom row holds the strata
lookup at 0.5 in the browser and uses the updated wear mask. Terrain heights,
camera and lighting match. Compare the right ridge. The bands vanish without
the repeating elevation lookup in `src/world/terrain.ts` lines 39–40.
At a fixed horizontal position the texture repeats every 1 / 0.031 ≈ 32 m
vertically. Fade the strata contrast with distance or restrict it to core rock.

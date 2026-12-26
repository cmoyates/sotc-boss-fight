# Architecture

Read `VISION.md` first. Contracts live in `src/contracts/index.ts` (types), `src/creature/anatomy.json` (skeleton),
`src/physics/world.ts` (collision), `src/core/wind.ts` (the one wind), `tools/sculpt/kit.py` (all sculpted geometry).

## Decisions

- **Three.js r188, WebGL2, hand-written GLSL pipeline.** WebGPU's gain here would be compute; grass, trampling and
  water ripples work as vertex-shader instancing and ping-pong passes, WebGL2 also runs in every browser, and raw GLSL is
  easy to debug and profile. Three is used for the scene graph, maths, loading and draw submission.
- **1 unit = 1 m.** Gravity 19.6 m/s2 for the player (snappy), 9.81 for debris.
- **Fixed step 1/120 s** for player, creature and physics; rendering interpolates. Order in one step: input, creature
  (moves frames, `world.refreshMovers()`), player, camera targets, events.
- **Creature = rigid sculpted parts, one or more per bone**, each with a coarse collision mesh in the same bone space, so
  what you see is what you hold. Joints are hidden by overlapping spherical forms and stretching root/rope sinew.
- **Surface contact**: the player stores contacts in the local space of a `MovingFrame`. Velocity is inherited through
  `velocityAt`.
- No per-frame allocation in hot paths. Pre-allocate vectors.

## Weather and light

`Encounter.step` advances `Weather` at 120 Hz from the stage, stays, distress and eye. The renderer reads
`encounter.weather.state`. `Atmosphere` sets the grade, ground bounce, fog and one shadow-casting key.
`uSkySun` stays in the north-west while `uSunDirection` passes to the eye. Weather never drives gameplay wind.

- `uWeather` carries cloud, rain, wet film and standing water. Materials call `soak` after choosing surface properties and before lighting.
- `src/render/environment.ts` turns the painted sky and the valley floor into light: one octahedral map (`uIrradiance`) holds the light on
  matt surfaces and mirrors of six roughnesses. One of its seven tiles is redrawn per frame; `Pipeline.cut()` and a new sky redraw all.
  Read it only through `ambientLight` and `environmentLight` in `glsl.ts`.
- Every solid surface goes through `shade`. Water, rain, dust and the sky have shaders of their own, but take their light from the same functions.
  `shade` leaves `environmentWeight`, `environmentMirrored` and `environmentRough` behind for a pass that finds nearer reflections.
  `Surface.geometric` is the face without its relief. Below height 0 nothing mirrors the sky: that is under the lake.
- Roughness comes from the scans where there is one (`Scan.roughness`, 0.85 where there is none). A mass of blades, leaves or fibres sets `matte`.
- `light.html` (development only) shows the game's light beside brute force on spheres, under the game's sky or a panorama from
  `bun tools/polyhaven.ts`. `tools/scenarios/spheres.ts` prints the difference, `light.ts` takes close stills with their brightness,
  `versus.ts` compares the cost with an older copy.
- `uRainMotion` carries metres fallen and drifted, fall speed and squall strength. Drops, wet streaks, rings,
  dust and mist stop with the fall. The first bell strike restarts lake waves before the drops descend.
- Whatever draws into the main target writes three things: colour (alpha is the indirect share, plus 2 on dissolving stone), normal with velocity,
  and `outSurface` (how much it mirrors, and how rough it is). The mirror pass and the composite rely on all three.
- Half-size passes read the full picture at `fullPixel(vUv)`, never at `vUv`: the centre of a half-size pixel is a corner between four full ones,
  and two passes would not agree on one. `passes/copy.ts` keeps the farthest of the four, so that the lake sees its bed and not what stands before it.
- Dissolving stone is a dither that `passes/temporal.ts` makes smooth: stone and background are averaged and moved apart, then laid over one another.
  Judge it in motion and on the frame before the filter; a still picture hides most faults.
- Motion blur follows the velocity of every pixel, but never touches the Ringer. Negative alpha in the history marks what is protected.
- The half-resolution occlusion pass stores ambient visibility in red and contact visibility in green.
  Scene alpha separates indirect from direct light. After fog, composite alpha controls temporal history for rain.
- For matched views, run `tools/scenarios/weather.ts` through `tools/capture.ts` with `PLACES=spawn` or
  `PLACES=road,stone,lake`. Use `?stage=struggle&drawn=knee,shoulder` to enter the squall.

## Coordinates and layout (metres; +X east, -Z north; lake level y = 0)

- Playable area about 560 m square centred on the origin; core terrain covers +-384 m, far terrain +-6 km.
- **Sun**: direction *to* the sun = normalize(-0.60, 0.30, -0.74) (north-west, 17 deg up). **Moon**: azimuth 4 deg east of
  north, elevation 13 deg, 13 deg across. It must sit in the notch between the gate pylons as seen from spawn.
- **Spawn** (18, ~26, 232), facing north, standing in the open palm of a dead Tenor's hand on the **south terrace**.
- **Processional stair + road**: giant broken steps drop from the terrace at z=205 to the meadow, then an 8 m paved road,
  broken and grassed over, runs to the lake at z=55 and continues as a drowned causeway to the island and out to the gate.
- **Meadow**: z 60..200, waist-high grass on rolling ground. Contains one long natural half-pipe gully (from (70,18,190)
  down to (-40,1,70)) and several lips and rollers, laid out so slope speed can be chained. Falls about 25 m from terrace
  to lake.
- **Lake**: about 220 x 150 m centred (-25,-15), 0.2-0.9 m deep, sandy margin. Island at (-10,-20), radius 11, broken
  stone ring. The disc-face of a dead Tenor lies half-drowned at (-85, 5), looking up.
- **Colonnade ("the Ringing Hall")**: two rows of 28 m pillars, x=92 and x=122, z=60..-75, 15 m apart, some fallen, some
  still bridged by lintels at 28-31 m. A collapsed pillar makes a ramp to the lintels. One leaning pillar can be brought
  down.
- **Campanile**: broken 52 m bell tower at (-125,-98), exterior spiral stair with gaps, human doors and windows. Its top
  is level with the Tenor's shoulder; the Tenor rests its hand on it and later scrapes its back on it.
- **West cliff**: x < -170, 45-70 m, strata and ledges. A dead Tenor reclines against it at (-178, 20), ribs as arches,
  climbable to 35 m. Amphitheatre terraces at its foot.
- **Gate**: two 70 m pylons at (15,-262) and (75,-250) with a broken lintel; between them the notch, the far valley and
  the moon.
- **Far**: overlapping ridges to 6 km, snow-pale peaks to 1400 m, two more dead Tenors as tiny kneeling silhouettes.
- **Creature circuit** (closed loop, about 11 min): (-70,-120), (0,-135), (70,-110), (72,-20), (62,60), (-10,88),
  (-85,72), (-128,10), (-100,-60). It crosses shallow water in places. Terrain under it is walkable, slopes under 18 deg.

## Asset formats

**`.tmsh.gz`** (written by `kit.bake`, read by `src/core/tmsh.ts`): gzip of `TMSH`, u32 header length, JSON header,
buffers. Per part: uint16x4 position (quantised in min..max), int8x4 normal, uint8x4 attributes (**AO, cavity, moss,
material id**), u32 index. `<name>#c` is the coarse collision/shadow mesh. Creature parts are named after the bone
(`shinL`) and stored relative to the bone head.

**Ringer** (`src/world/ringer/`) keeps the playground skeleton and controller. The original sculpture supplies the
stand-in and near shadow proxies. The game swaps in `figure.bin.gz` after both KTX2 atlases arrive. Its RNGR header
addresses the figure and crook separately. Positions and normals follow TMSH, with UVs, grain in metres, four bone
indices and byte weights summing to 255. Surface bytes hold openness, breathing weight, atlas coverage and material.
The two atlases and one repeating array of fibre samples add three fragment samplers. The Tenor's ribbons share
the fibre array. The shared `createMaterial` hook applies rain when the weather pass is present.

Only the game replaces the cloth instance's update. A 64 by 14 grid and two 96-node tails step at 120 Hz with
the shared wind. Body and staff capsules and 24 local planes constrain the cloth. The vertex shader reads the
last two rendered grids for velocity, interpolates the wool between nodes and turns its edges around a cord.
This view never writes back to the controller. To bake from the root, run these commands in order with the
sculpt environment and the credited 4K textile sources available.

```sh
sh tools/sculpt/player/wardrobe/drapeAll.sh
.venv/bin/python tools/sculpt/player/wardrobe/figure.py
bun tools/sculpt/player/wardrobe/figureMaps.ts
.venv/bin/python tools/sculpt/player/wardrobe/fibres.py
.venv/bin/python tools/sculpt/player/wardrobe/mantle.py
```

**Terrain** (`public/assets/terrain/`): `core.height.u16.gz` 1537x1537 over +-384 m (0.5 m), `far.height.u16.gz` 1025x1025
over +-6144 m, `core.splat.rgba.gz` 1537x1537 RGBA8 = grass height, rock, paving/path, wet sand; `meta.json` with min/max
per file. Rows go north to south (z ascending), columns west to east.

**Vegetation and ground** (`public/assets/plants/`, `src/world/{foliage,undergrowth,plantAssets,grass,pebbles}.ts`, baked by
`bun tools/plants.ts [atlas trees small stones place]`):
- **Atlas**: `atlas.ktx2` + `atlas.json` pack cut-out leaves, fern fronds, dry tufts and flower spikes from CC0 Poly Haven
  scans; RGB stores `sqrt(ratio / 4)` relative to each sprite's mean so the game's palette decides final colour, and alpha
  stores signed distance to the edge (0.5 on the outline).
- **Trees and shrubs** (`foliage.ts`): `*.wood.gz` (TMSH fine + `#f` coarse bark) and `*.leaves.gz` (block format:
  per-leaf foot, along, across, outward, size/sprite/AO in random order). Distance draws a shorter prefix and scales the
  remaining leaves by `1/sqrt(share)` while shrinking each leaf before dropping it; leaf shadow casters use opaque
  depth-only cards (`NEAR_LAYER` for bushes and near trees, `FAR_LAYER` for distant trees).
- **Undergrowth and loose stones** (`undergrowth.ts`): `small.gz` holds two-level curved strip meshes (`fern_*`, `tuft_*`,
  `stalk_*`, `flower_*`), and `places.gz` stores deterministic placements of shrubs, small plants and loose field stones
  (`rock_small_*` from `public/assets/nature/rocks.tmsh.gz`). Instances are bucketed in 12 m cells, share one shader
  program per kind, reuse the grass wind/trampling/player-push/sightline deformation, fade out by shrinking, cast shadows
  only in `NEAR_LAYER` for ferns and stones, and are hidden from lake reflections.
- **Deferred arrival**: `Stage.loadAfterStart` loads the leaf atlas, shrubs and undergrowth after startup and grows them in
  so start time stays near 2 s; capture mode awaits completion at full growth.
- **Grass and pebbles** (`grass.ts`, `pebbles.ts`): three distance-tiered GPU-instanced blade rings (narrow fibrous blades
  with midrib crease, matte finish and chaff-textured seed heads) and cleaved limestone chips seated into bare earth.

**`public/assets/layout.json`**: `{ props: [{asset, part, position, quaternion, scale, collide}], circuit: [[x,z]...],
birds: [...], trees: [...] }`.

## Ownership (do not edit outside your area; propose contract changes in your final report)

| Area | Paths |
|---|---|
| Player, procedural animation, cloth, playground | `src/player/`, `src/dev/playground/`, `playground.html`, `tests/player/` |
| Creature motion and mind | `src/creature/` (not `anatomy.*`), `src/dev/creature/`, `creature.html`, `tests/creature/` |
| Creature sculpture | `tools/sculpt/creature/`, `public/assets/creature/` |
| Camera, input, haptics, pause menu | `src/camera/`, `src/input/`, `src/ui/`, `src/dev/camera/`, `camera.html`, `tests/camera/` |
| Audio and score | `src/audio/`, `tools/audio/`, `public/assets/audio/`, `audio.html`, `tests/audio/` |
| Terrain and layout | `tools/terrain/`, `public/assets/terrain/`, `public/assets/layout.json`, `src/world/terrainData.ts`, `tests/terrain/` |
| Ruins | `tools/sculpt/ruins/`, `public/assets/ruins/` |
| Nature and small props | `tools/sculpt/nature/`, `public/assets/nature/` |
| Rendering, game loop, encounter, integration | everything else (lead) |

## Working rules

- `bun` only (never npm/npx/yarn/pnpm). Python through `uv venv --python 3.12 .venv` and
  `uv pip install --python .venv numpy pillow scipy`. Three is `three@0.188`.
- `bunx tsc --noEmit` must pass. Only run tests for what you changed.
- Commit small, meaningful steps to your own branch and push. Never force-push, never touch `main`.
- **Look at your work.** Local agents have a real GPU: `bun tools/capture.ts` drives headless Chromium and writes stills
  and video. Dev server ports are per agent, given in your brief. Cloud machines have no GPU: use `kit.preview`, numeric
  tests and offline renders.
- Keep any single command under about a minute: run independent checks in parallel, use small previews. The Mac is shared
  by several agents, so do not raise `SCULPT_WORKERS` there; on a cloud machine set it to the core count.
- Never delete with `rm` or run destructive git commands. Move files with `/usr/bin/trash` on the Mac.
- No secrets, host names, personal names or emails in the repo: it is public.
- Scanned surfaces (`src/render/scans.ts`, baked by `bun tools/scans.ts`) store how each point differs from the scan's own mean, not its
  colour, so the game's palette decides what things look like. They load after the game has started and fade in; every material must look
  acceptable without them.
- Assets are original, generated, or made from CC0 scans by Poly Haven. Nothing else is downloaded: no copyrighted samples,
  no other models. Scans are listed in `tools/polyhaven.json`, fetched with `bun tools/polyhaven.ts` into `art/sources/` (not
  committed) and credited in `docs/CREDITS.md`. Only what is baked from them ships.
- Variable and function names are descriptive. Comments explain why, briefly.
- Finish with a report: what exists, how to run it, what is weak, contract changes you need.

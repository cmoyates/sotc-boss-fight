# What separates the game from its reference

`progress/reference/` holds six views of the game beside a path-traced picture of the same scene: same geometry, same poses, same
camera, sun, exposure, AgX and grade. The left half of each `<view>-sheet.jpg` is the game, the right half the reference, and the lower
row shows the same three places in both. This list says what differs, worst first, why, and what to do about it.

Costs are **estimates** for 2560x1440 on an M3 Max, to be measured before and after; only facts marked *measured* were checked in the
running game. "Reference" means the target, not the truth: where it is wrong or the game is better, the last sections say so.

## 1. The creature casts no shadow (a bug, not a missing feature)

*See `shadow-fix.jpg`: left the game today, right the same frame with one line added. Then all sheets, above all lake, under and eye.*

**Seen.** A 65 m creature stands between the sun and the player, and the ground at the player's feet is in full sun. No shadow on the
meadow, none on the lake, none under the bell, no dark side to the air behind its legs.

**Cause.** `Shadows.fit()` in `src/render/shadows.ts` calls `camera.matrixWorld.lookAt(...)`, which writes only the rotation and keeps
last frame's position. The next line uses the *transpose* as the inverse, which holds only without a position. From the second frame on
the four shadow cameras therefore fly away. *Measured* in the lake view: they stand up to about 33 km from the scene, and 0 of the
creature's casters are drawn into any cascade. Only casters with `frustumCulled = false` are still submitted, into cascades that
no longer cover the picture.

**Do.** Clear the position before the fit:

```ts
camera.matrixWorld.identity().lookAt(SUN_DIRECTION, new Vector3(), new Vector3(0, 1, 0));
```

*Measured* with the same change made from outside: 184 (lake), 192 (under) and 166 (eye) creature casters drawn, and the edges of the
shadows fall where the path tracer puts them. The shaft of light between the legs, the volumetric shadow and the shading of the sun's
glitter on the water all come back by themselves: that code was right and was being fed nothing. Check with `tools/reference/shadows.ts`.

**Then.** (a) The 12 ms frame was measured without this work, so measure again; if it hurts, use the coarse `#c` meshes from cascade 1 on.
(b) Tune exposure, ambient light and haze only after this fix. They were tuned against a picture without shadows, and every value below
depends on it.

## 2. Shade is black and blue; nothing bounces

*under, lake, eye (right side of `shadow-fix.jpg` against the reference), spawn.*

**Seen.** Once the shadows are back, shaded ground in the game goes nearly black, while in the reference it stays readable and soft. Lit
grass should send green-gold light up the legs, lit sand should warm the underside of the bell.

**Cause.** `ambientLight()` in `src/render/glsl.ts` mixes one blurred sky sample with a constant `uGroundBounce`, by the normal's
height alone. It knows neither what is around a point nor whether the ground there is lit. Screen-space occlusion then darkens it.

**Do.**
1. *Now, about 0.1 ms:* scale `uGroundBounce` by the ground's own albedo and by how much of it is in the sun. Render a 128x128 top-down
   map over 256 m around the camera with `splat colour x sunShadowHard x cloudShadow`, four texels per frame in both directions, blur it
   with mipmaps, and sample it at `world.xz + n.xz * 6.0`, lod 2 to 4, faded out over 40 m of height.
2. *Then, 0.6 to 1 ms:* a probe volume that follows the camera, 32x12x32 at 8 m, L1 spherical harmonics in three RGBA16F 3D textures
   (WebGL2 has them). Light each probe from a baked list of 32 rays against the coarse meshes and the height map, 512 probes a frame.
   Attach a second, smaller volume (16x24x16) to the creature's chest, so its ribs and arcades do not swim while it walks.
3. Lift the multi-bounce term: replace `1 - 0.85 * (1 - ao)` by the coloured fit of Jimenez et al. (`max(ao, ((ao * a + b) * ao + c) * ao)`
   with a, b, c from the albedo). Pale limestone and gold grass must not go grey in creases. Free.

## 3. Grass is a fence of identical blades

*meadow, under (third detail), shoulder.*

**Seen.** In the game the near grass is a wall of thick, straight, evenly lit straps with hard edges, starting at the lens. The
reference has thin blades in tufts, bent by their own weight, a few seed stalks above them, dark at the root, glowing at the tip.

**Cause.** `src/world/grass.ts` places 2,300 single blades on a 4 m patch, on average 7.2 mm wide at level 0, nearly the same height
everywhere, all with one normal bent 42 % towards the sky and one flat colour. The next level is 18 mm wide from 16 m, the last 85 mm.

**Do.**
1. *Shape, free:* gather the blades in tufts. Hash a tuft centre for every 9 blades, pull roots to within 4 cm of it, lean each blade
   away from the centre by `0.3 + 0.5 * r`, and give the tuft one height factor from 0.45 to 1.25. Narrow level 0 to 3.5 mm, taper it from
   half its length, and double `theta` for the tallest third, so that tips hang.
2. *Light, 0.1 ms:* albedo `mix(root, tip, t * t)` with the root at 0.35 of the tip; occlusion `mix(0.25, 1.0, t)` times the local
   cover; transmission only above `t = 0.4`. One blade in eight dead and straw-coloured.
3. *Stalks, 0.2 ms:* 3 % of the blades 1.5 times as tall, 1.5 mm wide, with a seed head: an alpha-tested card of 20 mm x 120 mm from a scan.
4. *Middle distance, 0.3 ms:* beyond 20 m draw cards of tufts baked from the near blades (colour, normal, thickness; 8 variants), alpha
   to coverage or dithered into the temporal filter. That ends the 85 mm blades.
5. Keep the bottom tenth of the frame clear: the reference shows the player's legs, the game hides the figure behind blades at the lens.

## 4. Moss is a painted relief, not a plant

*spawn (second and third detail), shoulder, under.*

**Seen.** On the altar stone and the sill the game's moss is yellow-green ridged plaster with a drawn edge. In the reference it is dark, deep and
soft, thickest in hollows, and thins to single cushions at its edge. Turf on the spawn floor is a flat print in the game.

**Cause.** In `SCULPT_SURFACE` (`src/render/materials.ts`) moss is a colour with a stronger normal and a sheen. It adds no volume, and its
albedo (up to 0.205, 0.195, 0.060) is about twice that of the reference.

**Do.**
1. *Free:* lower the albedo to 0.03–0.09 green, set `s.matte = 0.9`, and make occlusion depend on the moss's own height, not the stone's.
2. *0.4 to 0.8 ms within 15 m:* shells. Draw mossy parts again 6 times, pushed out by 4 mm each, discarding where a tiled "sprig height" texture
   is lower than the shell; keep index ranges with `moss > 0.4` so only mossy triangles are drawn. Beyond 15 m the fixed surface is enough.
3. Scatter 3 cm cushions along the border of the mask with the existing `scatterMoss()`; the edge is where the eye catches the paint.
4. Tufts on the ledges are too thick and too few: half the width, three times the count, the same rules as section 3.

## 5. Bronze looks like crumpled foil

*shoulder (third detail), eye, under.*

**Seen.** In the game: glittering gold creases at the shoulder, streaky black and cyan noise on the bell. In the reference: large quiet areas of verdigris,
dark run-off under every ledge, bare brown metal only where hands, wind or stone have rubbed it, soft broad highlights.

**Cause.** `id == 8` decides patina by fine noise (`fine.y`, weight 0.55), so it flips between metal and copper salt every few centimetres, and roughness
goes down to 0.36 on a strongly perturbed normal: every crease becomes a mirror. Specular light is not filtered against that normal.

**Do (all together under 0.2 ms).**
1. Drive patina with the large masks: 70 % broad noise, cavity and height on the part, 15 % fine noise, only to roughen the border.
2. Three layers instead of two: brown oxide (roughness 0.55), bare metal on edges (0.38), chalky verdigris (0.9, dielectric).
3. Run-off: sample a noise stretched 1:14 along local down, multiplied by the cavity 0.4 m above. That needs one more baked channel per vertex, "ledge above".
4. Specular antialiasing: `a = sqrt(a * a + min(2.0 * variance, 0.18))` with the variance from `dFdx`/`dFdy` of the final normal (Tokuyoshi and Kaplanyan).
   Use it in `shade()` for every material; it also calms the sparkle on wet rock.
5. For the bell: bake a 2K curvature and thickness map. It fills half the screen at the end of the game and has only vertex attributes.

## 6. The lake is paint in the sun and has no shore

*lake, eye.*

**Seen.** The sunlit shallows are neon turquoise with a razor edge, the sun lays a white column over them (gone in shadow after fix 1), and dry
ground meets water without a wet strip. In the reference the shallows show their sand and stones, deep water is dark, and a dark wet band with a
bright film leads into it.

**Cause.** `src/world/water.ts` absorbs along `thickness`, the *unrefracted* path. At a grazing angle that is many times too long, so red is gone within
centimetres of depth. Sun and scatter are then added on top.

**Do (0.1 to 0.2 ms).**
1. Use the refracted path: `float c = sqrt(1.0 - (1.0 - view.y * view.y) / 1.77); float path = depth / c + depth;` and
   `absorb = exp(-path * vec3(0.85, 0.30, 0.33))`. `c` never falls below 0.66, so a path never exceeds 2.5 times the depth. Drop the `thickness * 0.35` term.
2. Shore: the terrain already knows `wet`. Add a band from 0 to 9 cm above the water with roughness 0.12, normal strength 0.25 and albedo x 0.36, then a second one up
   to 35 cm, damp only (roughness 0.78, no mirror). Move the line with the ripple height so that it breathes.
3. Lay the river stones of the bed on the last 1.5 m of the shore as real instances (`pebbles.ts`), half in the water.
4. Widen the sun's glitter with distance: roughness `0.055 + 0.10 * saturate(eye / 80.0)`, and drop the clamp at 9.
5. Reflections leave out grass and pebbles. Beyond 20 m draw the level 2 grass in the reflection at half density; a bare mirrored bank gives it away.

## 7. Cliffs and mountains look folded, not broken

*shoulder (second detail), lake, meadow (first detail).*

**Seen.** The game's rock is smooth clay with wavy contour lines at every distance. The reference has blocks, vertical joints, ledges and scree.

**Cause.** `addBeds()` in `src/world/terrain.ts` puts one synthesised bed pattern on at up to five sizes, all level and all through the normal. The outline stays that of a
smooth height field, and there are hardly any vertical joints.

**Do.**
1. *0.3 ms:* replace the synthesised tile by the two scanned cliffs (`marble_cliff_03`, `marble_cliff_05`), colour and height, at 97, 31 and 7.5 m, two upright planes, blended
   by height. The reference uses these sizes, and 340 m for what is far away.
2. *Offline, free at run time:* push the far height field itself: 26 m deep at 340 m and 3.5 m at 97 m, along the slope, baked at load by `carveFarRelief()`. Ridges need broken outlines.
3. Within 60 m add real pieces: 40 to 60 instances of 3 or 4 scanned boulders at the foot of each wall, sunk in and covered with scree.
4. Mountain shadows beyond 760 m: bake a horizon map (sun height at which each texel comes into light, one channel, 2048 over the far terrain). The sun does not move, so it is
   one texture read. Use it wherever `selectCascade()` returns -1; that case is "lit" today.

## 8. Cloth: plastic hood, neon ribbons

*spawn (first detail), eye (second detail).*

**Seen.** The hood is a smooth, glowing balloon; the trailing ribbons turn a flat salmon pink. The reference has a woven, creased mantle whose folds hold shadow. Ribbon
and hood are the same vermilion everywhere.

**Cause.** `src/world/playerVisual.ts`: translucency 0.42 over the whole cloth, and transmission is added without knowing how thick it is or what is behind it. Much of the pink is
gap 1: the ribbon was backlit straight through a tower. The hood has few vertices and no fold map.

**Do (0.1 ms).**
1. After fix 1, halve the translucency; let it fall to 0 on the body where the mantle lies double, by a painted vertex value.
2. Bake folds from a cloth simulation in the reference scene into one 1K normal and occlusion map for hood and mantle. Weave: 1.1 mm period at normal strength 0.25, faded by 6 m.
3. Raise sheen only at grazing angles and tint it towards the base colour, not white.
4. Give the ribbons a lengthwise fold: move the middle vertex row by 8 % of the width. A flat strip can only be flat.
5. The legs: tunic, trousers and wrappings smear their texture. New UVs and one 1K set.

## 9. The ground is a photograph of ground

*spawn (third detail), eye, lake.*

**Seen.** Soil and sand are flat with stones drawn on. The reference has loose stones that throw shadows, height in the turf, litter at the foot of walls.

**Cause.** `groundDetail.ts` synthesises one soil tile. Its parallax-free pebbles have no shadow side at this low sun. `pebbles.ts` has real stones, but sparsely.

**Do.**
1. *0.3 ms:* use the scanned sets in the splat (`grass_path_2`, `rocky_trail`, `dry_ground_rocks`, `mud_cracked_dry_03`, `damp_sand`), blended by height, tiles of 2.1 to 2.9 m.
2. *0.2 ms within 12 m:* four-step shadow in the height texture along the sun. At an elevation of 17 degrees this does more than parallax.
3. Twice as many pebbles, in groups, with sizes by a power law (many small, few large), in cascade 0 as casters.

## 10. Stone near the camera is soft

*under, shoulder, eye.*

**Seen.** At arm's length the limestone looks like modelling clay. In the reference it has pores, chips, rain streaks and lichen.

**Cause.** The scale of the sculpted detail ends at a few centimetres, and `uDetail` is generic noise.

**Do (0.3 ms).** Two scanned stone sets (one worn, one broken) as a texture array, projected on the two strongest axes in the part's own space: colour variation, height and normal. Mix by
the baked cavity and edge channels. Below 3 m add a second octave at 0.35 m. Rain streaks as in section 5.3.

## 11. The moon is a disc

*eye, spawn.*

**Seen.** The game's lids are smooth; the reference has craters, folds that open with the lid, a wet lid edge, and a shadow of the lid on the ball.

**Do (under 0.05 ms; it covers few pixels).** In `moonShading()` (`src/render/sky.ts`) derive a sphere normal from the disc, add a 512 px crater height map, shade it with the sun, and
darken the ball under the upper lid over the first 20 % of the opening. Keep the game's iris: it is as good.

## 12. Birds

*meadow, shoulder.* Against the sky the reference's birds are dark. The game's glow gold, and near ones look like wax. Lower their translucency to 0.15 and
let cascades 0 and 1 shade them. Free.

## Where the game is already as good or better: do not touch

- **Sky and clouds.** Same dome in both; the game's blue is deeper. The reference bleaches it a little.
- **Warmth of the air.** The game's golden haze near the sun carries the mood. The reference is cooler and greyer, most of all in spawn, shoulder and eye. Do not copy its colour.
- **Depth of the mountains.** The game separates its ranges by hue better than the reference.
- **The iris of the open eye**, and the way the pylons frame it.
- **Vermilion.** The player is easier to find in the game's meadow. Keep that when the cloth gets its folds.
- **The creature at a distance.** Its masonry reads at 150 m as well as in the reference.

## Where the reference is not to be trusted

- Meadow and eye are finished renders (2560x1440). **Spawn, under, shoulder and lake are 1280x720 previews** with 32 to 40 samples, denoised and enlarged: judge light, colour and mass
  by them, not fine texture.
- Under and shoulder are older than the last changes to bronze and haze; meadow has an older haze as well. The eye has the final bronze.
- The spawn haze hides the creature at 170 m more than it should. The game is right there.
- The open eye stands 900 m away instead of behind the air, or its pupil would be as bright as the sky.
- The game frames in the sheets show gap 1. Whoever changes shadows, grass or haze should take new ones.

## Order of work

1. Gap 1, then measure the frame time and tune exposure and ambient light again.
2. Gap 2.1 and 2.3, 5.1, 5.4, 4.1, 6.1, 8.1, 12: changes of numbers and formulas, about 0.5 ms in all.
3. Grass (3), then the shore (6.2, 6.3), then scanned rock and ground (7.1, 9.1, 10): they share texture arrays.
4. Moss shells (4.2), probes (2.2) and the bell's own maps (5.5), as far as the frame time allows.

## Making the pictures again

`tools/reference/export.ts` takes a view out of the running game, `prepare.ts` refines it, `blender/run.js` builds and renders it, `develop.ts` applies the game's own bloom, exposure, AgX and
grade, and `sheet.ts` lays both side by side. Each file begins with its own usage. A full view needs about 20 GB of memory: run one at a time and nothing else beside it.

# What separates the game from its reference

`progress/reference/` holds six views of the game beside a path-traced picture of the same scene and camera, with the same exposure,
AgX and grade. The left half of each `<view>-sheet.jpg` is the game, the right half the reference; the lower row shows the same three
places in both. The game frames are from the build with sun shadows and the light tuned to them (c3d3c5a). This list is ordered by how much each
remaining gap matters.

*Measured* marks what was checked in numbers. Costs are **estimates** for 2560x1440 on an M3 Max: measure before and after. The frame
was about 12 ms when nothing cast a shadow, so measure that first. The reference is a target, not the truth; the last two sections say where it is wrong or
the game is better.

**State on 26 December.** Done since this list was written: 1.1 to 1.3, 2.1 to 2.4, 3.1, 3.2, 4.1 to 4.4, 5.1, 6.1 to 6.4, 7, 8, 9 (pores), 10 (blades), 11.
6.3 became cheaper than planned: the height at which a far spot comes into the light is read per corner of the ground and compared per pixel.
The adaptive resolution now gives way only after three slow seconds, and a whole game holds 58 to 60 fps at 2560 x 1440 in headless Chromium.
Below 60 cm the stone turns soft and the bronze shows contour lines; the lens dissolves everything that near, so this stays.
A third pass on 26 December gave the renderer light and mirrors filtered per roughness from the living sky, contact shadows, reflections of what stands nearby, occlusion with the
colour of the bounce, air by depth and height, motion blur, and one camera for exposure, bloom and tone. The pictures in `progress/reference/` are older than that.
Fine grass can still sparkle in a fast turn, and stone dissolving close to the lens smears when the creature shakes.
Open: cards of whole tufts for the middle distance (1.4), light bounced from the ground that follows the sun (3.3), a map of its own for the bell (4.6), clover on the terrace (5.2).

## 1. Grass is a fence of identical blades

*meadow, under (third detail), shoulder.*

**Seen.** Now the largest difference. A wall of thick, straight, stiff straps with hard edges starts right at the lens and hides the player to the waist. *Measured:* its brightness in shade is right (ratio 1.02); what is wrong is the shape. The reference has thin blades in tufts, bent by their own weight, with a few seed stalks
above them, dark at the root and glowing at the tip. The player's legs stay visible.

**Cause.** `src/world/grass.ts`: 2,300 single blades on a 4 m patch, 7.2 mm wide on average, nearly equal in height, each with one flat colour. From 16 m they are 18 mm wide, from 48 m 85 mm.

**Do.**
1. *Shape, free:* gather the blades in tufts. Hash one centre for every 9 blades, pull the roots to within 4 cm, lean each blade away from the centre by `0.3 + 0.5 * r`, give each tuft one
   height factor from 0.45 to 1.25. Level 0 is 3.5 mm wide and tapers from half its length. Double `theta` for the tallest third, so that tips hang.
2. *Light, 0.1 ms:* `albedo = mix(root, tip, t * t)` with the root at 0.35 of the tip; occlusion `mix(0.25, 1.0, t)`; transmission only above `t = 0.4`; one blade in eight dead and straw-coloured.
3. *Stalks, 0.2 ms:* 3 % of the blades, 1.5 times as tall, 1.5 mm wide, with a seed head on an alpha-tested card of 20 x 120 mm.
4. *Middle distance, 0.3 ms:* from 20 m draw cards of whole tufts baked from the near blades (colour, normal, thickness; 8 variants), dithered into the temporal filter. That ends the 85 mm blades.
5. Lower the grass that stands between the camera and the player's knees further than `allowed` does today: nothing within 1.5 m of the lens may be taller than the bottom tenth of the frame.

## 2. The lake: a perfect mirror without air, and a cut edge

*lake, eye.*

**Seen.** The mirrored cliff is crisp, dark and brown while the cliff itself stands in pale haze. The sunlit patch is pale turquoise with a cut edge. The shore now glints where it is wet, but still ends at the water in one hard line, without stones. In the reference the image in the
water is softer and as pale as what it mirrors, the lit patch shows sand and stones, and a wet band with a bright film leads into the lake.

*Measured:* the cliff is equally bright in both pictures (ratio 0.92), but its mirror image is 1.5 times too dark in the game.

**Cause.** `renderReflection()` in `src/render/pipeline.ts` draws the scene without the volume and without the distance haze of `COMPOSITE`; the main pass adds only the air between eye and water. In `src/world/water.ts` light is
absorbed along `thickness`, the *unrefracted* path, which is far too long at a grazing angle.

**Do (0.2 to 0.4 ms).**
1. Haze in the reflection: when `uSkyMirror`'s pass is done, blend every mirrored fragment towards `hazeColor(dir)` by its own optical depth, `opticalDepth(waterPoint, world)`. It is the closed formula that `COMPOSITE` already uses; no ray march.
2. Soften with distance: give the reflection mipmaps and read it at `lod = log2(1.0 + slope variance x distance from water to object)`. Contact stays sharp, far cliffs run down in streaks. Stretch the blur 4:1 vertically.
3. Refracted path: `float c = sqrt(1.0 - (1.0 - view.y * view.y) / 1.77); float path = depth / c + depth;` with `absorb = exp(-path * vec3(0.85, 0.30, 0.33))`. `c` is never below 0.66. Drop the `thickness * 0.38` term.
4. Shore: the wet zone reaches too high and glitters because it keeps the full relief of the sand. From 0 to 9 cm above the water: roughness 0.12, normal strength 0.25, albedo x 0.36. From there to 35 cm damp only: roughness 0.78, no mirror. Fade the water itself in over its first 3 cm of depth. Move the line with the ripple height.
5. Lay river stones over the last 1.5 m, half of them in the water (`pebbles.ts`).

## 3. Hollows glow, and shade has no direction

*eye (under the bell), lake (cliffs), shoulder.*

**Seen.** The shade on open ground is nearly solved: the last build brightened it. But the inside of the bell, which no light reaches, now shows its rust and verdigris as if lit. In the reference it is black, and that black
makes the bell heavy. Cliffs and stone in shade look evenly lit.

*Measured* on the finished pictures, as linear light, reference divided by game:

| Place | Before c3d3c5a | Now |
|---|---|---|
| Shaded shore, lake | 4.9 | 1.3 |
| Shaded sand, eye | 9.1 | 1.7 |
| Shaded grass, under | 1.7 | 1.0 |
| Under the bell, eye | 0.06 | 0.04: the game is about 25 times too bright (part of it is haze in front) |

**Cause.** `uAmbientScale` at 1.45 lifts everything alike, but the fault lies in the *distribution*. `ambientLight()` in `src/render/glsl.ts` takes one blurred sample of the sky in one direction. For level ground that is the zenith, the darkest part of the
dome; the bright horizon never counts. Below, it always adds `uGroundBounce`, even where no light reaches the ground. *Measured* on the exported afternoon dome, against the cosine-weighted light of the whole sky:

| Surface | Sky really gives | `ambientLight()` gives now |
|---|---|---|
| Ground, facing up | 0.32, 0.42, 0.56 | 0.18, 0.25, 0.37 |
| Wall facing the sun's side | 0.44, 0.47, 0.48 | 2.06, 1.91, 1.67 |
| Wall facing away | 0.35, 0.39, 0.41 | 0.69, 0.74, 0.78 |
| Underside | nothing; bounce only | 0.67, 0.51, 0.32 |

The left column leaves out light from the ground, which walls also receive, so their true excess is somewhat smaller.

**Do.**
1. *Free at run time, first of all:* project the dome on nine spherical harmonics (L2) and use them as irradiance. One 9x1 RGBA16F pass over a small mip of the dome (96x16), sun disc left
   out, whenever the sky has finished repainting; blend A and B like the sky. `ambientLight(n)` becomes nine multiply-adds. Then set `uAmbientScale` back to 1: ground still gets about 1.6 times more light than today, sunward walls far less.
2. *About 0.2 ms:* large occlusion. Screen-space occlusion reaches a few metres and cannot see that a bell stands over the sand. Keep 24 spheres or capsules on the bones and darken the ambient light by their
   solid angle (the four or five nearest, chosen per 16 px tile). The inside of the bell needs more: a baked opening term per vertex, multiplied into diffuse *and* mirrored ambient light.
3. *About 0.1 ms:* let the bounce follow the light. Render a 128x128 map from above, 256 m around the camera: ground albedo x `sunShadowHard` x `cloudShadow`, an eighth of the rows per frame, with mipmaps.
   Replace the constant by a sample at `world.xz + n.xz * 6.0`, lod 2 to 4, fading out over 40 m of height. Undersides over shaded ground then go dark, and lit grass sends light up the legs.
4. *Later, 0.6 to 1 ms:* a probe volume round the camera, 32x12x32 at 8 m, L1 in three RGBA16F 3D textures, 512 probes a frame. Steps 1 to 3 give most of the picture; decide after them.
5. Tune exposure only after step 1. It is still 2 to 38 % above the exposure from before the shadows (*measured*).

## 4. Bronze looks like crumpled foil

*eye (third detail), under (greaves), eye-game-storm.* The bell fills half the screen at the end of the game.

**Seen.** Calmer than before, and the turquoise band along the lip is right. Above it there is still small noise in black, cyan and gold everywhere, and a white frayed line like fur along the lip and round the clapper. In the shoulder view, bronze in shade is pure black. The reference has large quiet areas of verdigris, dark run-off below each ledge, and bare brown metal only where something has rubbed.

**Cause.** `id == 8` in `src/render/materials.ts` picks patina with `fine.y` at weight 0.55 plus the relief of the flakes at 0.75, over a transition only 0.26 wide: it flips every few centimetres. The fur is most likely (not tested) mirrored sky at a grazing
angle, on normals that change faster than a pixel, without occlusion.

**Do (under 0.2 ms).**
1. Large masks first: `broad` 0.45, cavity 0.35, height on the part 0.20; flakes and fine noise together 0.20, only to roughen the border. Widen the transition to 0.4.
2. Three layers: brown oxide (roughness 0.55) between bare metal (0.38, edges only) and chalky verdigris (0.9, not metallic).
3. Run-off: noise stretched 1:14 along the part's own "down", times a baked channel "ledge above".
4. Specular antialiasing in `shade()`, for every material: `a = sqrt(a * a + min(2.0 * v, 0.18))` with `v = 0.25 * (dot(dFdx(n), dFdx(n)) + dot(dFdy(n), dFdy(n)))`. This also calms the glitter on wet rock and the storm's rims.
5. Multiply mirrored sky by the occlusion of 3.2; let metal in shade mirror the lit ground from 3.3, so that it is neither white at the rim nor black.
6. A 2K map of curvature, cavity and thickness for the bell alone.

## 5. Moss and turf on the ground are a print

*spawn (third detail).* The altar is solved: its moss is right in colour and depth.

**Seen.** On the terrace a bright yellow-green carpet with ridges and a drawn edge covers the ground. The reference has low grass and clover in patches, with soil between.

*Measured:* the lit turf is 1.5 times as bright as in the reference (it was 2.1 before the last build).

**Cause.** The ground's moss is colour and normal only, and its albedo still reaches 0.138, 0.150, 0.044.

**Do.**
1. *Free:* bring the lit albedo to 0.03–0.09, set `s.matte = 0.9`, break the mask with the height of the soil.
2. *0.2 ms:* plant it. Let level 0 of the grass grow there at 3 to 8 cm with doubled density, and put clover cards on every fourth tuft.
3. *0.4 to 0.8 ms within 15 m, only if 1 and 2 are not enough:* six shells of 4 mm on triangles with `moss > 0.4`, on the altar and the ledges.

## 6. Cliffs and mountains look folded, not broken

*lake, shoulder (second detail), meadow (first detail).*

**Seen.** At every distance the rock has the same level, wavy lines. The reference has blocks, vertical joints, ledges and scree, and a broken outline.

**Cause.** `addBeds()` in `src/world/terrain.ts` lays one bedded pattern over the walls at up to five sizes, all level, all through the normal. The scans replace it only near the camera.

**Do.**
1. *0.2 ms:* carry the scanned cliffs further: `marble_cliff_03` and `marble_cliff_05` at 97 and 31 m tiles up to 1,200 m (the reference uses 340, 97, 31 and 7.5 m), and halve `addBeds` there.
2. *At load, free per frame:* move the far height field itself in `carveFarRelief()`: 26 m deep at the 340 m tile, 3.5 m at 97 m, along the slope. Only that breaks the outline.
3. Shadow beyond the last cascade (760 m): a horizon map of the far terrain, one channel, 2048 x 2048, holding the sun height at which each texel comes into the light. One read wherever `selectCascade()` returns -1, which means "lit" today. Bake a second one for the moon.
4. 40 to 60 scanned boulders in 3 or 4 shapes at the foot of each near wall, sunk into scree.

## 7. The iris drowns in the fog

*eye-game-storm.jpg.*

**Seen.** At the climax the gold iris is pale grey-yellow; the fog between lies over it. With the volume switched off it stands out at once (*measured* by picture).

**Cause.** Since the light comes from the eye, the forward lobe `henyey(mu, 0.76 - 0.16 * uDread)` in `VOLUME` peaks exactly on the disc.

**Do (free).** Keep the glow *around* the eye and take it off the ball: scale the sun term by `mix(1.0, 0.35, uDread * smoothstep(cos(6.8 deg), cos(5.6 deg), mu))` for rays that reach the sky. Raise the iris's saturation by a third under dread.
Then give the ball a normal of its own and darken it under the upper lid over the first 20 % of the opening.

## 8. Ground has no small shadows

*eye, lake, spawn.*

**Seen.** Sand is no longer black or cracked, but it is one smooth, striped sheet. The reference has loose stones, each with its own long shadow.

**Do.** (a) *0.2 ms within 12 m:* four steps through the height texture along the sun; at 17 degrees that does more than parallax. (b) Twice as many pebbles, in groups, many small and few large, as casters in cascade 0.
(c) The stripes of the sand scan run level across the whole beach: turn and mix two samples. (d) Litter and stones at the foot of walls.

## 9. Stone at arm's length

*shoulder (third detail), under.* Much better with the scans. What is left: seams where the two projections meet, streaks that run level instead of down, and no pores below 2 cm.

**Do (0.1 ms).** Blend the projections by height, not by normal alone; turn the streak noise into the part's own "down"; a second octave of the scan at 0.35 m under 3 m distance.

## 10. Ledge grass

*shoulder.* The last build gave it finer blades and more of them, and on the shoulder it now reads as turf. What is left: the long dark leaves in front of the chest look like an agave (apply the light of 1.2 and more bend), and lit turf is 1.6 times
too dark (*measured*, but the pose differs, so take it as a hint).

## 11. Cloth

*spawn, eye.* The new wardrobe is better than the reference in cut, folds and legs. Two things remain: in the eye view the mantle shines like satin (lower `s.sheen` from 0.84 to about 0.4 and tint it with the dye), and seen from behind the hood's gathers read as a turban;
let them end 6 cm from the crown.

## Where the game is already as good or better: do not touch

- **The ending in the storm** (`eye-game-storm.jpg`): light, colour and staging beat the reference, which shows the same place in the old golden light.
- **Shadows, shafts and the dark side of the creature** at the lake, under it and by the bell now fall where the path tracer puts them.
- **The Ringer's wardrobe** and the two ribbons.
- **Sky and clouds.** Same dome; the game's blue is deeper.
- **Warm air towards the sun, and the hues of the ranges.** The reference is cooler and greyer. Do not copy its haze.
- **The altar stone** with its new joints and moss.

## Where the reference is not to be trusted

- Meadow and eye are finished renders (2560x1440). **Spawn, under, shoulder and lake are 1280x720 previews** of 32 to 40 samples, denoised and enlarged: judge light, colour and mass by them, not fine texture.
- The references were built from the game before weather, wardrobe and new stonework. Where shapes differ (altar, clothes, ribbons), the game is newer.
- **Shoulder** can only be compared loosely: the head stands 3 m elsewhere and an arm fills the right of the game frame. Meadow differs by up to 5 m at the hand, spawn by 2 m; lake, under and eye match within 0.7 m (*measured*).
- The eye sheet holds the weather at the open afternoon, for a fair comparison of surfaces. There is **no reference for the storm**.
- Under and shoulder are older than the last changes to bronze and haze, meadow has an older haze. In spawn the haze hides the creature too much; the game is right.
- The open eye stands 900 m away instead of behind all the air, or its pupil would be as bright as the sky.

## Order of work

1. Frame time with shadows on. Then 3.1, and exposure again: the picture changes everywhere.
2. Formulas only, together about 0.3 ms: 1.1, 1.2, 2.1, 2.3, 4.1, 4.4, 5.1, 7, 11.
3. The rest of the grass (1.3 to 1.5) with the planted turf (5.2).
4. Shore and ground (2.4, 2.5, 8), large occlusion (3.2), rock (6).
5. If time is left in the frame: probes (3.4), moss shells (5.3).

## Making the pictures again

- New game frames beside the same references: `tools/reference/frame.ts` for each view, then `develop.ts` and `sheet.ts`. A minute or two for all six.
- A new reference: `export.ts` takes the view out of the running game, `prepare.ts` refines it, `blender/run.js` builds and renders it. One finished render needs about 20 GB of memory: one at a time, nothing else beside it.

Each file begins with its own usage. The scanned materials are listed in [CREDITS.md](CREDITS.md).

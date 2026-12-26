# Zero-Slide Procedural Climbing: Engineering Report for TOLL

*Provenance tags used throughout: **[Source]** = directly verified in cited papers, talks, docs, or code; **[Measured]** = measured frame-by-frame from downloaded real climbing footage; **[Inferred]** = engineering synthesis tailored to TOLL (1.75 m human, ~1.1 m/s free crawl, 65 m creature of rigid stone parts with exact triangle meshes, 1/120 s fixed step + interpolated Three.js render).*

---

## 1. Contact Storage, Holding, Release Blending, and Frame Solve Order

### Storing and holding contacts on moving rigid parts
**[Source]** On moving geometry, a planted contact must never be stored in world space. In *Uncharted 4* (Michal Mach, GDC 2017, [YouTube](https://www.youtube.com/watch?v=7S-_vuoKgR4), `34:21–35:19`) and *Shadow of the Colossus* (Dan Floyd / New Frame Plus, [YouTube](https://www.youtube.com/watch?v=LVHM4spXuOM), `07:33–08:17`), hands and feet are pinned to the moving object's local frame so bone motion carries the contact automatically with zero lag. For TOLL's rigid stone parts, store each planted contact as an immutable record:
```ts
Contact = { partId, localPos, localNormal, localGrabAxis, plantedAtTick }
```
**[Source]** Once a limb enters stance, its contact record is **frozen** until release—Rune Skovbo Johansen (*Automated Semi-Procedural Animation for Character Locomotion*, 2009, [PDF](https://runevision.com/thesis/rune_skovbo_johansen_thesis.pdf), Ch. 7.2.2, p. 69) and Lucas Kovar et al. (*Footskate Cleanup for Motion Capture Editing*, SCA 2002, [PDF](https://graphics.cs.wisc.edu/Papers/2002/KSG02/cleanup.pdf), §4.1, p. 3) both require that a planted constraint position stays strictly constant across all consecutive constrained frames. For feet, lock the **toe/ball**, not the heel: Daniel Holden (*Inverse Kinematics and Foot Locking*, [theorangeduck.com](https://theorangeduck.com/page/inverse-kinematics-foot-locking)) notes that ~90% of athletic ground contact is on the toe/forefoot and locking the heel destroys natural pivoting; on rock, climbers edge on the toe box and pivot the heel freely.

### Inertial blending at release and catch
**[Source]** Hard switching IK weights on/off pops; cross-fading world positions while planted causes sliding. Both David Bollo (*Inertialization*, GDC 2018, [YouTube](https://www.youtube.com/watch?v=BYyv4KTegJI), `11:20`, `13:46`, `15:00–16:26`) and Holden ([theorangeduck.com](https://theorangeduck.com/page/inverse-kinematics-foot-locking)) solve this with **inertialization**: on state transition, capture the position and velocity offset `(x0, v0)` between the previous effector state and the new target, and decay that offset to zero with a cubic Hermite (Holden) or clamped quintic polynomial (Bollo, clamping outgoing velocity `v0 > 0 -> 0` and enforcing `a0 >= 0` to prevent overshoot). Kovar et al. ([PDF](https://graphics.cs.wisc.edu/Papers/2002/KSG02/cleanup.pdf), §5, p. 7) similarly blend off IK adjustments over `5–10 frames` at 30 Hz (`0.17–0.33 s`) with cubic `α(t) = 2t³ - 3t² + 1`. **[Inferred]** Apply inertialization **only at unlock** (when transitioning from locked contact to swing trajectory, `blendTime = 0.08–0.12 s`), and keep catch locking crisp (`0.04–0.06 s` purely along the approach normal, zero tangential offset once latched).

### Exact per-frame solve order (1/120 s fixed step + interpolated render)
**[Source]** Bollo ([YouTube](https://www.youtube.com/watch?v=BYyv4KTegJI), `42:20–42:26`) and Mach ([YouTube](https://www.youtube.com/watch?v=7S-_vuoKgR4), `51:58–52:01`) run base animation/inertialization **strictly before** IK. Because TOLL uses Glenn Fiedler's fixed-timestep + render-interpolation pattern ([gafferongames.com](https://gafferongames.com/post/fix_your_timestep/)), interpolating joint rotations *after* solving IK at fixed ticks introduces chordal error and a 0–8.3 ms drift against the interpolated rigid stone parts.

**[Inferred]** The only drift-free architecture for TOLL is:
1. **Fixed tick (1/120 s):**
   1. Advance creature kinematics and record each rigid part's `(prevTransform, currTransform)`.
   2. Transport climber body state by the weighted support part delta (`ΔM = M_curr * M_prev⁻¹`), integrate climber surface velocity, and update limb state machines (gait scheduler, release triggers, hold search, swing phase `u ∈ [0,1]`). Store `(prevBodyPose, currBodyPose)` and swing states.
2. **Render frame (at interpolation factor `α ∈ [0,1]`):**
   1. Compute each rigid stone part's rendered world matrix `M_part(α)` (`lerp` pos, `slerp` quat) and update Three.js part meshes.
   2. Compute rendered climber pelvis/torso pose `T_body(α)` and evaluate the base procedural key-pose + spine/shoulder motion.
   3. Reconstruct every **planted** effector target directly from the *rendered* part matrix: `p_world(α) = M_part(α) * contact.localPos` (exact to floating-point precision—zero drift!).
   4. Evaluate swinging effectors from `p_start(α) = M_startPart(α) * startLocal` to `p_end(α) = M_endPart(α) * endLocal` (so even mid-flight targets ride moving parts cleanly).
   5. Run pelvis reach adjustment → two-bone IK → wrist/ankle alignment → finger/toe curl **once at render time** against `M_part(α)` and upload bone matrices.

---

## 2. Hold Selection: Search Region, Prediction, Geometry Scoring, and Timing

### Anthropometric baseline (1.75 m human)
**[Source]** From David Winter's anthropometric segment fractions of stature $H$ (*Biomechanics and Motor Control of Human Movement*): upper arm `0.186 H = 0.326 m`, forearm `0.146 H = 0.256 m`, hand `~0.108 H` (to palm/knuckles `~0.09 m`, so shoulder-to-grip max `L_arm ≈ 0.67 m`, shoulder-to-wrist `0.58 m`); thigh `0.245 H = 0.429 m`, shank `0.246 H = 0.431 m` (hip-to-ankle max `L_leg ≈ 0.86 m`, hip-to-toe `~0.94 m`); biacromial shoulder breadth `~0.259 H ≈ 0.45 m` (half-width `0.225 m`); hip joint spacing `~0.19 m` (half-width `0.095 m`).

### Search area and velocity prediction
**[Source]** Johansen ([PDF](https://runevision.com/thesis/rune_skovbo_johansen_thesis.pdf), §7.2.2, pp. 69–70) predicts the character pose not at touchdown, but at **mid-stance** (`t_pred = t + T_remaining_to_midstance`), projecting the neutral rest offset from that predicted body frame onto the surface. Joar Jakobsson (*The Rain World Animation Process*, GDC 2016, [YouTube](https://www.youtube.com/watch?v=sVntwsrjNe4), `21:29–21:44`) similarly biases each limb's ideal hold forward along the body velocity vector.
**[Inferred]** For TOLL, define each limb's neutral rest anchor in pelvis-tangent space `(x_rest, y_rest)`:
- Hands: `(±0.24 m, +0.58 m)` above pelvis (slightly wider than shoulders, just above head height); Feet: `(±0.18 m, -0.58 m)`.
- Velocity lead: `p_ideal = p_rest_world + v_surface * (t_flight + 0.5 * t_stance_expected)`, clamped to `≤ 0.85 * L_max` from the predicted shoulder/hip joint (`~0.57 m` from shoulder for hands, `~0.73 m` from hip for feet).
- Sample a local grid/ring of 12–16 rays/closest-point queries around `p_ideal` within radius `0.30 m` (hands) / `0.25 m` (feet), projected along `-surfaceNormal` from `+0.35 m` off the wall.

### Scoring ledges, concave edges, separation, and reach
**[Source]** *Assassin's Creed* pre-annotates edges and normal transitions (GDC talks / Ubisoft parkour pipeline), whereas *Cairn* (Emeric Thoa, Game Developer interview) and *Rain World* ([YouTube](https://www.youtube.com/watch?v=sVntwsrjNe4), `19:18–20:15`) score arbitrary terrain geometry dynamically. Because TOLL has exact triangle meshes with closest-point and ray queries, compute a hold score `S` for each candidate `(p, n)`:
- **Ledge / upward-facing bonus:** Take a secondary sample `4–6 cm` above `p` along world-up (or tangent-up) and cast inward; a sharp normal flip toward world-up (`n_top · up > 0.45`) or step-in depth `2–12 cm` identifies a **positive ledge/edge** (+weight `2.5`).
- **Concave dihedral / crack bonus:** Compare normals at `p ± 5 cm` along two tangent axes; converging normals (`(p2 - p1) · (n1 - n2) > 0`) indicate a concave corner/groove (+weight `1.0`), while sharp convex peaks are penalized.
- **Distance to `p_ideal`:** Gaussian/quadratic penalty (`-w_dist * ||p - p_ideal||²`).
- **Minimum limb separation:** Hard-reject or heavily penalize candidates closer than `0.18 m` to the opposite hand, `0.16 m` to the opposite foot, or `0.22 m` to a same-side hand/foot (unless intentionally matching a big ledge), and reject crossing the torso midline by more than `0.12 m` unless traversing sideways.
- **Reach comfort:** Hard-reject if `||p - joint_pred|| > 0.92 * L_max` or `< 0.25 * L_max`; prefer `0.55–0.82 * L_max`.

### When the next hold is chosen
**[Source]** Johansen ([PDF](https://runevision.com/thesis/rune_skovbo_johansen_thesis.pdf), §7.2.2, p. 69) continuously updates the predicted next hold throughout flight up to `foot-strike`, increasing smoothing as touchdown approaches. **[Inferred]** On rocky triangle meshes with discrete edges, continuous re-targeting all the way to `u = 1.0` causes last-frame target jumping between adjacent ledges. Choose the hold **at lift-off (`u = 0`)**, allow re-selection if velocity direction changes by `> 30°` or the target exits reach during the **first 40% of flight (`u < 0.4`)**, and **lock the target from `u ≥ 0.4` onward** (still transforming `target.localPos` by `M_part` every frame).

---

## 3. Climbing Gait, Timing Numbers, and Pull-Pause Modulation

### Limb order by direction
**[Source]** Jensen & Holland (2020, *IJERPH*, [PMC7215462](https://pmc.ncbi.nlm.nih.gov/articles/PMC7215462/), synthesizing Pliner & Beschorner 2020, Hammer & Schmalz 1992, Dewar 1977) establish four human vertical climbing gaits: **four-beat diagonal** (`RF → LH → LF → RH`), **four-beat lateral** (`RF → RH → LF → LH`), **two-beat diagonal** (`RF+LH` paired), and **two-beat lateral** (`RF+RH` paired). On vertical/steep climbs, four-beat patterns maintain **3-point contact** (best pattern achieved 76.7% of snapshots at 3–4 points of control). For **descent**, the limb order strictly reverses (`4 → 3 → 2 → 1`: feet step down *first* to clear room, then hands lower).
**[Inferred]** Recommended gait sequences for TOLL:
- **Upward (`±35°`):** Four-beat diagonal (`LF → RH → RF → LH`) at `0.5–1.0 m/s`, smoothly increasing diagonal overlap (`LF` starts lifting when `RH` is at `u ≈ 0.55–0.75`) toward a brisk two-beat diagonal crawl at `1.2–1.5 m/s`.
- **Downward (`±35°`):** Reversed diagonal (`LH → RF → RH → LF`—actually feet lead down: `RF → LH → LF → RH` moving downward, i.e., lower foot steps down before upper opposite hand follows).
- **Sideways traverse (e.g., moving right):** Leading-side first, non-crossing by default: `RH (lead) → RF (lead) → LH (trail) → LF (trail)` (observed in **[Measured]** [Indoor Bouldering V3](https://commons.wikimedia.org/wiki/File:Indoor_Bouldering_V3_Rock_Spot.webm), `00:08.0–00:13.3`: leading right hand reaches right, trailing foot/hand follow).
- **Diagonal (e.g., up-right):** Same-side leading hand reaches up-right, opposite foot steps up-right (`RH → LF → RF → LH`).

### Quantitative timing at 0.5–1.5 m/s (1.75 m human)
**[Source]** In elite speed climbing (`2.5–3.1 m/s` on a 15 m wall in `4.83–5.97 s`), foot velocity is strongly sinusoidal ($R^2 = 0.80\text{–}0.94$) at `1.51–2.03 Hz` per foot with opposite-phase ($\Delta\phi \approx \pi$) alternation ([PMC12467755](https://pmc.ncbi.nlm.nih.gov/articles/PMC12467755/), Table 2). Dewar (1977, cited in [PMC7215462](https://pmc.ncbi.nlm.nih.gov/articles/PMC7215462/)) measured ladder foot duty factors of `0.55–0.63`.
**[Measured]** From 10 FPS frame analysis of real indoor climbing ([Indoor climbing Chiba](https://commons.wikimedia.org/wiki/File:Indoor_climbing_Chiba-Japan_2025_11_16.webm), `00:08.0–00:11.0` & `00:18.5–00:21.5`, moderate ~0.3–0.5 m/s average with ~0.8 m/s pull bursts):
- Hand reach duration: **`0.50 s`** (`00:09.1–00:09.6` and `00:19.5–00:20.0`), displacement `~0.75–0.85 m`.
- Foot step duration: **`0.50–0.60 s`** (`00:08.2–00:08.7`, `00:10.3–00:10.8`, `00:20.6–00:21.2`).
- Strictly 1 limb in air at a time → per-limb duty factor **`~0.80–0.85`**.
- From [Indoor Bouldering V3](https://commons.wikimedia.org/wiki/File:Indoor_Bouldering_V3_Rock_Spot.webm) (`00:23.3–00:24.7`): diagonal hand reach `~0.65 s`.

**[Inferred]** Interpolating between the measured `0.4 m/s` recreational climb and the `2.5+ m/s` speed-climbing data gives TOLL's operating curve for a `1.75 m` climber:

| Body Speed | Full Cycle (`T_c`) | Stride / Cycle (`S`) | Reach / Step Time (`T_f`) | Per-Limb Duty Factor (`β`) | Max Concurrent Moving Limbs |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **0.5 m/s** | `1.30–1.50 s` | `0.65–0.75 m` | `0.26–0.32 s` (hands `0.28`, feet `0.30`) | `0.78–0.82` | `1` (strict 3-point contact) |
| **1.1 m/s (TOLL nominal)** | `0.80–0.90 s` | `0.88–0.99 m` | `0.22–0.26 s` | `0.70–0.74` | `1–2` (brief 20–30% diagonal overlap) |
| **1.5 m/s (fast scramble)** | `0.65–0.72 s` | `0.98–1.08 m` | `0.18–0.22 s` | `0.64–0.69` | `2` (diagonal couplet overlap 40–60%) |

*(Note: At 1.1 m/s, each hand moves `~0.90 m` every `0.85 s`, i.e., `1.18 Hz` per limb—sitting cleanly below the `1.51–2.03 Hz` speed-climbing ceiling.)*

### Body speed modulation: the pull and the pause
**[Source]** Constant-speed climbing looks like an elevator. In *Rain World* (Jakobsson, GDC 2016, [YouTube](https://www.youtube.com/watch?v=sVntwsrjNe4), `22:25–23:49`), body speed toward the goal scales directly with the number of gripping limbs while gravity influence scales inversely—creating visible surge-and-sag that sells weight without full rigid-body muscles. *Breath of the Wild* (New Frame Plus, [YouTube](https://www.youtube.com/watch?v=hRD1EstmSPs), `07:13–07:26`) likewise adds a rhythmic vertical bounce on each pull.
**[Measured]** In [Indoor climbing Chiba](https://commons.wikimedia.org/wiki/File:Indoor_climbing_Chiba-Japan_2025_11_16.webm), `00:08.6–00:09.1` and `00:19.4–00:19.9`, the pelvis surges upward `~0.35–0.45 m` in `0.5 s` right as a freshly planted hand + driving foot engage, then slows/dwells (`00:09.6–00:10.9`, `00:20.0–00:20.6`) while a limb repositions.
**[Inferred]** Keep TOLL's gameplay collision root moving at responsive player input speed (David Rosen's "Hippocratic Oath: do no harm to controls," GDC 2014, [YouTube](https://www.youtube.com/watch?v=LNidsMesxSE), `04:21–04:24`), and modulate **visual pelvis progress** along the travel direction by `±15–20%` (max lag/lead `±0.08 m` around the gameplay root) driven by `(activePlantedLimbs / 4)` and a cosine pull impulse peaking `0.05–0.15 s` after a hand latches.

---

## 4. Edge Cases: Out of Reach, Accelerating Surfaces, Part Seams, and Overhangs

### Planted limb out of reach
**[Source]** Two-bone IK near full extension suffers from a singularity (`dl/dθ → 0` as `θ → π`), producing violent knee/elbow pops (Kovar et al., [PDF](https://graphics.cs.wisc.edu/Papers/2002/KSG02/cleanup.pdf), §4.4, Fig. 6, p. 6; Dan Floyd on *Shadow of the Colossus*, [YouTube](https://www.youtube.com/watch?v=LVHM4spXuOM), `02:44–03:14`).
- **Prevent popping:** Use Holden's exponential soft extension clamp ([theorangeduck.com](https://theorangeduck.com/page/inverse-kinematics-foot-locking), `softening = 0.005–0.015 m`) OR Kovar's angle damping above `ρ = 160°` (`2.8 rad`) with `≤ 2.5%` bone stretch ([PDF](https://graphics.cs.wisc.edu/Papers/2002/KSG02/cleanup.pdf), §5, p. 7).
- **Avoid the "dinosaur" crouch:** Holden warns against pulling the pelvis excessively to save an overstretched limb; cap pelvis pull-in to `≤ 0.10 m`.
- **Emergency unlock:** If `||target - joint|| > 0.98 * L_max` (or `> 0.94 * L_max` for a trailing limb when `≥ 2` other limbs are planted), immediately force-release that limb into a fast recovery step (`T_f = 0.16–0.20 s`) using inertialization (`blendTime = 0.08 s`).

### Accelerating stone surfaces (walking/shaking 65 m creature)
**[Source]** In *Uncharted 4* (Mach, GDC 2017, [YouTube](https://www.youtube.com/watch?v=7S-_vuoKgR4), `18:21–19:52`, `34:21–35:19`), Naughty Dog decomposes acceleration into **local pose acceleration** and **parent platform acceleration**, caps parent acceleration spikes, pins hands/feet to the moving object, and lets the torso/legs react via local-space springs. In *Shadow of the Colossus* (Rosen, GDC 2014, [YouTube](https://www.youtube.com/watch?v=LNidsMesxSE), `19:27–19:51`; Floyd, [YouTube](https://www.youtube.com/watch?v=LVHM4spXuOM), `07:33–08:17`), normal motion keeps hands and feet IK-locked; under violent shake, feet detach and the body switches to a **two-part pendulum** (`hands → chest → pelvis/legs`).
**[Inferred]** Compute surface linear + centripetal acceleration `a_part` at the climber's pelvis each 1/120 s tick:
- `|a_part| < 6 m/s²` (normal giant footsteps): hands/feet stay locked; apply a critically damped spring offset to pelvis/torso (`-k_acc * clamp(a_part, 8 m/s²)`, max `0.12 m` sway, `ω = 8–10 rad/s`, `ζ = 0.7`) so the body visibly absorbs each giant step while hands never slip.
- `|a_part| ≥ 12 m/s²` (violent shake/stomp): detach feet into a damped pendulum hanging from the two locked hands, pause gait advancement, and re-plant feet once `|a_part| < 5 m/s²` for `0.25 s`.

### Crossing between two rigid moving parts
**[Inferred]** Because each `Contact` stores its own `partId`, a climber can straddle a joint between Part A and Part B naturally—**until** Part A and Part B rotate apart. Handle this cleanly with three rules:
1. **Pelvis frame blending:** Compute the pelvis transport transform as the weighted average of planted parts' frame deltas (hands weighted `0.30` each, feet `0.20` each), re-projecting pelvis distance to the primary chest-ray part.
2. **Inter-part stretch guard:** Each tick, measure the max distance between any planted hand and planted foot (max comfortable span `~1.55 m` for a `1.75 m` human) and between left/right pairs (`~1.15 m`). If relative motion of Parts A and B pushes a limb past `0.95 * L_max`, immediately release the limb on the *non-destination* part (opposite the player's move vector) so the climber transfers cleanly onto the destination part without stretching across the seam.
3. **Seam raycasts:** Hold-search rays test *all* nearby stone parts, favoring the part hit by the chest/velocity forward ray when scores tie.

### Overhangs (`surfaceNormal · worldUp < -0.15`)
**[Source]** In *Uncharted 4* (Mach, GDC 2017, [YouTube](https://www.youtube.com/watch?v=7S-_vuoKgR4), `36:02–40:37`), overhangs switch to a two-profile hang system (softer dangling torso when idle, stiffer spine/reach profile during hand moves, with leg collisions enabled). Biomechanical studies by Quaine and Seifert show climbers on steep overhangs let hips drop slightly further from the wall or twist sideways (`hip yaw ±25–35°`) to reduce outward torque.
**[Inferred]** Scale pelvis standoff from `0.22 m` (vertical) up to `0.34 m` (45° overhang), pitch torso gravity-ward by `15–30°`, increase hand reach priority (hands lead moves; if feet fail to find footholds within `0.90 * L_leg`, transition legs to a free-hanging/flagging pendulum pose rather than stretching into empty air), and reduce nominal climb speed by `20–30%`.

---

## 5. Moving Hand and Foot Trajectories and Contact Orientation

### Lift height, arc, and speed profile
**[Source]** Johansen ([PDF](https://runevision.com/thesis/rune_skovbo_johansen_thesis.pdf), §7.3.5, pp. 77–79) derives a geometry-aware lifting arc from the tangent planes of the previous and next holds: intersect both tangent planes with the normal ray at `mid = 0.5 * (p_prev + p_next)` to get heights `h_prev, h_next`, then lift along the average surface normal by:
$$\text{lift}(u) = \left(h_{\min} + \frac{2}{\pi}\max(0, h_{\text{prev}}, h_{\text{next}})\right)\sin(\pi s(u))$$
**[Measured]** In [Indoor climbing Chiba](https://commons.wikimedia.org/wiki/File:Indoor_climbing_Chiba-Japan_2025_11_16.webm) (`00:09.1–00:09.6`, `00:19.5–00:20.0`), the hand clears the wall by only `~0.08–0.14 m` (close to the rock, not flapping wide), accelerates rapidly after release, peaks in velocity at `u ≈ 0.45–0.55`, and decelerates smoothly into the hold (`0.08–0.12 s` landing settle).
**[Inferred]** Use minimum clearance `h_min = 0.08 m` for hands and `0.10 m` for feet (plus `0.06 m` if a midpoint raycast detects a protruding rock bump), and drive arc progression with a quintic minimum-jerk curve $s(u) = 10u^3 - 15u^4 + 6u^5$ (zero velocity & acceleration at lift-off and touchdown, peak speed at `u = 0.5`). Add Johansen's lateral mid-flight offset (`±0.05 m` outward along `sin(π s)`) so moving limbs don't clip the torso or planted limbs.

### Hand opening/closing, wrist/ankle orientation, and finger curl
**[Source]** Johansen ([PDF](https://runevision.com/thesis/rune_skovbo_johansen_thesis.pdf), §7.4.3, pp. 87–90) interpolates effector orientation smoothly between **surface-aligned** in stance and **joint-local natural pose** in flight across short roll windows (`pre-land` / `post-lift`).
**[Measured]** In [Indoor climbing Chiba](https://commons.wikimedia.org/wiki/File:Indoor_climbing_Chiba-Japan_2025_11_16.webm) (`00:09.3–00:09.7`), fingers open/extend by `u ≈ 0.5–0.85` of the reach and curl shut over `~0.10 s` immediately after contact.
**[Inferred]** Practical procedural rules for TOLL:
- **Wrist orientation (planted):** Align palm `-Y` (palm face) to `-contact.localNormal`, fingers pointing along `localGrabAxis` (projected wall-up or edge perpendicular); clamp wrist extension to `15–35°` and radial/ulnar deviation to `±20°` so the wrist never breaks anatomically. During flight (`0.15 < u < 0.85`), slerp smoothly toward neutral forearm alignment.
- **Finger curl:** Open fingers (`curl = 0.15`) for `u ∈ [0.25, 0.88]`; on latch, drive `curl` to `0.85` on sharp edges/ledges (crimp/jug, detected by step-in depth `> 3 cm`) or `0.35` on flat slopers/friction faces over `0.08 s`. Optionally fire 2–3 cheap short finger-tip rays (`6 cm`) on latch to stop tips at the mesh.
- **Ankle orientation (planted):** Place toe-box ball at `contact.localPos + 0.025 m * n`; point foot forward/slightly outward (`25–45°` turnout, opening the knee away from the wall so the toe inside-edge bites the rock—clearly seen in [Indoor Bouldering V3](https://commons.wikimedia.org/wiki/File:Indoor_Bouldering_V3_Rock_Spot.webm), `00:28.0–00:29.3`). Leave heel angle free within `[-25°, +35°]` dorsiflexion/plantarflexion to track the shin naturally (Holden's toe-lock rule).

---

## 6. Body Motion That Sells Weight

1. **Hip sway and wall distance:** **[Source]** Reveret et al. (2020, [PMC7549505](https://pmc.ncbi.nlm.nih.gov/articles/PMC7549505/)) measured a `12.5 ± 2.4 cm` shift between the true whole-body COM and a hip harness marker due to limb positioning. **[Measured]** In [Indoor climbing Chiba](https://commons.wikimedia.org/wiki/File:Indoor_climbing_Chiba-Japan_2025_11_16.webm) (`00:10.1–00:10.4`, `00:20.4–00:20.7`), the climber shifts the pelvis `~0.08–0.14 m` laterally over the *supporting* foot **before** unweighting the opposite limb. **[Inferred]** Target pelvis center `0.20–0.26 m` off a vertical wall (closer on slabs, `0.28–0.34 m` on overhangs), and bias lateral pelvis offset toward the weighted centroid of planted feet (`0.65 * avgPlantedFeetX + 0.35 * avgPlantedHandsX`, damped at `ω = 7 rad/s`, clamped to `±0.14 m`).
2. **Straight arm vs. bent arm:** **[Source]** Climbing biomechanics (Seifert / Quaine) identify **straight-arm hanging** on the supporting/resting arm as the hallmark of skilled weight transfer. **[Measured]** In [Indoor climbing Chiba](https://commons.wikimedia.org/wiki/File:Indoor_climbing_Chiba-Japan_2025_11_16.webm) (`00:02.0–00:03.5`, `00:10.5–00:13.0`, `00:16.5–00:19.0`, `00:20.0–00:21.5`) and [Indoor Bouldering V3](https://commons.wikimedia.org/wiki/File:Indoor_Bouldering_V3_Rock_Spot.webm) (`00:09.3–00:12.0`, `00:24.0–00:26.7`), the higher or trailing anchor arm stays nearly straight (`165–175°`) while the lower/pulling arm bends (`80–115°`) near the chest. **[Inferred]** Let the pelvis hang slightly lower (biased toward `0.85–0.92 * L_arm` from the highest planted hand when pausing or reaching) so the non-moving upper arm naturally straightens without triggering IK pop.
3. **Shoulder rise and torso twist:** **[Measured]** At full reach in [Indoor climbing Chiba](https://commons.wikimedia.org/wiki/File:Indoor_climbing_Chiba-Japan_2025_11_16.webm) (`00:09.6–00:10.0`), the reaching clavicle elevates `~0.06–0.09 m` (`12–18°` clavicle roll) and the upper spine yaws `~10–18°` toward the reaching side, extending effective reach by `~0.08–0.12 m` while keeping the chest tight to the stone. **[Inferred]** Drive clavicle elevation (`0–15°`) and upper-spine yaw (`±15°`) proportionally to `(reachDist / L_arm - 0.65)` *before* running arm two-bone IK—this simultaneously sells effort and prevents premature reach failure.
4. **Anticipatory head look:** **[Source]** Seifert, Button, and Davids show climbers use proactive gaze, fixing on the next hold ahead of limb motion; *Breath of the Wild* explicitly turns Link's head toward the climb direction ([YouTube](https://www.youtube.com/watch?v=hRD1EstmSPs), `07:33–07:37`). **[Measured]** In [Indoor climbing Chiba](https://commons.wikimedia.org/wiki/File:Indoor_climbing_Chiba-Japan_2025_11_16.webm), head rotation leads hand lift-off by **`0.20–0.30 s`** (`00:08.8` head → `00:09.1` RH; `00:19.2` head → `00:19.5` LH). **[Inferred]** Pre-select the next moving hand's candidate hold `0.20 s` before lift-off and drive a damped neck/head look-at (`±50°` yaw, `±35°` pitch, `ω = 10 rad/s`) toward it, glancing briefly down when a foot steps high.

---

## 7. Common Causes of Visible Sliding and the Diagnostic Test for Each

| Failure Mode | Why It Causes Sliding | Exact Diagnostic Test (Pass / Fail) |
| :--- | :--- | :--- |
| **1. Animation rate / stride mismatch** ([Source] Rosen, `05:38`; Holden) | Base cycle advances faster/slower than root travel, forcing planted limbs to drag or prematurely unlock. | **Static-wall velocity sweep:** Climb flat vertical wall at `0.5`, `1.1`, `1.5 m/s`; plot `‖p_effector(t) - p_contact_world(t)‖` during stance. Must stay `< 1 mm` across all speeds. |
| **2. Blending contact positions or IK weights during stance** ([Source] Bollo, `27:16`) | Cross-fading between two holds or ramping IK weight `< 1.0` while planted drags the hand linearly across rock. | **Weight assertion:** Assert `ikWeight === 1.0` and `inertialOffset === 0` on every frame where `state === PLANTED` (after `0.05 s` catch). Log any stance frame with tangential displacement `> 0.5 mm/frame`. |
| **3. Updating IK target every frame while planted** ([Source] Johansen, p. 69; Kovar, §4.1) | Re-querying closest-point or raycast per frame shifts the target as the body/ray angle moves. | **Immutable contact ID check:** Draw a persistent 3D debug sphere attached to `part.localPos` at plant time. If the IK target sphere ever separates from the plant sphere during stance, target is being mutated. |
| **4. Reprojecting planted contact onto surface each frame** | Projecting world-space effector back onto the triangle mesh every frame slides tangentially along curved/moving faces. | **Triangle-barycentric drift test:** Record `(partId, triIndex, localPos)` at plant. On a curved moving rock part, verify `localPos` is bit-identical every frame until release. |
| **5. Solving IK before the moving part updates (1-frame lag)** ([Source] Mach, `51:58`) | Solving IK against `M_part(t - Δt)` while rendering rock at `M_part(t)` leaves hands trailing by `v_part * Δt` (`~1–3 cm` on a fast limb). | **Zero-climb ride test:** Stop all player input (`v_climb = 0`) while the 65 m creature walks/swings a limb at max speed. Measure `‖boneHandWorld - M_part_rendered * localPos‖` post-render. Must be `< 0.5 mm` (if proportional to `v_part`, you have a 1-frame order bug!). |
| **6. Smoothing or render interpolation applied *after* IK** ([Source] Bollo, `42:20`; Fiedler) | Lerping bone transforms between fixed 1/120 s ticks (or damping output joint angles) causes nonlinear FK arcs and lag behind `M_part(α)`. | **Slow-motion `α` scrub test:** Freeze fixed sim at `t0 → t1`, scrub render `α` from `0.0 → 1.0` in `0.1` steps while the stone part rotates `5°`. If the hand lifts off or skates across the mesh at `α = 0.5`, post-IK interpolation is active. |
| **7. Joint limits or reach clamp pulling effector off contact** ([Source] Holden; Kovar, §4.4) | Clamping `targetLength` to `maxExtension - softening` or twisting wrist/elbow limits pulls the hand off the rock before unlock triggers. | **Stance residual alarm:** Compute `err = ‖FK_handPos - M_part * localPos‖` immediately after IK. Any stance frame with `err > 2 mm` reveals reach clamping, pole-vector flip, or post-IK limit clamping overriding the lock. |

---

## 8. Recommended Algorithm for TOLL + Frame-by-Frame Review Checklist

### Ordered per-tick & per-render algorithm with starting parameters

**Constants (1.75 m climber, 1.1 m/s nominal):**
- Limb lengths: `L_arm = 0.65 m` (shoulder→palm), `L_leg = 0.86 m` (hip→ankle), `softening = 0.010 m`, `maxStretch = 1.02` (only above `160°` elbow/knee).
- Rest anchors (pelvis-local, `+Y` wall-up, `+X` wall-right): `LH(-0.24, +0.58)`, `RH(+0.24, +0.58)`, `LF(-0.18, -0.58)`, `RF(+0.18, -0.58)`.
- Gait timing at speed `v` (`0.4–1.5 m/s`): `T_cycle = clamp(0.95 / max(v, 0.35), 0.65, 1.50) s`; `T_flight = clamp(0.28 - 0.05 * v, 0.19, 0.30) s`; max simultaneous movers `= 1` if `v < 0.9 m/s`, `= 2` (diagonal pair only, minimum phase lag `0.55 * T_flight`) if `v ≥ 0.9 m/s`.
- Unlock / strain limits: normal step trigger when `phase` crosses lift-off AND `||p_planted - p_ideal|| > 0.22 m` (prevents jitter steps when idle); emergency unlock if `||p_planted - joint|| > 0.96 * L_max` or inter-part span `> 1.55 m`.
- Pelvis standoff: `0.22 m` (vertical) to `0.34 m` (overhang); max pelvis pull-in for reach `0.10 m`; max sway `±0.14 m`.
- Inertialization: unlock `blendTime = 0.09 s` (cubic Hermite, world-offset in destination part's local space); head look lead `= 0.20 s`.

**A. Fixed Step (`dt = 1/120 s`):**
1. **Step creature parts:** Save `part.prevMatrix = part.currMatrix`, advance creature kinematics to `part.currMatrix`. Compute surface acceleration `a_part` at climber pelvis.
2. **Transport & move climber root:** Apply weighted average `ΔM` of planted parts to climber frame; integrate player surface velocity `v_surface` on mesh; re-project gameplay root onto primary surface triangle. Record `(prevRoot, currRoot)`.
3. **Evaluate strain & emergency unlocks:** For each planted limb, check `||M_part.curr * localPos - joint|| / L_max` and cross-part span. If `|a_part| > 12 m/s²`, detach feet into hang-pendulum mode. If a limb exceeds `0.96 * L_max` and `≥ 2` other limbs remain planted (or `≥ 1` hand on overhang), force release.
4. **Run gait scheduler & hold selection:**
   - Advance global distance-coupled phase (`dPhase = (|v_surface| / strideLength) * dt`, parked per-limb at stance when `|v_surface| < 0.05 m/s` per Johansen §7.5.1).
   - `0.20 s` before next limb's lift-off, run the 14-sample hold search around `p_ideal = p_rest + v_surface * (T_flight + 0.35 * T_cycle)` across nearby stone parts, score ledges/concavity/separation/reach, and feed the winner to the head look target.
   - At lift-off (`u = 0`), snapshot `startContact = currentContact`, set `targetContact = bestHold`, initialize cubic inertialization offset from current effector state, and set `state = SWINGING`.
   - For `u < 0.4`, allow target re-query only if `targetContact` exits `[0.25, 0.92] * L_max` or direction changes `> 30°`; freeze `targetContact` for `u ≥ 0.4`.
   - At `u ≥ 1.0`, set `currentContact = targetContact` (immutable!), `state = PLANTED`, trigger brief pull-impulse boost on visual pelvis.

**B. Render Frame (at Three.js interpolation `α ∈ [0,1]`):**
1. **Interpolate rigid parts:** Set every stone part mesh to `M_part(α)` (`lerp`/`slerp` between `prev` and `curr`).
2. **Interpolate body & secondary weight:** Compute `root(α)`, add visual pull-pause modulation (`±0.06 m`), lateral hip sway toward weighted planted feet (`±0.14 m`), and spring acceleration lag (`-k * clamp(a_part, 8 m/s²)`). Orient spine/clavicles (`0–15°` rise on reaching arm) and neck/head toward `lookTarget(α)`.
3. **Resolve effector targets in rendered world space:**
   - If `PLANTED`: `p_target = M_part(α) * contact.localPos`, `n_target = rot(M_part(α)) * contact.localNormal`.
   - If `SWINGING`: compute `p0 = M_start(α) * start.localPos`, `p1 = M_end(α) * end.localPos`; evaluate minimum-jerk $s(u(\alpha))$, Johansen tangent-plane lift arc (`h_min = 0.08/0.10 m`), outward clearance offset, plus decaying unlock inertialization offset (zero by `u ≈ 0.35`).
4. **Pelvis reach solve:** Clamp pelvis offset (`≤ 0.10 m`) toward the intersection of planted limb reach spheres (`0.95 * L_max`) using Johansen's smooth harmonic blend ([PDF](https://runevision.com/thesis/rune_skovbo_johansen_thesis.pdf), Eq. 7.17, p. 86).
5. **Two-bone IK + orientation (per limb):** Run Holden's pose-preserving two-bone IK with exponential soft clamp (`softening = 0.010 m`) and optional `≤ 2%` micro-stretch only if `PLANTED` and angle `> 160°`. Apply wrist/ankle surface alignment blended across `u ∈ [0, 0.15]` and `[0.85, 1.0]`, then finger curl (`0.15` mid-flight → `0.85` edge / `0.35` flat on latch). Update Three.js `SkinnedMesh` bone matrices directly—**no post-IK smoothing**.

### Frame-by-frame review checklist
Capture a 60 fps screen recording and step single frames (`<` / `>`) across five test cases:
- [ ] **Stationary ride on walking creature (`v = 0`):** Put a screen marker on a rock texture feature under each palm and toe. Zero pixel drift across an entire creature stride and leg swing.
- [ ] **Slow/nominal/fast climb (`0.5`, `1.1`, `1.5 m/s`):** During stance, each hand/foot remains pixel-locked to its exact stone facet from frame of touch to frame of lift-off—no micro-slide on the first 2 frames after catch or last 2 frames before release.
- [ ] **Part seam crossing:** Climb across a rotating knee/shoulder joint between two stone parts. Neither limb stretches past `102%` length nor skates across the gap; trailing limb releases cleanly before full hyperextension.
- [ ] **Arc & penetration:** Mid-flight hands/feet clear convex stone edges by `5–15 cm`, never slice through rock, never snap sideways in the last half of flight, and fingers open mid-reach before curling shut on contact.
- [ ] **Weight & anticipation:** Before each upward hand reach, head looks up `~0.2 s` early, hips shift toward the opposite planted foot, reaching shoulder rises, resting upper arm straightens (`~165–175°`) without elbow popping, and body surges slightly on the pull rather than gliding at uniform elevator speed.

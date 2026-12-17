# The moving forearm
## Procedural movement research and a controller-first playground for one boss fight

17 December 2026 · [cmoyates/sotc-boss-fight](https://github.com/cmoyates/sotc-boss-fight) · Research and implementation proposal. No game code or benchmark results are implied.

**The first convincing moment.** Stand still on a moving arm. Walk up it. As the arm rolls from floor to wall, catch a lip and let the hips swing beneath the hands. The giant winds up. Brace, keep one palm still while the other reaches across an opening elbow, then pull onto the shoulder. Replay the same wind-up, overreach instead, fall, catch a lower rail and try again. The same movement and contact rules must explain both takes.

**The design bet.** Use a responsive motor, a few authored poses, support-relative contacts and fast geometric limb solves. Give the controller authority over intent, collision authority over outcomes and the pose authority over expression. One exception matters. Reachability must feed back into the movement decision *before* a transfer commits. A cosmetic IK pass cannot rescue an impossible move.

**Start here** — [Coding-agent handoff](#coding-agent-handoff) · [Source walkthrough](#source-walkthrough) · [Independent implementations](#independent-implementations) · [What to modernize](#what-to-modernize) · [Playground](#playground) · [Solver design](#solver-design) · [Build order](#build-order) · [Verification](#verification) · [Decisions to grill](#decisions-to-grill)

## Coding-agent handoff

> Read this brief and the current repository instructions, README, docs/game-design.md, docs/architecture.md, docs/animation.md, docs/engine-decision.md, docs/mvp-brief.md and docs/performance.md. Reconcile changes with the actual checkout first. The hard requirement is simple, satisfying gamepad play from start through retry. Preserve the engine decision in [ADR 0001](adr/0001-bevy-host-engine-free-encounter.md): Bevy 0.20.1 hosts, and the simulation lives in the engine-free `encounter` crate on a 120 Hz fixed tick using `parry3d` queries. The research below describes behaviours to study. Build original code, poses and fixtures.
>
> Start with M00–M02. Get a primitive mannequin riding and jumping from a visibly rotating arm into my hands early. Write the failing invariant first, implement the smallest playable change, and keep a repeatable input recording for each failure. Report the exact run command, pad controls, two things to try, evidence, and anything that still needs a physical controller. Then work through M03–M12 in dependency order within the authorized scope. Keep optional experiments separate. Do not claim the game feels good from automated tests alone.

**Scope.** One local player, one small practice space, one programmable giant limb. No boss AI, photorealism, paid asset generation, required mocap library, character creator, full physics puppet or complete encounter needed. Use a generated mannequin. Leave the existing agent-instruction setup and project workflow alone. Implementation names and numbers in this brief are suggestions. The 120 FPS native 1440p M3 Max target is aspirational.

**Two valuable early deliveries.** M02 tests reference frames and pad response. M08 tests whether the player can interpret and survive the shake. A beautiful walk on a stationary floor proves neither. Keep the separate dressed-shoulder rendering experiment from the engine brief independent of gameplay collision.

## Source walkthrough

### How strong is the evidence?

The [2014 GDC recording](https://www.youtube.com/watch?v=LNidsMesxSE), [original slide deck](https://media.gdcvault.com/GDC2014/Presentations/Rosen_David_Animation_Bootcamp_An.pdf) and [Wolfire’s earlier staged prototype](https://www.wolfire.com/blog/2008/11/procedural-animation-redux/) explain the method. The slide deck moves from simple physical shapes and a centre of mass through the stride wheel, synchronized blends, compression, landing, flips and IK. The later ragdoll, weapon and case-study material spans several games. The slide mentioning 13 keyframes describes a demonstration. It cannot establish the number of poses in the released game.

The code references below are pinned to [Wolfire’s public snapshot](https://github.com/WolfireGames/overgrowth/tree/245fe4828631c84c0023d29d1525f5716ccb6106). Eleven related script and C++ files were inspected at that revision. This is static source analysis. I did not run an instrumented copy of the commercial game. Its [repository notice](https://github.com/WolfireGames/overgrowth#readme) distinguishes code from the separately distributed game data. We can establish how clips are sampled and modified. Exact shipped pose curves, all per-character XML settings, tuning and the original feel cannot be reconstructed from those code paths alone. Use an original silhouette, encounter, rig and animation data.

### 1. Movement comes before pose

- [Player input](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/playercontrol.as#L481-L509) constructs a horizontal basis from camera facing and combines the movement axes. [State routing](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/aschar.as#L3909-L4044) separates ordinary motion from attacks, knockdowns and ragdolls. In the movement branch, crouch, air/ground time and tilt are updated before movement controls, animation selection, physics and collision. [Control dispatch](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/aschar.as#L8028-L8076) chooses ground, ledge or air behaviour. This ordering is an observation, not the proposed tick order for a moving giant.
- [Ground control](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/aschar.as#L7441-L7606) considers roll, anticipation, slope, target velocity, speed limits, stance and character differences. [Physics](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/aschar.as#L15356-L15378) applies gravity in air and distinct velocity decay when grounded. Acceleration plus damping gives much of the feel. The animation does not have to finish a start clip before the character can react.
- The talk’s bumper and lifter have concrete relatives in [body shape and lateral correction](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/aschar.as#L8456-L8523), [standing tests](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/aschar.as#L8541-L8587) and [ground response](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/aschar.as#L8675-L8788). Sliding a scaled sphere resolves body clearance. A separate vertical query finds support. This separates hitting the face of a step from the question of whether the character can stand on top. It does not require cloning the exact shapes.
- [Tilt target](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/aschar.as#L7921-L7937) combines a velocity term with a filtered velocity difference scaled to a frame convention. [Tilt filter](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/aschar.as#L4236-L4241) uses different retention factors on ground and in air. [Frame transform](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/aschar.as#L13922-L13934) rotates about the posed centre of mass. Rotating about ankle height instead can throw the entire body out of balance.

**Carry forward.** Prototype a capsule, separate support probe and inclined-plane motion first. Draw desired, realized and carried velocity as distinct vectors. Do not derive a running cycle from world velocity when riding an arm.

### 2. A synchronized animation player sits underneath procedural correction

| Stage | Evidence in the public implementation | What to borrow |
| --- | --- | --- |
| Choose | [UpdateAnimation](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/aschar.as#L11834-L11986) sets stance and threat, handles rolls, chooses facing and passes speed scaled by character size into the movement blend. | Blend a small pose space. Keep turning responsive independently of foot phase. |
| Time | [AnimationReader](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Source/Graphics/animationreader.cpp#L59-L99) advances normalized time by elapsed time times frequency, processes events crossed and wraps loops. | Use an unwrapped phase counter for reliable event crossings. |
| Synchronize | [Synced groups](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Source/Asset/Asset/syncedanimation.cpp#L169-L245) sample adjacent members at the same normalized time. [Frequency](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Source/Asset/Asset/syncedanimation.cpp#L247-L300) blends rates that may be scaled by current versus reference ground speed. | Align gait landmarks before blending. Match actual metres per cycle. |
| Interpolate | [Weights](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Source/Asset/Asset/animation.cpp#L827-L870) are a four-sample uniform Catmull–Rom basis. [Sampling](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Source/Asset/Asset/animation.cpp#L1269-L1363) wraps or clamps indices, uses local interval time and blends transforms including parent-relative bones. | Four neighbouring samples per evaluation is different from exactly four keys in an entire animation. |
| Bounce | [Run bounce](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Source/Asset/Asset/syncedanimation.cpp#L127-L167) can add a gravity-shaped vertical centre offset twice per cycle, using a frequency floor and data-dependent strength. | Keep bob in the pose. Check that it never moves a planted foot or drives collision. |
| Mix | [Animation client](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Source/Graphics/animationclient.cpp#L145-L235) advances fades and layers, samples matrices and applies transitions. [Rigged object](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Source/Objects/riggedobject.cpp#L1310-L1408) then invokes the final scripted pose callback. | Keep a traceable base pose, effect weights and final solved pose for each frame. |

The GDC slides call out bicubic interpolation. The inspected single-clip code uses four cubic weights in time and a specialized transform mix. Do not apply a raw cubic polynomial to quaternion components. Also inspect [the two guards](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Source/Asset/Asset/syncedanimation.cpp#L286-L299) before translating the frequency code. Both check the previous entry. Treat the missing-reference case for each clip independently in new code and test asymmetric inputs.

### 3. Standing feet, fast locomotion and terrain are separate concerns

[Foot stance](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/aschar.as#L11726-L11832) keeps old and target positions, chooses a foot when separation grows, advances a timed step and adds a sinusoidal lift. [The movement branch](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/aschar.as#L11978-L12006) enters this path for stance motion. It is unsafe to describe every running foot as a permanently locked goal.

[Foot IK](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Source/Objects/movementobject.cpp#L2535-L2688) takes an animation weight, fades it for a roll, queries support with a sweep, limits and smooths ground-height corrections and blends surface rotation according to how close the animated foot is to the ground. There is a separate balance path. [Hip correction](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Source/Objects/movementobject.cpp#L2726-L2801) performs two iterations adjusting the hip points toward target leg lengths and preserving their separation, then computes rotation and smooths translation. [Leg reconstruction](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Source/Objects/movementobject.cpp#L2826-L2892) starts near the posed shape, adjusts knee and ankle with two distance-projection iterations and orients the bones. It handles a chain with more structure than a textbook human two-segment leg.

**Implication.** Reproduce the functions separately. Placement picks a contact. Locking preserves it. Pelvis correction makes it reachable. IK realizes it. A stronger IK solver alone cannot fix choosing the wrong rock or advancing phase while standing still.

### 4. Jump, wall contact, dodge and landing

[Pre-jump](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/aschar.as#L7489-L7526) adds an arm layer, crouch velocity and tilt. The ordinary branch sets 40 ms of anticipation, with 100 ms for two species. The preceding ground-time threshold is a different condition from forgiveness after leaving a ledge. Do not copy it as coyote time. Compare immediate takeoff against an anticipation variant on a real pad.

[Free-air controls](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/aircontrols.as#L239-L281) spend limited upward assistance while held and ascending. Release cancels the remaining upward assistance and can add a downward impulse. [Air pose](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/aircontrols.as#L126-L178) exposes vertical motion, tuck and flail separately. [Wall logic](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/aircontrols.as#L187-L237) tracks contact, exit and jump choices. A commented-out wall force is not evidence it runs. [Flip and tuck](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/fliproll.as#L181-L245) steer rotation through progress and angular velocity. [Roll](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/fliproll.as#L269-L361) has separate progress, direction, velocity and compression.

[Landing](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/aschar.as#L8387-L8454) can route a failed flip into a ragdoll and drives crouch and slide responses. [Crouch](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/aschar.as#L9225-L9232) integrates a damped scalar velocity. The landing code here uses a fixed value of 10 where a velocity-dependent expression survives in a comment. A landing scaled by impact relative to the moving surface is our proposed improvement.

### 5. Ledge grabbing is the richest reference for this project

1. **Find a face.** [Direction query](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/ledgegrab.as#L305-L342) starts from nearby sphere contacts. [Height and clearance](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/ledgegrab.as#L361-L429) sweeps a cylinder downward and rejects obstructed tops. [Further grip tests](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/ledgegrab.as#L431-L490) refine valid geometry. [Acquisition](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/ledgegrab.as#L624-L807) handles fallbacks and establishes ledge state. A ray that hits stone alone is insufficient.
2. **Drive the body.** [Ledge update](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/ledgegrab.as#L829-L1004) combines height error with velocity damping, lateral intent and updated targets. It also contains a special climb transition using a ghost-movement flag. For a rotating elbow we should validate a swept path and keep an explicit abort route.
3. **Schedule contacts.** [Gripper timing](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/ledgegrab.as#L70-L113) and [shimmy initialization](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/ledgegrab.as#L139-L177) give each limb a movement window. The two hand windows are 0–0.4 and 0.5–0.9 of a cycle. Their corresponding feet follow at 0.1–0.5 and 0.6–1.0. The overlapping feet and hands prevent a robotic four-limb translation.
4. **Transfer weight.** While a gripper moves through normalized progress u, its illustrative support weight is approximately (1 − sin(πu))². At midpoint that limb contributes almost nothing. The motion includes an arc proportional to transfer distance. [Body offsets](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/ledgegrab.as#L224-L294) use normalized limb weights, a projection against the ledge plane, speed scaling, lag and constrained offsets. This is an expressive pose heuristic, not a physical force measurement.
5. **Apply the result.** [The live ledge branch](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/aschar.as#L14255-L14404) has a disabled experimental path. The alternative calls GetIKOffsets and applies the result to hips, chest, head, hands and feet before hip correction. Test the movement windows on a straight rail, then rewrite the targeting in moving local coordinates.

For the giant, the support hand must remain valid even when a swing is interrupted at 49% progress. A decorative zero-weight crossing must never silently release the last valid grip.

### 6. Sparse body controls, native solvers and secondary motion

[The final script](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/aschar.as#L14110-L14233) extracts two leg targets, two arm targets, chest, pelvis and head. It estimates the centre of mass, adjusts chest and head, then compensates for look-induced imbalance before grounded foot correction. [Later corrections](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/aschar.as#L14396-L14530) include hip and airborne balance work. [The final dispatch](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/aschar.as#L14775-L14790) rebuilds the pose.

**A source-reading trap.** The [foot wrapper](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/aschar.as#L15137-L15145) and [final IK wrapper](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/aschar.as#L12228-L12236) immediately call native code and return. The old script bodies below them look complete. Follow the [native dispatch](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Source/Objects/movementobject.cpp#L3407-L3502), which invokes legs, arms, head, body and species-specific secondary elements. [Arms](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Source/Objects/movementobject.cpp#L1685-L1812) rotate and scale an initial elbow estimate, enforce lengths and maintain additional particles. [Chest](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Source/Objects/movementobject.cpp#L2215-L2255) and [head](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Source/Objects/movementobject.cpp#L2335-L2401) have distinct state. Borrow the idea for a free wrist, belt or backpack. Never let a trailing wrist filter move a locked palm.

[Visibility handling](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Source/Objects/riggedobject.cpp#L1397-L1406) passes a signed update period to the script. [Simplification](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/aschar.as#L13852-L13875) and [early return](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/aschar.as#L14026-L14034) skip refinement under certain conditions. Our grip ownership, support transforms and collision must remain exact off-camera. Only visual refinements may be reduced.

### 7. Impacts and recovery

[Ragdoll update](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/aschar.as#L4850-L4925) separates modes, damping and recovery. [Protective poses](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/aschar.as#L4927-L5001) vary effort and layer weights based on speed, stun or elapsed time. [Recovery](https://github.com/WolfireGames/overgrowth/blob/245fe4828631c84c0023d29d1525f5716ccb6106/Data/Scripts/aschar.as#L5002-L5028) considers delay, velocity and the possibility of a roll. First implement a deterministic swing, slip and catch. A later physical fall can inherit joint velocities, briefly drive protective poses, determine face-up or face-down recovery and blend back only after a safe capsule can be placed.

## Independent implementations

These are different kinds of evidence. The first five explicitly cite Rosen or Overgrowth. Links to examples describe what to inspect, not proof that the systems are production-ready. No third-party implementation was executed or benchmarked here.

| Reference | What it contributes | Experiment or limitation |
| --- | --- | --- |
| [UpRoom Games, Procedural Climbing](https://www.uproomgames.com/dev-log/procedural-climbing) | The developer explicitly links Rosen’s talk, traces failed target matching and describes interpolated holds, parented effectors and timing problems with rigid bodies. | **Read first.** Move one handhold during the reach. Compare a frozen world target against one reconstructed on the current tick. Try a hold whose chest path is blocked. |
| [monjar, Procedural Biped](https://github.com/monjar/Advanced-Procedural-Animations-Study/blob/main/demos/07-biped/README.md) | A particularly close mannequin study. Distance-driven gait, stance duration, toe roll, pelvis reach clamp, head stabilization and explicit failure modes. | Compare a speed-dependent stance duration with a constant one. Excessively long stance can make a sprinter look crouched. Add a dedicated pivot test. |
| [essogi, Keyframe Character Animation](https://github.com/essogi/keyframe-character-animation/blob/main/TECHNIQUE.md) | Four keys per gait, matched walk/run phases and quaternion interpolation in C++ and OpenGL. | Generate jogging from the two endpoint gaits. Compare acceleration and sudden stops with separate authored transitions. |
| [wellwhy, anim_proc_gen](https://github.com/wellwhy/anim_proc_gen) | Unity experiment explicitly targeting the GDC technique, including acceleration curves and camera. | Compare two-key linear, four-key linear and cubic position sampling at identical speeds. A smoother curve can overshoot a contact. |
| [UnityProceduralAnimation](https://github.com/temporiIlustribus/UnityProceduralAnimation) | Combines Rosen and Ubisoft’s [IK Rig](https://gdcvault.com/play/1022984/IK-Rig-Procedural-Pose). Sticky, repel and attract behaviours layer intent onto IK poses. | Anchor a hand to a moving parent. Let an uncommitted hand approach a nearby grip. Keep avoidance subordinate to a secure grip. |
| [BoneDry motion source](https://github.com/wrong-nebula/bonedry/tree/main/crates/bonedry-motion/src) | The same GitHub owner as Sculta. Rust modules for [locomotion](https://github.com/wrong-nebula/bonedry/blob/main/crates/bonedry-motion/src/locomotion.rs), [springs](https://github.com/wrong-nebula/bonedry/blob/main/crates/bonedry-motion/src/spring.rs) and [inertialization](https://github.com/wrong-nebula/bonedry/blob/main/crates/bonedry-motion/src/inertialize.rs). | The inspected walk generator returns a sampled clip with a configured speed and stride. Its straight-line stance calculation does not establish stability on a rolling arm. Use as a comparison, not an automatic dependency. |
| [Cairn developer interview](https://www.gamedeveloper.com/design/cairn-s-manual-climbing-system-is-like-a-vertical-death-stranding-) | Independent production example of procedural climbing, IK, limb selection and readable strain. | Retain the bodily cues. Automate limb choice to meet our controller requirement. |
| [Epic’s Game Animation Sample](https://dev.epicgames.com/documentation/unreal-engine/game-animation-sample-project-in-unreal-engine) | Playable reference for traversal obstacles, animation selection and debugging with a large motion collection. | Borrow the comparison environment. Avoid making a motion library the admission price for this prototype. |

## What to modernize

| Priority | Technique and source | Why, and how to decide |
| --- | --- | --- |
| First | [Exact damped springs](https://theorangeduck.com/page/spring-roll-call) | Replace frame-count constants with parameters in seconds. Test a fixed target over equal elapsed time. Use distinct responses for torso, head and landing. A precise integrator still needs good targets. |
| First | [Analytic two-joint IK](https://theorangeduck.com/page/simple-two-joint) | Fast predictable elbows and knees for a human dummy. Use a pole vector, previous bend plane, reach limits and known palm/sole offsets. Test full extension and targets behind the hip. |
| First | [Holden, Inverse Kinematics and Foot Locking, July 2026](https://theorangeduck.com/page/inverse-kinematics-foot-locking) | Author stance labels for sparse poses. Blend into and out of a fixed toe target. On our arm it is fixed in support space. Distinguish a rolling heel from a sliding toe. |
| First | [Velocity propagation](https://theorangeduck.com/page/propagating-velocities-through-animation-systems) | Carry platform angular velocity to point velocities. Preserve it at detachment, invalidate stale history on reset and measure smooth transitions. |
| After baseline | [Inertialization and dead blending](https://theorangeduck.com/page/dead-blending) | Preserve outgoing position and velocity while switching to a jump, brace or stumble. Compare against a short crossfade under repeated interruption. Pin contacts after blending. |
| After baseline | [Motion warping](https://dev.epicgames.com/documentation/en-us/unreal-engine/motion-warping-in-unreal-engine) | Adapt one pull-up to different ledge heights. Correct during an explicit window toward a moving destination. Reject blocked or infeasible paths. |
| Only if needed | [Position-based full-body IK](https://dev.epicgames.com/documentation/en-us/unreal-engine/control-rig-full-body-ik-in-unreal-engine) | When separate arms fight torso limits on split supports, try a bounded pelvis/spine/clavicle solve with preferred angles and stiffness. Compare reach failures and joint flips at equal CPU budget. |
| Later | [Motion matching sample](https://github.com/orangeduck/Motion-Matching) and [Ubisoft learned matching](https://www.ubisoft.com/en-us/studio/laforge/news/3NWqwcMU9lMfumgfPAEfka/learned-motion-matching) | Consider a small recorded library only if starts, stops and pivots stay weak. Retrieval needs coverage. A learned compression strategy does not create missing traversal contacts. |
| Research | [MotionBricks, SIGGRAPH 2026](https://research.nvidia.com/labs/gear/motionbricks/pdfs/motionbricks_siggraph_2026.pdf) and [Control Operators, 2025](https://www.theorangeduck.com/page/control-operators-interactive-character-animation) | Borrow object-relative intent keyframes and distinguish soft guidance from required contact. Try hand-authored constraints first. Evaluate learned in-betweening offline only after collecting failed transitions. |

**Avoid two common mistakes.** First, matching gait phase to distance reduces systematic travel error, but cannot solve turning, imperfect keys, uneven terrain and opposing moving holds by itself. Second, a physics-based puppet can make a slip look wonderful while hiding a broken grip transition. Keep the first release deterministic and explainable.

## Playground

### The practice space

Build one compact greybox yard in metres, Y up, with a 1 m floor grid, 10 cm contact stripes, a visible horizon, neutral light and a shadow. Put all stations a short walk from a central spawn. Face the first test on launch. Number and name the stations in a controller-navigable menu. The menu may teleport and restore presets. The continuous route must also work by walking through it.

| Station | Build | What the player tries to break |
| --- | --- | --- |
| 0 · Runway | 24 × 6 m, metre lines, slalom cones, U-turn box, waist-high wall | Creep, accelerate, brake on a line, pivot 180°, figure eight, brush a wall and keep moving. |
| 1 · Feet | Paired tracks with 10°, 25°, 40° ramps, cross-slope, steps of 0.10/0.20/0.35 m, low ceiling and narrow beam | One foot higher than the other. Uphill stop, downhill start, toe on a lip, denied step-up, loss of support at an edge. |
| 2 · Air | Adjustable 0.5–3 m gaps, staggered platforms, 0.3/1/2 m drops, overhead beam | Tap versus hold, late departure, early landing input, jump into ceiling, miss, recover. Set gap markers from measured reach. |
| 3 · Grip wall | Continuous horizontal lip, authored rails, missing section, inside and outside corners, blocked top, invalid decorative seam | Jump to catch, shimmy both ways, stop halfway, reach up/down, pull up, deliberately drop. |
| 4 · Motion bench | 6 × 3 m slab with selectable translation, yaw, roll, lift and rapid reversal. Mark the centre and a 2 m radius. | Idle ride, walk against movement, centre/rim jump, land on a rising deck, dodge at the transition to a hang. |
| 5 · Elbow | Two independently rotating sections, three plates, rigid lip, lower recovery rail and narrow transfer | Straddle separate supports. Reverse the joint at mid-reach, remove a hold and deliberately trap the camera. |
| 6 · Forearm | Approximately 12 × 3 m forearm leading across the elbow to an elevated shoulder. Catch rail on the descending side. | Read a plant, sprint, catch, brace, transfer, mantle and activate one shoulder target. Fail and retry in seconds. |
| 7 · Recovery | Padded floor, low obstruction, lateral push and adjustable shove | Light stagger, heavy slip, optional physical fall and clearance-aware stand. Repeat near a wall. |

Suggested layout runs from the runway through feet and air to the grip wall. The motion bench and elbow sit alongside the forearm so a bug can be reduced to a single surface. Let the player instantly restart a station, repeat the same pattern, step through a recorded take or watch a side-on ghost. Keep those tools in the pause menu. No gameplay input should require a debug chord.

### Original placeholder rig

Build the mannequin from capsules, boxes and spheres. Use the exact same skeleton data to draw debug bones and rigid limb pieces. It needs no animation asset, external tool or skinned shader. Give it an asymmetrical chest stripe, contrasting left and right gloves, flat soles, heel/toe marks, an obvious nose and visible elbow and knee markings. The silhouette should show weight even when the overlay is off.

- Start around 1.8 m tall. Example segment lengths in metres are thigh 0.45, shin 0.43, upper arm 0.32, forearm 0.27. Measure palm, heel and toe offsets on the generated rig. A wrist joint is not a gripping surface.
- Root at the motor reference, pelvis, spine, chest, neck and head. Each arm has clavicle, upper arm, forearm, hand and palm marker. Each leg has thigh, shin, foot and toe plus heel and sole markers. Use oriented contact frames. Fingers can wait.
- Store bind-local transforms, parent indices in evaluation order, named sockets, bend axes, limits and neutral pose. Draw reach spheres. Add a second preset with shorter arms to expose hard-coded distances.
- Author editable poses using local joint rotations and root-relative targets. Start with stand, compressed stand, left reach/pass for walk and run, rising, falling, landing, hanging, side reach, brace and a pull-up midpoint. Mirror only symmetric poses. Reflect positions and transform rotation bases consistently. Test mirror twice restores the original.
- Later validate with an original skinned glTF. Resolve joint names once, handle bind axes/scale explicitly and compare the contact sockets against the primitive rig at matching proportions. [Bevy skinned example](https://bevy.org/examples-webgpu/gltf/gltf-skinned-mesh/) shows one approach.

### Controls and feel

| Input | Ground and air | Attached |
| --- | --- | --- |
| Left stick | Camera-relative walk through run | Steer the next grip along the visible surface |
| Right stick | Look, override assistance | Frame the next reach, stable horizon |
| South face | Jump, hold for a higher arc | Commit to a leap or pull-up when a clear top is indicated |
| East face | Evade on ground | Deliberate drop |
| Right trigger | Brace for a known impulse | Hold through shake, with toggle alternative |
| West face | Interact | Activate the shoulder target |
| Menu | Pause, select station, reset, settings | Same |

A valid lip can catch automatically during an eligible fall. A normal hang persists without holding a button. Keep the pad usable with music, vibration and camera shake off. No limb-by-limb controls. Use contextual prompts only when the action is valid. If a controller disconnects, pause, clear held and buffered actions, show reconnect and allow resumption without keyboard input.

Start tuning at 0.12 radial deadzone, a 100 ms jump buffer and 80 ms departure grace. Rescale the remaining stick range continuously. Compare with the assists disabled. Prevent double use of an edge press and require an intentional new press after a drop before catching the same lip, or wait until the player leaves its capture region. A different lower lip remains eligible. Expose acceleration, braking, air steering, snap range, grab cone, camera response, inverting look and vibration through presets.

### Repeatable forearm cycle

Use authored curves evaluated from simulation time. Suggested timings below are adjustable. Use smooth endpoints for movement. Freeze clock and derivative history together on pause.

| Time | Motion | Visible choice |
| --- | --- | --- |
| 0–2 s | Hand settles, elbow rises slightly | Wait for the ramp or board at the tip |
| 2–6 s | Forearm offers a gentle incline | Walk to the striped lip or sprint across |
| 6–8 s | Roll to approximately 75° | Convert support to hanging if the hand sweep can reach the lip |
| 8–9.5 s | Shoulder draws back, loose markers slide | Brace or prepare another reach |
| 9.5–10.5 s | One repeatable, bounded shake | Keep the grip or fall toward the recovery rail |
| 10.5–15 s | Elbow opens and shoulder tilts down | Transfer, pull up and press the action button |
| 15–18 s | Return safely toward neutral | Finish or retry. Never teleport an attached rider at loop wrap. |

Create checkpoints just before the roll and the shake. Let a tester repeat a failure in under two seconds. Trigger immediate contact effects on the authoritative events. The adaptive score may follow later. Music never schedules a gameplay impulse.


## Solver design

### One clock for gameplay

Run a fixed 120 Hz simulation (decided). Measure its cost; drop to 60 Hz only if profiling shows the simulation is the bottleneck. The display can present independently. Keep the math testable headlessly. The host owns device events, assets, presentation, audio and diagnostics. The `encounter` crate owns the current and previous snapshots, collision queries and a tick function. Use `parry3d` capsule sweeps against simple rigid shapes; no general physics engine.

| Record | Minimum contents |
| --- | --- |
| Command | Tick, rescaled movement, look delta, held bits, ordered press/release edges, camera basis used for movement |
| Body | Root pose, capsule, world velocity in air or support-relative velocity on ground, facing, last safe pose, grace and buffer deadlines |
| Surface | Stable ID with generation, previous and current rigid transform, collision shape, walkability, authored rails, enabled flag |
| Anchor | Surface ID, rail ID or coordinate, local point and local normal/tangent, limb, contact age, state and weight |
| Pose state | Phase, active steps, swing trajectories, poles, joint offsets and velocities, cached stable tangent |
| Trace | Tick, command, mode, chosen and rejected contacts, reasons, support velocity, impulses, emitted events, seed and tuning revision |

Use one mutually exclusive body mode from grounded, airborne, hanging, mantling and recovering. Track each limb as free, seeking, planted or releasing. Brace is a modifier. An evade has a duration and allowed modes. Define one transition priority for simultaneous inputs. For example, invalid geometry releases first, then explicit drop, then committed transition, then voluntary reach, then passive catch. Never let a buffered ground jump immediately turn a catch into a mantle. Consume the edge or expire it on mode change.

```text
frame     collect events once, timestamp edges, retain until consumed
tick      latch command for this interval, advance scripted supports
          invalidate stale anchors, carry supported body, apply intent
          sweep relative motion, find support and reachable holds
          commit mode and anchor changes, resolve root clearance
          advance stride and step targets, save snapshot and events
present   interpolate supports and rider in matching frames
          compose base pose, solve shared pelvis/chest, then limbs
          update camera, draw diagnostics, dispatch each event once
```

Hold analog values across catch-up ticks. Deliver each edge to exactly one tick even if a render frame runs zero or several. Replay the recorded commands without polling hardware. Cap catch-up work, record discarded time and flag invalid performance runs. On reset restore the supports, animation history, inputs, camera and event cursor together. Avoid inventing velocities from a teleport.

### Ride the surface once

Let T map a rigid local point to world space. Store a planted point as q = inverse(T₀) p₀. Next tick it belongs at T₁ q. Carry the rider by the same delta, then sweep the player's relative displacement. Keep the capsule upright under world gravity. Transport facing by the change of projected forward with a stable fallback near vertical. Avoid rotating the view unconditionally with the limb.

For a point p on a support with origin c, the instantaneous surface velocity is

```text
v_surface(p) = v_origin + angular_velocity × (p − c)
v_release    = v_surface(root) + v_relative_world + jump_impulse
```

Use analytic derivatives of the test curves when available. Otherwise use the shortest rotation delta and axis-angle divided by the step, or difference two transforms of the same local point. A hanging root that swings has its own relative velocity. Use its actual constrained motion, counting support motion once. If using the measured world derivative directly, add only the jump impulse. Transfer to a new support by subtracting that support's point velocity from the world velocity. Classify a landing by incoming normal speed relative to the contacted surface. Cache departure velocity through coyote time and avoid applying it again on a late jump.

Sweep the carry itself against other obstacles. For rapidly moving obstacles evaluate relative motion over intermediate transforms. Subdivide until the translation plus farthest relevant radius times angular travel is small relative to the capsule radius. Flag a limit hit and stop safely if the solver cannot resolve the interval. Never silently tunnel or force a capsule through a closing elbow.

At presentation interpolate the support translation and shortest rotation, then transform the interpolated local rider coordinates. Rebuild planted targets from that same visible transform and finish IK. Interpolating two world positions alone cuts across a circular path. When IDs change, start a new history at the transition and smooth only the visible freely moving parts.

### From the stick to a stride

1. Subtract the radial deadzone and divide by the remaining radius. Clamp magnitude at one. Keep direction, apply a tunable response curve and project camera forward onto the travel plane. Fall back to the previous good direction if looking straight down. On a wall, use a consistent rail tangent and projected up. Blend through camera reversals so a held stick does not swap hands unexpectedly.
2. Approach desired tangential velocity with bounded acceleration. Give braking and reversal their own limits. Try 5 m/s top speed, 25 m/s² acceleration and 35 m/s² braking. Sweep, slide along blocking planes and probe down. Permit a step only if an up, forward and down sweep clears and finds walkable support. Suppress ground snap during takeoff. Try 38° entry and 42° exit limits to avoid flicker. Keep explicit steep-slide and fall outcomes.
3. Measure travel of the motor in support coordinates after collision. Exclude platform carry, depenetration, teleports and cosmetic hip sway. A complete stride runs from one left touchdown to the next. Advance phase by distance divided by full stride length, wrap at one and offset the other foot by 0.5. Blend stride length with speed. Try 1.4 m at 1.4 m/s and 3 m at 5 m/s. Test crossed intervals, including wrap, for events. A stopped rider can finish an outstanding step and settle once.
4. During stance pin the sole. Predict the next plant with relative velocity, intended turn and time to touchdown. Probe the predicted ground, store its local target and swing with a smooth horizontal curve plus clearance over the obstacle. Allow early target correction. Commit late in swing. Use an alternating reposition step for a large turn at zero speed, triggered by stance twist or reach. A hard reversal can shorten a step.
5. The authored pose supplies the silhouette. Let contact correction move a bounded pelvis, then solve the legs. Blend local joint rotations along the shortest quaternion arc. Bias chest lean with filtered acceleration, pelvis shift toward the stance leg, and arm swing opposite the legs. Fade secondary motion during a catch.

| Phase | Suggested first walk keys | Visible cue |
| --- | --- | --- |
| 0.00 | Left heel meets ground, right toes trailing | Long opposed limbs, pelvis near centre |
| 0.12 | Weight accepts onto the left | Bent left knee, low hips, right toe frees |
| 0.25 | Right foot passes | Hips over left shoe, swinging toe clears |
| 0.38 | Push into the next stride | Hips rise, right shin opens |
| 0.50–1.00 | Mirror the first half | Reverse the lateral shift and twist |

Start with a walk stance fraction near 0.62, a run near 0.38 and a separate flight silhouette. Tune the keys with the IK overlay off, then inspect correction size with it on. Repeated large corrections mean the stride or the base pose needs work.

### Two bones and a planted sole

Sample heel and toe, plus a lateral point or reliable surface normal. Reject samples across disconnected heights. Construct a foot orientation from the projected heading and the accepted normal. Subtract the rotated ankle-to-sole offset from the desired sole position to get the actual ankle target. Limit ankle tilt and release a dangling toe naturally.

For root A, target B and positive segment lengths a and b, solve in the plane of the desired bend. Use the same routine for elbow and knee.

```text
u = safe_unit(B − A, previous_direction)
d = clamp(length(B − A), abs(a − b) + epsilon, a + b − epsilon)
v = safe_unit(pole − dot(pole,u) u, previous_bend_projected)
x = (a² − b² + d²) / (2d)
h = sqrt(max(0, a² − x²))
joint = A + x u + h v
end   = A + d u
```

Here pole is a direction. If the prior bend also degenerates, project the least-aligned basis vector. Preserve the bend side and twist from the base pose, apply joint limits, then recompute actual sockets by forward kinematics. Log residual against the original target. A clamped endpoint is an unreachable target for gameplay. First try a small shared pelvis or chest displacement within collision limits. If two hard constraints conflict, protect the supporting hand, free the cosmetic foot and reject an impossible transfer. Never grow a limb to hide it.

For optional pose offsets and camera lag, an exact critically damped update with constant target over the interval is easy to test. With error e = value − target and rate w > 0, use the old values on the right.

```text
j = velocity + w e
k = exp(−w dt)
value_next    = target + (e + j dt) k
velocity_next = (velocity − w j dt) k
```

Use rotation-vector offsets for rotational decay. Seed a transition with outgoing minus incoming pose and velocity, then decay that difference on the new motion. Do this before final contact IK. Never run an additional smoothing filter over the planted palm.

### Grip, shake and mantle

**Catch.** Author a small set of local polylines with an outward normal, valid side, hand width, adjacency, top clearance and permitted actions. Sweep a hand capture volume from the previous to proposed reachable pose against moving rails. Validate approach side, reach after bounded torso adjustment, clear arm path, body clearance and remaining space for the other hand. Reject through-wall and back-side catches. The authoritative reach proxy runs on every tick even when the rig is hidden.

**Select.** For valid candidates try a normalized score of 0.5 directional agreement + 0.3 reach margin + 0.2 clearance. Keep the current choice unless a challenger improves by 0.1. Resolve ties by stable surface and rail IDs. Show candidates and rejected reasons in the overlay. Freeze a committed target in its own local frame. On separate moving plates, predict the landing transform and revalidate every tick. Use exact future motion only for scripted fixtures.

**Hang.** Start with a bounded pendulum beneath the supporting hands. Integrate gravity and relative momentum, project back into the reachable region, sweep the body and remove outward velocity at the limit. Iterate a few times with a fixed cap. Keep the supporting hand pinned until the next hand has actually made valid contact. If the target vanishes early, return to the old grip. If the old grip disappears, use any already valid remaining grip or fall. Put feet on the wall only where a probe finds purchase.

**Shake.** First author a scalar load curve synchronized with the visible wind-up. Example capacities are 0.75 while reaching, 1.10 with both hands and 1.35 while braced with both hands. A mild pulse at 1.0 should punish a reach. A strong pulse at 1.2 should require bracing. Require six consecutive over-capacity ticks at 120 Hz, reset on relief, and record why a release occurred. Brace pauses new reaches. Later compare against filtered relative acceleration, using gravity minus acceleration of the support point projected into the pull direction. Include rotational effects by differentiating the same local anchor. Clamp spikes after discontinuities. Keep the authored model if it reads better on the pad.

**Mantle.** Reserve a walkable landing first. Test a swept path through hang, chest over edge, hip lift and stand. Express targets in the destination frame, resample clearance each tick and release hands in order. Warp only the relevant portion of the root trajectory. If blocked, return to a reachable grip or fall with current velocity. Finish on confirmed support. Give a shoulder interaction the same validity checks and emit it once.

## Build order

Each milestone leaves a runnable yard. Add its station when needed. Keep controls and recording compatible where practical. If the project already supplies a feature, exercise it with the same fixture. Use one recorded take per regression. When a test fails, keep the smallest input sequence and surface curve that reproduces it.

| Slice | Failing test to write first | Implement and try on a pad | Exit evidence |
| --- | --- | --- | --- |
| M00 · Harness | A press between two ticks is lost or repeated during catch-up. | Launch into Station 0 with a controllable marker, orbit camera, pause, restart and input capture. Add a headless replay that can load a preset and tick count. | Same command sequence at four display rates. Disconnect and reconnect safely. |
| M01 · Body | Diagonal input is faster or a reversal tunnels through the wall. | Assemble the coloured mannequin, camera-relative capsule motor and basic grounded jump. Try walking a line, circling a cone and stopping behind it. | Record acceleration and stopping distance. No keyboard needed. |
| M02 · Moving floor | Idle rider drifts or jumps with doubled tangential speed. | Add Station 4 with translation and yaw first. Ride at the centre and rim, sprint against rotation and jump to fixed ground. Display world and relative velocity arrows. | Pass the rotation fixture below. **First hands-on build.** |
| M03 · Gait | A carried idle body walks, or a phase wrap duplicates a footfall. | Add sparse walk/run poses, upper-body counter-rotation, stance/swing scheduling, brake and pivot steps. Compare in side view at quarter speed. | Idle on moving deck is quiet. Both feet alternate across speed changes. |
| M04 · Terrain | A straight knee flips or the ankle passes through a step. | Add Station 1, stair sweeps, slope hysteresis, pelvis correction and analytic leg IK. Stand across a step, reverse on a slope and try a low ceiling. | Measure local sole error, show unsolved reach and deny blocked steps. |
| M05 · Air | A late jump consumes two presses or a downward-moving platform causes a false hard landing. | Add Station 2, buffered jump, grace, release-to-cut ascent, bounded air steer, impact compression, grounded evade and recovery. Sweep the evade like any move. | Tap and hold land at distinct markers. No midair second jump or snap through a ceiling. |
| M06 · Catch | A hidden rail catches through a wall or drop immediately regrabs it. | Add Station 3. Catch one fixed lip, settle onto two hands, swing, drop and catch the lower rail. | Palm stays put, drop is deliberate, invalid catches have reasons. |
| M07 · Transfer | Removing a destination at 50% reaches into empty space. | Add Station 5. Shimmy along rails, alternate hands, cross corners and reach to an independently moving plate. Reverse it during reach. | Original hold survives an aborted reach when feasible. No frame has a fictional supporting hand. |
| M08 · Shake | Identical pulses produce different results at different refresh rates. | Add roll and the two pulse presets. Telegraph with posture and moving markers. Compare a reach, two-hand rest and brace. | Replays separate all three choices. A new tester can describe why they fell with audio off. |
| M09 · Mantle | A blocked top lets the torso clip through or finish in air. | Add an authored hang-to-stand pose sequence, moving target correction and a cancellable clearance check. Raise an obstruction mid-move. | Clear, blocked and interrupted paths all finish in a valid mode. |
| M10 · Giant | The cycle wraps with a velocity spike or a support detaches from its visible plate. | Build Station 6. Drive shoulder, elbow and wrist from one hierarchy. Generate collision and rails from the final authoritative bones. Connect the complete route and shoulder action. | Save one successful ascent and one missed transfer with a lower catch. Action fires once. |
| M11 · Recovery | A fall stands the character up inside an obstacle or a blocked camera reverses input. | Add Station 7 and improve camera collision, horizon, landing responses, reduced-motion options and checkpoint retry. Try the inner elbow and underarm. | Finish, fail, reset and finish again on pad. No stale contacts, camera cuts or stuck state. |
| M12 · Rig parity | Changing joint axes or mesh scale displaces a planted socket. | Exercise a second set of proportions. If an original skinned rig is available, map it and replay the same takes beside the dummy. Keep primitive mode permanent. | Report rig errors, performance, short comparison clips and open issues. Mark skinning pending if an asset is unavailable. |

### Make the giant move without invalidating the climb

For the first arm, author shoulder orientation and wrist goals in a few readable keys. Solve the elbow with a pole hint, limit shoulder twist and delay the fingers as a visible follow-through. Build hard climbable plates under the skin. Keep a small highlighted band around each real catch surface. Decorative displacement, hair, cloth and material detail can move independently. If a pose correction changes a climbable bone, evaluate it before publishing its collision transform. A giant hand shrugging the rider off is gameplay.

After M10, try one foot plant by the giant. Transfer weight over the supporting feet, choose a reachable landing from predicted hip position, sweep a high arc, plant on the terrain and let the body settle over the new support. For a quadruped trial, move one foot at a time while the projected mass stays inside a support triangle with margin. This is a conservative slow gait heuristic. Replay the same ascent across that footfall and check whether the player sees the impulse coming.

### Optional branches

- **Vault or wall kick.** Add only if the route needs another way to board. Use a chest-height forward sweep, top query and landing clearance. For a wall kick require approach velocity and a valid normal, then suppress repeat use of the same face until separation. Reuse the jump button. A short wall run needs a time and distance limit plus a visible exit.
- **Physical fall.** Compare authored stagger against partial ragdoll from identical poses and velocities. Ignore self-contact from adjacent bones, cap corrective impulses, classify the resting orientation and test the stand-up sweep. Keep it only if it improves readability and retry speed.
- **More advanced motion.** Compare a small set of authored starts, stops and reaches against the procedural baseline before exploring a motion database or learned controller. Keep the same input recordings, collision and grip rules for a fair comparison.

## Verification

### Numerical fixtures

These are proposed acceptance tests for the new prototype. They are independent of Wolfire’s tuning. Use seconds, metres, radians and right-handed coordinates with +Y up. Fix the initial conditions and make each assertion inspect the actual output.

| Fixture | Setup and expected result |
| --- | --- |
| Turntable | Start at (2, 0, 0) relative to the pivot. Positive yaw π/2 rad/s, no walking. After 120 ticks at 120 Hz the horizontal offset is (0, −2) in XZ. After 480 ticks it returns to (2, 0). Gait distance stays zero. At the initial point the inherited velocity is (0, 0, −π) m/s. At the centre it is zero. Test both signs. Allow 1 cm position and 0.03 m/s velocity error for discretization. |
| Moving landing | Player Y velocity −4 m/s, deck +2 m/s, upward normal. Impact speed is 6 m/s. With deck −2 m/s it is 2 m/s. Moving together gives zero. |
| Phase | Walk exactly 7 m at constant 1.4 m stride length from phase zero. Expect five cycles and ten alternating touchdown crossings in (start, end]. Repeat on a translating support. Exclude initial setup events. |
| Ballistic jump | Disable release cut and snap. Initial vertical speed 6 m/s, gravity 18 m/s². Apex at 1/3 s, rise 1 m, equal-height return at 2/3 s. Use Δy = v₀ Δt − ½ g Δt² for this constant-gravity fixture. Allow one tick for contact detection. Semi-implicit Euler instead predicts 0.975 m at tick 40 and −0.05 m before floor correction at tick 80. Compare against the selected integrator. |
| Input edges | With a half-open 100 ms buffer at 120 Hz, a press 11 ticks before landing fires once, 12 expires. With 80 ms grace, 9 ticks after losing support succeeds, 10 fails. Explicit jump clears grace. |
| IK | For lengths 0.45 and 0.43 m, target distances 0, 0.01, 0.5, 0.88 and 1.2 m plus a collinear pole. In the unconstrained geometry test preserve length to 0.1 mm, finite transforms and bend continuity. A 1.2 m target must report at least 0.32 m residual. |
| Spring | From value 1 with velocity zero, target zero and w = 8, one second gives 9 exp(−8) ≈ 0.003019. Compare 30, 60, 120 and 144 equal substeps with tolerance 0.00001. |
| Load | At 120 Hz apply 5 strong ticks, one relief tick, then 6 strong ticks. Resting grip survives the first pulse and releases on tick 6 of the second. Brace before the pulse survives both. Mild load for 6 ticks frees a reaching player only. |
| Missing support | Remove a rail and create another with the same index and a new generation. An old anchor must never bind to it. Restart during shake and verify no spurious launch or duplicate impact sound. |

Add seeded property tests for rigid-frame round trips, quaternion sign equivalence, mirror-twice identity, arbitrary reachable limb triangles and repeated contact/destruction events. Save the seed and the shortest failing trace. Run pure math, motor and replay tests without a GPU. Use the same build and platform for strict replay comparisons. Across platforms compare tolerances and event order.

### What to measure

For every fully locked sample compute the actual sole, toe or palm position from the final drawn joint chain. Apply the inverse of the visible support transform and compare to the stored local point. For rolling feet use the active pivot. Report RMS, 95th percentile, maximum and duration over tolerance. Log each failed acquisition, early release, forced shortening and fraction of expected stance actually locked. A character that never plants cannot pass. Measure both simulation and rendered samples.

Suggested first targets are a 95th percentile under 1 cm for held palms and 2 cm for planted soles, with investigation of any sustained error above 3 cm. Separately require no unintended grip loss during ten baseline loops. The baseline fixture holds a stationary grip with sufficient capacity and an unobstructed body through the entire cycle. Adjust targets after watching real footage and record why.

| Symptom | First isolation test |
| --- | --- |
| Glove swims only at low refresh | Freeze the camera. Draw the interpolated rail, stored point and actual palm together. Check the order of interpolation, pose blending and IK. |
| Knees pop on braking | Draw reach margin, pole direction and pelvis correction. Compare shorter predicted steps before adding smoothing. |
| Character launches on jump | Compare world derivative with support and relative velocity arrows. Check for carry counted twice or a history reset. |
| Hands oscillate between rails | Freeze the support. Inspect candidate scores, camera basis, tie breaks and committed target lifetime. |
| Camera loses the player | Sweep a small sphere from the look pivot toward the desired camera. Shorten quickly on obstruction and restore slowly. Test shoulder swaps without changing stick intent. |
| Body looks weightless despite correct contacts | Hide debug lines and compare side-on takes. Inspect anticipation, pelvis travel, impact compression and time to recover. |

### Pad session and performance run

1. Give a first-time tester the controller at spawn. Ask them to stop on a stripe, board the deck, leap off, catch, move sideways, drop and retry. Record where they search for a button or fight the camera. Ask which movement they expected when they pressed south at the lip.
2. Let them see one wind-up, then compare braced and unbraced attempts. Ask what indicated danger and why the hand released. Repeat with music, rumble and shake off. Test gentle stick drift, held inputs across pause, reconnect, camera inversion and the brace toggle.
3. Replay identical commands at 30, 60, 120 and 144 Hz presentation. Inject one 50 ms frame. Compare authoritative mode changes, anchors, events and final root. Separately measure live input latency from event to tick and to first displayed response. Use high-speed video for physical button-to-screen latency if available.
4. On the target M3 Max, start with a release build at native 2560 × 1440 render resolution, overlays off, fixed power conditions and documented sync settings. Warm up for 30 seconds and run the same 90-second route three times. Report frame-time median, p95, p99, missed 8.33 ms frames, CPU simulation and pose time per tick, GPU frame time if available, query counts and allocations. CPU and GPU can overlap. Do not sum their timings as elapsed time.
5. Compare one change at a time with a recorded take. Try no contact correction, feet only, hands added, then torso correction. Compare visual quality, error and cost. Repeat with the dressed arm when available. A fast greybox cannot establish the final rendering budget.

### Evidence to leave in the repository

Follow the existing project conventions. Document the actual launch, test and replay commands. Keep small versioned presets, input traces, tuning and expected event sequences together. Include a debug view for contact frames, intended trajectory, capsule sweeps, selected hold, support velocity, load and bend poles. Record which tests passed, which were skipped, which measurements came from real hardware and the most obvious remaining visual defect. Preserve a quick path back to the primitive rig.

## Decisions to grill

| Question | Working default | What would change it? |
| --- | --- | --- |
| Is the first milestone a traversal toy or an animation showcase? | Ride and leap at M02. | If basic control is already proven on the actual moving geometry, start with that replay. |
| Can the player grab anywhere? | Authored continuous strips on readable plates. | Players repeatedly reach for convincing surfaces that the strips exclude. Add rails before general surface inference. |
| How much should the player manage? | Choose direction, timing, brace and drop. The solver chooses limbs. | People cannot predict the next hand. Try clearer previews and selection hysteresis first. |
| Must all shakes be survivable while stationary? | Mild yes, strong only when braced. | A tester cannot read the difference after practice. Improve anticipation or simplify to one intensity. |
| Can a leap target a distant joint automatically? | Modest assistance only within swept reach. | Compare intentional misses with frustrating near-misses, then tune the capture volume. |
| Do we need full-body physics or an animation database? | Defer both. | Reproducible failures of torso reach, impacts or transitions remain after targeted changes. Benchmark an isolated alternative. |
| What earns the next round of visual work? | A person can explain a fall, immediately retry and deliberately succeed on a moving arm. | If success feels accidental, spend the next pass on movement cues and the camera. |

**Demo to keep.** In one uninterrupted shot, stand on the rotating arm without taking a step, walk to the lip, catch as it rolls, brace with both hands through the shake, cross the elbow and pull up. Then show the failure take from the same checkpoint. The two takes should make the player's decision obvious even with the overlay and sound off.


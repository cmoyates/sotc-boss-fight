# Engine choice for one boss fight

**Decision brief · 17 December 2026 · Proposed, open for challenge**

[Encounter](game-design.md) · [Simulation](architecture.md) · [Animation](animation.md) · [Rendering](rendering.md) · [Performance](performance.md) · [First playable](mvp-brief.md)

**Recommendation.** Start with Bevy 0.20.x as the application framework and its standard physically based renderer as the baseline. Own the encounter and procedural animation in engine-independent Rust. Test a moving forearm and a fully dressed shoulder before committing to the rendering architecture. Keep custom wgpu and direct Metal as alternatives to evaluate against specific, measured problems.

**What is settled.** The game is one original, climbable boss encounter. It must feel good on a standard controller from start through retry. The repository uses Rust 2024. No engine or physics library has been selected. Native 2560 × 1440 at a sustained 120 FPS on an M3 Max is a stretch goal. There are no game-specific benchmark results yet.

**For the grilling session.** Start with the questions at the end. Challenge the recommendation, especially the cost of integrating a custom renderer after investing in Bevy. Record which answers change the decision. The proposed experiments and scores are discussion material.

## Why two characters can still make a hard engine problem

The giant is the opponent, the moving level and the largest object on screen. The player may be hanging from one rotating plate, reaching for another, while the camera passes centimetres from the creature’s skin. One frame of disagreement between the visible hand, grip anchor and collision surface can spoil the interaction.

Two different workloads follow from that observation. The gameplay tick has a strict order of operations. Surface motion determines rider motion, which determines grip and limb placement. Meanwhile, thousands of pieces of armour, moss and debris can share a small set of parent transforms. The number of gameplay actors tells us little about the cost of drawing the scene.

## Four choices

| Approach | What we gain | What we take on |
| --- | --- | --- |
| Bevy throughout | Fastest access to existing systems, assets, examples and tooling | More gameplay tied to ECS schedules, transform propagation and engine upgrades |
| **Bevy host, custom simulation** | Direct control of contacts and animation, plus a working renderer, input, UI and asset pipeline | An adapter between simulation and presentation, plus potential friction in specialized passes |
| Custom Rust runtime with native wgpu | Direct ownership of the frame, resource layout, visibility and deformation across platforms | Integrating the application stack and building or sourcing skinning, lighting, shadows, post-processing and inspection tools |
| Custom Rust runtime with direct Metal | Maximum control over Apple GPU features, pass layout and presentation | Apple-specific renderer, specialized shader work and a second backend if Windows becomes a target |

A custom runtime could still use libraries for windows, input, audio, collision queries and glTF parsing. Choosing Bevy also leaves room to replace individual rendering passes. Treat the host, simulation, renderer and graphics API as separate decisions.

## The adversarial review

### Does an entity component system help with one giant?

**Custom case.** The critical sequence is short and highly ordered. A single step function makes it easy to inspect a bad grip, replay it and test the fix. Splitting every joint and handhold into independently scheduled work adds coordination with little parallelism on this path.

**Bevy reply.** One fixed-update system can call that same function. Bevy can schedule unrelated work, manage assets and track independently moving objects without owning the internal representation of the giant.

**Judgment.** Keep the simulation explicit. Use ECS entities where independent identity or lifetime matters. A plate can live in a packed attachment array until it breaks free and needs an independent physics body.

### Does a custom renderer buy enough to justify it?

**Custom case.** A single set of current and previous joint transforms could drive skinning, armour, fur, vegetation, visibility, shadows and motion vectors. If every pass needs custom data, adapting an existing renderer may be harder than maintaining a narrow one.

**Bevy reply.** The body can use ordinary skinned meshes. Rigid plates and ruins can use conventional levels of detail or meshlets. Repeated detail can use instancing. The standard renderer provides an immediate quality and performance baseline.

**Judgment.** This is the strongest unresolved objection to Bevy. Test the dressed shoulder early. Include moving shadows and temporal effects so the experiment exposes integration costs beyond the main colour pass.

### Is direct Metal the fastest route on the M3 Max?

**Metal case.** Tile-local lighting, memoryless attachments and direct access to object and mesh shaders may reduce memory traffic or improve scheduling. Apple-specific presentation control may help if frame pacing is limiting responsiveness.

**Counterargument.** Native wgpu already runs through Metal on macOS. A separate Metal backend pays off only when a particular workload benefits. Screen-space effects such as ambient occlusion may need depth or normals after the lighting pass, limiting what can stay exclusively in tile memory.

**Judgment.** Start with native wgpu through Bevy. If GPU captures identify a specific bandwidth or feature limitation, compare the relevant pass with a direct Metal implementation before changing the whole renderer.

### Which route helps AI-assisted development?

**Custom case.** A compact explicit loop is easy to trace. It avoids version-sensitive engine APIs and gives tests direct access to the entire simulation.

**Bevy reply.** A rotating slab is cheap to render from scratch. A finished fight also needs skinned asset loading, shadow maps, camera tools, menus, controller recovery, text and diagnostics. Those features compete for time with the mechanics that make the game distinctive.

**Judgment.** Pin the chosen engine version and consult matching examples. Keep simulation tests runnable without a window, GPU or audio device. Measure the edit, build, test and capture cycle alongside runtime performance.

Both advocates ultimately supported starting with the selective Bevy approach. The custom advocate’s strongest condition was an early representative graphics test.

## Proposed ownership and update order

| Data or behaviour | Owner |
| --- | --- |
| Controller events, remapping, menus and device lifecycle | Application adapter |
| Action intent, jump buffering, grip choice and release | Encounter simulation |
| Joint poses, procedural gait, contact anchors and IK | Packed Rust data with stable IDs |
| Collision and climbable surfaces | Gameplay proxies independent of visual detail |
| GlTF joint bindings, visible transforms, camera and HUD | Presentation adapter |
| Repeated vegetation, fur and particles | Render batches or GPU buffers where justified |
| Adaptive music and haptics | Consumers of gameplay events with their own timing |

1. Accumulate input before the fixed loop. Preserve a brief press across a frame with no tick and consume its edge once across multiple ticks.
2. Advance boss intent, stance and authoritative support poses. Update collision queries.
3. Carry the rider, sweep movement, resolve contact transfers and apply inherited velocity once on release.
4. Solve the player pose and emit gameplay events. Keep previous and current states for presentation.
5. Interpolate the rider and support at the same display time. Publish local joint transforms before Bevy propagates them. Apply responsive camera look without waiting for another simulation tick.

Bevy updates global transforms during `PostUpdate`. Reading a presentation transform as the current support pose inside the fixed simulation risks a stale grip. Bind authored joints once and publish the simulation’s results in one direction. See [moving-surface equations and failure cases](architecture.md).

A possible workspace starts with `encounter` and `game`. Separate `animation`, `rendering` and `benchmarks` as their responsibilities grow. Avoid building a general engine API or maintaining two production renderers in anticipation of a switch.

## Rendering constraints to prove on the target device

- **Meshlets.** Bevy’s experimental path has higher base overhead, requires `TEXTURE_INT64_ATOMIC` and excludes MSAA. Check the actual adapter. Its conversion path expects position, normal and UV0, and its materials exclude transparency, alpha masking and ordinary vertex shader control. Treat opaque rigid pieces as candidates. Keep skinned geometry and fur on separate paths.
- **Culling.** GPU-generated instance positions can extend beyond the CPU mesh bounds. Supply conservative per-batch bounds or custom visibility. Test the camera and shadow views during a rapid rotation.
- **Motion history.** Compare current and previous deformed positions across colour, depth, shadow and motion-vector passes. Watch for missing attachments, ghosting and stale shadows when a plate detaches.
- **API distinctions.** Meshlets are geometry clusters. Compute culling and indirect draws can use them without hardware mesh shaders. In wgpu 30 the experimental Metal mesh-shader path requires passthrough shaders. Verify this again if the dependency changes.

## Two experiments before committing

### A. Moving forearm — can we trust the controls?

Use a mannequin, an articulated arm, three climbable plates and a shoulder. From identical initial conditions, brace through a shake in one take and reach too far in another. The first reaches safety. The second inherits the arm’s velocity and falls or catches a lower lip.

- Complete both takes, pause, reconnect and retry on a physical pad without keyboard input. Repeat without vibration or music.
- Log input arrival, action consumption, simulation response and first visible pose. Use a high-speed camera where available for physical input-to-display latency.
- Record local hand and foot drift, seam transfers, missed presses and camera obstruction. Vary display rate while holding the simulation tick fixed.
- Replay the same inputs headlessly. A repeatable replay helps isolate regressions. A hands-on playtest decides whether the controls feel good.

### B. Dressed shoulder — can we afford the look?

Build this alongside the early traversal prototype. Start small and increase one workload at a time. Suggested stress points are 10–30 million source triangles, 32–64 moving joints, 100 rigid plates, 100,000 vegetation instances and 50,000 fur cards or clusters. These are synthetic test loads, not asset quotas.

Move the camera from 100 metres to 20 centimetres while the shoulder bends and rolls. Include sun shadows, representative materials, ambient occlusion and fog. Repeat a sudden reveal and a detachment. Compare ordinary skinned PBR and rigid LOD first, then instancing, meshlets or a targeted custom pass.

Measure simulation, transform propagation, render extraction, upload volume, culling, shadows, shading, memory, frame pacing and build iteration time. Compare matched footage and record any missing effects. Follow the [performance protocol](performance.md) for cold and sustained runs. At 120 FPS there are 8.33 ms per frame. CPU and GPU workloads overlap, so their timings cannot simply be added.

## Decision rules

| Evidence | Response |
| --- | --- |
| Both prototypes meet the agreed experience and performance targets | Keep Bevy and tune measured hotspots |
| A single pass dominates | Replace or optimize that pass, then repeat the same replay |
| Visibility, depth, shadows and motion vectors all need a shared replacement | Prototype a narrow custom wgpu renderer against the same assets, camera and effects |
| A matched comparison attributes persistent latency or frame cost to the host after local fixes | Reconsider the Bevy shell while retaining the simulation and tests |
| A Metal-only path produces a repeatable end-to-end win and the platform trade is acceptable | Adopt the smallest native integration that captures the benefit |

A faster empty scene or a lower triangle count alone cannot settle this decision. Record the measured gain, visual differences, maintenance burden and platform cost before switching.

## Decision matrix

Subjective scores from 1 to 10. Each weighted total is the sum of score × percentage weight divided by 10. Reweight these during the discussion, especially if the renderer itself becomes the main deliverable.

| Criterion | Weight | Full Bevy | Selective Bevy | Custom wgpu | Direct Metal |
| --- | ---: | ---: | ---: | ---: | ---: |
| Graphical ceiling | 15% | 8 | 9 | 10 | 10 |
| Performance potential | 15% | 8 | 9 | 10 | 10 |
| Procedural animation control | 12% | 7 | 10 | 10 | 10 |
| Controller responsiveness | 10% | 8 | 9 | 10 | 10 |
| Development velocity | 12% | 10 | 9 | 5 | 4 |
| AI-assisted iteration | 10% | 8 | 9 | 7 | 6 |
| Architectural simplicity | 8% | 7 | 8 | 7 | 6 |
| Portability | 5% | 10 | 10 | 10 | 2 |
| Profiling and experimentation | 8% | 8 | 9 | 10 | 10 |
| Completion likelihood | 5% | 10 | 9 | 6 | 5 |
| **Total / 100** | **100%** | **82.4** | **90.9** | **86.6** | **79.1** |

## Questions for the grilling session

1. If only one succeeds, do we want a polished playable fight or an experimental renderer? Which work would we willingly cut?
2. Is Apple Silicon the development target or the only shipping platform? Would a Windows build matter?
3. Is native 1440p at 120 FPS a release gate or a stretch goal? What frame-time percentile and controller latency would we accept?
4. Must players climb deforming skin, or can stable rigid plates carry the first complete route? How much of the giant needs unique geometry?
5. Which visual feature defines the game from arm’s length? Which can fall back to a cheaper representation?
6. What is the acceptable edit-to-play time for a simulation change, shader edit or asset revision?
7. How much engine maintenance are we willing to take on? What measured improvement would justify replacing Bevy’s renderer or the whole host?
8. What evidence from the two prototypes would overturn the preferred choice? Agree on that before comparing implementations.

## Technical references

- [Bevy fixed-step example](https://bevy.org/examples/movement/physics-in-fixed-timestep/) · [Transform propagation](https://docs.rs/bevy/0.20.1/bevy/prelude/struct.GlobalTransform.html) · [Pipelined rendering](https://docs.rs/bevy/0.20.1/bevy/render/pipelined_rendering/struct.PipelinedRenderingPlugin.html)
- [Bevy custom instancing](https://bevy.org/examples/shaders/custom-shader-instancing/) · [Custom render phase](https://bevy.org/examples/shaders/custom-render-phase/) · [Skinned glTF example](https://bevy.org/examples-webgpu/gltf/gltf-skinned-mesh/)
- [Meshlet plugin requirements](https://docs.rs/bevy/0.20.1/bevy/pbr/experimental/meshlet/struct.MeshletPlugin.html) · [Meshlet geometry and material constraints](https://docs.rs/bevy/0.20.1/bevy/pbr/experimental/meshlet/struct.MeshletMesh.html)
- [Bevy 0.20.1 renderer manifest](https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_render/Cargo.toml) · [wgpu 30 features](https://docs.rs/wgpu/30.0.0/wgpu/struct.Features.html) · [Metal adapter source](https://github.com/gfx-rs/wgpu/blob/v30.0.0/wgpu-hal/src/metal/adapter.rs)
- [Apple tile-based rendering](https://developer.apple.com/documentation/metal/tailor-your-apps-for-apple-gpus-and-tile-based-deferred-rendering) · [Metal mesh shading](https://developer.apple.com/documentation/Metal/adjusting-the-level-of-detail-using-metal-mesh-shaders) · [Bevy performance metrics](https://metrics.bevy.org/)

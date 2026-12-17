# Engine choice for one boss fight

**Decision · 17 December 2026 · Decided** ([ADR 0001](adr/0001-bevy-host-engine-free-encounter.md))

[Encounter](game-design.md) · [Simulation](architecture.md) · [Animation](animation.md) · [Rendering](rendering.md) · [Performance](performance.md) · [First playable](mvp-brief.md)

**Decision.** Bevy 0.20.1, pinned exactly (`=0.20.1`), is the host and baseline renderer. The encounter simulation lives in an `encounter` crate that never depends on Bevy. It uses `glam` and `parry3d` queries, with no general physics engine. A Bevy `game` crate adapts input, assets, presentation and UI. The renderer or host is replaced only under the [switch rules](#switch-rules).

## Constraints that drove it

| Constraint | Value |
| --- | --- |
| Primary goal | A controller-first [greybox fight](../GLOSSARY.md). The showcase is secondary and cut first. |
| Language | Rust, required. The type checker helps agent-written code. |
| Team and time | Solo developer with heavy AI help. Roughly four part-time weeks to start, no hard deadline. |
| Platform | M3 Max MacBook only. Windows and Linux are out of scope. |
| Performance gate | 1440p, p99 frame time ≤ 16.7 ms, no hitch over 33 ms in a grab, transfer or shake. 120 FPS is a stretch goal. |
| Climbing surfaces | Rigid plates only in the first complete route. Deforming climbable skin comes later. |
| Control | Own the fixed tick, its order, the data layout and transform publication. Own GPU passes only when a measurement justifies it. |

## Why this choice

Keeping the simulation engine-free means the host only affects the adapter. A wrong host costs input plumbing, asset bindings, transform publication and the renderer. The simulation, replays and tests survive. That makes the cheapest path to a playable fight the right first move.

- **Bevy throughout** was rejected. Support motion determines rider motion, which determines grip, which determines limb pose. That order is short and strictly sequential. One step function called from a single fixed-update system is easier to replay and test than ECS-scheduled pieces. ECS entities are used only where independent identity or lifetime matters, such as a plate that breaks free.
- **Custom winit + wgpu** was deferred. A greybox renderer is a few days of work, but skinned glTF, shadow cascades, pad-navigable menus, reconnect handling and the inspection view would consume the time meant for milestones 1–3.
- **Direct Metal** was deferred to individual passes. Dropping Windows removes its portability cost, but wgpu already runs on Metal. Replace a pass only when a GPU capture proves the gain.
- **`rapier3d` for the character** was rejected. Characters on moving supports need hand-written contact logic. Rapier may handle detached debris later.

## Configuration commitments

- **Version.** No Bevy upgrades during the initial push. Later, upgrade only at a milestone boundary when a release fixes or adds something needed now. Agents work from the 0.20.1 examples and docs.
- **Fixed tick.** 120 Hz, set explicitly and never left at the default. Presentation interpolates. The rate is one constant, and replays prove that timing windows hold if it changes.
- **Pipelined rendering.** Milestone 1 logs input-to-first-visible-response with it on and off. Ship the lower-latency mode that holds the performance gate.
- **Maths types.** Bevy 0.20.1 and `parry3d` 0.31.1 share `glam` 0.33, so no conversion happens at the boundary. Recheck this on any upgrade.
- **Inspection.** Use Bevy gizmos or `bevy_egui` to freeze a tick and display anchors, reach limits and support velocity.

## Ownership and update order

| Data or behaviour | Owner |
| --- | --- |
| Controller events, remapping, menus and device lifecycle | `game` adapter |
| Action intent, jump buffering, grip choice and release | `encounter` |
| Joint poses, procedural gait, contact anchors and IK | `encounter`, packed data with stable IDs |
| Collision and climbable surfaces | `encounter` gameplay proxies, independent of visual detail |
| glTF joint bindings, visible transforms, camera and HUD | `game` adapter |
| Repeated vegetation, fur and particles | Render batches or GPU buffers where justified |
| Adaptive music and haptics | Consumers of gameplay events with their own timing |

1. Accumulate input before the fixed loop. Preserve a brief press across a frame with no tick and consume its edge once across multiple ticks.
2. Advance boss intent, stance and authoritative support poses. Update collision queries.
3. Carry the rider, sweep movement, resolve contact transfers and apply inherited velocity once on release.
4. Solve the player pose and emit gameplay events. Keep previous and current states for presentation.
5. Interpolate the rider and support at the same display time. Publish local joint transforms before Bevy propagates them. Apply responsive camera look without waiting for another simulation tick.

Bevy updates global transforms during `PostUpdate`. Never read a presentation transform as the current support pose inside the fixed simulation. Bind authored joints once and publish the simulation's results in one direction. See [moving-surface equations and failure cases](architecture.md).

The workspace starts with `encounter` (library, no Bevy) and `game` (Bevy binary). Split out `animation`, `rendering` and `benchmarks` only as responsibilities grow. Do not build a general engine API, and do not maintain two production renderers in anticipation of a switch.

`encounter` owns the playground's Command, Body, Surface, Anchor, Pose state and Trace records and the tick function ([movement playground](movement-playground.md#one-clock-for-gameplay)). The mannequin is primitive shapes drawn from skeleton data, so skinned glTF is not needed until M12 rig parity. That moves one Bevy advantage later. Shadows, pad menus, device lifecycle and the inspection view still justify the host.

## Experiments, folded into milestones

- **Moving forearm** becomes the acceptance checks for [milestones 1–3](mvp-brief.md), built as the [movement playground](movement-playground.md) slices M00–M09 and checked against its numerical fixtures and pad session. Brace through a shake in one take and over-reach in another, from identical conditions. Use a physical pad only, including pause, reconnect and retry, plus a pass without vibration or music. Log input arrival, action consumption, simulation response and first visible pose. Vary display rate while the tick stays fixed. Replay the same inputs headlessly with `cargo test -p encounter`.
- **Dressed shoulder** becomes [milestone 7](mvp-brief.md) and starts only after milestone 3 passes. It informs renderer decisions, not the host. Increase one workload at a time: 10–30 million source triangles, 32–64 moving joints, 100 rigid plates, 100,000 vegetation instances, 50,000 fur cards or clusters. These are synthetic stress points, not asset quotas. Move the camera from 100 m to 20 cm while the shoulder bends and rolls, with sun shadows, ambient occlusion and fog. Measure under the [performance protocol](performance.md).

## Switch rules

Agreed before any comparison. All evidence comes from recorded replays.

| Evidence | Response |
| --- | --- |
| Greybox meets the performance gate | Keep Bevy, tune hotspots |
| Milestone 7: one pass takes more than 40% of GPU frame time | Write that pass as a Bevy custom render phase and repeat the replay |
| Visibility, depth, shadows and motion vectors all need shared custom joint data | Prototype a custom wgpu renderer against the same assets and replay |
| After local fixes, Bevy adds a frame or more of latency compared with a bare winit + wgpu harness on the same replay | Replace the host and keep `encounter` unchanged |
| A GPU capture shows direct Metal saves at least 1.5 ms on one pass at the 120 FPS target | Write that one pass in Metal |
| A faster empty scene or fewer triangles alone | Not evidence |

## Rendering constraints to prove on the target device

- **Meshlets.** Bevy's experimental path has higher base overhead, requires `TEXTURE_INT64_ATOMIC` and excludes MSAA. Check the actual adapter. Its conversion path expects position, normal and UV0, and its materials exclude transparency, alpha masking and ordinary vertex shader control. Opaque rigid pieces are candidates. Keep skinned geometry and fur on separate paths.
- **Culling.** GPU-generated instance positions can extend beyond the CPU mesh bounds. Supply conservative per-batch bounds or custom visibility. Test the camera and shadow views during a rapid rotation.
- **Motion history.** Compare current and previous deformed positions across colour, depth, shadow and motion-vector passes. Watch for missing attachments, ghosting and stale shadows when a plate detaches.
- **API distinctions.** Meshlets are geometry clusters. Compute culling and indirect draws can use them without hardware mesh shaders. Bevy 0.20 uses wgpu 30, where the experimental Metal mesh-shader path requires passthrough shaders. Verify this again if the dependency changes.

## Technical references

- [Bevy fixed-step example](https://bevy.org/examples/movement/physics-in-fixed-timestep/) · [Transform propagation](https://docs.rs/bevy/0.20.1/bevy/prelude/struct.GlobalTransform.html) · [Pipelined rendering](https://docs.rs/bevy/0.20.1/bevy/render/pipelined_rendering/struct.PipelinedRenderingPlugin.html)
- [Bevy custom instancing](https://bevy.org/examples/shaders/custom-shader-instancing/) · [Custom render phase](https://bevy.org/examples/shaders/custom-render-phase/) · [Skinned glTF example](https://bevy.org/examples-webgpu/gltf/gltf-skinned-mesh/)
- [Meshlet plugin requirements](https://docs.rs/bevy/0.20.1/bevy/pbr/experimental/meshlet/struct.MeshletPlugin.html) · [Meshlet geometry and material constraints](https://docs.rs/bevy/0.20.1/bevy/pbr/experimental/meshlet/struct.MeshletMesh.html)
- [Bevy 0.20.1 renderer manifest](https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_render/Cargo.toml) · [wgpu 30 features](https://docs.rs/wgpu/30.0.0/wgpu/struct.Features.html) · [Metal adapter source](https://github.com/gfx-rs/wgpu/blob/v30.0.0/wgpu-hal/src/metal/adapter.rs)
- [Apple tile-based rendering](https://developer.apple.com/documentation/metal/tailor-your-apps-for-apple-gpus-and-tile-based-deferred-rendering) · [Metal mesh shading](https://developer.apple.com/documentation/Metal/adjusting-the-level-of-detail-using-metal-mesh-shaders) · [Bevy performance metrics](https://metrics.bevy.org/)

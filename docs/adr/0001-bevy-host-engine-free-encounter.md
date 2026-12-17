---
status: accepted
---

# Bevy 0.20.1 as host, encounter simulation engine-free

Bevy 0.20.1, pinned exactly, is the application host and baseline renderer. All encounter logic (fixed tick, giant pose, plates, anchors, grips, inherited velocity) lives in an `encounter` crate that must never depend on Bevy. It uses `glam` maths and `parry3d` queries only, with no general physics engine. The greybox fight is the primary goal for a solo developer working with agents. It needs skinned glTF, shadows, gamepad input, menus and debug tooling immediately, and building those around a custom renderer would consume the available time. Keeping the simulation engine-free means a later host or renderer swap rewrites only the adapter.

## Considered options

- **Bevy throughout (ECS-scheduled simulation):** rejected. The critical order of support → rider → grip → pose is short and strictly sequential, and is easier to replay and test as one step function.
- **Custom runtime on winit + wgpu:** deferred. A greybox renderer is cheap, but skinning, shadows, UI and device lifecycle are not. Revisit only under the switch rules.
- **Direct Metal:** deferred to individual passes. macOS-only removes the portability cost, but wgpu already runs on Metal.
- **`rapier3d` dynamics for the character:** rejected. Characters on moving supports need hand-written contact logic. Rapier may still handle detached debris later.
- **Weighted decision matrix:** rejected as the decision tool. Its subjective scores could favour any option. Replaced by measured switch rules.

## Consequences

- The fixed tick runs at 120 Hz, set explicitly. Presentation interpolates.
- Pipelined rendering is measured on and off for input-to-display latency, and the lower-latency mode that keeps the 60 FPS p99 floor ships.
- No Bevy upgrades during the initial push. Later upgrades happen only at milestone boundaries, for a needed fix or feature.
- Switch rules (renderer pass, custom wgpu renderer, host replacement, Metal pass) are in [engine-decision.md](../engine-decision.md#switch-rules).

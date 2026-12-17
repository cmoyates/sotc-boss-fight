# Simulation and architecture

[Project](../README.md) · [Animation](animation.md) · [Movement playground](movement-playground.md) · [Performance](performance.md)

Rust 2024. Bevy 0.20.1 hosts the game; the simulation below lives in the engine-free `encounter` crate using `glam` and `parry3d` queries, with a hand-written character controller and a 120 Hz fixed tick. See [ADR 0001](adr/0001-bevy-host-engine-free-encounter.md).

## A moving surface has its own coordinates

Start with rigid plates attached to an articulated arm. Each surface has a stable ID, previous and current rigid transforms, a simple collider and traversal tags. Store a planted foot or hand as a point and orientation in the supporting surface’s local coordinates.

For support transform T and local anchor a, the world contact at tick n is T[n] a. The average velocity of that point over one tick is

```text
v_point = (T[n] * a - T[n-1] * a) / dt
```

This captures translation and rotation. For a continuously rotating body with known angular velocity, the instantaneous equivalent is linear velocity plus angular velocity crossed with the offset from its centre of rotation. Measure the same local point at both times so a walking step cannot masquerade as support motion.

On release, add the point velocity once to the player’s world-oriented relative velocity and jump impulse per unit mass. If the controller already tracks total world velocity, preserve that velocity and add only the jump change. Reset history on teleport or respawn.

## Proposed fixed tick

1. Read recorded or live input and advance the boss’s intended movement.
2. Solve the boss stance and publish the final gameplay transforms for the tick. Update collision queries against those transforms.
3. Carry supported players through the support motion, sweep for obstructions, then apply player-relative motion.
4. Resolve grip changes, contacts and releases. Convert anchors through world space when transferring between surfaces.
5. Record the resulting gameplay state. Solve visual limb placement against the same contacts and interpolate for display.

A visual pose adjustment must never quietly move a gameplay collider after the player has been solved. Interpolate anchors and surfaces at the same display time. Keep contact queries independent of render LOD and camera visibility.

## Modes, limbs and identity

The [movement playground](movement-playground.md#solver-design) is the controller spec. These are the structural commitments from it.

- **Body mode** is exactly one of grounded, airborne, hanging, mantling and recovering. Brace is a modifier, not a mode. An evade has a duration and allowed modes.
- **Limb state** is free, seeking, planted or releasing, tracked per hand and foot.
- **Transition priority** for simultaneous causes: invalid geometry releases first, then explicit drop, then committed transition, then voluntary reach, then passive catch. A buffered ground jump never turns a catch into a mantle. An edge is consumed or expires on mode change.
- **Surfaces and rails** have stable IDs with a generation. An anchor stores surface ID and generation, so a reused index never binds an old anchor.
- **Frame, tick, present.** Collect device events once per frame and keep each edge until one tick consumes it. Each tick latches a command, advances scripted supports, invalidates stale anchors, carries the body, sweeps relative motion, commits mode and anchor changes, then saves a snapshot and events. Presentation interpolates supports and rider in matching frames, composes the base pose, solves pelvis and chest, then limbs.
- **Reachability before commitment.** A transfer is validated against reach after bounded torso adjustment before it commits. Presentation IK never rescues an impossible move.

## Failure cases to test

- A stationary player completes a revolution without accumulating local drift.
- Two points at different distances from a rotating joint inherit different launch speeds.
- An elbow seam moves while the hands occupy separate plates. A valid transfer preserves world position.
- A supporting plate breaks or disappears. Invalidate its anchors before reusing the ID.
- A fast sweep traps the player against a wall. Resolve to a safe position or a designed fall without tunnelling.

Deforming climbable skin is a later experiment. It would need stable surface coordinates and collision geometry whose identity survives visual mesh changes.

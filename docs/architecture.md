# Simulation and architecture

[Project](../README.md) · [Animation](animation.md) · [Performance](performance.md)

Rust 2024 is in the repository. Bevy with native wgpu is a candidate for the first prototype. A trial of moving contacts should inform the choice of physics library, character controller and engine. No dependencies have been selected.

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

## Failure cases to test

- A stationary player completes a revolution without accumulating local drift.
- Two points at different distances from a rotating joint inherit different launch speeds.
- An elbow seam moves while the hands occupy separate plates. A valid transfer preserves world position.
- A supporting plate breaks or disappears. Invalidate its anchors before reusing the ID.
- A fast sweep traps the player against a wall. Resolve to a safe position or a designed fall without tunnelling.

Deforming climbable skin is a later experiment. It would need stable surface coordinates and collision geometry whose identity survives visual mesh changes.

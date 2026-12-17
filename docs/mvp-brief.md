# First playable encounter

[Project](../README.md) · [Encounter](game-design.md) · [Performance](performance.md)

Each milestone adds something playable. Start each one with a failing check for the contact or state transition it introduces. Use a repeatable input sequence for regressions and a short manual playtest for readability.

## 1. Ride a rotating slab

Spawn a capsule on a platform with translation and rotation controls. Show the local support point. Verify that an idle rider returns to the starting local position after a full turn. Jump from the centre and rim and compare the inherited velocities against the [support calculation](architecture.md).

## 2. Catch the lip

Tilt the slab past walkable, expose a grabbable edge and add release and recovery. Test grips just inside and outside the reach limit. The same input should produce the same grab or miss at different display rates. A miss must end in a playable recovery.

## 3. Cross the elbow

Join two independently moving plates. Let the player transfer a grip across the seam, brace through a shake and pull up. Check for stale anchors, doubled velocity and camera clipping. Repeat with a mannequin whose hands track the grips. This is the first test of the central idea.

## 4. Read an opponent

Give the arm a plant, wind-up, sweep and recovery. Allow the player to approach from the ground. A first-time player should be able to describe the tell and explain a fall. Check that the attack remains readable with fog, particles and camera shake disabled.

## 5. Finish a fight

Add one interaction on the shoulder that changes the giant’s posture and opens a final route. Include a clear ending, failure recovery and restart. Verify that a complete second run begins without stale grips, broken geometry or retained encounter state.

## 6. Stress the same route

Dress one arm and its surroundings to the intended close-up quality. Replay the approach, roll, shake and finish through the [rendering experiments](rendering.md). Record the first [performance baseline](performance.md) on the target machine and compare subsequent changes against it.

A complete greybox run is the gameplay milestone. A measured, visually convincing version of the same run is the technical showcase. Full-body destruction, a large explorable map and a general-purpose renderer remain optional.

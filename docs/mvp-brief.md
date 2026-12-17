# First playable encounter

[Project](../README.md) · [Encounter](game-design.md) · [Movement playground](movement-playground.md) · [Performance](performance.md)

Each milestone adds something playable. Start each one with a failing check for the contact or state transition it introduces. Use a repeatable input sequence for regressions and a short manual playtest for readability.

The [movement playground](movement-playground.md) is the spec for the character controller. Its slices M00–M12 are the build order inside these milestones, and its stations, numerical fixtures and pad session are the acceptance checks. The playground yard is the holiday focus. The giant forearm (M10) is the stretch goal.

## 1. Ride a rotating slab

**Slices** M00 harness, M01 body, M02 moving floor. **Stations** 0 runway, 4 motion bench.

Spawn the primitive mannequin on a slab with translation and yaw. Show the local support point and world, relative and carried velocity arrows. An idle rider returns to its starting local position after a full turn. Jump from the centre and rim and compare inherited velocities against the [support calculation](architecture.md).

- **Fixtures:** input edges, turntable, ballistic jump.
- **Engine check:** log input-to-first-visible-response with Bevy pipelined rendering on and off ([engine decision](engine-decision.md#configuration-commitments)).
- **Exit:** the same command sequence at four display rates, a safe disconnect and reconnect, and the first hands-on build on a physical pad.

## 2. Catch the lip

**Slices** M03 gait, M04 terrain, M05 air, M06 catch. **Stations** 1 feet, 2 air, 3 grip wall.

Add sparse poses and distance-driven stride, slope and step handling with analytic leg IK, buffered jump with grace, then catching a fixed lip, hanging, dropping and catching a lower rail. Test grips just inside and outside the reach limit. The same input produces the same catch or miss at different display rates. A miss ends in a playable recovery.

- **Fixtures:** phase, moving landing, IK, spring.
- **Exit:** the palm stays put, every drop is deliberate, invalid catches report reasons, and tap and hold jumps land at distinct markers.

## 3. Cross the elbow

**Slices** M07 transfer, M08 shake, M09 mantle. **Station** 5 elbow.

Join two independently moving plates. Transfer a grip across the seam, brace through a shake and pull up. Check for stale anchors, doubled velocity and camera clipping. The mannequin's hands track the grips. This is the first test of the central idea.

- **Fixtures:** load, missing support.
- **Exit:** the original hold survives an aborted reach, replays separate reaching, resting and bracing through the same pulse, and a new tester can say why they fell with audio off. Held palms stay under 1 cm at the 95th percentile.

## 4. Finish the forearm route

**Slices** M10 giant, M11 recovery. **Stations** 6 forearm, 7 recovery.

Drive shoulder, elbow and wrist from one hierarchy, with collision and rails generated from the final authoritative bones. Run the [repeatable forearm cycle](movement-playground.md#repeatable-forearm-cycle) to one shoulder action. Add checkpoint retry, camera collision and a clearance-aware recovery.

- **Exit:** one successful ascent and one missed transfer onto a lower catch, saved as takes. The shoulder action fires once. Finish, fail, reset and finish again on the pad with no stale state.

## 5. Read an opponent

The playground has no attack. Give the arm a plant, wind-up, sweep and recovery. Let the player approach from the ground. A first-time player should be able to describe the tell and explain a fall. The attack stays readable with fog, particles and camera shake disabled.

## 6. Finish a fight

Add one interaction on the shoulder that changes the giant's posture and opens a final route. Include a clear ending, failure recovery and restart. A complete second run begins without stale grips, broken geometry or retained encounter state.

## 7. Stress the same route

**Precondition** M12 rig parity: a second set of proportions and, if available, an original skinned rig replaying the same takes.

Dress one arm and its surroundings to the intended close-up quality. Replay the approach, roll, shake and finish through the [rendering experiments](rendering.md) and the dressed-shoulder workload in the [engine decision](engine-decision.md#experiments-folded-into-milestones). Record the first [performance baseline](performance.md) on the target machine and compare later changes against it.

A complete greybox run is the gameplay milestone. A measured, visually convincing version of the same run is the showcase. Full-body destruction, a large explorable map and a general-purpose renderer remain optional.

# One boss fight

A single third-person encounter in which the player climbs a giant that is both opponent and terrain.

## Encounter

**Giant**:
The single boss creature; the opponent, the moving level and the largest object on screen.
_Avoid_: Colossus, boss (in code and docs)

**Encounter**:
The complete fight against the giant, from start through ending and retry.
_Avoid_: Level, stage

**Greybox fight**:
A complete, controller-playable encounter with untextured placeholder geometry; the primary deliverable.
_Avoid_: MVP, prototype (when the complete run is meant)

**Showcase**:
The same route as the greybox fight, dressed to close-up visual quality and measured on the target machine; secondary and cut first.
_Avoid_: Polished build, final version

## Climbing

**Plate**:
A rigid climbable piece attached to one joint of the giant. The only climbable surface in the first complete route.
_Avoid_: Armour (when meaning the climbable surface), skin

**Support**:
The plate or ground currently carrying the player.
_Avoid_: Platform, parent

**Anchor**:
A hand or foot contact stored as a point and orientation in its support's local coordinates.
_Avoid_: Grip point, attachment

**Lip**:
A visible plate edge the player can hang from.
_Avoid_: Ledge (when on the giant)

**Rail**:
An authored line along a lip that defines exactly where hands may hold; every lip has at least one rail, and decorative edges have none.
_Avoid_: Strip, grip line

**Catch**:
Acquiring a rail, automatically during an eligible fall or on a committed leap.
_Avoid_: Grab, grapple

**Transfer**:
Moving a hand or the body from one support to another, including across a seam between plates.
_Avoid_: Swap, handoff

**Mantle**:
Climbing from a hang onto the walkable top above the lip.
_Avoid_: Pull-up (in code), climb-up

**Hang**:
Being supported by hands alone, swinging beneath the rail.
_Avoid_: Dangle

## The giant's threat

**Shake**:
A telegraphed, bounded impulse from the giant meant to dislodge a climbing player.
_Avoid_: Shrug, tremor

**Load**:
The scalar strength of a shake at a tick, compared against the player's current grip capacity.
_Avoid_: Force, stress

**Brace**:
A held stance that raises grip capacity and pauses new reaches.
_Avoid_: Hold, clench

## Practice

**Yard**:
The compact greybox practice space containing every station.
_Avoid_: Playground (for the space itself), test level

**Station**:
One numbered fixture in the yard that isolates a movement problem.
_Avoid_: Test room, zone

**Mannequin**:
The primitive player figure built from capsules, boxes and spheres.
_Avoid_: Dummy, ragdoll

**Take**:
A recorded input sequence from a checkpoint that can be replayed headlessly.
_Avoid_: Recording, demo

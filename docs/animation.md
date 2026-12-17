# Procedural animation

[Project](../README.md) · [Simulation](architecture.md) · [Movement playground](movement-playground.md) · [Research](research.md)

Use a small set of authored poses to establish silhouette and intent. Adapt them at runtime to the actual landing, grip and acceleration. Start with a mannequin and a rigid moving arm.

The [movement playground](movement-playground.md) holds the detailed method: [stride from distance](movement-playground.md#from-the-stick-to-a-stride), [two-bone IK and planted soles](movement-playground.md#two-bones-and-a-planted-sole), damped springs, [catch, hang, shake and mantle](movement-playground.md#grip-shake-and-mantle) and the [primitive placeholder rig](movement-playground.md#original-placeholder-rig). This page keeps the layer overview and the giant.

## Player

| Layer | Inputs | Visible result |
| --- | --- | --- |
| Pose and timing | Action, speed, distance travelled | Stride, reach, hang, brace and pull-up |
| Body response | Relative acceleration and support tilt | Hips shift, torso leans, landing compresses |
| Contact selection | Reach, surface tags, clearance, existing anchors | A planted limb stays put until deliberately released |
| Inverse kinematics | Pelvis, shoulder targets, elbow and knee bend directions | Hands and feet meet their anchors |
| Secondary motion | Damped response to acceleration | Head, straps and equipment settle after movement |

Solve the pelvis and torso before the limbs. Start with two-bone limb solvers and fixed bend directions. If a hand is beyond reach, move the body within allowed limits, choose another grip or release. Avoid stretching the forearm to conceal an impossible pose.

For the first shake, lock the supporting hand, let the hips swing under gravity, then let the free hand reach when the body swings back. Blend into a pull-up only when there is room for the torso above the lip.

## Giant

Author a readable plant, roll, shake and recovery. Set the support hand in world space during the plant. Use IK to adapt the elbow and shoulder to the contact. Add delayed spine and head motion after the primary action reads well. A procedural gait becomes useful if the fight needs the creature to take steps on uneven ground.

## Asset trial

A candidate humanoid workflow uses matching front and overhead T-pose images, multiview reconstruction, Blender cleanup and a Mixamo rig. Test a deep squat, overhead hang, rotated wrist and ledge grip before investing in textures. Inspect fingers, shoulder weights and bone axes. Record source and usage rights for assets selected for distribution.

Build a custom giant rig around the playable route. Attach rigid armour and grip colliders to named bones. Keep decorative vegetation and fur separate.

## What to inspect

Freeze a tick and display anchors, actual limb endpoints, support velocity, reach limits and desired body pose. Watch the same grab at normal speed, in slow motion and frame by frame. Check for sliding, elbow flips, snapping shoulders and delayed releases.

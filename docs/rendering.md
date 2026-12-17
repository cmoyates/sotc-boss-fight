# Rendering the giant

[Project](../README.md) · [Performance](performance.md) · [References](research.md)

Three views drive the rendering work. From the quarry floor the player must read a silhouette through mist. At the elbow they must see the next crossing during fast rotation. At the hand they must distinguish a usable ledge from decorative cracks.

| View | First implementation | Experiment | Reject if |
| --- | --- | --- | --- |
| Ground approach | Conventional mesh LOD, sun shadows and distance fog | Meshlet culling on cliffs and rigid plates, height fog and localized volumetrics | A silhouette pops or a telegraph disappears |
| Rolling elbow | Skinned joints with separate rigid plates | Conservative occlusion culling and motion vectors | Newly exposed geometry vanishes or leaves trails |
| Hand on stone | Modelled lip, normal maps and baseline ambient occlusion | Selective parallax occlusion mapping and half-resolution CORTAO | A false grip appears or contact shadows shimmer |
| Shoulder shake | Instanced vegetation and simple debris | Compute-driven motion, wind and localized dust | The next hold becomes unreadable |

## Geometry

Start with the standard renderer. For a Bevy trial, check the adapter’s integer texture atomic support and meshlet material and antialiasing constraints before preparing assets. Compare the same rigid plate with ordinary LOD and meshlets. Static bounds are unsafe for deforming skin unless expanded or updated conservatively.

Keep the collision surface stable when visual detail changes. Use real geometry for silhouette breaks and handholds. Fade parallax detail at distance and check oblique views against the actual contact point.

## Light and atmosphere

Begin with one dominant light and stable contact shading. Compare ambient occlusion with the effect disabled and with the engine default before porting CORTAO. Examine moving fingers, thin ropes and newly exposed surfaces. Screen-space methods cannot recover all off-camera occluders.

Build atmosphere in layers. Start with analytic fog, then test low mist and a shadowed local volume during the arm sweep. Apply each contribution once. Check transparent particles, the sky boundary and bright openings for halos. Preserve the silhouette of the route even in the densest weather.

## Inspection view

Freeze the gameplay view while moving a second camera. Colour visible clusters by LOD or rejection reason. Overlay traversal colliders and grip anchors separately. Record GPU times alongside geometry counts so a large reduction in submitted triangles can be evaluated against actual frame cost.

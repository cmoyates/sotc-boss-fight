# Player animation: principles and how we apply them

Source: David Rosen, "Animation Bootcamp: An Indie Approach to Procedural Animation" (GDC 2014). The auto captions of the
second video, "Procedural Animation For Overgrowth", were not available, so its ideas are taken from the GDC talk only.

| Principle from the talk | What we do |
|---|---|
| **Do no harm to the gameplay.** Input drives a simple physical body; animation is draped over it and never delays it. | `controller.ts` never reads the animator. The animator only reads controller state, at render rate. |
| **A character is a complicated vehicle.** The centre of mass moves simply and obeys gravity, balance and angular momentum. | The pelvis is placed from the simulated body first; limbs are solved round it. |
| **Tilt into acceleration** so the centre of mass will be over the feet a moment later. | Lean = filtered acceleration / gravity about the ground contact, covering starts, stops and turns with one rule. |
| **Surveyor wheel.** Phase advances with distance travelled, not time. | `phase += distance / strideLength(speed)`. Climbing uses the same idea: hands reach after a distance travelled on the surface. |
| **Few key poses, synchronised blends.** Pass and reach for each gait, blended together with their stride length. | Four poses per step (contact, down, pass, up) for walk, run and sprint, mirrored for the other side and blended at equal phase. |
| **Bounce comes from gravity.** Half the time between steps means a quarter of the drop. | The flight part of a step is a real parabola at the player's gravity; stance is a half sine with matching speed at toe-off. Its size is computed, never authored. |
| **Never interpolate linearly.** Cubic through poses, springs between states. | Closed Catmull-Rom round the cycle; state changes are inertialised: the difference to the new pose decays on a critically damped spring. |
| **Landing is just the crouch spring being hit.** | Impact speed is added to the velocity of the crouch spring. There is no landing clip, so it works while running, standing or turning. |
| **Rotation slows as the body opens.** Rolls turn about the centre of mass, over a shoulder. | Roll angle uses an ease curve tied to tuck amount, round the pelvis, with a diagonal axis. |
| **IK last, and sparingly.** Pose first, then correct contacts. | Feet keep the keyed swing shape and receive an offset that blends from the lift-off point to the predicted placement; stance feet are locked in the local space of whatever they stand on. |
| **Softness per bone.** Limbs trail and overshoot. | Second-order follow-through on spine, head and arms, plus cloth and ribbons. |
| **Two-part pendulum when hanging** (he credits Shadow of the Colossus). | Hang mode simulates hand-to-chest and chest-to-feet links in world space, so a moving hold swings the body by itself. |
| **Fix whatever looks stupidest next.** | Contact sheets from `tools/scenarios/player-*.ts`, reviewed in rounds. |

Order in one rendered frame: interpolate body -> gait phase -> keyed pose -> state layers -> inertialise -> springs (crouch, lean,
follow-through) -> forward kinematics -> foot/hand contacts -> pelvis drop -> two-bone IK -> head look -> cloth.

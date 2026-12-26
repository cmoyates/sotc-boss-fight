# Player animation: principles and how we apply them

Source: David Rosen, "Animation Bootcamp: An Indie Approach to Procedural Animation" (GDC 2014). The auto captions of the
second video, "Procedural Animation For Overgrowth", were not available, so its ideas are taken from the GDC talk only.

| Principle from the talk | What we do |
|---|---|
| **Do no harm to the gameplay.** Input drives a simple physical body; animation is draped over it and never delays it. | The animator reads controller state at render rate. One number goes the other way: `heldBack`, by which a climb slows down when hands and feet have not caught up. It is 0 without an animator. |
| **A character is a complicated vehicle.** The centre of mass moves simply and obeys gravity, balance and angular momentum. | The pelvis is placed from the simulated body first; limbs are solved round it. |
| **Tilt into acceleration** so the centre of mass will be over the feet a moment later. | Lean = filtered acceleration / gravity about the ground contact, covering starts, stops and turns with one rule. |
| **Surveyor wheel.** Phase advances with distance travelled, not time. | `phase += distance / strideLength(speed)`. Climbing uses the same idea to say whose turn it is; the hold planner decides when. |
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

## Hands and feet on the rock (`src/player/holds.ts`)

Research behind it: `docs/CLIMBING_RESEARCH.md`. One planner serves climbing, hanging, ledges, mantles and drawing, so holds are
handed from mode to mode.

1. **A hold is the full transform of a bone in the space of the rock it is on**: the hand, or the toes. It is written once, at
   contact, and never touched until release. Drawn through the same interpolated matrix as the rock, it cannot slide.
2. **Everything else gives way.** The body is moved inside the reach of all planted limbs (`lag`), the heel rolls over the ball of
   the foot, the shoulder follows by a few centimetres. If the body is held back for long, `heldBack` slows the simulated climb.
3. **Take a new hold before stretching.** Each limb has a need: out of reach soon, left behind, turned away, folded. The neediest goes
   first, one hand and one foot at a time; both hands only when thrown or caught in flight.
4. **A new hold is found where the body will be at landing.** About a dozen places round the ideal one are tested by ray on the drawn
   mesh, scored by distance, reach, edges and spacing, and seated by a plane through four points. Uneven places are refused; fingers
   curl until they touch. A hand that finds nothing feels around from the shoulder (`grope`), and may lean on polished bronze while the
   other one holds.
5. **Flight** is peel, arc, press, 0.2 to 0.25 s, passing over bulges. If the landing drifts out of reach another is chosen.
6. **Knees stay where a hip lets them be**: forward and out, further out only when the rock leaves no room, and the hips back off when
   there is none on either side. A knee behind the pelvis wrings the thigh. A foothold that still buries the knee is let go.
7. **The body bends with the rock** (`leanToRock`): chest and hips keep their own distance, because the simulated climber is one point
   with one normal. `keepRootContinuous` carries any jump between modes as an offset that dies away.
8. IK comes last and nothing is smoothed after it.
9. **Nothing jumps** (`continuity.ts`). `LimbMemory` knows how each limb was last drawn; a limb that changes owner (pose, planner, air)
   starts from there with the speed it had, and an elbow or knee turns round its limb at a limited rate. `RotationCarry` and
   `keepRootContinuous` do the same for the body. Planted hands and feet are never part of this: they are exact.
10. **Fingers** hook over an edge, and on flat stone the hand is cupped, so heel and fingertips touch and the knuckles stand off.

In a hang the feet look for footing (`footingInHang`): a face within a leg's reach gets a toe on it, the knees bend, and the swing is
damped by `footing`. They dangle only where nothing is in reach, or in a violent shake.

**The body goes round the rock.** A hang needs room below the hold (`roomToHang`), otherwise the climb goes on; a body that ends up
lying beside its hold is swung under it. Mantles and lips test the way first (`clearWay`), and `keepVaultClear` bends it outwards while
it happens. `keepBodyClear` does the same for the drawn hood, chest and hips under roofs and in cracks. Who pushes against a refused way
at one place for most of a second is let through if it is less than half a metre deep or a thin wall, so that nobody is stuck: this is the one
place that may clip.
Limbs that no hold guides (scrambles, swings, hurdles) are pushed out of the rock at end and joint by `keepLimbOut`, never faster than 4 m/s,
because the nearest way out can change sides from one frame to the next.

**Checks.** `tests/player/contacts.ts` climbs the real creature from many places and measures the drawn bones against the drawn rock:
way per hold, gap, sinking, stretched bones, limbs in the air, slow drifts (`creeps`), joints that leave their path (`jumps`), body and
knees inside the rock. `contacts.test.ts` holds a standing, a walking and a shaking creature to 1 mm, 2 cm and turns that alternate, and
draws single steps in forty slow slices to catch anything out of order. `tools/scenarios/player-close.ts` runs the same meter in the
game, from three metres away. `course.test.ts` runs wall runs, mantles, low walls and steps on the playground: nothing in the wall, the
hand held while the body goes over, no drawn drift from the simulated body, and the key beside the head.

## The rest

- **Shaken** (`shaken`, `braced`): who keeps the stick at rest is pressed flat and loses little; who reaches on is thrown about.
- **Rest on moss**: still for 0.7 s on deep moss, one arm hangs and is shaken out, then the other, while the head looks for the way on.
- **Drawing**: both hands on the key, feet braced; each heave comes from the legs and back. On a floor the feet stand instead.
- **Crawler** (`crawl.ts`): the climb rolls a small ball over the surface, so edges, creases and joints between parts need no special
  cases.
- **Over things**: a vault's movement comes from its path alone, so nothing adds the body's own speed on top. Low walls taken at a run are
  hurdled (`HURDLE_*`): the leading leg goes over, the trailing one follows, no hand down. Slower or higher, a hand takes the edge.
- **Key**: it hangs across the back and turns about its ring so that the shaft passes the hood on the right, however the head turns. On the way to a
  stay both hands already hold it and carry the hook up; it is on the stay when the body has arrived.
- **Run**: the body is upright, arms swing from the shoulder with soft elbows, and the crouch spring takes every landing.

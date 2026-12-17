# Encounter design

[Project](../README.md) · [Playable milestones](mvp-brief.md) · [Movement playground](movement-playground.md)

The core skill is reading how the giant shifts its weight. A player who sees a shoulder dip should be able to anticipate what happens to the ground under their feet.

## Controller-first play is a hard requirement

The whole encounter must feel good on a standard gamepad. A player can start, learn, fight, pause, recover from a fall, finish and retry without touching a keyboard or mouse. No required hotkeys, multi-button chords or separate controls for individual limbs. Keep keyboard controls equally simple. Debug shortcuts stay outside gameplay.

### First layout to test

| Input | Intent | Behaviour |
| --- | --- | --- |
| Left stick | Move | Walk to run by stick deflection. Steer the next reach while attached. |
| Right stick | Look | Manual framing with gentle assistance that yields to input. |
| South face button (A / Cross) | Jump | Jump from support, hold for a higher arc, or commit to a leap or pull-up when a clear top is indicated. Catch a valid lip automatically during an eligible fall. |
| East face button (B / Circle) | Evade or drop | Evade while grounded. Deliberately release while hanging. |
| Right trigger | Brace | Secure the current grip through a shake. Releasing resumes ordinary climbing. |
| West face button (X / Square) | Act | Interact with a clearly indicated target. |
| Menu | Pause | Navigate settings, resume or retry using the pad. |

The layout is a proposal. A normal hang persists without squeezing a trigger. Test a toggle option for bracing. Buffer a slightly early jump and allow a brief grace period at an edge. Start tuning at a 0.12 radial deadzone with the remaining range rescaled, a 100 ms jump buffer and 80 ms departure grace, and compare against assists disabled. After a drop, require a new press or leaving the capture region before the same lip can catch again. A different lower lip remains eligible. Consume each press once, preserving its original intent so a dodge cannot become an accidental drop on the next tick. Keep movement predictable as the arm rolls. Use optional vibration for contact and impact, with visual cues that stand alone.

### Playtest gate from the first moving slab

- Put the keyboard away. From a fresh start, use only a physical pad to try the available route, miss deliberately, recover and retry. Repeat through the ending when playable.
- Approach slowly, reverse direction, move at full tilt and release the stick. Check for drift, abrupt acceleration, sluggish stops and camera corrections fighting the player.
- Try the same jump just before and just after the edge. Log input, action and first visible response. Check that changing display rate preserves the timing window.
- Survive a shake without precise simultaneous camera work. Repeat with vibration and music off. Ask a new player what caused a fall and what they would change next time.
- Pause, disconnect and reconnect. Confirm no stuck input, lost menu focus or keyboard-only prompt. A replay alone cannot establish controller feel.

## A proposed encounter

A weathered giant crouches in a flooded quarry. When it plants a hand to turn, water drains off a row of stone plates along its forearm. For a few seconds those plates form a ramp. The player can take that route or stay on the ground and watch another cycle.

| Beat | Tell | Player choice | Consequence |
| --- | --- | --- | --- |
| Approach | Fingers spread and the elbow rises | Dodge the sweep or take cover | The palm plants and opens the route |
| Climb | Plates begin to rotate toward vertical | Sprint for the lip or grab early | A late grab costs height |
| Brace | The shoulder draws inward and loose gravel slides | Brace or risk one more reach | A secure grip survives the shake |
| Intervene | A tensioned cable lifts away from the shoulder | Release its catch while exposed | The arm loses support and reveals a new crossing |
| Finish | The giant kneels and the far side drops | Cross the tilted back to a final catch | The giant settles and the encounter ends |

The quarry, cables and two catches are one possible design. The first prototype needs only the forearm, an edge and a shoulder.

## Fairness and camera

- Give every forced movement a visible tell and a second cue through sound or motion. Keep the timing readable with effects disabled.
- Keep the horizon stable during a roll. Pull the camera clear of the elbow before it blocks the next grip.
- Let a missed transfer drop the player onto a lower ledge where possible. Return them to a safe approach point after a full fall.
- Keep reachable grips recognizable at the lowest graphics setting. Test whether someone can identify the next hold without an overlay.

## Adaptive score proposal

Give the giant a short descending motif. Let the player hear it first in isolated low strings, then in a pulse as the arm plants, then in full brass as the giant rises. Save the first complete answer to that motif for a secure shoulder landing. A fall interrupts the phrase and leaves space for wind, sliding gravel and the next grab.

| Game state | Musical response |
| --- | --- |
| Watching from safety | Sparse sustained strings, room for the creature’s breath |
| Exposed approach or climb | Introduce a repeating pulse and alternate short phrases |
| Committed attack or shake | Add low drums and brass. Leave space for the warning sound. |
| Slip and recover | Pull the drums back immediately. Resume the pulse on a beat if the player catches a ledge. |
| Shoulder secured | Play a short musical accent once, then open up the harmony |
| Encounter ends | Cancel pending escalation and play a composed ending |

Separate encounter progress from momentary danger. A fall after a permanent change to the boss should preserve the new musical theme. Escalate on a committed threat, then require a sustained safe interval to settle. Ignore brief contact flicker. Only one section change should be pending. Replace stale requests when the situation changes.

### Smallest audio experiment

Try an original eight-bar loop at 120 BPM in 4/4. Export a sustained bed, pulse and percussion from the same start with identical loop boundaries. Start them together on one audio clock and fade their gains. Add a short landing accent and an ending. A beat takes 500 ms and a bar takes two seconds. Play contact, impact and warning effects immediately. Align musical entrances to beats and larger phrase changes to bars. Never delay controls or attacks for music.

Replay the same wind-up twice. A braced player hears the landing accent. A falling player hears the rhythm drop away. Also test a last-moment recovery, repeated grabs, pause, retry and a finish during a pending escalation. Listen for doubled accents, clicks, drift and music masking the shake tell. Keep separate music and effects levels.

### References

- [David Levy and Andrew Hulshult on scoring The Ancient Gods](https://stevivor.com/features/interviews/doom-eternal-ancient-gods-soundtrack-composers-levy-hulshult/) — composing compatible segments across three intensities.
- [Eternal modding community’s Wwise workflow](https://wiki.eternalmods.com/books/eternal-idstudio/page/creating-custom-music-idstudio) — examples of transition rules and musical exits.
- [Kira audio clocks](https://docs.rs/kira/latest/kira/clock/index.html) — a Rust candidate for scheduling sounds and fades. No middleware decision yet.

## Shake load (working default)

A shake is an authored scalar load curve synchronized with the visible wind-up. Grip capacity is 0.75 while reaching, 1.10 with both hands and 1.35 while braced with both hands. A mild pulse at 1.0 punishes a reach. A strong pulse at 1.2 requires bracing. A grip releases after six consecutive over-capacity ticks at 120 Hz, and relief resets the count. Bracing pauses new reaches. This answers question 3 below for now: a shake is a timing challenge, and bracing costs reach. See the [movement playground](movement-playground.md#grip-shake-and-mantle).

## Questions for the design session

1. What is the decisive action on the giant? Releasing a mechanism, injuring a limb and calming an animal suggest different poses and endings.
2. Does the player actively aim each hand, steer toward nearby valid grips, or climb freely on tagged surfaces? How much assistance should a jump receive?
3. Should a shake be a timing challenge, a positioning challenge or both? What does bracing cost?
4. What anatomy creates an interesting route even in silhouette? Can the player see how damage changes the next opening?
5. How much progress survives a fall? How long should a second attempt take once the route is understood?
6. Which physical pads should we test first, and how much camera assistance and grip forgiveness feels right?

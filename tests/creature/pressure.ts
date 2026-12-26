import { Vector3 } from 'three';
import { dt, fixture } from './fixture';
import { makeHit } from '../../src/physics/world';
import type { CreatureMood } from '../../src/contracts';

// The two filters match PlayerController.trackFrame and updateHold. Use a tangential
// load (no relief from the wall pressing into the player) as a conservative estimate.
export function pressure(mood: CreatureMood, bone: string, moving = false, distress = 0) {
  const { creature, player, senses, brain } = fixture(undefined, { circuit: [[0, 0], [0, 140]] });
  creature.force(moving ? 'patrol' : 'dormant');
  for (let tick = 0; tick < 4 / dt; tick++) creature.step(dt);
  const frame = creature.view.frame(bone);
  player.support = makeHit();
  player.support.frame = frame;
  player.mode = 'climb';
  senses.touch = bone;
  creature.view.distress = distress;
  const local = new Vector3(0, bone.startsWith('forearm') ? -9 : -2, -2.5);
  const hold = player.position.copy(local).applyMatrix4(frame.matrix);
  const last = frame.velocityAt(hold, new Vector3());
  const velocity = new Vector3(), acceleration = new Vector3(), change = new Vector3();
  let filtered = 0, peak = 0, raw = 0, early = 0, slip = Infinity, overload = 0, longest = 0;
  creature.force(mood);
  for (let tick = 0; tick < 6 / dt; tick++) {
    player.headPosition.copy(hold).y += 1.5;
    creature.step(dt);
    hold.copy(local).applyMatrix4(frame.matrix);
    frame.velocityAt(hold, velocity);
    change.subVectors(velocity, last).divideScalar(dt);
    last.copy(velocity);
    raw = Math.max(raw, change.length());
    acceleration.lerp(change, 1 - Math.exp(-22 * dt));
    filtered += (acceleration.length() - filtered) * (1 - Math.exp(-12 * dt));
    peak = Math.max(peak, filtered);
    if (brain.elapsed < brain.anticipation) early = Math.max(early, filtered);
    if (filtered > 46.65) slip = Math.min(slip, brain.elapsed);
    overload = filtered >= 105 ? overload + dt : 0;
    longest = Math.max(longest, overload);
  }
  return { raw, peak, early, slip, longest };
}

if (import.meta.main) {
  for (const mood of ['brush', 'reach', 'shake', 'stomp', 'inspect', 'scrape'] as const) {
    for (const bone of ['handL', 'forearmR', 'upperArmL', 'chest', 'yoke', 'shinR']) {
      const results = [pressure(mood, bone), pressure(mood, bone, true, 1)];
      console.log(mood, bone, ...results.map(result => Object.values(result).map(n => n.toFixed(2)).join(' ')));
    }
  }
}

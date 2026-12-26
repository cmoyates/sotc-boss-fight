import { Matrix4, Vector3 } from 'three';
import { dt, fixture } from './fixture';
import { makeHit } from '../../src/physics/world';
import type { CreatureMood } from '../../src/contracts';
import { box, flatTerrain, press, Rehearsal } from '../player/helpers';

export const attacks = [
  ['brush', 'thighL'], ['brush', 'pelvis'], ['brush', 'spine1'],
  ['stomp', 'shinR'], ['stomp', 'footL'], ['shake', 'forearmR'],
  ['shake', 'handL'], ['inspect', 'handL'], ['inspect', 'upperArmL'],
  ['reach', 'head'], ['reach', 'neck1'], ['reach', 'yoke'],
  ['scrape', 'chest'], ['shake', 'chest'],
] as const;

// Give a vertical stone wall the exact velocity history of the occupied point.
// This isolates the controller's response from footholds and changes of surface.
export function ride(velocities: Vector3[], brace: boolean) {
  const rehearsal = new Rehearsal(flatTerrain(-100)), causes: string[] = [];
  rehearsal.events.on('player/gripLost', event => causes.push(event.cause ?? ''));
  const position = new Vector3(), transform = new Matrix4();
  rehearsal.mover('wall', box(20, 60, 2), 0.35, () => transform.makeTranslation(position));
  rehearsal.player.teleport(new Vector3(0, 0, 1.3), 0);
  rehearsal.run(0.5, press({ grip: true }));
  rehearsal.player.stamina = brace ? 0.5 : 1;
  const input = press({ grip: true, moveY: brace ? 0 : 1 });
  for (const velocity of velocities) {
    position.addScaledVector(velocity, dt);
    rehearsal.step(input);
  }
  return { causes, mode: rehearsal.player.mode, stamina: rehearsal.player.stamina };
}

export function pressure(mood: CreatureMood, bone: string, moving = false, distress = 0, guard = false) {
  const { creature, player, senses, brain } = fixture(undefined, { circuit: [[0, 0], [0, 140]] });
  if (guard) { creature.setDrawn('knee'); creature.setDrawn('shoulder'); }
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
  const velocities: Vector3[] = [];
  let filtered = 0, peak = 0, raw = 0, early = 0;
  creature.force(mood);
  const warning = brain.anticipation;
  for (let tick = 0; tick < 8 / dt; tick++) {
    player.headPosition.copy(hold).y += 1.5;
    creature.step(dt);
    hold.copy(local).applyMatrix4(frame.matrix);
    frame.velocityAt(hold, velocity);
    change.subVectors(velocity, last).divideScalar(dt);
    acceleration.lerp(change, 1 - Math.exp(-22 * dt));
    filtered += (acceleration.length() - filtered) * (1 - Math.exp(-12 * dt));
    if (brain.elapsed < warning) early = Math.max(early, filtered);
    if (brain.resistance.active) {
      raw = Math.max(raw, change.length());
      peak = Math.max(peak, filtered);
      // Subtract the initial inertial velocity so boarding adds no impulse.
      if (!velocities.length) velocities.push(last.clone());
      velocities.push(velocity.clone());
    }
    last.copy(velocity);
  }
  const initial = velocities.shift()!;
  for (const sample of velocities) sample.sub(initial);
  creature.force(null);
  const respite = brain.respite;
  creature.dispose();
  return { raw, peak, early, warning, respite, duration: velocities.length * dt, velocities };
}

if (import.meta.main) {
  for (const [mood, bone] of attacks) for (const moving of [false, true]) {
    const { early, peak, raw, velocities } = pressure(mood, bone, moving, +moving);
    const braced = ride(velocities, true), pushing = ride(velocities, false);
    console.log(mood, bone, moving, ...[early, peak, raw, braced.stamina].map(value => value.toFixed(2)), braced.mode, braced.causes.join(), '/', pushing.causes.join());
  }
}

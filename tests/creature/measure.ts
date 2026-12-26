import { Vector3 } from 'three';
import { dt, fixture, hills } from './fixture';
import type { CreatureMood } from '../../src/contracts';

const mood = process.argv[2] as CreatureMood;
const { creature, events, gait, brain, rig, body } = fixture(process.argv.includes('flat') ? undefined : hills);
if (mood !== 'auto' as CreatureMood) creature.force(mood);
const measurements = rig.ordered.map(joint => ({
  joint, lastAngular: new Vector3(), lastLinear: new Vector3(), maxSpeed: 0, maxAngular: 0, maxAccel: 0, peak: 0,
}));
const velocity = new Vector3();
events.on('creature/toll', ({ strength }) => console.log('bell', brain.time.toFixed(2), strength));
events.on('creature/mood', ({ to }) => console.log(brain.time.toFixed(1), to, brain.waypoint, gait.centre.toArray().map(Math.round)));
const begin = performance.now();
let slip = 0;
const count = Math.round(Number(process.argv[3] ?? 20) / dt);
for (let tick = 0; tick < count; tick++) {
  creature.step(dt);
  for (const record of measurements) {
    const { joint, lastLinear, lastAngular } = record;
    const { angularVelocity } = joint.frame;
    joint.frame.velocityAt(joint.position, velocity);
    if (tick > 2) {
      const accel = velocity.distanceTo(lastLinear) / dt;
      if (accel > record.maxAccel) record.peak = brain.time;
      record.maxAccel = Math.max(record.maxAccel, accel);
      record.maxAngular = Math.max(record.maxAngular, angularVelocity.distanceTo(lastAngular) / dt);
      record.maxSpeed = Math.max(record.maxSpeed, velocity.length());
    }
    lastAngular.copy(angularVelocity);
    lastLinear.copy(velocity);
  }
  for (const side of ['L', 'R'] as const) {
    if (gait.feet[side].planted) slip = Math.max(slip, body.legs[side].end.position.distanceTo(gait.feet[side].ankle));
  }
}
console.log('ms', (performance.now() - begin) / count, 'slip', slip, 'steps', gait.stepCount);
for (const { joint, maxSpeed, maxAngular, maxAccel, peak } of measurements)
  if (!joint.spec.name.match(/thumb|finger[AC]/)) console.log(joint.spec.name, ...[maxSpeed, maxAccel, maxAngular, peak].map(value => value.toFixed(2)));
console.log('knee hand head', body.legs.L.lower.position.y, body.arms.L.tip.y, creature.view.headPosition.y);

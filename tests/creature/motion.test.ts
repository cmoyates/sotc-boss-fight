import { expect, test } from 'bun:test';
import { BoxGeometry, Matrix4, Quaternion, Vector3 } from 'three';
import type { CreatureMood } from '../../src/contracts';
import { BONES } from '../../src/creature/anatomy';
import { circuitDefault } from '../../src/creature/brain';
import { sides } from '../../src/creature/gait';
import { Collider, makeHit } from '../../src/physics/world';
import { dt, fixture, hills } from './fixture';

const straight = { circuit: [[0, 0], [0, 170]] };
function run(creature: ReturnType<typeof fixture>['creature'], seconds: number) {
  for (let tick = 0; tick < Math.round(seconds / dt); tick++) creature.step(dt);
}

test('each solid bone has one replaceable mover and rendering does not advance it', () => {
  const { creature, world, rig } = fixture();
  expect(world.movers.length).toBe(BONES.length - 1);
  const sculpt = new BoxGeometry(), proxy = new BoxGeometry(2, 2, 2);
  const frame = creature.view.frame('handL');
  creature.attachParts(new Map([['handL', sculpt], ['handL#c', proxy]]));
  expect(rig.bones.handL.mesh.geometry).toBe(sculpt);
  // Touched is what is drawn; the coarse mesh is for everything that may be approximate.
  expect(world.movers.find(item => item.frame === frame)?.geometry).toBe(sculpt);
  creature.attachParts(new Map());
  expect(world.movers.length).toBe(BONES.length - 1);
  expect(creature.view.frame('handL')).toBe(frame);
  run(creature, 1.4);
  const current = frame.matrix.clone();
  const expected = new Vector3().setFromMatrixPosition(frame.previousMatrix).lerp(new Vector3().setFromMatrixPosition(current), 0.5);
  creature.render(0.5, dt);
  expect(new Vector3().setFromMatrixPosition(creature.view.boneRenderMatrix('handL')).distanceTo(expected)).toBeLessThan(1e-7);
  expect(frame.matrix.equals(current)).toBe(true);
  creature.dispose();
  expect(world.movers.length).toBe(0);
});

test('ten minutes on hills complete the circuit with rigid planted feet, bounded joints and continuous motion', () => {
  const { creature, gait, body, rig, brain } = fixture(hills);
  const visited = new Set<number>();
  const last = { L: new Matrix4(), R: new Matrix4() };
  const planted = { L: false, R: false };
  const angular = rig.ordered.map(() => new Vector3());
  let worstSlide = 0, worstReach = 0, peakAngularAcceleration = 0, worstLength = 0;
  const begin = performance.now();
  const count = 600 / dt;
  for (let tick = 0; tick < count; tick++) {
    creature.step(dt);
    visited.add(brain.waypoint);
    for (const side of sides) {
      const foot = gait.feet[side], leg = body.legs[side], arm = body.arms[side].limb;
      if (foot.planted) {
        const matrix = leg.end.frame.matrix;
        if (planted[side]) for (let index = 0; index < 16; index++)
          worstSlide = Math.max(worstSlide, Math.abs(matrix.elements[index] - last[side].elements[index]));
        last[side].copy(matrix);
      }
      planted[side] = foot.planted;
      worstReach = Math.max(worstReach, foot.ankle.distanceTo(leg.end.position));
      for (const limb of [leg, arm]) {
        const span = limb.upper.position.distanceTo(limb.end.position);
        worstLength = Math.max(worstLength, span - limb.maxReach, limb.minReach - span,
          Math.abs(limb.upper.position.distanceTo(limb.lower.position) - limb.upperLength),
          Math.abs(limb.lower.position.distanceTo(limb.end.position) - limb.lowerLength));
      }
    }
    for (let index = 0; index < rig.ordered.length; index++) {
      const joint = rig.ordered[index];
      if (tick > 1) peakAngularAcceleration = Math.max(peakAngularAcceleration,
        joint.frame.angularVelocity.distanceTo(angular[index]) / dt);
      angular[index].copy(joint.frame.angularVelocity);
      if (!Number.isFinite(joint.position.lengthSq() + joint.rotation.lengthSq()))
        throw new Error(joint.spec.name + ' at ' + tick);
    }
  }
  const cost = (performance.now() - begin) / count;
  console.log({ cost, worstSlide, worstReach, peakAngularAcceleration, steps: gait.stepCount });
  expect(visited.size).toBe(circuitDefault.length);
  expect(gait.stepCount).toBeGreaterThan(70);
  expect(worstSlide).toBeLessThan(0.01);
  expect(worstReach).toBeLessThan(0.01);
  expect(worstLength).toBeLessThan(1e-6);
  expect(peakAngularAcceleration).toBeLessThan(18);
  expect(cost).toBeLessThan(0.6);
}, 30000);

test('standing support, anticipation, one-foot planting and a recovery from a lateral impulse', () => {
  const { creature, brain, gait, events } = fixture(undefined, straight);
  creature.force('dormant');
  run(creature, 8);
  expect(Math.abs(creature.view.centreOfMass.x)).toBeLessThan(6.4);
  expect(creature.view.centreOfMass.z).toBeWithin(-5.5, 7.2);
  let load = 0;
  events.on('creature/footLift', () => { load = Math.abs(gait.transfer.value); });
  brain.singleStep();
  run(creature, 5);
  expect(gait.stepCount).toBe(1);
  expect(load).toBeGreaterThan(0.5);
  creature.force('dormant');
  creature.applyImpulse(new Vector3(5, 0, 0));
  run(creature, 0.2);
  expect(gait.recovery).toBeGreaterThan(0);
  run(creature, 7);
  expect(gait.stepCount).toBeGreaterThan(1);
  expect(gait.recovery).toBe(0);
  expect(gait.lean.length()).toBeLessThan(0.1);
});

test('a knee pad and the two hands reach the floor before surrender, then the tongue settles', () => {
  const { creature, body, events } = fixture(undefined, straight);
  let count = 0;
  events.on('creature/collapse', () => count++);
  creature.setDrawn('crown');
  run(creature, 11);
  expect(count).toBe(1);
  expect(creature.view.mood).toBe('surrender');
  for (const side of sides) expect(body.legs[side].lower.position.y).toBeWithin(3.1, 3.6);
  const { tip, wrist } = body.arms.L;
  expect(tip.y).toBeWithin(0.45, 1.1);
  expect(tip.z - wrist.z).toBeGreaterThan(11);
  expect((wrist.y - tip.y) / (tip.z - wrist.z)).toBeLessThan(0.65);
  expect(body.arms.R.tip.y).toBeWithin(0.2, 1.1);
  creature.setDrawn('tongue');
  run(creature, 24);
  expect(creature.view.mood).toBe('dying');
  run(creature, 2);
  expect(creature.view.mood).toBe('dead');
  expect(creature.view.breath).toBe(0);
  expect(creature.view.frame('bell').angularVelocity.length()).toBe(0);
});

test('sight is occluded, landing is heard, and sensitive touch resolves the player', () => {
  const { creature, events, player, world, senses } = fixture(undefined, straight);
  creature.force('dormant');
  player.position.set(0, 0, 63);
  player.headPosition.set(0, 1.7, 63);
  run(creature, 1);
  expect(senses.sight).toBeGreaterThan(0.1);
  world.add(new Collider(new BoxGeometry(60, 80, 3).translate(0, 35, 35)));
  run(creature, 0.2);
  expect(senses.sight).toBe(0);
  const awareness = creature.view.awareness;
  events.emit('player/land', { position: new Vector3(3, 0, 3), impact: 7, material: 'grass', rolled: false });
  run(creature, 0.4);
  expect(creature.view.awareness).toBeGreaterThan(awareness);
  player.support = makeHit();
  player.support.frame = creature.view.frame('handL');
  player.relativeVelocity.set(3, 0, 1);
  run(creature, 4);
  expect(senses.touch).toBe('handL');
  expect(creature.view.awareness).toBeGreaterThan(0.9);
});

test('a deliberate toll crosses the clapper threshold and a curious bow brings the face close', () => {
  const { creature, player, events } = fixture(undefined, straight);
  let tolls = 0;
  events.on('creature/toll', event => { if (event.strength > 0.7) tolls++; });
  creature.force('toll');
  run(creature, 9);
  expect(tolls).toBe(1);
  player.position.set(0, 0, 32);
  player.headPosition.set(0, 1.7, 32);
  creature.force('curious');
  run(creature, 10);
  const face = new Vector3(0, 0, 4.2).applyMatrix4(creature.view.boneMatrix('head'));
  expect(face.distanceTo(player.headPosition)).toBeLessThan(8.5);
  expect(creature.eyes.openness).toBeGreaterThan(0.8);
});

test('the stay under tension flinches, resists the draw and relaxes when released', () => {
  const { creature, body, brain } = fixture(undefined, straight);
  creature.force('dormant');
  for (let tick = 0; tick < 180; tick++) {
    creature.pullStay('knee', tick / 180);
    creature.step(dt);
  }
  expect(brain.resistance.spasm.active).toBe(true);
  expect(body.flinches.knee.value).toBeGreaterThan(0.5);
  expect(creature.view.distress).toBeGreaterThan(0.2);
  creature.pullStay('knee', 0);
  run(creature, 3);
  expect(Math.abs(body.flinches.knee.value)).toBeLessThan(0.01);
  expect(body.flinches.shoulder.value).toBe(0);
});

test('mixed ten-minute sequences preserve finite frames and bounded angular acceleration', () => {
  const { creature, rig, player } = fixture(hills, straight);
  const moods: CreatureMood[] = ['patrol', 'inspect', 'shake', 'kneel', 'drink', 'reach', 'stomp',
    'curious', 'wary', 'scrape', 'brush', 'rest', 'watchMoon', 'stagger', 'toll', 'shelter'];
  const rotation = new Quaternion();
  const lastAngular = rig.ordered.map(() => new Vector3());
  let peak = 0;
  for (let second = 0; second < 600; second++) {
    if (second % 10 === 0) creature.force(moods[second / 10 % moods.length]);
    if (second % 80 === 0) creature.setDrawn('knee', !creature.view.drawn.knee);
    if (second % 130 === 0) creature.setDrawn('shoulder', !creature.view.drawn.shoulder);
    player.position.copy(creature.view.centreOfMass).add(new Vector3(6, -10, 16));
    player.headPosition.copy(player.position).y += 1.7;
    for (let tick = 0; tick < 120; tick++) {
      creature.step(dt);
      for (let index = 0; index < rig.ordered.length; index++) {
        const joint = rig.ordered[index];
        const angular = joint.frame.angularVelocity;
        const acceleration = lastAngular[index].distanceTo(angular) / dt;
        if (acceleration > 28) throw new Error(joint.spec.name + ' at ' + second + 's tick ' + tick + ': ' + acceleration);
        peak = Math.max(peak, acceleration);
        lastAngular[index].copy(angular);
        rotation.setFromRotationMatrix(joint.frame.matrix);
        if (!(Math.abs(rotation.lengthSq() - 1) < 1e-6 && Number.isFinite(joint.position.lengthSq())))
          throw new Error(joint.spec.name + ' at ' + second + ' seconds');
      }
    }
  }
  expect(peak).toBeLessThan(28);
}, 30000);

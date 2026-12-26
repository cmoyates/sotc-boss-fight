import { expect, test } from 'bun:test';
import { Vector3 } from 'three';
import layout from '../../public/assets/layout.json';
import { loadSculpt } from '../../src/core/tmsh';
import { shallows } from '../../src/creature/shallows';
import { createEmptyInputFrame } from '../../src/input';
import { createPlayer, type Player } from '../../src/player';
import { makeHit } from '../../src/physics/world';
import { MOON_DIRECTION } from '../../src/render/globals';
import { loadTerrain } from '../../src/world/terrainData';
import { dt, fixture } from './fixture';

const [{ source }, sculpt] = await Promise.all([
  loadTerrain(new URL('../../public/assets/terrain/', import.meta.url).href),
  loadSculpt(new URL('../../public/assets/creature/tenor.tmsh.gz', import.meta.url).href),
]);

function journey(index: number) {
  const segment = Math.floor(index);
  const from = layout.circuit[segment], next = layout.circuit[(segment + 1) % layout.circuit.length];
  const start = from.map((value, axis) => value + (next[axis] - value) * (index - segment));
  const stage = fixture(source.height, { circuit: [start, next], obstacles: layout.obstacles });
  stage.world.terrain = source;
  const { creature } = stage;
  creature.setDrawn('knee');
  creature.setDrawn('shoulder');
  for (let tick = 0; tick < 660; tick++) creature.step(dt);
  creature.setDrawn('crown');
  return stage;
}

test('twelve moving circuit starts converge on one kneel with a rideable yoke and a hand down', () => {
  let earliest = Infinity, latest = 0, peak = 0;
  for (let index = 0; index < 12; index++) {
    const { creature, body, gait } = journey(index * 0.75);
    const frame = creature.view.frame('yoke');
    const hold = new Vector3(), last = new Vector3(), velocity = new Vector3();
    const measure = () => frame.velocityAt(hold.set(0, 1, -3).applyMatrix4(frame.matrix), velocity);
    last.copy(measure());
    let time = 0;
    while (creature.view.mood !== 'surrender' && time < 61) {
      creature.step(dt);
      time += dt;
      peak = Math.max(peak, measure().distanceTo(last) / dt);
      last.copy(velocity);
    }
    earliest = Math.min(earliest, time);
    latest = Math.max(latest, time);
    expect(time, 'start ' + index).toBeWithin(20, 60);
    for (let tick = 0; tick < 11 / dt; tick++) creature.step(dt);
    expect(gait.centre.clone().setY(0).distanceTo(shallows)).toBeLessThan(0.1);
    expect(gait.forward.z).toBeGreaterThan(0.75);
    expect(body.kneel.value).toBeGreaterThan(0.999);
    const { tip, wrist } = body.arms.L;
    expect(tip.y - source.height(tip.x, tip.z)).toBeWithin(0.25, 1.35);
    expect((wrist.y - tip.y) / Math.hypot(wrist.x - tip.x, wrist.z - tip.z)).toBeLessThan(0.7);
    creature.dispose();
  }
  console.log({ earliest, latest, peak });
  expect(peak).toBeLessThan(40);
}, 30000);

test('a resting rider recovers on the yoke, then descends via the left hand without injury', () => {
  let rider: Player;
  const { creature, world, events, gait, rig } = fixture(source.height, {
    circuit: layout.circuit, obstacles: layout.obstacles, player: () => rider.view,
  });
  world.terrain = source;
  rider = createPlayer({ world, events, scene: null });
  rider.teleport(new Vector3(18, 26, 232), 0);
  creature.attachParts(sculpt);
  creature.setDrawn('knee');
  creature.setDrawn('shoulder');
  for (let tick = 0; tick < 660; tick++) creature.step(dt);

  const start = new Vector3(4, 6.5, -3).applyMatrix4(creature.view.boneMatrix('yoke'));
  const down = new Vector3(0, -1, 0), hit = makeHit();
  world.raycast(start.addScaledVector(down, -12), down, 55, hit);
  expect(hit.frame?.id).toBe('yoke');
  rider.teleport(hit.point.clone().addScaledVector(down, -0.04), 0);
  rider.controller.stamina = 0.25;
  creature.setDrawn('crown');
  const input = createEmptyInputFrame(), direction = new Vector3();
  const visited = new Set<string>();
  let injuries = 0;
  events.on('player/hurt', () => injuries++);
  // However they come down, within twenty seconds of the head lowering they stand on the valley floor.
  for (let tick = 0; tick < 80 / dt; tick++) {
    creature.step(dt);
    if (tick > 62 / dt && rider.view.mode === 'ground' && !rider.view.support?.frame) break;
    // Rest through the walk. When the head has lowered, aim back at the
    // cupped palm, follow the fingers forward and jump off the last knuckle.
    const position = rider.view.position;
    direction.copy(rig.bones.handL.position).addScaledVector(gait.forward, 3).sub(gait.lateral).sub(position);
    if (tick > 60 * 120 + 10) input.moveY = 0.65;
    input.jump = position.y < 4.5 && rider.view.mode === 'ground' && tick % 30 === 0; // off the last knuckle
    input.slide = rider.view.mode === 'hang' && tick % 60 === 0; // caught a finger on the way down: let go of it
    rider.step(dt, input, position.y > 14 ? Math.atan2(-direction.x, -direction.z) : gait.heading.value + Math.PI);
    const support = rider.view.support?.frame;
    if (support) visited.add(support.id);
    if (tick === 50 * 120) {
      expect(support?.id).toBe('yoke');
      expect(rider.view.stamina).toBe(1);
    }
  }
  expect(visited.has('handL')).toBe(true);
  expect(rider.view.mode).toBe('ground');
  expect(rider.view.support?.frame).toBeNull();
  expect(injuries).toBe(0);
  creature.dispose();
});

test('walk onto the open palm, ride to the tongue, then leave and let it return', () => {
  let rider: Player;
  const { creature, world, events, brain } = fixture(source.height, {
    circuit: layout.circuit, obstacles: layout.obstacles, player: () => rider.view,
  });
  world.terrain = source;
  rider = createPlayer({ world, events, scene: null });
  rider.teleport(new Vector3(18, 26, 232), 0);
  creature.attachParts(sculpt);
  for (const stay of ['knee', 'shoulder', 'crown'] as const) creature.setDrawn(stay);
  for (let tick = 0; tick < 8000; tick++) creature.step(dt);
  const hand = creature.view.frame('handR'), tongue = creature.view.frame('tongue');
  const socket = new Vector3(0, -7.6, 0.75);
  rider.setStays([{ name: 'tongue', localPosition: socket, localDirection: new Vector3(0, -0.55, 0.83).normalize(),
    frame: tongue, length: 2.4, progress: 0 }]);
  const centre = new Vector3(0, -4.9, 3.7).applyMatrix4(hand.matrix);
  const across = new Vector3(1, 0, 0).transformDirection(hand.matrix);
  const bank = centre.clone().addScaledVector(across, -9);
  bank.y = source.height(bank.x, bank.z);
  // Approach from beside the elbow, where the forearm used to block the bank.
  rider.teleport(new Vector3(5, 1, 62), 0);
  const input = createEmptyInputFrame();
  input.moveY = 1;
  for (let tick = 0; tick < 155; tick++) {
    creature.step(dt);
    const position = rider.view.position;
    rider.step(dt, input, Math.atan2(position.x - bank.x, position.z - bank.z));
  }
  expect(rider.view.position.distanceTo(bank)).toBeLessThan(1.5);
  const yaw = Math.atan2(-across.x, -across.z);
  input.moveY = 0.8;
  let boarding = -1, lift = -1, arrival = -1, peak = 0;
  const previous = new Vector3(), velocity = new Vector3(), point = new Vector3();
  for (let tick = 0; tick < 15 / dt; tick++) {
    creature.step(dt);
    const position = rider.view.position;
    if (Math.hypot(position.x - centre.x, position.z - centre.z) < 0.6) input.moveY = 0;
    rider.step(dt, input, yaw);
    if (rider.view.support?.frame === hand && rider.view.relativeVelocity.lengthSq() < 0.4 && boarding < 0) boarding = tick * dt;
    if (brain.palm.progress > 0 && lift < 0) lift = tick * dt;
    if (brain.palm.progress === 1 && arrival < 0) arrival = tick * dt;
    hand.velocityAt(point.set(0, -4.9, 3.7).applyMatrix4(hand.matrix), velocity);
    if (tick) peak = Math.max(peak, velocity.distanceTo(previous) / dt);
    previous.copy(velocity);
  }
  console.log({ boarding, lift, arrival, peak });
  expect(boarding).toBeGreaterThan(0);
  expect(lift - boarding).toBeWithin(1.48, 1.53);
  expect(arrival - lift).toBeWithin(8, 10);
  expect(peak).toBeLessThan(2);
  expect(rider.view.position.distanceTo(socket.clone().applyMatrix4(tongue.matrix))).toBeLessThan(2);
  input.grip = true;
  rider.step(dt, input, yaw);
  expect(rider.view.mode).toBe('draw');
  rider.teleport(bank, 0);
  for (let tick = 0; tick < 12 / dt; tick++) creature.step(dt);
  expect(brain.palm.progress).toBe(0);
  expect(point.set(0, -4.9, 3.7).applyMatrix4(hand.matrix).distanceTo(centre)).toBeLessThan(0.05);

  // A rider may wait on the fingers instead of finding the centre.
  rider.teleport(new Vector3(15, 2, 56), 0);
  input.grip = false;
  for (let tick = 0; tick < 13 / dt; tick++) {
    creature.step(dt);
    rider.step(dt, input, yaw);
  }
  expect(rider.view.support?.frame?.id).toMatch(/^finger.*R$/);
  expect(brain.palm.progress).toBe(1);
  expect(rider.view.position.distanceTo(socket.clone().applyMatrix4(tongue.matrix))).toBeLessThan(2);
  creature.dispose();
});

test('the Tenor waits if the player steps into an already planned print', () => {
  const { player, creature, gait } = journey(0);
  for (let tick = 0; tick < 6 / dt && (!gait.active || gait.active.planted); tick++) creature.step(dt);
  const foot = gait.active!;
  player.position.copy(foot.target.position);
  for (let tick = 0; tick < 4 / dt; tick++) creature.step(dt);
  expect(foot.planted).toBe(false);
  player.position.set(200, 0, 200);
  const before = gait.stepCount;
  for (let tick = 0; tick < 4 / dt; tick++) creature.step(dt);
  expect(gait.stepCount).toBeGreaterThan(before);
  creature.dispose();
});

test('the strike position sees the moon above the far ridge and beside the fallen sculpt', () => {
  const { creature, world, rig, gait } = journey(0);
  creature.attachParts(sculpt);
  for (let tick = 0; tick < 70 / dt; tick++) creature.step(dt);
  creature.setDrawn('tongue');
  for (let tick = 0; tick < 37 / dt; tick++) creature.step(dt);
  expect(creature.bellFallen).toBe(true);
  const eye = rig.bones.bell.position.clone().addScaledVector(gait.lateral, 6).addScaledVector(gait.forward, 5);
  const { x, z } = eye;
  const floor = source.height(x, z);
  expect(source.water(x, z) - floor).toBeWithin(0, 1.2);
  eye.y = floor + 1.65;
  const azimuth = Math.atan2(MOON_DIRECTION.x, -MOON_DIRECTION.z);
  const elevation = Math.asin(MOON_DIRECTION.y), degree = Math.PI / 180;
  let horizon = -Infinity;
  for (let distance = 1; distance <= 6144; distance += distance < 400 ? 0.5 : 3) {
    const height = source.height(x + distance * Math.sin(azimuth), z - distance * Math.cos(azimuth));
    horizon = Math.max(horizon, Math.atan2(height - eye.y, distance));
  }
  const clearance = (elevation - horizon) / degree - 6.5;
  console.log({ x, z, floor, clearance });
  expect(clearance).toBeGreaterThanOrEqual(3);
  const hit = makeHit();
  const east = new Vector3().crossVectors(MOON_DIRECTION, new Vector3(0, 1, 0)).normalize();
  const up = new Vector3().crossVectors(east, MOON_DIRECTION);
  for (let i = -6; i <= 6; i++) for (let j = -6; j <= 6; j++) {
    if (i * i + j * j > 36) continue;
    const scale = Math.tan(6.5 * degree) / 6;
    const direction = MOON_DIRECTION.clone().addScaledVector(east, i * scale).addScaledVector(up, j * scale).normalize();
    expect(world.raycast(eye, direction, 100, hit), hit.frame?.id).toBe(false);
  }
  creature.dispose();
});

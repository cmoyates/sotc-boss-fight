import { expect, test } from 'bun:test';
import { Vector3 } from 'three';
import layout from '../../public/assets/layout.json';
import { loadSculpt } from '../../src/core/tmsh';
import { sides } from '../../src/creature/gait';
import { shallows } from '../../src/creature/shallows';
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
    for (const side of sides) {
      const { tip, wrist } = body.arms[side];
      expect(tip.y - source.height(tip.x, tip.z)).toBeWithin(0.25, 1.35);
      expect((wrist.y - tip.y) / Math.hypot(wrist.x - tip.x, wrist.z - tip.z)).toBeLessThan(0.7);
    }
    creature.dispose();
  }
  console.log({ earliest, latest, peak });
  expect(peak).toBeLessThan(40);
}, 30000);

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

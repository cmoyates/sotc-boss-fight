import { expect, test } from 'bun:test';
import { dt, fixture } from './fixture';

const straight = { circuit: [[0, 0], [0, 140]] };

test('turning replaces both footprints while staying near the starting point', () => {
  const { creature, gait } = fixture(undefined, straight);
  creature.force('patrol');
  creature.params.speed = 0;
  creature.params.turn = 0.27;
  for (let tick = 0; tick < 14 / dt; tick++) creature.step(dt);
  expect(gait.heading.value).toBeGreaterThan(2.8);
  expect(gait.centre.length()).toBeLessThan(3);
  expect(gait.feet.L.yaw).toBeGreaterThan(2);
  expect(gait.feet.R.yaw).toBeGreaterThan(2);
});

test('a missing landing does not release either planted foot', () => {
  const { creature, gait } = fixture((_x, z) => z > 7.3 ? -Infinity : 0, straight);
  creature.force('patrol');
  for (let tick = 0; tick < 2 / dt; tick++) creature.step(dt);
  expect(gait.recovery).toBeGreaterThan(0);
  expect(gait.feet.L.planted && gait.feet.R.planted).toBe(true);
  expect(gait.stepCount).toBe(0);
});

test('the crown route goes around a circular obstacle to the shallows', () => {
  const obstacle = { x: 0, z: 25, radius: 8 };
  const { creature, gait, world, events } = fixture(undefined, { ...straight, obstacles: [obstacle] });
  world.terrain!.water = (_x, z) => z > 47 ? 0.4 : -Infinity;
  let clearance = Infinity;
  events.on('creature/footstep', ({ position }) => {
    clearance = Math.min(clearance, Math.hypot(position.x - obstacle.x, position.z - obstacle.z) - obstacle.radius);
  });
  creature.setDrawn('crown');
  for (let tick = 0; tick < 38 / dt; tick++) creature.step(dt);
  expect(clearance).toBeGreaterThan(6);
  expect(creature.view.mood).toBe('surrender');
  expect(gait.centre.z).toBeGreaterThan(47);
});

test('the tower is close enough to scrape after a backwards approach', () => {
  const { creature, rig } = fixture(undefined, {
    circuit: [[-100, -70], [-100, 0]], obstacles: [{ x: -125, z: -98, radius: 7 }],
  });
  creature.force('scrape');
  for (let tick = 0; tick < 16 / dt; tick++) creature.step(dt);
  const chest = rig.bones.chest.position;
  expect(Math.hypot(chest.x + 125, chest.z + 98)).toBeWithin(7, 13);
});

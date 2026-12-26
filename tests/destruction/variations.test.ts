import { expect, test } from 'bun:test';
import { BoxGeometry, Matrix4, Vector3 } from 'three';
import { Collider, Frame } from '../../src/physics/world';
import { Destruction } from '../../src/world/destruction';
import { AWAKE, DebrisBodies } from '../../src/world/destruction/bodies';
import { BLOCK } from '../../src/world/destruction/shapes';
import { STEP, count, hills, totalEnergy, upright, wall, worldOf } from './scene';

const v = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);

test('tower collapses soundly for any seed, side and strength', () => {
  const lines: string[] = [];
  for (let seed = 1; seed <= 12; seed++) {
    const world = worldOf(); wall(world, 0, 20, 0, 8, 40, 8);
    const destruction = new Destruction(world, null, 700, seed), tower = destruction.addTower('t', { base: v(0, 40, 0) }), angle = seed * 0.9, out = v(Math.cos(angle), 0, Math.sin(angle));
    tower.hit(v(0, 41.5 + (seed % 4) * 2, 0).addScaledVector(out, 4.2), out.clone().multiplyScalar(-(4 + seed) * 1e5));
    let highest = 0, slept = 0, least = totalEnergy(destruction.bodies), rise = 0;
    for (let k = 0; k < 30 * 120 && !slept; k++) {
      destruction.step(STEP); const energy = totalEnergy(destruction.bodies); rise = Math.max(rise, energy - least); least = Math.min(least, energy);
      if (tower.platform.collider.enabled) highest = Math.max(highest, tower.platform.frame.matrix.elements[13]!);
      if (tower.looseOrder.length === 60 && tower.state === 'broken' && count(destruction.bodies, AWAKE) === 0) slept = k * STEP;
    }
    lines.push(`${seed}: ${tower.state}, asleep ${slept.toFixed(1)} s, platform peak ${highest.toFixed(2)} m, energy rise ${((rise / least) * 100).toFixed(2)} %`);
    expect(tower.state).toBe('broken'); expect(highest).toBeLessThan(49.75); expect(slept).toBeGreaterThan(0); expect(destruction.bodies.stats.lost).toBe(0); expect(rise / least).toBeLessThan(0.02);
  }
  console.log(lines.join('\n'));
}, 60000);

test('a boulder crushed under a moving part is not shot out on release', () => {
  const world = worldOf(), frame = new Frame('foot'), at = new Matrix4(); frame.reset(at.makeTranslation(0, 4, 0));
  world.add(new Collider(new BoxGeometry(7, 2, 13), { frame }));
  const bodies = new DebrisBodies(world), id = bodies.spawn(BLOCK, v(0.5, 0.8, 1), upright, 2, 1.6, 1.4); let fastest = 0;
  for (let k = 0; k < 600; k++) {
    const t = k * STEP, y = t < 1 ? 4 - 2 * t : t < 3 ? 2 : 2 + 6 * (t - 3); // the sole comes down to y = 1, waits, lifts off
    frame.advance(at.makeTranslation(0, y, 0), STEP); world.refreshMovers(); bodies.step(STEP);
    fastest = Math.max(fastest, bodies.getVelocity(id, v()).length());
  }
  console.log(`crushed boulder: fastest ${fastest.toFixed(2)} m/s`); expect(fastest).toBeLessThan(3.5);
});

test('a pillar stops on its neighbour', () => {
  const world = worldOf(); wall(world, 15, 14, 0, 3, 28, 3);
  const destruction = new Destruction(world), pillar = destruction.addPillar('p', { base: v(), toward: { x: 1, z: 0 } });
  pillar.hit(v(0, 25, 0), v(pillar.impulseToTopple(v(0, 25, 0)) * 1.1));
  for (let k = 0; k < 20 * 120 && pillar.state !== 'broken'; k++) destruction.step(STEP);
  console.log(`met the neighbour at ${((pillar.hinge.angle * 180) / Math.PI).toFixed(0)} degrees`);
  expect(pillar.state).toBe('broken'); expect(pillar.hinge.angle).toBeLessThan(1.1);
});

test('the same input gives the same result', () => {
  const run = () => {
    const destruction = new Destruction(worldOf(hills)), p = v(); let sum = 0;
    for (let k = 0; k < 900; k++) { if (k % 200 === 0) destruction.footstep(v(k / 100, hills(k / 100, 0), 0), 0.2, 1); destruction.step(STEP); }
    for (let i = 0; i < 700; i++) if (destruction.bodies.state[i]) sum += destruction.bodies.getPosition(i, p).x * (i + 1) + p.y + p.z;
    return sum;
  };
  expect(run()).toBe(run());
});

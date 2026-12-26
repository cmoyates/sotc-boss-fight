import { describe, expect, test } from 'bun:test';
import { BoxGeometry, Matrix4, Vector3 } from 'three';
import { Collider, Frame } from '../../src/physics/world';
import { ASLEEP, AWAKE, DebrisBodies, FREE } from '../../src/world/destruction/bodies';
import { Random } from '../../src/world/destruction/random';
import { BLOCK, CHUNK, DRUM, SLAB } from '../../src/world/destruction/shapes';
import { STEP, count, gridWorld, hills, totalEnergy, turned, upright, wall, worldOf } from './scene';

const v = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
const run = (bodies: DebrisBodies, seconds: number, each?: (t: number) => void) => { for (let k = 0; k < seconds * 120; k++) { bodies.step(STEP); each?.((k + 1) * STEP); } };

describe('single bodies', () => {
  test('free flight follows the parabola and keeps energy', () => {
    for (const size of [0.2, 2]) {
      const bodies = new DebrisBodies(worldOf(() => -1000)), id = bodies.spawn(CHUNK + 3, v(0, 100, 0), upright, size * 1.2, size * 0.7, size);
      bodies.setVelocity(id, v(5, 10, 0), v(3, 9, 5));
      const start = bodies.energy(id); let worst = 0;
      run(bodies, 3, () => { worst = Math.max(worst, bodies.energy(id) / start - 1); });
      const p = bodies.getPosition(id, v());
      expect(p.x).toBeCloseTo(15, 3); expect(p.y).toBeCloseTo(100 + 30 - 0.5 * 9.81 * 9, 1);
      expect(worst).toBeLessThan(1e-3); expect(bodies.energy(id) / start).toBeGreaterThan(0.999);
    }
  });
  test('a dropped block settles flat, on the surface, and sleeps', () => {
    for (const [shape, size] of [[SLAB, 0.4], [SLAB, 4], [BLOCK, 0.3], [BLOCK, 2], [DRUM, 3], [CHUNK, 0.2], [CHUNK + 1, 1.8]] as const) {
      const bodies = new DebrisBodies(worldOf()), def = bodies.shapes[shape]!;
      const id = bodies.spawn(shape, v(0, size * 2, 0), turned(1, 0.4, 0.2, 0.5), size * def.extent[0], size * def.extent[1], size * def.extent[2]);
      let slept = 0; run(bodies, 12, (t) => { if (!slept && bodies.isAsleep(id)) slept = t; });
      console.log(`${def.key} ${size} m: asleep at ${slept.toFixed(2)} s, lowest corner ${(bodies.lowestPoint(id) * 1000).toFixed(1)} mm`);
      expect(slept).toBeGreaterThan(0); expect(Math.abs(bodies.lowestPoint(id))).toBeLessThan(0.02);
    }
  });
  test('friction holds on 18 degrees and lets go on 45', () => {
    for (const [degrees, holds] of [[18, true], [45, false]] as const) {
      const slope = Math.tan((degrees * Math.PI) / 180), bodies = new DebrisBodies(worldOf((x) => -x * slope));
      const id = bodies.spawn(BLOCK, v(0, 0.12 / Math.cos(Math.atan(slope)), 0), turned(0, 0, 1, -Math.atan(slope)), 0.4, 0.22, 0.3);
      run(bodies, 2); const moved = Math.abs(bodies.getPosition(id, v()).x);
      if (holds) expect(moved).toBeLessThan(0.05); else expect(moved).toBeGreaterThan(1);
    }
  });
  test('restitution is about 0.15', () => {
    const bodies = new DebrisBodies(worldOf()), id = bodies.spawn(BLOCK, v(0, 2.0, 0), upright, 0.4, 0.3, 0.3);
    let down = 0, up = 0; run(bodies, 1.2, () => { const y = bodies.getVelocity(id, v()).y; down = Math.min(down, y); up = Math.max(up, y); });
    expect(up / -down).toBeGreaterThan(0.1); expect(up / -down).toBeLessThan(0.2);
  });
  test('water slows, splashes once and lets stone sink', () => {
    const bodies = new DebrisBodies(worldOf(() => -5, 0)), id = bodies.spawn(CHUNK, v(0, 5, 0), upright, 0.4, 0.4, 0.4);
    let splashes = 0; run(bodies, 6, () => { for (let k = 0; k < bodies.eventCount; k++) if (bodies.events[k]!.kind === 'splash') splashes++; bodies.clearEvents(); });
    expect(splashes).toBe(1); expect(bodies.getPosition(id, v()).y).toBeLessThan(-4.6); expect(bodies.isAsleep(id)).toBe(true);
  });
});

describe('robustness', () => {
  test('energy never grows, small and large, on hills', () => {
    for (const [name, low, high, n] of [['small', 0.08, 0.5, 150], ['large', 1, 3, 40]] as const) {
      const bodies = new DebrisBodies(worldOf(hills)), random = new Random(5);
      for (let i = 0; i < n; i++) {
        const s = random.range(low, high), id = bodies.spawn(CHUNK + (i % 6), v(random.signed() * 14, 8 + random.next() * 14, random.signed() * 14), turned(random.signed(), random.signed(), 0.3, random.next() * 6), s, s * random.range(0.5, 1), s);
        bodies.setVelocity(id, v(random.signed() * 8, random.signed() * 6, random.signed() * 8), v(random.signed() * 6, random.signed() * 6, random.signed() * 6));
      }
      // Overlap at spawn may lift bodies, so start measuring after the first 0.2 s. Reference: energy above the lowest ground.
      run(bodies, 0.2);
      let mass = 0; for (let i = 0; i < n; i++) mass += bodies.mass(i);
      const energy = () => totalEnergy(bodies) + mass * 9.81 * 4;
      const start = energy(); let low2 = start, rise = 0;
      run(bodies, 12, () => { const e = energy(); rise = Math.max(rise, e - low2); low2 = Math.min(low2, e); });
      console.log(`${name}: energy ${start.toExponential(2)} J -> ${low2.toExponential(2)} J, largest rise ${((rise / start) * 100).toFixed(4)} %`);
      expect(rise / start).toBeLessThan(0.002);
      expect(count(bodies, AWAKE)).toBe(0);
    }
  });
  test('stacks settle and stay', () => {
    const bodies = new DebrisBodies(worldOf()), ids: number[] = [];
    for (let i = 0; i < 6; i++) ids.push(bodies.spawn(BLOCK, v(i % 2 ? 0.05 : -0.03, 0.75 + i * 1.52, 0), upright, 2, 1.5, 1.6));
    for (let i = 0; i < 4; i++) ids.push(bodies.spawn(DRUM, v(8, 1.02 + i * 2.05, 0), upright, 2.6, 2, 2.6));
    run(bodies, 12);
    ids.forEach((id, i) => {
      const p = bodies.getPosition(id, v());
      expect(p.y).toBeCloseTo(i < 6 ? 0.75 + i * 1.5 : 1 + (i - 6) * 2, 1); expect(Math.abs(p.x - (i < 6 ? 0 : 8))).toBeLessThan(0.15);
      expect(bodies.state[id]).toBe(ASLEEP);
    });
  });
  test('no tunnelling at 40 m/s through terrain or a thin wall', () => {
    const world = worldOf(hills), random = new Random(9); wall(world, 40, 5, 0, 0.3, 40, 80);
    const bodies = new DebrisBodies(world), p = v(); let deepest = Infinity, through = 0;
    for (let i = 0; i < 400; i++) {
      const s = random.range(0.05, 0.5), toWall = i % 2 === 0;
      const id = bodies.spawn(CHUNK + (i % 6), toWall ? v(20 + random.next() * 10, 9 + random.next() * 6, random.signed() * 25) : v(random.signed() * 25, 12 + random.next() * 6, random.signed() * 25), upright, s, s, s);
      const d = toWall ? v(1, random.signed() * 0.2, random.signed() * 0.2) : v(random.signed(), -1.3, random.signed());
      bodies.setVelocity(id, d.normalize().multiplyScalar(40), v(random.signed() * 20, random.signed() * 20, random.signed() * 20));
    }
    run(bodies, 5, () => {
      for (let i = 0; i < 400; i++) if (bodies.state[i] !== FREE) {
        bodies.getPosition(i, p); deepest = Math.min(deepest, p.y - hills(p.x, p.z));
        if (i % 2 === 0 && p.x > 40.15 && p.y < 24 && Math.abs(p.z) < 39) through++;
      }
    });
    console.log(`deepest centre against terrain ${(deepest * 1000).toFixed(1)} mm, steps beyond the wall ${through}, lost ${bodies.stats.lost}`);
    expect(deepest).toBeGreaterThan(-0.05); expect(through).toBe(0); expect(bodies.stats.lost).toBe(0);
  });
  test('everything sleeps within 12 s of a burst', () => {
    const bodies = new DebrisBodies(worldOf(hills)), random = new Random(3);
    for (let i = 0; i < 300; i++) {
      const s = i % 12 === 0 ? random.range(1, 2.6) : random.range(0.06, 0.5);
      const id = bodies.spawn(i % 24 === 0 ? DRUM : CHUNK + (i % 6), v(random.signed() * 20, 6 + random.next() * 12, random.signed() * 20), upright, s, s * 0.85, s);
      bodies.setVelocity(id, v(random.signed() * 9, random.next() * 8, random.signed() * 9), v(random.signed() * 9, 2, random.signed() * 9));
    }
    let done = 0; run(bodies, 12, (t) => { if (!done && count(bodies) === 0) done = t; });
    console.log(`300 bodies asleep after ${done.toFixed(2)} s`); expect(done).toBeGreaterThan(0);
  });
  test('five minutes of random hits: finite, above ground, nothing lost', () => {
    const world = gridWorld(hills); wall(world, 0, 2, 10, 20, 8, 1);
    const bodies = new DebrisBodies(world), random = new Random(77), p = v(), velocity = v();
    for (let i = 0; i < 220; i++) {
      const s = i < 24 ? random.range(1, 3) : random.range(0.05, 0.5);
      const id = bodies.spawn([CHUNK, CHUNK + 2, SLAB, BLOCK, DRUM][i % 5]!, v(random.signed() * 30, 8 + random.next() * 10, random.signed() * 30), upright, s, s * 0.6, s * 0.8);
      if (i >= 24) bodies.setExpendable(id, Infinity);
    }
    let deepest = Infinity;
    for (let k = 0; k < 300 * 120; k++) {
      if (k % 40 === 0) bodies.blast(p.set(random.signed() * 30, random.next() * 2, random.signed() * 30), 7, 14);
      if (k % 7 === 0) {
        const id = random.integer(220); bodies.getPosition(id, p);
        bodies.applyImpulse(id, p.add(velocity.set(random.signed(), random.signed(), random.signed()).multiplyScalar(0.3 * bodies.radius(id))), velocity.set(random.signed(), random.next(), random.signed()).multiplyScalar(bodies.mass(id) * 12));
      }
      bodies.step(STEP);
      if (k % 60 === 0) for (let i = 0; i < 220; i++) {
        if (bodies.state[i] === FREE) continue;
        bodies.getPosition(i, p); expect(Number.isFinite(p.x + p.y + p.z + bodies.getVelocity(i, velocity).lengthSq())).toBe(true);
        deepest = Math.min(deepest, p.y - world.terrainHeight(p.x, p.z));
      }
    }
    console.log(`5 min: deepest centre ${(deepest * 1000).toFixed(1)} mm, lost ${bodies.stats.lost}`);
    expect(bodies.stats.lost).toBe(0); expect(deepest).toBeGreaterThan(-0.1);
  }, 60000);
});

test('pieces ride a moving frame, wake with it, and big ones do not hit their own collider', () => {
  const world = worldOf(() => -50), frame = new Frame('raft'), at = new Matrix4().makeTranslation(0, 0, 0); frame.reset(at);
  world.add(new Collider(new BoxGeometry(12, 1, 12), { frame }));
  const bodies = new DebrisBodies(world), small = bodies.spawn(BLOCK, v(1, 0.8, 0), upright, 0.4, 0.3, 0.3), big = bodies.spawn(BLOCK, v(-2, 1.6, 0), upright, 2, 1.6, 1.4);
  const go = (seconds: number, speed: () => number) => { let x = frame.matrix.elements[12]!; run(bodies, 0); for (let k = 0; k < seconds * 120; k++) { x += speed() * STEP; frame.advance(at.makeTranslation(x, 0, 0), STEP); world.refreshMovers(); bodies.step(STEP); } };
  go(3, () => 0); expect(bodies.isAsleep(small) && bodies.isAsleep(big)).toBe(true);
  let speed = 0; go(3, () => (speed = Math.min(3, speed + 2 * STEP)));
  const x = frame.matrix.elements[12]!;
  expect(bodies.getPosition(small, v()).x - x).toBeCloseTo(1, 0); expect(bodies.getPosition(big, v()).x - x).toBeCloseTo(-2, 0);
  expect(bodies.getVelocity(small, v()).x).toBeCloseTo(3, 1); expect(bodies.getPosition(big, v()).y).toBeCloseTo(1.3, 1);
});

test('render matrices interpolate and carry the previous frame', () => {
  const bodies = new DebrisBodies(worldOf(() => -100)), id = bodies.spawn(CHUNK, v(0, 0, 0), upright, 0.3, 0.3, 0.3);
  bodies.setVelocity(id, v(12, 0, 0), v()); run(bodies, 0.5);
  let last = NaN;
  for (let k = 0; k < 20; k++) {
    for (const alpha of [0, 0.5]) {
      const batch = bodies.writeMatrices(alpha)[CHUNK]!; expect(batch.count).toBe(1);
      const x = batch.matrices[12]!;
      if (k > 0 || alpha > 0) { expect(x - last).toBeCloseTo(12 * STEP * 0.5, 4); expect(batch.previousMatrices[12]).toBeCloseTo(last, 5); }
      last = x;
    }
    bodies.step(STEP);
  }
});

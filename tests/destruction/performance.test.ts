import { expect, test } from 'bun:test';
import { CapsuleGeometry, CylinderGeometry, Matrix4, Vector3 } from 'three';
import { Collider, Frame } from '../../src/physics/world';
import { DebrisBodies } from '../../src/world/destruction/bodies';
import { Random } from '../../src/world/destruction/random';
import { CHUNK, DRUM } from '../../src/world/destruction/shapes';
import { STEP, gridWorld, hills, upright } from './scene';

/** Terrain grid, 60 columns and 50 slowly moving creature-sized colliders. */
function busyWorld() {
  const world = gridWorld(hills), frames: Frame[] = [], column = new CylinderGeometry(1.5, 1.5, 20, 24, 12);
  for (let i = 0; i < 60; i++) { const g = column.clone(); g.translate((i % 10) * 12 - 54, 8, Math.floor(i / 10) * 14 - 35); world.add(new Collider(g)); }
  for (let i = 0; i < 50; i++) { const frame = new Frame(`part${i}`); frame.reset(new Matrix4()); frames.push(frame); world.add(new Collider(new CapsuleGeometry(2.5, 8, 8, 20), { frame })); }
  const move = (t: number) => { const m = new Matrix4(); frames.forEach((f, i) => f.advance(m.makeTranslation(Math.cos(i) * (6 + i * 0.4) + Math.sin(t), 3 + (i % 12) * 5, Math.sin(i) * (6 + i * 0.4)), STEP)); world.refreshMovers(); };
  return { world, move };
}

test('timings', () => {
  for (const [name, total, large] of [['200 small', 200, 0], ['200 with 24 large', 200, 24], ['600 with 40 large', 600, 40], ['60 large in one pile', 60, 60]] as const) {
    const { world, move } = busyWorld(), bodies = new DebrisBodies(world), random = new Random(4), p = new Vector3(), w = new Vector3();
    const spread = large === total ? 5 : 22;
    for (let i = 0; i < total; i++) {
      const s = i < large ? random.range(1.2, 2.6) : random.range(0.06, 0.5);
      const id = bodies.spawn(i < large && i % 3 === 0 ? DRUM : CHUNK + (i % 6), p.set(random.signed() * spread, 5 + random.next() * 12, random.signed() * spread), upright, s, s * 0.8, s);
      bodies.setVelocity(id, p.set(random.signed() * 10, random.signed() * 8, random.signed() * 10), w.set(random.signed() * 8, random.signed() * 8, random.signed() * 8));
    }
    const samples: number[] = []; let awake = 0, contacts = 0, pairs = 0, worst = 0;
    for (let k = 0; k < 1200; k++) {
      move(k * STEP);
      if (k % 60 === 0) bodies.blast(p.set(random.signed() * 12, 0, random.signed() * 12), 40, 12, 0.7, 4000);
      const start = performance.now(); bodies.step(STEP); const took = performance.now() - start;
      if (k < 240) continue; // warm-up of the compiler
      samples.push(took); awake += bodies.stats.awake; contacts += bodies.stats.contacts; pairs += bodies.stats.pairs; worst = Math.max(worst, bodies.stats.awake);
    }
    samples.sort((a, b) => a - b);
    const mean = samples.reduce((a, b) => a + b, 0) / samples.length, at = (q: number) => samples[Math.floor(samples.length * q)]!, start = performance.now();
    for (let k = 0; k < 100; k++) { bodies.step(STEP); bodies.writeMatrices(0.5); }
    console.log(`${name}: mean ${mean.toFixed(3)} ms, median ${at(0.5).toFixed(3)}, p95 ${at(0.95).toFixed(3)}, p99 ${at(0.99).toFixed(3)} | awake mean ${(awake / samples.length).toFixed(0)} max ${worst}, contacts ${(contacts / samples.length).toFixed(0)}, pairs ${(pairs / samples.length).toFixed(1)} | step + matrices ${((performance.now() - start) / 100).toFixed(3)} ms`);
    // Generous, so a slow shared machine does not fail the build; the printed numbers are the point.
    expect(at(0.5)).toBeLessThan(4);
  }
}, 60000);

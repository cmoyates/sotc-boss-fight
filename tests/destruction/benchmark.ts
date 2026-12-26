/**
 * Timings. Run by performance.test.ts under Bun, and directly under V8, which is what Chrome uses:
 *   bun build tests/destruction/benchmark.ts --target=node --outfile=.tmp/benchmark.mjs && node .tmp/benchmark.mjs run
 */
import { CapsuleGeometry, CylinderGeometry, Matrix4, Vector3 } from 'three';
import { Collider, Frame } from '../../src/physics/world';
import { DebrisBodies, FREE } from '../../src/world/destruction/bodies';
import { Random } from '../../src/world/destruction/random';
import { CHUNK, DRUM } from '../../src/world/destruction/shapes';
import { Destruction } from '../../src/world/destruction';
import { STEP, gridWorld, hills, upright } from './scene';

/** Throws everything back towards the middle, so bodies stay awake and keep meeting. */
function rethrow(bodies: DebrisBodies, random: Random): void {
  for (let i = 0; i < bodies.capacity; i++) {
    if (bodies.state[i] === FREE) continue;
    bodies.getPosition(i, from); const reach = Math.hypot(from.x, from.z) + 1, speed = Math.min(9, reach * 0.7);
    bodies.setVelocity(i, linear.set((-from.x / reach) * speed + random.signed() * 2, random.range(1, 2.5), (-from.z / reach) * speed + random.signed() * 2), angular.set(random.signed() * 5, random.signed() * 5, random.signed() * 5));
  }
}
const from = new Vector3(), linear = new Vector3(), angular = new Vector3();

/** Terrain grid, 60 columns and 50 slowly moving creature-sized colliders. */
function busyWorld() {
  const world = gridWorld(hills), frames: Frame[] = [], column = new CylinderGeometry(1.5, 1.5, 20, 24, 12);
  for (let i = 0; i < 60; i++) { const g = column.clone(); g.translate((i % 10) * 12 - 54, 8, Math.floor(i / 10) * 14 - 35); world.add(new Collider(g)); }
  for (let i = 0; i < 50; i++) { const frame = new Frame(`part${i}`); frame.reset(new Matrix4()); frames.push(frame); world.add(new Collider(new CapsuleGeometry(2.5, 8, 8, 20), { frame })); }
  const move = (t: number) => { const m = new Matrix4(); frames.forEach((f, i) => f.advance(m.makeTranslation(Math.cos(i) * (6 + i * 0.4) + Math.sin(t), 3 + (i % 12) * 5, Math.sin(i) * (6 + i * 0.4)), STEP)); world.refreshMovers(); };
  return { world, move };
}

/** Returns the largest median. */
export function timings(): number {
  let slowest = 0;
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
      if (k % 150 === 0) rethrow(bodies, random);
      const start = performance.now(); bodies.step(STEP); const took = performance.now() - start;
      if (k < 240) continue; // warm-up of the compiler
      samples.push(took); awake += bodies.stats.awake; contacts += bodies.stats.contacts; pairs += bodies.stats.pairs; worst = Math.max(worst, bodies.stats.awake);
    }
    samples.sort((a, b) => a - b);
    const mean = samples.reduce((a, b) => a + b, 0) / samples.length, at = (q: number) => samples[Math.floor(samples.length * q)]!, start = performance.now();
    for (let k = 0; k < 100; k++) { bodies.step(STEP); bodies.writeMatrices(0.5); }
    console.log(`${name}: mean ${mean.toFixed(3)} ms, median ${at(0.5).toFixed(3)}, p95 ${at(0.95).toFixed(3)}, p99 ${at(0.99).toFixed(3)} | awake mean ${(awake / samples.length).toFixed(0)} max ${worst}, contacts ${(contacts / samples.length).toFixed(0)}, pairs ${(pairs / samples.length).toFixed(1)} | step + matrices ${((performance.now() - start) / 100).toFixed(3)} ms`);
    slowest = Math.max(slowest, at(0.5));
  }
  return slowest;
}

/** Tower, pillar and footsteps at once. Returns the median. */
export function collapse(): number {
  let median = 0;
  for (let round = 0; round < 2; round++) { // the first round warms up the compiler
    const { world, move } = busyWorld(), destruction = new Destruction(world), at = new Vector3(30, 45, 0.5), steps: number[] = [];
    destruction.addTower('t', { base: new Vector3(26, 40, 0) }).hit(at, new Vector3(-8e5, 0, 0));
    const pillar = destruction.addPillar('p', { base: new Vector3(-30, 2, 0), toward: { x: 1, z: 0 }, lean: 0.05 }), top = new Vector3(-30, 25, 0);
    pillar.hit(top, new Vector3(pillar.impulseToTopple(top) * 1.5, 0, 0));
    let atWorst = '';
    for (let k = 0; k < 1500; k++) {
      move(k * STEP);
      if (k % 240 === 0) destruction.footstep(new Vector3(0, hills(0, 10), 10), 0.4, 1);
      const start = performance.now(); destruction.step(STEP); const took = performance.now() - start;
      if (took > Math.max(0, ...steps)) atWorst = `awake ${destruction.bodies.stats.awake}, contacts ${destruction.bodies.stats.contacts}, pairs ${destruction.bodies.stats.pairs}`;
      steps.push(took);
    }
    steps.sort((a, b) => a - b);
    if (round) console.log(`collapse: median ${steps[750]!.toFixed(3)} ms, p95 ${steps[1425]!.toFixed(3)}, p99 ${steps[1485]!.toFixed(3)}, max ${steps[1499]!.toFixed(3)} (${atWorst})`);
    median = steps[750]!;
  }
  return median;
}

if (process.argv[2] === 'run') { timings(); collapse(); }

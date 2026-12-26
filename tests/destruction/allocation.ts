/**
 * Allocation check with V8's sampling profiler (Bun's heap counters do not see short-lived garbage):
 *   bun build tests/destruction/allocation.ts --target=node --outfile=.tmp/allocation.mjs && node .tmp/allocation.mjs
 */
import { Session, type HeapProfiler } from 'node:inspector';
import { Vector3 } from 'three';
import { DebrisBodies } from '../../src/world/destruction/bodies';
import { Random } from '../../src/world/destruction/random';
import { CHUNK } from '../../src/world/destruction/shapes';
import { STEP, hills, upright, wall, worldOf } from './scene';

const STEPS = 1500;
let sink: unknown;

function churn(name: string, realColliders: boolean, control: boolean): void {
  const world = worldOf(hills);
  if (realColliders) wall(world, 0, 0, 0, 6, 8, 6);
  else { const none = { count: 0, hits: [] }; world.sphereContacts = () => none; world.raycast = () => false; }
  const bodies = new DebrisBodies(world), random = new Random(2), p = new Vector3(), w = new Vector3();
  for (let i = 0; i < 200; i++) { const s = i < 30 ? 1.6 : 0.3; bodies.spawn(CHUNK + (i % 6), p.set(random.signed() * 12, 4 + random.next() * 9, random.signed() * 12), upright, s, s, s); }
  let awake = 0;
  const run = (steps: number) => {
    for (let k = 0; k < steps; k++) {
      if (k % 150 === 0) for (let i = 0; i < 200; i++) { bodies.getPosition(i, p); bodies.setVelocity(i, p.set(-p.x * 0.5, 3, -p.z * 0.5), w.set(1, 2, 3)); }
      bodies.step(STEP); if (k % 2) bodies.writeMatrices(0.5);
      awake += bodies.stats.awake;
      if (control) for (let n = 0; n < 100; n++) sink = { n, sink: null };
    }
  };
  run(4000); awake = 0;
  const session = new Session(); session.connect();
  session.post('HeapProfiler.startSampling', { samplingInterval: 4096, includeObjectsCollectedByMinorGC: true, includeObjectsCollectedByMajorGC: true } as HeapProfiler.StartSamplingParameterType);
  run(STEPS);
  session.post('HeapProfiler.stopSampling', (_error, result) => {
    const bytes = new Map<string, number>(); let total = 0;
    const visit = (node: HeapProfiler.SamplingHeapProfileNode): void => {
      bytes.set(node.callFrame.functionName, (bytes.get(node.callFrame.functionName) ?? 0) + node.selfSize); total += node.selfSize; node.children.forEach(visit);
    };
    visit(result.profile.head);
    const top = [...bytes].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([key, value]) => `${key} ${(value / STEPS).toFixed(0)}`);
    console.log(`${name}: ${(total / STEPS).toFixed(0)} bytes per step, ${(awake / STEPS).toFixed(0)} awake (${top.join(', ')})`);
  });
}
churn('debris only', false, false);
churn('control, 100 small objects per step added', false, true);
churn('with World colliders', true, false);
void sink;

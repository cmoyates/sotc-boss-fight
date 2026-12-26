/**
 * Bytes allocated per fixed step, measured in V8 (the engine that matters; Bun's heap counters are too coarse):
 *   bun build tests/wildlife/plots/allocation.ts --target node --outfile .tmp/allocation.mjs
 *   node --expose-gc --max-semi-space-size=64 .tmp/allocation.mjs
 */
import { Vector3 } from 'three';
import { createCreatureStrands } from '../../../src/world/strands/placement';
import { Strands } from '../../../src/world/strands/strands';
import { Birds } from '../../../src/world/wildlife/birds';
import { createCreatureCapsules } from '../../../src/world/wildlife/capsules';
import { Critters } from '../../../src/world/wildlife/critters';
import { Random } from '../../../src/world/wildlife/random';
import { createCreatureRoosts } from '../../../src/world/wildlife/roosts';
import { createValley, DT, Puppet, resetWind } from '../puppet';

const collect = (globalThis as unknown as { gc(): void }).gc;
resetWind();
const world = createValley(), puppet = new Puppet(), focus = new Vector3(0, 20, -100), player = new Vector3(-60, 8, 100);
const birds = new Birds(world, createCreatureCapsules(puppet.frame), createCreatureRoosts(puppet.frame, new Random(3)));
const strands = new Strands(createCreatureStrands(puppet.frame, 420, new Random(5)), { terrain: world }), critters = new Critters(world);
let sink = new Vector3();
function measure(name: string, step: () => void): void {
  for (let i = 0; i < 6000; i++) step();
  collect();
  const before = process.memoryUsage().heapUsed;
  for (let i = 0; i < 1000; i++) step();
  console.log(`${name}: ${((process.memoryUsage().heapUsed - before) / 1000).toFixed(0)} bytes per step`);
}
measure('nothing', () => {});
measure('control, one short-lived Vector3', () => { sink = new Vector3(sink.y, sink.x, 1); });
birds.scatter(new Vector3().setFromMatrixPosition(puppet.frame('bell').matrix), 1);
measure('birds', () => birds.update(DT, player));
measure('strands', () => strands.update(DT, focus));
measure('critters', () => { player.x += 0.02 * (player.x > 60 ? -6000 : 1); critters.update(DT, player); });

/** bun recordStrands.ts out.json: one ribbon, rope and moss beard in wind, then a jolt, then the silence. */
import { Matrix4, Vector3 } from 'three';
import { windState } from '../../../src/core/wind';
import { Frame } from '../../../src/physics/world';
import { MAX_NODES, Strands, type StrandSpec } from '../../../src/world/strands/strands';
import { createCreatureStrands } from '../../../src/world/strands/placement';
import { Random } from '../../../src/world/wildlife/random';
import { BONES } from '../../../src/creature/anatomy';
import { DT, Puppet, resetWind } from '../puppet';

resetWind();
const frame = new Frame('beam'), matrix = new Matrix4().makeTranslation(0, 40, 0); frame.reset(matrix);
const make = (kind: StrandSpec['kind'], length: number, width: number): StrandSpec => ({ kind, frame, point: new Vector3(), normal: new Vector3(0, -1, 0), length, width });
const strands = new Strands([make('ribbon', 6, 0.2), make('rope', 9, 0.08), make('moss', 1.6, 0.3)]);
const focus = new Vector3(0, 40, 0), frames: number[][][] = [];
let x = 0, speed = 0;
for (let i = 0; i < 120 * 40; i++) {
  const time = i * DT;
  windState.time = time; windState.strength = time < 24 ? 1 : Math.max(0, 1 - (time - 24) / 4);
  const push = time > 12 && time < 12.4 ? 12 : time > 14 && time < 14.4 ? -12 : 0; // the body starts and stops
  speed += push * DT; x += speed * DT;
  frame.advance(matrix.makeTranslation(x, 40, 0), DT); strands.update(DT, focus);
  if (i % 6 === 0) frames.push(Array.from({ length: 3 }, (_, s) => Array.from({ length: MAX_NODES * 3 }, (_, k) => Math.round(1000 * strands.positions[(s * MAX_NODES + Math.floor(k / 3)) * 4 + (k % 3)]) / 1000)));
}
resetWind();
const puppet = new Puppet(), all = new Strands(createCreatureStrands(puppet.frame, 420, new Random(5)));
for (let i = 0; i < 120 * 8; i++) { puppet.step(DT); all.update(DT, focus.setFromMatrixPosition(puppet.frame('footL').matrix)); }
const bones = BONES.filter((b) => b.radius > 0 && b.name !== 'tongue').map((b) => {
  const m = puppet.frame(b.name).matrix, head = new Vector3().setFromMatrixPosition(m), tail = new Vector3(b.tail[0] - b.head[0], b.tail[1] - b.head[1], b.tail[2] - b.head[2]).applyMatrix4(m);
  return [head.toArray(), tail.toArray(), b.radius];
});
await Bun.write(process.argv[2], JSON.stringify({ frames, all: [...all.positions], type: [...all.type], nodes: MAX_NODES, bones }));

import { describe, expect, test } from 'bun:test';
import { Matrix4, Vector3 } from 'three';
import { WIND_DIRECTION, windState } from '../../src/core/wind';
import { Frame } from '../../src/physics/world';
import { createCreatureStrands } from '../../src/world/strands/placement';
import { MAX_NODES, Strands, type StrandSpec } from '../../src/world/strands/strands';
import { Random } from '../../src/world/wildlife/random';
import { DT, percentile, Puppet, resetWind } from './puppet';

const down = new Vector3(0, -1, 0);
const rope = (frame: Frame | null, length = 8, y = 40, x = 0): StrandSpec =>
  ({ kind: 'rope', frame, point: new Vector3(x, frame ? 0 : y, 0), normal: down, length, width: 0.08 });
const samples = (frame: Frame): StrandSpec[] => [
  rope(frame, 12), rope(frame, 3, 0, 1), { ...rope(frame, 7), kind: 'ribbon', width: 0.2 },
  { ...rope(frame, 1.5), kind: 'ribbon', width: 0.1 }, { ...rope(frame, 0.6), kind: 'moss', width: 0.3 }, { ...rope(frame, 2), kind: 'moss', width: 0.3 },
];
const worstError = (s: Strands) => { let w = 0; for (let i = 0; i < s.count; i++) w = Math.max(w, s.lengthError(i)); return w; };
/** Total drawn length against the nominal one, from the published output. */
const drawnError = (s: Strands) => {
  let worst = 0;
  for (let i = 0; i < s.count; i++) {
    let sum = 0;
    for (let k = 0; k < s.nodeCount[i] - 1; k++) { const o = (i * MAX_NODES + k) * 4, p = s.positions; sum += Math.hypot(p[o + 4] - p[o], p[o + 5] - p[o + 1], p[o + 6] - p[o + 2]); }
    worst = Math.max(worst, Math.abs(sum / s.length[i] - 1));
  }
  return worst;
};

describe('strands', () => {
  test('length error stays under 3 % at 25 m/s2 frame acceleration, at every update rate', () => {
    for (const [name, distance] of [['120 Hz', 0], ['60 Hz', 45], ['30 Hz', 100], ['15 Hz', 300]] as const) {
      resetWind();
      const frame = new Frame('shaken'), matrix = new Matrix4().makeTranslation(0, 60, 0);
      frame.reset(matrix);
      const strands = new Strands(samples(frame)), focus = new Vector3(0, 60, distance);
      let worst = 0, drawn = 0;
      for (let i = 0; i < 120 * 12; i++) {
        const t = i * DT, w = 5; // x = A sin(wt), A w^2 = 25, turned slowly so every direction is tried
        const amplitude = (25 / (w * w)) * Math.min(1, t), a = t * 0.4;
        windState.time = t;
        frame.advance(matrix.makeTranslation(Math.cos(a) * amplitude * Math.sin(w * t), 60 + Math.sin(a) * amplitude * Math.sin(w * t), 0), DT);
        strands.update(DT, focus);
        worst = Math.max(worst, worstError(strands)); drawn = Math.max(drawn, drawnError(strands));
      }
      console.log(`length error ${name}: simulated ${(worst * 100).toFixed(2)} %, drawn ${(drawn * 100).toFixed(2)} %`);
      expect(worst).toBeLessThan(0.03);
      expect(drawn).toBeLessThan(0.03);
    }
  });

  test('without wind everything comes to rest and sleeps; wind wakes it', () => {
    resetWind();
    const frame = new Frame('still'); frame.reset(new Matrix4().makeTranslation(0, 60, 0));
    const strands = new Strands(samples(frame)), focus = new Vector3(0, 60, 0);
    for (let i = 0; i < 120 * 10; i++) { windState.time = i * DT; strands.update(DT, focus); }
    expect(strands.asleep.every((a) => a === 0)).toBe(true);
    windState.strength = 0;
    let seconds = 0;
    while (seconds < 60 && !strands.asleep.every((a) => a === 1)) { strands.update(DT, focus); seconds += DT; }
    console.log(`all asleep ${seconds.toFixed(1)} s after the wind stopped`);
    expect(seconds).toBeLessThan(45);
    strands.update(DT, focus); strands.update(DT, focus);
    expect(strands.solved).toBe(0);
    expect(strands.positions).toEqual(strands.previousPositions);
    // Hanging straight down.
    for (let s = 0; s < strands.count; s++) {
      const tip = (s * MAX_NODES + MAX_NODES - 1) * 4, root = s * MAX_NODES * 4;
      expect(Math.hypot(strands.positions[tip] - strands.positions[root], strands.positions[tip + 2] - strands.positions[root + 2])).toBeLessThan(0.05 * strands.length[s]);
    }
    windState.strength = 1; strands.update(DT, focus);
    expect(strands.solved).toBe(strands.count);
  });

  test('a wind that is drawn back in wakes sleeping cloth and pulls it the other way', () => {
    const frame = new Frame('still'); frame.reset(new Matrix4().makeTranslation(0, 60, 0)); const strands = new Strands([{ ...rope(frame, 3), kind: 'ribbon', width: 0.2 }]), focus = new Vector3(0, 60, 0);
    const lean = () => { const tip = (strands.nodeCount[0]! - 1) * 4, p = strands.positions; return (p[tip]! - p[0]!) * WIND_DIRECTION.x + (p[tip + 2]! - p[2]!) * WIND_DIRECTION.z; };
    const settle = (strength: number, seconds: number) => { windState.strength = strength; for (let t = 0; t < seconds; t += DT) strands.update(DT, focus); };
    settle(1, 4); expect(lean()).toBeGreaterThan(0.1);
    settle(0, 40); expect(strands.asleep[0]).toBe(1);
    settle(-1.2, 6); expect(strands.asleep[0]).toBe(0); expect(lean()).toBeLessThan(-0.1);
    windState.strength = 1;
  });

  test('stays attached and outside its own body part on the walking creature', () => {
    resetWind();
    const puppet = new Puppet(), specs = createCreatureStrands(puppet.frame, 420, new Random(5)), strands = new Strands(specs), focus = new Vector3(), root = new Vector3();
    expect(specs.length).toBe(420);
    let gap = 0, inside = 0, jump = 0, worst = 0; const local = new Vector3(), axis = new Vector3();
    for (let i = 0; i < 120 * 12; i++) {
      puppet.step(DT);
      focus.setFromMatrixPosition(puppet.frame('handL').matrix);
      strands.update(DT, focus);
      if (i % 6 === 0) for (let s = 0; s < strands.count; s++) {
        root.copy(specs[s].point).applyMatrix4(specs[s].frame!.matrix);
        const o = s * MAX_NODES * 4, p = strands.positions, q = strands.previousPositions;
        gap = Math.max(gap, Math.hypot(p[o] - root.x, p[o + 1] - root.y, p[o + 2] - root.z));
        worst = Math.max(worst, strands.lengthError(s));
        const capsule = specs[s].capsule!; axis.copy(capsule.b).sub(capsule.a);
        for (let k = 1; k < MAX_NODES; k++) {
          const e = o + k * 4;
          jump = Math.max(jump, Math.hypot(p[e] - q[e], p[e + 1] - q[e + 1], p[e + 2] - q[e + 2]));
          local.set(p[e], p[e + 1], p[e + 2]).applyMatrix4((specs[s].frame as Frame).inverse).sub(capsule.a);
          const t = Math.min(1, Math.max(0, local.dot(axis) / axis.lengthSq()));
          inside = Math.max(inside, capsule.radius - local.addScaledVector(axis, -t).length());
        }
      }
    }
    console.log(`root gap ${(gap * 1000).toFixed(3)} mm, deepest node ${(inside * 100).toFixed(1)} cm, fastest node ${(jump * 120).toFixed(1)} m/s, length error ${(worst * 100).toFixed(2)} %`);
    expect(strands.positions.every(Number.isFinite)).toBe(true);
    expect(gap).toBeLessThan(0.001);
    expect(inside).toBeLessThan(0.12);
    expect(jump * 120).toBeLessThan(30);
    expect(worst).toBeLessThan(0.03);
  });

  test('a rope can be found, held and swung on with a player-sized weight', () => {
    resetWind();
    const strands = new Strands([rope(null, 9, 40), { ...rope(null, 5, 40, 3), kind: 'ribbon', width: 0.2 }]), focus = new Vector3(0, 35, 0);
    for (let i = 0; i < 240; i++) strands.update(DT, focus);
    expect(strands.closestOnStrand(new Vector3(3, 37, 0), 0.5)).toBeNull(); // ribbons do not carry anyone
    const hit = strands.closestOnStrand(new Vector3(0.3, 33, 0.2), 1)!;
    expect(hit.strand).toBe(0); expect(hit.t).toBeCloseTo(7 / 9, 1);
    const held = hit.t, force = new Vector3(); let worst = 0, reach = 0;
    for (let i = 0; i < 120 * 6; i++) {
      const time = i * DT;
      force.set(500 * Math.sin(time * 1.18), -1370, 0);
      strands.pull(0, held, force); strands.update(DT, focus);
      const now = strands.pointOnStrand(0, held);
      worst = Math.max(worst, strands.lengthError(0)); reach = Math.max(reach, Math.abs(now.point.x));
      expect(now.velocity.length()).toBeLessThan(20);
    }
    console.log(`1.4 kN on a rope: length error ${(worst * 100).toFixed(2)} %, swing ${reach.toFixed(2)} m`);
    expect(worst).toBeLessThan(0.03);
    expect(reach).toBeGreaterThan(0.8);
  });

  test('is deterministic', () => {
    const run = () => {
      resetWind();
      const puppet = new Puppet(), strands = new Strands(createCreatureStrands(puppet.frame, 60, new Random(5))), focus = new Vector3(0, 20, -100);
      for (let i = 0; i < 400; i++) { puppet.step(DT); strands.update(DT, focus); }
      return strands.positions;
    };
    expect(run()).toEqual(run());
  });

  test('performance: 420 strands, 60 of them near', () => {
    resetWind();
    const puppet = new Puppet(), specs = createCreatureStrands(puppet.frame, 420, new Random(5)), strands = new Strands(specs);
    const focus = new Vector3(), distance = new Vector3(), times: number[] = [];
    // Stand on the ground at a distance where about 60 are in the 120 Hz ring.
    const place = (offset: number) => { focus.setFromMatrixPosition(puppet.frame('footL').matrix); focus.x += offset; };
    let offset = 40, near = 0;
    for (; offset > 0; offset -= 0.5) { place(offset); near = specs.filter((s) => distance.copy(s.point).applyMatrix4(s.frame!.matrix).distanceTo(focus) < 25).length; if (near >= 60) break; }
    for (let i = 0; i < 120 * 15; i++) {
      puppet.step(DT); place(offset);
      const start = performance.now(); strands.update(DT, focus); times.push(performance.now() - start);
    }
    const warm = times.slice(300), levels = [0, 1, 2, 3].map((l) => strands.level.filter((x) => x === l).length);
    const mean = warm.reduce((a, b) => a + b, 0) / warm.length;
    console.log(`420 strands (${levels.join('/')} at 120/60/30/15 Hz): mean ${mean.toFixed(3)} ms, p95 ${percentile(warm, 0.95).toFixed(3)} ms, p99 ${percentile(warm, 0.99).toFixed(3)} ms per step`);
    expect(near).toBeGreaterThanOrEqual(60);
    expect(mean).toBeLessThan(1.2);
  });
});

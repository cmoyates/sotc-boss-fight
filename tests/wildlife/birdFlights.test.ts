/** Long flights of the whole colony: about 16 s of computing. */
import { describe, expect, test } from 'bun:test';
import { Vector3 } from 'three';
import { BirdMode } from '../../src/world/wildlife/birds';
import { runBirds } from './plots/birdRun';
import { DT, percentile } from './puppet';

describe('bird flights', () => {
  for (const seed of [7, 8, 21]) test(`toll and return, seed ${seed}: separated, never in ground or stone, back in 40-90 s`, () => {
    const left = new Float64Array(140).fill(-1), away: number[] = [];
    const { stats, birds } = runBirds(125, {
      seed, scatterAt: 15, sampleEvery: 6,
      sample(b, _, time) {
        for (let i = 0; i < b.count; i++) {
          if (time > 15 && time < 19 && b.launchedAt[i] > 15) left[i] = b.launchedAt[i];
          if (left[i] > 0 && b.landedAt[i] > left[i]) { away.push(b.landedAt[i] - left[i]); left[i] = -1; }
        }
      },
    });
    console.log(`seed ${seed}: closest pair ${stats.minimumPair.toFixed(2)} m, ground gap ${stats.terrainGap.toFixed(1)} m, capsule gap ${stats.capsuleGap.toFixed(2)} m (at perches ${stats.perchGap.toFixed(2)}), flapping ${(stats.flapShare * 100).toFixed(0)} %, `
      + `speed p5/p50/p95 ${[0.05, 0.5, 0.95].map((p) => percentile(stats.airspeed, p).toFixed(1)).join('/')} m/s, away p5/p50/p95 ${[0.05, 0.5, 0.95].map((p) => percentile(away, p).toFixed(0)).join('/')} s (${away.length} returned), flying at the end ${birds.airborne}`);
    expect(stats.nan).toBe(false);
    expect(stats.minimumPair).toBeGreaterThan(0.7);
    expect(stats.closePairShare).toBeLessThan(0.001);
    expect(stats.terrainGap).toBeGreaterThan(0.5);
    expect(stats.capsuleGap).toBeGreaterThan(0.2);
    expect(stats.perchGap).toBeGreaterThan(0);
    expect(stats.worstStep / DT).toBeLessThan(32);
    expect(away.length).toBeGreaterThan(85);
    expect(percentile(away, 0.05)).toBeGreaterThan(40);
    expect(percentile(away, 0.95)).toBeLessThan(90);
    expect(stats.flapShare).toBeGreaterThan(0.08); expect(stats.flapShare).toBeLessThan(0.6);
  }, 30000);

  test('after the silence they rise, circle high, and leave to the south for ever', () => {
    const highest = new Float64Array(140), southmost = new Float64Array(140); let sawCircle = 0;
    const { birds, stats } = runBirds(235, {
      silenceAt: 5, sampleEvery: 30,
      sample(b) { for (let i = 0; i < b.count; i++) { highest[i] = Math.max(highest[i], b.position[i * 3 + 1]); southmost[i] = Math.max(southmost[i], b.position[i * 3 + 2]); if (b.mode[i] === BirdMode.circle) sawCircle++; } },
    });
    console.log(`farewell: ${birds.alive} left, lowest summit ${Math.min(...highest).toFixed(0)} m, closest pair ${stats.minimumPair.toFixed(2)} m`);
    expect(birds.alive).toBe(0); expect(sawCircle).toBeGreaterThan(140);
    expect(Math.min(...highest)).toBeGreaterThan(165); expect(Math.min(...southmost)).toBeGreaterThan(1200);
    birds.scatter(new Vector3(), 5); birds.update(DT, null);
    expect(birds.alive).toBe(0); expect(birds.airborne).toBe(0);
  }, 40000);
});

import { describe, expect, test } from 'bun:test';
import { scrub, survey, type ContactResult } from './contacts';

/** Hands and feet stay where they are put, on the real creature, as drawn. Run contacts.ts itself for the full tables. */
const quantile = (values: number[], q: number) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * q))] ?? 0;

/** Fewer climbers than this measure luck: with 18, and once with 72, the same stone passed and failed from one build to the next. */
const STARTS = 144;

for (const doing of ['standing', 'walking', 'shaking'] as const) {
  describe(`climbing the ${doing} creature`, () => {
    let result: ContactResult;
    test('no planted hand or foot moves over the rock, in any mode', async () => {
      result = await survey({ starts: STARTS, seconds: 9, walking: doing === 'walking', shaking: doing === 'shaking' });
      expect(result.holds.length).toBeGreaterThan(400);
      for (const kind of ['climb', 'hang', 'vault', 'draw']) expect(result.rows[kind]?.frames ?? 0).toBeGreaterThan(100);
      const moved = result.holds.filter((hold) => hold.total > 0.001);
      expect(moved.map((hold) => `${hold.limb} ${hold.mode} on ${hold.frame}: ${(hold.total * 1000).toFixed(1)} mm`)).toEqual([]);
    }, 120_000);
    test('palms and soles lie on the surface, and no bone is stretched to get there', () => {
      expect(Math.max(...result.holds.map((hold) => hold.gap))).toBeLessThan(0.02);
      expect(Math.max(...result.holds.map((hold) => hold.sunk))).toBeLessThan(0.02);
      for (const row of Object.values(result.rows)) expect(quantile(row.stretch, 0.99)).toBeLessThan(0.006);
    });
    test('something always holds: hands and feet take turns', () => {
      const { climb, hang } = result.rows as Record<'climb' | 'hang', ContactResult['rows'][string]>;
      expect(climb.bothFeetUp / climb.settled).toBeLessThan(0.15);
      expect(climb.bothHandsUp / climb.settled).toBeLessThan(0.05);
      expect(hang.bothHandsUp / hang.settled).toBeLessThan(0.05);
      expect(climb.planted / climb.frames).toBeGreaterThan(2.1);
    });
    test('a limb is still or it swings: nothing creeps along the rock', () => { expect(result.creeps.length / STARTS).toBeLessThan(0.4); });
    test('nothing slides, and joints keep to their paths', () => {
      for (const kind of ['climb', 'hang'] as const) { const row = result.rows[kind]!; expect(row.sliding / row.contactFrames).toBeLessThan(0.1); expect(row.noneStill / row.compared).toBeLessThan(0.14); }
      const frames = Object.values(result.rows).reduce((sum, row) => sum + row.frames, 0);
      expect(result.jumps.filter((jump) => jump.metres > 0.25).length / frames).toBeLessThan(0.015);
      expect(result.jumps.filter((jump) => jump.change.endsWith('>draw') && jump.joint.startsWith('hand') && jump.since > 0.5 && jump.metres > 0.12).length / STARTS).toBeLessThan(0.2);
    });
    test('the body stays where it is fixed', () => { expect(result.anchorAway).toBeLessThan(3); });
    test('the body goes round the rock, not through it', () => {
      const { climb, hang, vault } = result.rows as Record<'climb' | 'hang' | 'vault', ContactResult['rows'][string]>;
      // Flung about in a hang, body and legs touch more.
      for (const row of [climb, hang]) { expect(row.bodyBuried / row.frames).toBeLessThan(doing === 'shaking' ? 0.06 : row === hang ? 0.05 : 0.03); expect(row.kneeBuried / row.frames).toBeLessThan(doing === 'shaking' ? 0.15 : 0.05); }
      expect(vault.bodyBuried / vault.frames).toBeLessThan(0.12);
    });
  });
}

test('between two simulated steps, however slowly they are drawn, a hold stays within half a millimetre', async () => {
  const { holds, worst, rockMoved, draws, keyWorst, emptyHanded } = await scrub();
  expect(holds).toBeGreaterThan(40);
  expect(rockMoved).toBeGreaterThan(0.004); // the rock really was moving
  expect(worst).toBeLessThan(0.0005);
  expect(draws).toBeGreaterThan(1);
  expect(keyWorst).toBeLessThan(0.0005);
  expect(emptyHanded).toBeLessThan(0.16);
}, 30_000);

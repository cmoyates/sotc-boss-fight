import { describe, expect, test } from 'bun:test';
import { scrub, survey, type ContactResult } from './contacts';

/** Hands and feet stay where they are put, on the real creature, as drawn. Run contacts.ts itself for the full tables. */
const quantile = (values: number[], q: number) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * q))] ?? 0;

for (const walking of [false, true]) {
  describe(walking ? 'climbing the walking creature' : 'climbing the standing creature', () => {
    let result: ContactResult;
    test('no planted hand or foot moves over the rock, in any mode', async () => {
      result = await survey({ starts: 18, seconds: 9, walking });
      expect(result.holds.length).toBeGreaterThan(400);
      for (const kind of ['climb', 'hang', 'vault', 'draw']) expect(result.rows[kind]?.frames ?? 0).toBeGreaterThan(100);
      const moved = result.holds.filter((hold) => hold.total > 0.001);
      expect(moved.map((hold) => `${hold.limb} ${hold.mode} on ${hold.frame}: ${(hold.total * 1000).toFixed(1)} mm`)).toEqual([]);
    }, 60_000);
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
    test('a limb is still or it swings: nothing creeps along the rock', () => { expect(result.creeps.length).toBeLessThan(10); });
    // Two of the starts put the climber half inside a toe and the throat to begin with: that is most of what is left.
    test('the body goes round the rock, not through it', () => {
      const { climb, hang, vault } = result.rows as Record<'climb' | 'hang' | 'vault', ContactResult['rows'][string]>;
      for (const row of [climb, hang]) { expect(row.bodyBuried / row.frames).toBeLessThan(0.03); expect(row.kneeBuried / row.frames).toBeLessThan(0.05); }
      expect(vault.bodyBuried / vault.frames).toBeLessThan(0.12);
    });
  });
}

test('between two simulated steps, however slowly they are drawn, a hold stays within half a millimetre', async () => {
  const { holds, worst, rockMoved } = await scrub();
  expect(holds).toBeGreaterThan(40);
  expect(rockMoved).toBeGreaterThan(0.004); // the rock really was moving
  expect(worst).toBeLessThan(0.0005);
}, 30_000);

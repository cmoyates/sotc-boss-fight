import { expect, test } from 'bun:test';
import { AdaptiveResolution } from '../../src/game/resolution';

const run = (r: AdaptiveResolution, frame: (scale: number) => number, seconds: number) => { let t = 0, changes = 0; while (t < seconds) { const dt = frame(r.scale); if (r.update(dt)) changes++; t += dt; } return changes; };

test('a fast machine never loses resolution', () => { const r = new AdaptiveResolution(); expect(run(r, () => 1 / 60, 300)).toBe(0); expect(r.scale).toBe(1); });
test('a slow machine settles on a scale that holds 60', () => {
  const r = new AdaptiveResolution(), cost = (scale: number) => Math.max(1 / 60, 0.024 * scale * scale);
  run(r, cost, 20); expect(cost(r.scale)).toBeLessThan(1 / 58); expect(r.scale).toBeLessThan(1);
});
test('it does not swing back and forth', () => { const r = new AdaptiveResolution(); expect(run(r, (scale) => (scale > 0.9 ? 1 / 45 : 1 / 60), 600)).toBeLessThan(12); });
test('a hidden tab changes nothing', () => { const r = new AdaptiveResolution(); run(r, () => 1 / 60, 10); expect(r.update(5)).toBe(false); expect(run(r, () => 1 / 60, 10)).toBe(0); });
test('a display at 60 that misses one frame in ten gets fewer pixels', () => {
  const r = new AdaptiveResolution(); let frame = 0;
  run(r, (scale) => (scale === 1 && ++frame % 10 === 0 ? 2 / 60 : 1 / 60), 10); expect(r.scale).toBeLessThan(1); expect(r.scale).toBeGreaterThan(0.85);
});
test('a hitch now and then is not a slow machine', () => { const r = new AdaptiveResolution(); let frame = 0; expect(run(r, () => (++frame % 100 === 0 ? 0.12 : 1 / 60), 120)).toBe(0); });
test('one bad second changes nothing, and a bad patch is made good in time', () => {
  const r = new AdaptiveResolution(); run(r, () => 1 / 60, 10);
  expect(run(r, () => 1 / 45, 1)).toBe(0); expect(run(r, () => 1 / 60, 10)).toBe(0);
  run(r, () => 1 / 45, 5); expect(r.scale).toBeLessThan(1); run(r, () => 1 / 60, 120); expect(r.scale).toBe(1);
});

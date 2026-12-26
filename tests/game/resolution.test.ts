import { expect, test } from 'bun:test';
import { AdaptiveResolution } from '../../src/game/resolution';

const run = (r: AdaptiveResolution, frame: (scale: number) => number, seconds: number) => { let t = 0, changes = 0; while (t < seconds) { const dt = frame(r.scale); if (r.update(dt)) changes++; t += dt; } return changes; };

test('a fast machine never loses resolution', () => { const r = new AdaptiveResolution(); expect(run(r, () => 1 / 60, 300)).toBe(0); expect(r.scale).toBe(1); });
test('a slow machine settles on a scale that holds 60', () => {
  const r = new AdaptiveResolution(), cost = (scale: number) => Math.max(1 / 60, 0.024 * scale * scale);
  run(r, cost, 20); expect(cost(r.scale)).toBeLessThan(1 / 52); expect(r.scale).toBeLessThan(1);
});
test('it does not swing back and forth', () => { const r = new AdaptiveResolution(); expect(run(r, (scale) => (scale > 0.9 ? 1 / 45 : 1 / 60), 600)).toBeLessThan(12); });
test('a hidden tab changes nothing', () => { const r = new AdaptiveResolution(); run(r, () => 1 / 60, 10); expect(r.update(5)).toBe(false); expect(run(r, () => 1 / 60, 10)).toBe(0); });

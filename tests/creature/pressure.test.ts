import { expect, test } from 'bun:test';
import { attacks, pressure, ride } from './pressure';

for (const [mood, bone] of attacks) {
  test(mood + ' on ' + bone + ' warns, loads the hold and leaves a braced climber a respite', () => {
    for (const moving of [false, true]) {
      const sample = pressure(mood, bone, moving, moving ? 1 : 0);
      expect(sample.warning).toBeWithin(1.2, 2.5);
      expect(sample.duration).toBeWithin(2, 5);
      expect(sample.peak).toBeWithin(10, 27);
      expect(sample.raw).toBeLessThan(45);
      expect(sample.respite).toBeWithin(12, 25);
      const waiting = ride(sample.velocities, true);
      expect(waiting.causes).toEqual([]);
      expect(waiting.mode).toBe('climb');
      expect(waiting.stamina).toBeGreaterThan(0);
      if (mood === 'shake' && bone !== 'chest') {
        const pushing = ride(sample.velocities, false);
        expect(pushing.causes.slice(0, 2)).toEqual(['slip', 'thrown']);
      }
    }
  });
}

test('the last climb has a longer warning and a sustained, survivable backwards heave', () => {
  for (const bone of ['neck1', 'yoke', 'head']) for (const moving of [false, true]) {
    const sample = pressure('reach', bone, moving, 1, true);
    expect(sample.warning).toBeWithin(2, 2.5);
    expect(sample.duration).toBeWithin(4.5, 5);
    expect(sample.peak).toBeWithin(10, 27);
    expect(ride(sample.velocities, true).causes).toEqual([]);
  }
});

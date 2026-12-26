import { expect, test } from 'bun:test';
import { pressure } from './pressure';

test('a wrist or forearm shake can loosen bare stone after the warning, with margin for moss', () => {
  for (const bone of ['handL', 'forearmR']) for (const moving of [true, false]) {
    const sample = pressure('shake', bone, moving, moving ? 1 : 0);
    expect(sample.early).toBeLessThan(40);
    expect(sample.slip).toBeWithin(1, 3);
    expect(sample.peak).toBeWithin(50, 61);
    expect(sample.longest).toBe(0);
  }
});

test('defensive moves cannot overload an arm during the warning or sustain a throw', () => {
  for (const mood of ['reach', 'brush', 'inspect', 'stomp', 'scrape'] as const)
    for (const bone of ['upperArmL', 'forearmR', 'handL', 'shinR']) {
      const sample = pressure(mood, bone, true, 1);
      expect(sample.early).toBeLessThan(40);
      expect(sample.longest).toBeLessThan(0.22);
      expect(sample.raw).toBeLessThan(105);
    }
});

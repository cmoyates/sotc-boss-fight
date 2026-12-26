import { expect, test } from 'bun:test';
import { Shutter } from '../../src/render/passes/motion';

test('the same movement exposes the same distance at 24, 60 and 120 Hz', () => {
  const shutter = new Shutter();
  shutter.advance(1 / 60, 1, false);
  for (const fps of [24, 60, 120]) {
    const distance = 480 / fps;
    expect(shutter.advance(1 / fps, 1, false) * distance).toBeCloseTo(10);
    expect(shutter.advance(1 / fps, 0.55, false) * distance).toBeCloseTo(5.5);
    expect(shutter.advance(1 / fps, 0, false)).toBe(0);
  }
});

test('a cut, pause or invalid frame needs fresh motion before the shutter opens', () => {
  const shutter = new Shutter();
  const step = () => shutter.advance(1 / 60, 1, false);
  expect(step()).toBe(0);
  for (const seconds of [-1, 0, 1e-6, 0.1, Infinity, NaN, 1 / 60]) {
    expect(step()).toBeGreaterThan(0);
    expect(shutter.advance(seconds, 1, seconds === 1 / 60)).toBe(0);
    expect(step()).toBe(0);
  }
});

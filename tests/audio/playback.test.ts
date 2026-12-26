import { describe, expect, test } from 'bun:test';
import { DuckEnvelope } from '../../src/audio/duck';
import { markerShift } from '../../src/audio/library';
import { airCutoff, bodyOcclusion, crossfade, distanceGain, propagationDelay } from '../../src/audio/propagation';
import { Transport } from '../../src/audio/transport';
import { VariantPicker } from '../../src/audio/variation';
import { VoicePool, type VoiceRequest } from '../../src/audio/voicePool';

describe('transport', () => {
  const transport = new Transport(66, 3, 10);
  test('quantises forward, never back', () => {
    for (let time = 10; time < 30; time += 0.137) {
      for (const unit of ['beat', 'bar'] as const) {
        const at = transport.quantise(time, unit);
        expect(at).toBeGreaterThanOrEqual(time - 1e-5);
        expect(at - time).toBeLessThan((unit === 'beat' ? transport.beatSeconds : transport.barSeconds) + 1e-5);
      }
    }
    expect(transport.quantise(12.345, 'none')).toBe(12.345);
  });
  test('a moment on the grid stays where it is', () => {
    const bar = transport.timeOfBar(7);
    expect(transport.quantise(bar, 'bar')).toBeCloseTo(bar, 9);
    expect(transport.barAt(bar)).toBe(7);
  });
});

describe('propagation', () => {
  test('a step 343 m away is heard a second later, through the body at once', () => {
    expect(propagationDelay(343)).toBeCloseTo(1, 6);
    expect(propagationDelay(343, 1)).toBeLessThan(0.1);
  });
  test('level and brightness only fall with distance, and level reaches zero', () => {
    let gain = Infinity, cutoff = Infinity;
    for (let distance = 0; distance <= 700; distance += 5) {
      const nextGain = distanceGain(distance, 30, 1.1, 650), nextCutoff = airCutoff(distance);
      expect(nextGain).toBeLessThanOrEqual(gain + 1e-9);
      expect(nextCutoff).toBeLessThanOrEqual(cutoff);
      gain = nextGain;
      cutoff = nextCutoff;
    }
    expect(distanceGain(10, 30, 1.1, 650)).toBe(1);
    expect(gain).toBe(0);
  });
  test('crossfade keeps power', () => {
    for (const amount of [0, 0.3, 0.5, 0.9, 1]) {
      const [a, b] = crossfade(amount);
      expect(a * a + b * b).toBeCloseTo(1, 9);
    }
  });
  test('the body blocks what is behind it, not what is beside or on it', () => {
    const centre = { x: 0, y: 30, z: 0 };
    expect(bodyOcclusion({ x: 0, y: 30, z: 60 }, { x: 0, y: 30, z: -60 }, centre, 7)).toBe(1);
    expect(bodyOcclusion({ x: 30, y: 30, z: 60 }, { x: 30, y: 30, z: -60 }, centre, 7)).toBe(0);
    expect(bodyOcclusion({ x: 0, y: 30, z: 5 }, { x: 0, y: 30, z: -60 }, centre, 7)).toBe(0);
  });
});

describe('voice pool', () => {
  const request = (more: Partial<VoiceRequest> = {}): VoiceRequest => ({ group: 'a', priority: 2, loudness: -30, start: 0, end: 5, maxInGroup: 99, ...more });
  test('never exceeds capacity and evicts the weakest', () => {
    const evicted: number[] = [];
    const pool = new VoicePool(3, (id) => evicted.push(id));
    const quiet = pool.request(request({ loudness: -50 }), 0);
    pool.request(request(), 0);
    pool.request(request(), 0);
    expect(pool.request(request({ priority: 5 }), 0)).toBeGreaterThan(0);
    expect(evicted).toEqual([quiet]);
    expect(pool.size).toBe(3);
  });
  test('refuses what matters less than everything playing, and what cannot be heard', () => {
    const pool = new VoicePool(1, () => { throw new Error('should not evict'); });
    pool.request(request({ priority: 5 }), 0);
    expect(pool.request(request({ priority: 1 }), 0)).toBe(0);
    expect(new VoicePool(1, () => {}).request(request({ loudness: -90 }), 0)).toBe(0);
  });
  test('limits one group by replacing its oldest voice', () => {
    const evicted: number[] = [];
    const pool = new VoicePool(10, (id) => evicted.push(id));
    const first = pool.request(request({ maxInGroup: 2 }), 0);
    pool.request(request({ maxInGroup: 2, start: 1 }), 1);
    pool.request(request({ maxInGroup: 2, start: 2 }), 2);
    expect(evicted).toEqual([first]);
  });
  test('finished voices free their place', () => {
    const pool = new VoicePool(1, () => { throw new Error('should not evict'); });
    pool.request(request({ priority: 5, end: 1 }), 0);
    expect(pool.request(request({ priority: 0 }), 1.5)).toBeGreaterThan(0);
  });
});

test('variants never repeat back to back and all get used', () => {
  const picker = new VariantPicker();
  let last = -1;
  const seen = new Set<number>();
  for (let i = 0; i < 600; i++) {
    const pick = picker.next('step', 6);
    expect(pick).not.toBe(last);
    seen.add(last = pick);
  }
  expect(seen.size).toBe(6);
});

test('ducking waits for the sound to arrive, and the deepest dip wins', () => {
  const duck = new DuckEnvelope();
  duck.trigger(2, 10, 0.1, 1, 4);
  duck.trigger(2, 4, 0.1, 1, 4);
  expect(duck.value(1)).toBeCloseTo(0);
  expect(duck.value(2.5)).toBe(-10);
  expect(duck.value(5)).toBeCloseTo(-5, 5);
  expect(duck.value(8)).toBe(0);
});

test('decoder delay is measured from the click at the head of a bank', () => {
  const samples = new Float32Array(48000);
  samples[Math.round(0.123 * 48000)] = 0.9;
  expect(markerShift(samples, 48000, 0.1)).toBeCloseTo(0.023, 4);
  expect(markerShift(new Float32Array(48000), 48000, 0.1)).toBe(0);
});

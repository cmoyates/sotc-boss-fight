import { describe, expect, test } from 'bun:test';
import { Vector3 } from 'three';
import { Breathing } from '../../src/audio/breathing';
import type { AudioState, PhysicsWorld, SurfaceHit } from '../../src/contracts';
import type { Mixer } from '../../src/audio/mixer';
import { WorldSounds } from '../../src/audio/worldSounds';
import { PlayerSounds } from '../../src/audio/playerSounds';
import { CreatureSounds } from '../../src/audio/creatureSounds';
import { MockGame } from '../../src/audio/dev/mockGame';
import { createEventBus } from '../../src/core/events';
import type { PlayOptions } from '../../src/audio/mixer';
import { Ducking, DUCKS } from '../../src/audio/duck';
import { markerShift } from '../../src/audio/library';
import { Muffle, OcclusionField } from '../../src/audio/occlusion';
import { airCutoff, crossfade, distanceGain, propagationDelay } from '../../src/audio/propagation';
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
  test('behind something solid little is left above 900 Hz, and what was already darker stays as it was', () => {
    expect(airCutoff(10, 1)).toBeCloseTo(900, 6);
    expect(airCutoff(10, 0.5)).toBeGreaterThan(2000);
    expect(airCutoff(1000, 1)).toBeCloseTo(airCutoff(1000), 6);
  });
});

describe('occlusion', () => {
  /** Walls across the z axis, each perhaps part of something that moves. */
  const field = (...walls: { z: number; part?: string }[]) => {
    const result = new OcclusionField();
    let rays = 0;
    result.world = {
      raycast(origin: Vector3, direction: Vector3, reach: number, out: SurfaceHit) {
        rays++;
        const ahead = walls.map((wall) => ({ wall, distance: (wall.z - origin.z) / direction.z }))
          .filter(({ distance }) => distance > 0 && distance < reach).sort((a, b) => a.distance - b.distance)[0];
        if (!ahead) return false;
        out.distance = ahead.distance;
        out.frame = ahead.wall.part ? { id: ahead.wall.part } as SurfaceHit['frame'] : null;
        return true;
      },
    } as unknown as PhysicsWorld;
    result.beginFrame();
    return { result, rays: () => rays };
  };
  const far = { x: 0, y: 0, z: 100 };
  test('walls hide; the part that sounds, the part that is held and the last metres do not', () => {
    expect(field({ z: 50 }).result.blocked(far, { clearance: 1, lift: 0 })).toBe(true);
    expect(field({ z: 50 }).result.blocked({ ...far, z: 40 }, { clearance: 1, lift: 0 })).toBe(false);
    expect(field({ z: 97 }).result.blocked(far, { clearance: 4, lift: 0 })).toBe(false);
    expect(field({ z: 50, part: 'head' }).result.blocked(far, { part: 'head', clearance: 1, lift: 0 })).toBe(false);
    const { result } = field({ z: 20, part: 'armL' }, { z: 60, part: 'chest' });
    result.held = 'armL';
    expect(result.blocked(far, { clearance: 1, lift: 0 })).toBe(true);
    result.held = 'chest';
    expect(result.blocked(far, { part: 'armL', clearance: 1, lift: 0 })).toBe(false);
  });
  test('looks ten times a second at most and eases towards the answer', () => {
    const { result } = field();
    const wall = field({ z: 50 });
    const muffle = new Muffle();
    expect(muffle.update(result, far, { clearance: 1, lift: 0 }, 0)).toBe(0);
    result.world = wall.result.world;
    let before = 0;
    for (let time = 1 / 60; time < 1; time += 1 / 60) {
      result.beginFrame();
      const amount = muffle.update(result, far, { clearance: 1, lift: 0 }, time);
      expect(amount - before).toBeLessThan(0.1);
      before = amount;
    }
    expect(before).toBeGreaterThan(0.95);
    expect(wall.rays()).toBeLessThanOrEqual(10);
    expect(wall.rays()).toBeGreaterThan(5);
  });
});

describe('breath as the stamina display', () => {
  const settle = (breathing: Breathing, stamina: number, seconds = 20) => {
    for (let time = 0; time < seconds; time += 1 / 60) breathing.update(stamina, 0, 1 / 60);
    return breathing.sounding;
  };
  test('changes stage at a half, a quarter and a tenth', () => {
    const breathing = new Breathing();
    expect([0.9, 0.51, 0.49, 0.26, 0.24, 0.11, 0.09].map((stamina) => settle(breathing, stamina, 0.1))).toEqual([0, 0, 1, 1, 2, 2, 3]);
  });
  test('stays heavy until recovery is finished', () => {
    const breathing = new Breathing();
    settle(breathing, 0.05);
    expect(settle(breathing, 0.5)).toBe(2);
    expect(settle(breathing, 0.9)).toBe(1);
    expect(settle(breathing, 1)).toBe(0);
  });
  test('running is work, but does not sound like failing', () => {
    const breathing = new Breathing();
    for (let i = 0; i < 1200; i++) breathing.update(1, 1, 1 / 60);
    expect(breathing.sounding).toBe(1);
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
  test('the tail of a toll is never cut, however much arrives after it', () => {
    const evicted: number[] = [];
    const pool = new VoicePool(3, (id) => evicted.push(id));
    const toll = pool.request(request({ group: 'toll', priority: 5, loudness: -70, end: 30, protected: true }), 0);
    for (let i = 0; i < 20; i++) pool.request(request({ priority: 5, loudness: -5, start: 25 + i / 10, end: 31 }), 25 + i / 10);
    expect(evicted).not.toContain(toll);
    expect(pool.size).toBe(3);
  });
  test('continuous sounds take up places', () => {
    const pool = new VoicePool(3, () => {});
    pool.reserved = 2;
    pool.request(request(), 0);
    expect(pool.request(request({ priority: 1 }), 0)).toBe(0);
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
  const ducking = new Ducking();
  const shape = (depth: number) => ({ depth: { music: depth }, attack: 0.1, hold: 1, release: 4 });
  ducking.trigger(shape(10), 2);
  ducking.trigger(shape(4), 2);
  expect(ducking.value('music', 1)).toBeCloseTo(0);
  expect(ducking.value('music', 2.5)).toBe(-10);
  expect(ducking.value('music', 5)).toBeCloseTo(-5, 5);
  expect(ducking.value('music', 8)).toBeCloseTo(0);
  expect(ducking.value('world', 2.5)).toBeCloseTo(0);
});

test('a toll takes 4 dB from the music and 6 from the wind, and gives them back in 3 seconds', () => {
  const ducking = new Ducking();
  ducking.trigger(DUCKS.toll, 1);
  expect(ducking.value('music', 0.84)).toBeCloseTo(0);
  expect([ducking.value('music', 1), ducking.value('world', 1)]).toEqual([-4, -6]);
  expect(ducking.value('world', 1 + DUCKS.toll.hold + 3)).toBeCloseTo(0);
});

test('wet steps have one slap, and the practice stay has a release independent of the creature', () => {
  const events = createEventBus(), position = new Vector3(), heard: string[] = [];
  const player = new PlayerSounds({ play: (name: string) => heard.push(name) } as unknown as Mixer, events);
  events.emit('player/footstep', { position, material: 'water', speed: 8, foot: 'R' });
  events.emit('player/splash', { position, strength: 0.55, footstep: true });
  expect(heard).toEqual(['stepShallows']);
  events.emit('player/splash', { position, strength: 0.9 });
  events.emit('player/practiceDrawn', { position });
  expect(heard).toEqual(['stepShallows', 'splash', 'spikeFree']);
  player.dispose();
});

test('the fallen bell speaks on contact through the bronze and has no clapper attack', () => {
  const events = createEventBus(), position = new Vector3(), heard: string[] = [];
  const creature = new CreatureSounds({
    play: (name: string, options: PlayOptions) => {
      expect(options.part).toBe('bell');
      expect(options.throughBody).toBe(true);
      heard.push(name);
    }, duck: () => {},
  } as unknown as Mixer, events);
  events.emit('world/bellStruck', { position });
  expect(heard).toEqual(['bellHuman']);
  creature.dispose();
});

test('a pile of masonry gets one impact per surface per frame, ranked at the listener', () => {
  const events = createEventBus(), game = new MockGame(events);
  const heard: { name: string; options: PlayOptions }[] = [];
  const mixer = {
    picker: new VariantPicker(), listener: new Vector3(), contact: 0, insideChest: 0,
    distanceTo: (position: Vector3) => position.length(), loop: () => {},
    play: (name: string, options: PlayOptions) => heard.push({ name, options }),
  } as unknown as Mixer;
  const world = new WorldSounds(mixer, events);
  const hit = (mass: number, speed: number, water = false, distance = 10) =>
    events.emit('world/debrisImpact', { position: new Vector3(distance, 0, 0), mass, speed, water });
  hit(100, 4);
  hit(5000, 9);
  hit(15000, 12, false, 230);
  hit(900, 7, true);
  world.update(game.state);
  world.update(game.state);
  expect(heard.map(sound => sound.name)).toEqual(['masonry', 'plunge']);
  expect(heard[0]!.options.position!.x).toBe(10);
  expect(heard[0]!.options.variant).toBeGreaterThanOrEqual(6);
  hit(100, 4);
  world.update(game.state);
  expect(heard[2]!.options.variant).toBeLessThan(3);
  expect(heard[2]!.options.gain!).toBeLessThan(heard[0]!.options.gain!);
});

test('wind that blows backwards at the very end is still wind, and no wind is none', () => {
  const levels = new Map<string, number>();
  const picker = new VariantPicker(() => 0.5);
  const mixer = {
    picker, contact: 0, insideChest: 0, listener: { x: 0, y: 2, z: 0 }, play: () => 1,
    loop: (name: string, level: number, options: { rate?: number } = {}) => {
      expect(Number.isFinite(level) && level >= 0 && Number.isFinite(options.rate ?? 1)).toBe(true);
      levels.set(name, level);
    },
  } as unknown as Mixer;
  const world = new WorldSounds(mixer, { on: () => () => {}, emit: () => {} });
  const at = (wind: number) => {
    const state = {
      dt: 1 / 60, wind, grassNearby: 1, waterNearby: 1, stage: 'leave', creature: { drawn: {}, distress: 0 },
      player: { velocity: new Vector3(), heightAboveGround: 0 },
    } as unknown as AudioState;
    for (let i = 0; i < 600; i++) world.update(state);
    return Object.fromEntries(levels);
  };
  const outward = at(1), still = at(0), inward = at(-1.25);
  expect(outward.windGrass).toBeGreaterThan(0.5);
  expect(Object.values(still).every((level) => level < 1e-3)).toBe(true);
  expect(inward.windGrass).toBeGreaterThan(0.5);
  expect(inward.windHigh).toBeGreaterThan(outward.windHigh!);
});

test('decoder delay is measured from the click at the head of a bank', () => {
  const samples = new Float32Array(48000);
  samples[Math.round(0.123 * 48000)] = 0.9;
  expect(markerShift(samples, 48000, 0.1)).toBeCloseTo(0.023, 4);
  expect(markerShift(new Float32Array(48000), 48000, 0.1)).toBe(0);
});

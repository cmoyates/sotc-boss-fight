import { describe, expect, test } from 'bun:test';
import { Matrix4, Vector3 } from 'three';
import type { InputFrame } from '../../src/contracts';
import { DT, Rehearsal, box, flatTerrain, press } from './helpers';

/** A wall that is thrown about sideways with the given peak acceleration (m/s2) between two moments. */
const shake = (acceleration: number, from: number, to: number) => (t: number) => {
  const rate = 5, on = t > from && t < to ? 1 - Math.cos((t - from) * rate) : 0;
  return new Matrix4().makeTranslation((acceleration / rate / rate) * (t > from && t < to ? on : 0), 0, 0);
};
const hold = (acceleration: number, input: (r: Rehearsal) => InputFrame, seconds = 6, stamina = 1) => {
  const start = stamina < 1 ? 0.5 : 1; // tired arms get no quiet moment on the moss first
  const r = new Rehearsal(flatTerrain(-60)), causes: string[] = [];
  r.events.on('player/gripLost', (e) => { causes.push(e.cause ?? ''); });
  r.mover('wall', box(20, 60, 2), 1, shake(acceleration, start, start + (Math.PI * 2 * 4) / 5));
  r.player.teleport(new Vector3(0, -20, 1.3), 0); r.run(0.5, press({ grip: true })); r.player.stamina = stamina;
  r.run(seconds, () => input(r));
  return { causes, r, spent: stamina - r.player.stamina };
};
const pushOn = () => press({ grip: true, moveY: 1 }), rest = () => press({ grip: true });
const wait = (r: Rehearsal) => press({ grip: true, moveY: r.player.shaken > 0.15 ? 0 : 1 });

describe('bracing', () => {
  test('a violent shake throws who keeps reaching and spares who holds still', () => {
    expect(hold(17, pushOn).causes.slice(0, 2)).toEqual(['slip', 'thrown']);
    expect(hold(17, rest).causes).toEqual([]);
    expect(hold(17, wait).causes).toEqual([]);
  });
  test('reaching through a shake costs several times the strength', () => {
    const calm = hold(0, pushOn), still = hold(12, rest), reaching = hold(16, pushOn, 2.5), calmShort = hold(0, pushOn, 2.5);
    expect(reaching.spent).toBeGreaterThan(calmShort.spent * 1.6); expect(still.spent).toBeLessThan(calm.spent * 1.6);
  });
  test('nothing below an ordinary sway takes a hand', () => { expect(hold(6, pushOn).causes).toEqual([]); });
  test('tired arms are thrown even when they hold still', () => { expect(['thrown', 'exhausted']).toContain(hold(24, rest, 8, 0.12).causes.at(-1)!); });
  test('climbing stops within a few frames of the stick and starts as fast', () => {
    const r = hold(0, rest, 0.2).r; r.run(0.1, press({ grip: true, moveY: 1 })); expect(r.player.climbVelocity.y).toBeGreaterThan(0.3);
    r.run(0.12, press({ grip: true })); expect(r.player.climbVelocity.length()).toBeLessThan(0.35);
  });
  test('a hand over hand pace of about 1.1 m/s on moss', () => {
    const r = hold(0, rest, 0.2).r, from = r.player.position.y; r.run(5, press({ grip: true, moveY: 1 }));
    const pace = (r.player.position.y - from) / 5; expect(pace).toBeGreaterThan(1); expect(pace).toBeLessThan(1.25);
  });
});

/** A stay in a wall that convulses once, half way through the draw. */
const pull = (acceleration: number, input: (r: Rehearsal) => InputFrame, seconds: number) => {
  const r = new Rehearsal(flatTerrain(-60)), causes: string[] = []; let start = 1e9, pulled = 0;
  r.events.on('player/gripLost', (e) => { causes.push(e.cause ?? ''); });
  const wall = box(20, 60, 1), frame = r.mover('back', wall, 1, (t) => shake(acceleration, start, start + (Math.PI * 2 * 3) / 5)(t));
  r.player.onDraw = (_name, delta) => { pulled += delta; if (pulled > 0.33 && start > 1e8) start = r.time + 0.2; };
  r.player.stays = [{ name: 'knee', frame, localPosition: new Vector3(0, 0, 0.5), localDirection: new Vector3(0, 0, 1), length: 1.6, progress: 0 }];
  r.player.teleport(new Vector3(0, -1, 1.1), 0); r.step(press({ grip: true }));
  let took = 0; r.run(seconds, () => input(r), 0, () => { if (pulled < 0.999) took += DT; });
  return { r, causes, took, pulled, stay: r.player.stays[0]! };
};
describe('drawing a stay', () => {
  test('about 10 s of heaving when nothing interrupts', () => {
    const { pulled, took, stay } = pull(0, pushOn, 20); expect(stay.progress).toBe(1); expect(pulled).toBeCloseTo(1, 2); expect(took).toBeGreaterThan(9); expect(took).toBeLessThan(12.5);
  });
  test('nothing gives while the stick rests, and what has given stays', () => {
    const { r, stay } = pull(0, pushOn, 6), before = stay.progress; expect(before).toBeGreaterThan(0.2);
    r.run(2, press({ grip: true })); expect(r.player.mode).toBe('draw'); expect(stay.progress - before).toBeLessThan(0.02);
    r.run(0.3, press({})); expect(r.player.mode).not.toBe('draw'); expect(stay.progress).toBeGreaterThanOrEqual(before);
  });
  test('a convulsion tears off who heaves through it, and spares who hugs the spike', () => {
    const through = pull(22, pushOn, 7.5); expect(through.causes[0]).toBe('drawBroken'); expect(through.stay.progress).toBeGreaterThan(0.33);
    const hugging = pull(22, (r) => press({ grip: true, moveY: r.player.shaken > 0.1 ? 0 : 1 }), 24);
    expect(hugging.causes).toEqual([]); expect(hugging.pulled).toBeCloseTo(1, 2);
  });
});

test('wedged between two steep faces, the body wriggles free and gets its strength back', () => {
  const r = new Rehearsal(flatTerrain(0)), tilt = (sign: number) => box(1, 12, 8).rotateZ(sign * -0.33).translate(sign * 2.35, 6, 0);
  r.world.add(new r.colliderClass(tilt(-1), { grip: 0.02 })); r.world.add(new r.colliderClass(tilt(1), { grip: 0.02 }));
  r.player.teleport(new Vector3(0, 8, 0), 0); r.player.stamina = 0.05; let still = 0, longest = 0;
  r.run(8, press({}), 0, () => { still = r.player.mode === 'air' && r.player.position.distanceTo(r.player.previousPosition) < 0.002 ? still + DT : 0; longest = Math.max(longest, still); });
  expect(longest).toBeLessThan(0.45); expect(r.player.stamina).toBeGreaterThan(0.9);
});

test('keeping still on moss gives strength back, up to a point', () => {
  const { stamina } = hold(0, rest, 9, 0.2).r.player; expect(stamina).toBeGreaterThan(0.7); expect(stamina).toBeLessThan(0.8);
});

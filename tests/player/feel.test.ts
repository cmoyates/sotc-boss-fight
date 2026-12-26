import { describe, expect, test } from 'bun:test';
import { Matrix4, Vector3 } from 'three';
import { DT, Rehearsal, box, flatTerrain, idle, press } from './helpers';

const flat = (v: Vector3) => Math.hypot(v.x, v.z);
describe('momentum', () => {
  test('jumping again and again on flat ground never beats a sprint', () => {
    const r = new Rehearsal(); r.player.teleport(new Vector3(), 0); r.run(2, press({ moveY: 1, sprint: true })); let fastest = 0;
    r.run(20, (t) => press({ moveY: 1, sprint: true, jump: t % 0.9 < 0.1 }), 0, () => { fastest = Math.max(fastest, flat(r.player.velocity)); });
    expect(r.player.jumps).toBeGreaterThan(15); expect(fastest).toBeLessThan(r.player.params.sprintSpeed + 0.6);
  });
  test('weaving in the air gains nothing', () => {
    const r = new Rehearsal(); r.player.teleport(new Vector3(0, 200, 0), 0); r.player.velocity.set(0, 0, -12); let fastest = 0;
    r.run(3, (t) => press({ moveX: Math.sin(t * 5) > 0 ? 1 : -1, moveY: 0.4 }), 0, () => { fastest = Math.max(fastest, flat(r.player.velocity)); });
    expect(fastest).toBeLessThan(12.01);
  });
  test('one jump cannot cancel a sprint', () => {
    const r = new Rehearsal(); r.player.teleport(new Vector3(), 0); r.run(2, press({ moveY: 1, sprint: true }));
    r.run(0.1, press({ moveY: 1, sprint: true, jump: true })); let slowest = Infinity;
    while (r.player.mode === 'air') { r.step(press({ moveY: -1, jump: true })); slowest = Math.min(slowest, -r.player.velocity.z); }
    expect(slowest).toBeGreaterThan(1.5);
  });
  test('a full reversal from a sprint is over quickly', () => {
    const r = new Rehearsal(); r.player.teleport(new Vector3(), 0); r.run(2, press({ moveY: 1, sprint: true })); r.run(0.6, press({ moveY: -1, sprint: true }));
    expect(r.player.velocity.z).toBeGreaterThan(5); expect(r.player.facing.z).toBeGreaterThan(0.95);
  });
});

describe('early presses are kept', () => {
  test('a tap at the start of a roll jumps when the roll allows it', () => {
    const r = new Rehearsal(); r.player.teleport(new Vector3(0, 3, 0), 0); r.player.velocity.set(0, 0, -6);
    let guard = 0; while (r.player.mode !== 'roll' && guard++ < 300) r.step(press({ moveY: 1, slide: guard % 12 < 6 }));
    expect(r.player.mode).toBe('roll'); const before = r.player.jumps;
    r.run(0.05, press({ moveY: 1, jump: true })); r.run(0.7, press({ moveY: 1 }));
    expect(r.player.jumps).toBe(before + 1);
  });
  test('a tap at the start of a vault jumps on landing', () => {
    const r = new Rehearsal(); r.world.add(new r.colliderClass(box(4, 0.95, 0.35, 0, 0.475, -8), {})); r.player.teleport(new Vector3(), 0);
    let guard = 0; while (r.player.mode !== 'vault' && guard++ < 400) r.step(press({ moveY: 1, sprint: true }));
    expect(r.player.mode).toBe('vault'); const before = r.player.jumps;
    r.run(0.04, press({ moveY: 1, sprint: true, jump: true })); r.run(0.5, press({ moveY: 1, sprint: true }));
    expect(r.player.jumps).toBe(before + 1);
  });
});

describe('losing hold', () => {
  test('half a second between the first hand slipping and the throw, each with its cause', () => {
    const r = new Rehearsal(flatTerrain(-50)); const causes: { cause?: string; at: number }[] = [];
    r.events.on('player/gripLost', (e) => { causes.push({ cause: e.cause, at: r.time }); });
    r.mover('wall', box(6, 12, 2), 0.5, (t) => new Matrix4().makeTranslation(t > 1 ? 0.5 * Math.sin((t - 1) * 26) : 0, 0, 0));
    r.player.teleport(new Vector3(0, -1, 1.3), 0); r.run(4, press({ grip: true }));
    const slip = causes.findIndex((c) => c.cause === 'slip'), thrown = causes.findIndex((c) => c.cause === 'thrown');
    expect(slip).toBe(0); expect(thrown).toBeGreaterThan(0); expect(causes[thrown]!.at - causes[slip]!.at).toBeGreaterThanOrEqual(0.5 - DT);
  });
  test('arms that give out say so', () => {
    const r = new Rehearsal(flatTerrain(-50)); const causes: (string | undefined)[] = []; r.events.on('player/gripLost', (e) => { causes.push(e.cause); });
    r.world.add(new r.colliderClass(box(6, 12, 2), { grip: 0.4 })); r.player.teleport(new Vector3(0, -1, 1.3), 0); r.run(0.5, press({ grip: true }));
    r.player.stamina = 0.02; r.run(2, press({ grip: true })); expect(causes).toContain('exhausted');
    expect(r.player.strain).toBeGreaterThan(0.8);
  });
});

test('a leap that would just miss a hold is bent to it, but never against the stick', () => {
  const side = (moveX: number, grip: boolean) => {
    const r = new Rehearsal(flatTerrain(-50)); r.world.add(new r.colliderClass(box(1, 30, 1, 1.5, 0, -5), { grip: 1 }));
    r.player.teleport(new Vector3(0, 5, 0), 0); r.player.velocity.set(0, 5, -8); let x = 0;
    r.run(0.55, press({ moveX, grip }), 0, () => { if (r.player.mode === 'air') x = r.player.velocity.x; }); return x;
  };
  expect(side(0, true)).toBeGreaterThan(0.4); expect(side(0, true)).toBeLessThan(1.51); expect(Math.abs(side(0, false))).toBeLessThan(0.01);
  expect(side(-0.5, true)).toBeCloseTo(side(-0.5, false), 0);
});
void idle;

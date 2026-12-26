import { describe, expect, test } from 'bun:test';
import { Matrix4, Vector3 } from 'three';
import { Collider } from '../../src/physics/world';
import { DT, Rehearsal, box, flatTerrain, idle, limbGeometry, pose, press, slopeTerrain } from './helpers';

const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1);

describe('ground', () => {
  test('walk, jog and sprint settle at their speeds', () => {
    for (const [input, speed] of [[press({ moveY: 0.45 }), 1.6], [press({ moveY: 1 }), 5], [press({ moveY: 1, sprint: true }), 9.2]] as const) {
      const r = new Rehearsal(); r.player.teleport(new Vector3(), 0);
      r.run(3, input);
      expect(r.player.mode).toBe('ground');
      expect(r.player.velocity.length()).toBeCloseTo(speed, 0);
      expect(r.player.velocity.z).toBeLessThan(0);
      expect(Math.abs(r.player.position.y)).toBeLessThan(1e-3);
    }
  });
  test('full jump is about 1.5 m, a tap is clearly lower', () => {
    const heightOf = (hold: number) => {
      const r = new Rehearsal(); r.player.teleport(new Vector3(), 0); r.run(0.2, idle());
      let peak = 0;
      r.run(1.2, (t) => press({ jump: t < hold }), 0, () => { peak = Math.max(peak, r.player.position.y); });
      expect(r.player.mode).toBe('ground');
      return peak;
    };
    const full = heightOf(1), tap = heightOf(0.03);
    expect(full).toBeGreaterThan(1.4); expect(full).toBeLessThan(1.65);
    expect(tap).toBeLessThan(full * 0.65); expect(tap).toBeGreaterThan(0.4);
  });
  test('running down a slope gains far more than sprint speed, and stays capped', () => {
    const r = new Rehearsal(slopeTerrain(28)); r.player.teleport(new Vector3(0, 0, 2), 0);
    r.run(5, press({ moveY: 1, sprint: true }));
    const ran = r.player.velocity.length();
    expect(ran).toBeGreaterThan(14); expect(ran).toBeLessThan(22.5);
    const s = new Rehearsal(slopeTerrain(28)); s.player.teleport(new Vector3(0, 0, 2), 0);
    s.run(1, press({ moveY: 1, sprint: true })); s.run(4, press({ moveY: 1, slide: true }));
    expect(s.player.mode).toBe('slide');
    expect(s.player.velocity.length()).toBeGreaterThan(16);
  });
  test('landing along a slope keeps speed; a flat slam loses it; a roll saves it', () => {
    const landing = (input: (v: number) => boolean) => {
      const r = new Rehearsal(); r.player.teleport(new Vector3(0, 9, 0), 0);
      r.player.velocity.set(0, 0, -9);
      let landed = false;
      while (!landed && r.time < 3) { r.step(press({ moveY: 1, sprint: true, slide: input(r.player.timeToLand) })); landed = r.player.landings > 0; }
      return r.player;
    };
    const flat = landing(() => false), rolled = landing((t) => t < 0.12);
    expect(flat.velocity.length()).toBeLessThan(6);
    expect(rolled.mode).toBe('roll');
    expect(rolled.velocity.length()).toBeGreaterThan(8.5);
    const slope = new Rehearsal(slopeTerrain(35)); slope.player.teleport(new Vector3(0, -3, -12), 0);
    slope.player.velocity.set(0, -6, -10);
    while (slope.player.landings === 0 && slope.time < 3) slope.step(press({ moveY: 1, sprint: true }));
    expect(slope.player.velocity.length()).toBeGreaterThan(12);
  });
  test('stairs are climbed at speed without leaving the ground for long', () => {
    const r = new Rehearsal();
    for (let i = 0; i < 12; i++) r.world.add(new Collider(box(4, 0.18 * (i + 1), 0.3, 0, 0.09 * (i + 1), -3 - i * 0.3)));
    r.world.add(new Collider(box(4, 2.16, 6, 0, 1.08, -3 - 12 * 0.3 - 2.85)));
    r.player.teleport(new Vector3(), 0);
    let air = 0;
    r.run(1.9, press({ moveY: 1 }), 0, () => { if (r.player.mode === 'air') air++; });
    expect(r.player.position.y).toBeCloseTo(2.16, 1);
    expect(air).toBeLessThan(12);
  });
});

describe('parkour', () => {
  test('vaults a waist-high wall without losing pace', () => {
    const r = new Rehearsal(); r.world.add(new Collider(box(4, 1, 0.4, 0, 0.5, -6)));
    r.player.teleport(new Vector3(), 0);
    const modes = new Set<string>();
    r.run(2, press({ moveY: 1, sprint: true }), 0, () => modes.add(r.player.mode));
    expect(modes.has('vault')).toBe(true);
    expect(r.player.position.z).toBeLessThan(-8);
    expect(r.player.velocity.length()).toBeGreaterThan(6);
  });
  test('scrambles up a 3.4 m wall at a run, catches the lip and mantles', () => {
    const r = new Rehearsal(); r.world.add(new Collider(box(4, 3.4, 4, 0, 1.7, -10)));
    r.player.teleport(new Vector3(), 0);
    const modes = new Set<string>();
    r.run(4, press({ moveY: 1, sprint: true }), 0, () => modes.add(r.player.mode));
    expect(modes.has('hang')).toBe(true); expect(modes.has('vault')).toBe(true);
    expect(r.player.position.y).toBeGreaterThan(-0.01);
  });
  test('a 20 m drop tumbles and recovers', () => {
    const r = new Rehearsal(); r.player.teleport(new Vector3(0, 20, 0), 0); r.player.velocity.set(0, 0, -4);
    const modes = new Set<string>(); r.run(6, idle(), 0, () => modes.add(r.player.mode));
    expect(modes.has('tumble')).toBe(true); expect(r.player.mode).toBe('ground');
    expect(r.player.position.y).toBeCloseTo(0, 1);
  });
});

describe('moving frames', () => {
  test('jumping off a rotating platform inherits its velocity at that point', () => {
    const r = new Rehearsal(null), spin = 1.5;
    r.mover('disc', box(20, 1, 20, 0, -0.5, 0), 0.45, (t) => pose(new Vector3(0, 5, 0), Y, spin * t));
    r.player.teleport(new Vector3(6, 5, 0), 0);
    r.run(0.5, idle()); // the disc starts turning at once, so let the first slip settle
    const settled = Math.hypot(r.player.position.x, r.player.position.z);
    r.run(6, idle());
    expect(r.player.mode).toBe('ground');
    const radius = Math.hypot(r.player.position.x, r.player.position.z);
    expect(Math.abs(radius - settled)).toBeLessThan(0.01);
    r.step(press({ jump: true }));
    expect(r.player.mode).toBe('air');
    expect(Math.hypot(r.player.velocity.x, r.player.velocity.z)).toBeCloseTo(spin * radius, 0);
    // Direction is tangential.
    expect(Math.abs(r.player.velocity.x * r.player.position.x + r.player.velocity.z * r.player.position.z)).toBeLessThan(1.5);
  });

  test('clings to a fast limb for 20 s without detaching or drifting', () => {
    const r = new Rehearsal(null);
    // Pendulum swing plus a jolt: tip speed about 12 m/s where the player holds.
    const frame = r.mover('limb', limbGeometry(), 1, (t) => {
      const ramp = Math.min(1, t / 2), angle = ramp * (1.05 * Math.sin(t * 1.7) + 0.12 * Math.sin(t * 6.1));
      return pose(new Vector3(0, 30, 0), Z, angle).multiply(new Matrix4().makeTranslation(0, -6, 0));
    });
    r.player.teleport(new Vector3(0, 21.8, 2.0), 0);
    r.run(0.5, press({ grip: true }));
    expect(['climb', 'hang']).toContain(r.player.mode);
    r.run(1, press({ grip: true }));
    const start = r.player.anchorLocal.clone(); let fastest = 0, detached = 0;
    r.run(20, press({ grip: true }), 0, () => {
      fastest = Math.max(fastest, r.player.velocity.length());
      if (r.player.mode !== 'climb' && r.player.mode !== 'hang') detached++;
    });
    expect(fastest).toBeGreaterThan(10);
    expect(detached).toBe(0);
    const anchor = r.player.anchorWorld(new Vector3()), distance = anchor.distanceTo(r.player.position.clone().addScaledVector(r.player.up, 0.97));
    expect(distance).toBeLessThan(1.3);
    if (r.player.mode === 'climb') expect(r.player.anchorLocal.distanceTo(start)).toBeLessThan(0.01);
    void frame;
  });

  test('a slab moving at 25 m/s sweeps the player along instead of passing through', () => {
    const r = new Rehearsal();
    r.mover('slab', box(6, 6, 0.8, 0, 3, 0), 0.45, (t) => new Matrix4().makeTranslation(0, 0, 10 - 25 * Math.max(0, t - 0.2)));
    r.player.teleport(new Vector3(), 0);
    r.run(1.4, idle(), 0, () => {
      const slab = 10 - 25 * Math.max(0, r.time - 0.2);
      if (r.time > 0.62) expect(r.player.position.z).toBeLessThan(slab + 0.1);
    });
    expect(r.player.velocity.z).toBeLessThan(-8);
  });

  test('plank turning through 360 degrees: stand, climb, hang, climb, stand', () => {
    const r = new Rehearsal(null);
    r.mover('plank', box(6, 0.5, 14, 0, 0, 0), 1, (t) => pose(new Vector3(0, 20, 0), X, Math.max(0, t - 0.5) * 0.5));
    r.player.teleport(new Vector3(0, 20.25, 0.5), 0);
    const seen: string[] = [];
    r.run(0.5 + (Math.PI * 2) / 0.5 + 0.6, press({ grip: true }), 0, () => {
      if (seen[seen.length - 1] !== r.player.mode) seen.push(r.player.mode);
      expect(r.player.position.distanceTo(new Vector3(0, 20, 0))).toBeLessThan(6);
    });
    expect(seen.filter((mode) => mode !== 'air')).toEqual(['ground', 'climb', 'hang', 'climb', 'ground']);
    expect(seen).not.toContain('air');
  });
});

test('drawing a stay takes 7-9 s of holding, and violent motion interrupts it', () => {
  const attempt = (shake: number) => {
    const r = new Rehearsal(null);
    const frame = r.mover('back', box(6, 10, 1, 0, 0, 0), 1, (t) => new Matrix4().makeTranslation(0, 20 + shake * Math.sin(t * 9), 0));
    let pulled = 0;
    r.player.onDraw = (_name, delta) => { pulled += delta; };
    r.player.stays = [{ name: 'knee', frame, localPosition: new Vector3(0, 0, 0.5), localDirection: new Vector3(0, 0, 1), length: 1.6, progress: 0 }];
    r.player.teleport(new Vector3(0, 19, 1.1), 0);
    r.step(press({ grip: true }));
    let took = 0; const modes = new Set<string>();
    r.run(12, press({ grip: true }), 0, () => { modes.add(r.player.mode); if (pulled < 0.999) took += DT; });
    return { took, pulled, modes };
  };
  const calm = attempt(0);
  expect(calm.modes.has('draw')).toBe(true);
  expect(calm.pulled).toBeCloseTo(1, 2);
  expect(calm.took).toBeGreaterThan(7); expect(calm.took).toBeLessThan(9);
  expect(attempt(1.2).pulled).toBeLessThan(0.5);
});

test('60 s of random input on a cluttered course never produces NaN or escapes', () => {
  const r = new Rehearsal(flatTerrain());
  for (let i = 0; i < 30; i++) {
    const h = 0.4 + (i % 7) * 0.7;
    r.world.add(new Collider(box(2, h, 2, Math.sin(i * 2.4) * 12, h / 2, Math.cos(i * 1.7) * 12), { material: i % 3 ? 'stone' : 'moss' }));
  }
  r.mover('spinner', limbGeometry(14, 1.2), 1, (t) => pose(new Vector3(0, 4, 0), new Vector3(0.6, 0.2, 0.77).normalize(), t * 1.8));
  r.player.teleport(new Vector3(4, 0, 4), 0);
  let seed = 7; const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let input = idle(), yaw = 0; const modes = new Set<string>();
  for (let i = 0; i < 60 * 120; i++) {
    if (i % 24 === 0) {
      input = press({ moveX: random() * 2 - 1, moveY: random() * 1.4 - 0.4, jump: random() < 0.4, grip: random() < 0.5, slide: random() < 0.25, sprint: random() < 0.6 });
      yaw += random() - 0.5;
    }
    if (i % 700 === 0) r.player.applyImpulse(new Vector3(random() * 16 - 8, random() * 6, random() * 16 - 8));
    if (Math.hypot(r.player.position.x, r.player.position.z) > 26) r.player.teleport(new Vector3(3, 0, 3), 0);
    r.step(input, yaw); modes.add(r.player.mode);
    const p = r.player.position, v = r.player.velocity;
    expect(Number.isFinite(p.x + p.y + p.z + v.x + v.y + v.z + r.player.up.x + r.player.facing.x)).toBe(true);
    expect(p.y).toBeGreaterThan(-1); expect(v.length()).toBeLessThan(60);
  }
  expect(modes.size).toBeGreaterThan(5);
});

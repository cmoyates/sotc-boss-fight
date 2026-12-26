import { describe, expect, test } from 'bun:test';
import { Matrix4, Vector3 } from 'three';
import { DT, Rehearsal, box, flatTerrain, idle, pose, press } from './helpers';

const Z = new Vector3(0, 0, 1);
const forward = press({ moveY: 1, grip: true });

/** A swinging column with a ring sticking out all round it. Hands start under the ring. */
function ringed(protrusion: number, ringHeight: number): Rehearsal {
  const r = new Rehearsal(null);
  const at = (t: number) => pose(new Vector3(0, 30, 0), Z, 0.16 * Math.min(1, t) * Math.sin(t * 1.4)).multiply(new Matrix4().makeTranslation(0, -20, 0));
  const frame = r.mover('limb', box(2, 24, 2), 0.6, at);
  const ring = 2 + protrusion * 2;
  r.world.add(new (r.colliderClass)(box(ring, ringHeight, ring, 0, 4 + ringHeight / 2, 0), { frame, material: 'stone', grip: 0.6 }));
  r.player.teleport(new Vector3(0, 11.2, 1.35), 0);
  return r;
}

describe('getting round a lip', () => {
  for (const protrusion of [0.3, 0.55, 0.8]) {
    test(`forward under a ring sticking out ${protrusion} m from a moving limb ends on top of it`, () => {
      const r = ringed(protrusion, 0.5); let longestHang = 0;
      r.run(0.3, press({ grip: true })); expect(['climb', 'hang']).toContain(r.player.mode);
      const ringTop = () => new Vector3(0, 4.5, 1 + protrusion / 2).applyMatrix4(r.frames[0]!.frame.matrix).y;
      let done = false;
      r.run(9, forward, 0, () => {
        longestHang = Math.max(longestHang, r.player.mode === 'hang' ? r.player.modeTime : 0);
        done ||= r.player.position.y > ringTop() - 0.25;
      });
      expect(done).toBe(true); expect(longestHang).toBeLessThan(3);
    });
  }
  test('a ring too tall to top is climbed on its outer face', () => {
    const r = ringed(0.5, 3); let highest = 0;
    r.run(0.3, press({ grip: true })); r.run(7, forward, 0, () => { highest = Math.max(highest, r.player.position.y); });
    expect(highest).toBeGreaterThan(14.5);
  });
  test('a wall that ends under a broad roof is not topped through the roof', () => {
    const r = new Rehearsal(); r.world.add(new (r.colliderClass)(box(8, 9, 2, 0, 4.5, -3), { material: 'moss', grip: 1 })); r.world.add(new (r.colliderClass)(box(8, 1, 5, 0, 9.5, -1.5), { material: 'root', grip: 0.6 }));
    r.player.teleport(new Vector3(0, 0, -0.6), 0); let highest = 0, inside = 0;
    r.run(12, forward, 0, () => {
      const { x, y, z } = r.player.position; highest = Math.max(highest, y);
      for (const above of [0.2, 0.9, 1.5]) if (Math.abs(x) < 3.9 && y + above > 9.1 && y + above < 9.9 && z > -3.9 && z < 0.9) inside++;
    });
    expect(highest).toBeGreaterThan(6.5); expect(inside).toBe(0);
  });
  test('pulling outward by hand still works', () => {
    const r = ringed(1.8, 0.5); r.player.teleport(new Vector3(0, 12.1, 2.1), Math.PI); r.run(0.2, press({ grip: true }));
    expect(r.player.mode).toBe('hang'); const start = r.player.anchorLocal.z;
    r.run(1.5, press({ moveY: -1, grip: true })); expect(r.player.anchorLocal.z).toBeGreaterThan(start + 0.4);
    let guard = 0; while (r.player.mode !== 'ground' && guard++ < 480) r.step(press({ moveY: -1, grip: true }));
    expect(r.player.mode).toBe('ground'); expect(r.player.position.y).toBeGreaterThan(14);
  });
});

describe('hanging from something that comes down', () => {
  /** A 4 m wide foot sinking to the ground at `speed`. */
  function foot(speed: number, floor = 0): Rehearsal {
    const r = new Rehearsal(flatTerrain());
    r.mover('foot', box(4, 2, 4, 0, 1, 0), 0.6, (t) => new Matrix4().makeTranslation(0, Math.max(floor, 5 - speed * Math.max(0, t - 0.8)), 0));
    r.player.teleport(new Vector3(0, 3.05, 1.2), 0); r.run(0.5, press({ grip: true }));
    expect(r.player.mode).toBe('hang');
    return r;
  }
  test('a hold is never handed from the moving body to the terrain, and feet that reach the ground stand', () => {
    const r = foot(0.8, 1.7); let onTerrain = 0;
    r.run(6, forward, 0, () => { if ((r.player.mode === 'hang' || r.player.mode === 'climb') && r.player.frame === null) onTerrain++; });
    expect(onTerrain).toBe(0);
    const still = foot(0.8, 1.7); still.run(6, press({ grip: true })); expect(still.player.mode).toBe('ground'); expect(still.player.position.y).toBeLessThan(0.05);
  });
  for (const speed of [3, 9]) {
    test(`a foot landing at ${speed} m/s shoves the climber out sideways`, () => {
      const r = foot(speed); let hurt = 0, inside = 0; r.events.on('player/hurt', () => { hurt++; });
      r.run(4, press({ grip: true }), 0, () => {
        const p = r.player.position, bottom = r.frames[0]!.frame.matrix.elements[13]!;
        if (Math.abs(p.x) < 1.7 && Math.abs(p.z) < 1.7 && p.y + 0.3 > bottom && p.y < bottom + 1.8) inside++;
      });
      r.run(3, idle());
      const p = r.player.position;
      expect(hurt).toBeGreaterThan(0); expect(Math.max(Math.abs(p.x), Math.abs(p.z))).toBeGreaterThan(2);
      expect(inside * DT).toBeLessThan(0.25); expect(p.y).toBeGreaterThan(-0.05); expect(r.player.mode).toBe('ground');
    });
  }
});

import { describe, expect, test } from 'bun:test';
import { Matrix4, Vector3 } from 'three';
import { DT, Rehearsal, box, flatTerrain, press } from './helpers';

/** A steep ramp meeting a steeper opposing ridge with a walkable top, like the spine2/chest trough on the kneeling Tenor. */
function slideWedge(rampGrip = 0.7, wallGrip = 0.7, angle = 0.88) {
  const r = new Rehearsal(flatTerrain(-20));
  const frame = r.mover('back', box(12, 0.6, 8).rotateZ(-angle).translate(-2, 4, 0), rampGrip, (t) =>
    new Matrix4().makeTranslation(0.1 * Math.sin(t * 0.8), 0, 0),
  );
  // Steep opposing ridge across the ramp with a flat top ~1.3 m above the trough floor.
  r.world.add(new r.colliderClass(box(1.4, 2.2, 8).translate(0.45, 2.5, 0), { frame, material: 'stone', grip: wallGrip }));
  r.world.add(new r.colliderClass(box(6, 3, 0.8).translate(-1, 3.0, -1.2), { frame, material: 'stone', grip: wallGrip }));
  r.player.teleport(new Vector3(-1.4, 3.8, 0), 0);
  r.run(0.7, press({}));
  return { r, frame };
}

describe('escaping wedges and traps', () => {
  test('wedged in slide between a steep slope and an opposing ridge, pushing the stick gets out', () => {
    const { r, frame } = slideWedge(0.7, 0.7, 0.88); // ~50.4 deg ramp into opposing ridge
    expect(['slide', 'vault', 'ground']).toContain(r.player.mode);
    const start = new Vector3(-0.6, 2.4, 0);
    let stuckSlide = 0, longest = 0;
    const local = new Vector3();
    r.run(4, press({ moveY: 1 }), 0, () => {
      local.copy(r.player.position).applyMatrix4(frame.inverse);
      stuckSlide = r.player.mode === 'slide' && local.distanceTo(start) < 0.6 ? stuckSlide + DT : 0;
      longest = Math.max(longest, stuckSlide);
    });
    local.copy(r.player.position).applyMatrix4(frame.inverse);
    expect(longest).toBeLessThan(0.8);
    expect(local.distanceTo(start)).toBeGreaterThan(1.5);
  });

  test('holding grip in a slide wedge grabs even in the 44..47 deg slope band', () => {
    const r = new Rehearsal(flatTerrain(-20));
    const angle = 0.79; // 45.3 deg, normal.y = 0.703 (between 0.68 and cos 44 deg = 0.719)
    const frame = r.mover('back', box(12, 0.6, 8).rotateZ(-angle).translate(-2, 4, 0), 0.8, () => new Matrix4());
    r.world.add(new r.colliderClass(box(0.8, 7, 8).rotateZ(0.25).translate(0.1, 4.5, 0), { frame, material: 'bronze', grip: 0 }));
    r.player.teleport(new Vector3(-1.8, 4.3, 0), 0);
    r.run(0.5, press({ moveX: 1, slide: true }));
    expect(r.player.mode).toBe('slide');
    expect(r.player.groundNormal.y).toBeGreaterThan(0.68);
    expect(r.player.groundNormal.y).toBeLessThan(0.719);
    r.run(0.3, press({ grip: true }));
    expect(r.player.mode).toBe('climb');
  });

  test('sliding down an unobstructed steep slope still slides without mantling', () => {
    const r = new Rehearsal(flatTerrain(-30));
    r.world.add(new r.colliderClass(box(12, 0.6, 28).rotateX(0.91).translate(0, 12, -10), { material: 'stone', grip: 0.4 }));
    r.player.teleport(new Vector3(0, 20.5, -16), 0);
    let vaulted = 0, slid = 0;
    r.run(2.5, press({}), 0, () => {
      if (r.player.mode === 'vault') vaulted++;
      if (r.player.mode === 'slide') slid += DT;
    });
    expect(slid).toBeGreaterThan(1.0);
    expect(vaulted).toBe(0);
    expect(r.player.position.y).toBeLessThan(8);
  });

  test('hanging from a blocked narrow ledge while holding grip converts to climbing instead of freezing', () => {
    const r = new Rehearsal(flatTerrain(0));
    // Narrow 1.4 m rock tooth with a roof 0.85 m above its lip so startMantle and shimmy are both blocked.
    r.world.add(new r.colliderClass(box(1.4, 3, 2, 0, 1.5, -3), { material: 'moss', grip: 1 }));
    r.world.add(new r.colliderClass(box(8, 1, 3, 0, 4.35, -2.5), { material: 'stone', grip: 0.6 }));
    r.player.teleport(new Vector3(0, 1.4, -1.6), 0);
    r.player.velocity.set(0, 0, -2);
    r.run(0.25, press({ moveY: 1 }));
    expect(r.player.mode).toBe('hang');
    expect(r.player.ledge).toBe(true);
    r.run(1.5, press({ grip: true, moveY: 1 }));
    expect(r.player.ledge).toBe(false);
    expect(r.player.mode).toBe('climb');
  });

  test('tumbling into a slick steep V-wedge wriggles free instead of staying in tumble', () => {
    const r = new Rehearsal(flatTerrain(-20));
    const tilt = (sign: number) => box(1, 10, 8).rotateZ(sign * -0.44).translate(sign * 2.6, 5, 0);
    r.world.add(new r.colliderClass(tilt(-1), { grip: 0.02 }));
    r.world.add(new r.colliderClass(tilt(1), { grip: 0.02 }));
    r.player.teleport(new Vector3(0, 14, 0), 0);
    r.player.applyImpulse(new Vector3(0, -10, 0));
    let stillTumble = 0, longest = 0;
    r.run(6, press({}), 0, () => {
      stillTumble = r.player.mode === 'tumble' && r.player.position.distanceTo(r.player.previousPosition) < 0.004 ? stillTumble + DT : 0;
      longest = Math.max(longest, stillTumble);
    });
    expect(longest).toBeLessThan(1.6);
    expect(r.player.mode).not.toBe('tumble');
  });

  test('sliding to a stop under a low ceiling lets the player crouch-walk out', () => {
    const r = new Rehearsal(flatTerrain(0));
    r.world.add(new r.colliderClass(box(6, 1, 24, 0, 1.65, -14), { material: 'stone', grip: 0.5 }));
    r.player.teleport(new Vector3(0, 0, 1), 0);
    r.run(0.5, press({ moveY: 1, sprint: true }));
    r.run(4.0, press({ slide: true }));
    expect(r.player.position.z).toBeLessThan(-3);
    expect(r.player.mode).toBe('ground');
    expect(r.player.crouch).toBeGreaterThan(0.8);
    const stopped = r.player.position.clone();
    r.run(2.5, press({ moveY: -1 }));
    expect(r.player.position.z).toBeGreaterThan(stopped.z + 2.5);
  });
});

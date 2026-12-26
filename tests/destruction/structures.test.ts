import { describe, expect, test } from 'bun:test';
import { CylinderGeometry, Matrix4, Quaternion, Vector3 } from 'three';
import { createEventBus } from '../../src/core/events';
import { Collider, Frame, World, makeHit } from '../../src/physics/world';
import { ASLEEP, AWAKE, FREE, KINEMATIC } from '../../src/world/destruction/bodies';
import { Destruction, type CrumbleBlockSpec } from '../../src/world/destruction';
import { STEP, count, totalEnergy, upright, wall, worldOf } from './scene';

const v = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
function setup(world: World = worldOf()) {
  const events = createEventBus(), breaks: { size: number; position: Vector3 }[] = [];
  events.on('world/structureBreak', (e) => breaks.push(e));
  return { world, breaks, events, destruction: new Destruction(world, events) };
}
const run = (d: Destruction, seconds: number, each?: (t: number) => void | boolean) => { for (let k = 0; k < seconds * 120; k++) { d.step(STEP); if (each?.((k + 1) * STEP)) return; } };

describe('leaning pillar', () => {
  test('stands, rocks on a weak push, falls on a strong one in the theoretical time', () => {
    const { destruction, breaks } = setup(), pillar = destruction.addPillar('p', { base: v(), toward: { x: 1, z: 0 } }), at = v(0, 20, 0);
    const needed = pillar.impulseToTopple(at);
    pillar.hit(at, v(needed * 0.8)); run(destruction, 20);
    expect(pillar.state).toBe('intact'); expect(pillar.hinge.angle).toBe(0);
    pillar.hit(at, v(needed * 1.05)); run(destruction, 30, () => pillar.state === 'falling');
    expect(pillar.state).toBe('falling');
    // Quadrature of the pendulum equation from the current state to where the pillar lands.
    const h = pillar.hinge, L = Math.hypot(h.offset, h.height), phase = Math.atan2(h.offset, h.height), start = h.angle + phase, speed = h.speed;
    let landing = 0, time = 0; run(destruction, 30, (t) => { if (pillar.state === 'broken') { landing = h.angle + phase; time = t; return true; } return false; });
    let theory = 0; const n = 200000, d = (landing - start) / n;
    for (let i = 0; i < n; i++) theory += d / Math.sqrt(speed * speed + (2 * 9.81 * L / h.gyration) * (Math.cos(start) - Math.cos(start + (i + 0.5) * d)));
    console.log(`fall from balance to ground: ${time.toFixed(3)} s, theory ${theory.toFixed(3)} s, tip speed ${(h.speed * pillar.height).toFixed(1)} m/s`);
    expect(Math.abs(time - theory)).toBeLessThan(0.02);
    expect(breaks.length).toBe(2);
  });
  test('frame, collider and drums move together; the player can follow the surface', () => {
    const { destruction, world } = setup(), pillar = destruction.addPillar('p', { base: v(), toward: { x: 0.6, z: 0.8 } });
    pillar.hit(v(0, 25, 0), v(0.6, 0, 0.8).multiplyScalar(pillar.impulseToTopple(v(0, 25, 0)) * 1.1));
    const local = v(0, 8, -pillar.radius), before = v(), now = v(), speed = v(), hit = makeHit(); let worst = 0, off = 0;
    before.copy(local).applyMatrix4(pillar.frame.matrix);
    run(destruction, 30, () => {
      if (pillar.state === 'broken') return true;
      world.refreshMovers(); now.copy(local).applyMatrix4(pillar.frame.matrix);
      pillar.frame.velocityAt(now, speed); worst = Math.max(worst, now.clone().sub(before).divideScalar(STEP).distanceTo(speed)); before.copy(now);
      if (world.closestSurface(now, 1, hit)) off = Math.max(off, hit.distance); else off = 9;
      return false;
    });
    console.log(`velocityAt error ${worst.toFixed(3)} m/s, surface error ${(off * 1000).toFixed(1)} mm`);
    expect(pillar.state).toBe('broken'); expect(worst).toBeLessThan(0.15); expect(off).toBeLessThan(0.05);
  });
  test('drums settle on the ground, can be stood on, and everything resets', () => {
    const { destruction, world } = setup(), pillar = destruction.addPillar('p', { base: v(), toward: { x: 1, z: 0 } });
    pillar.hit(v(0, 25, 0), v(pillar.impulseToTopple(v(0, 25, 0)) * 1.1));
    let danger = 0, landed = 0, slept = 0;
    run(destruction, 40, (t) => {
      danger = Math.max(danger, destruction.dangerous(v(15, 1, 0), 2)?.speed ?? 0);
      if (!landed && pillar.state === 'broken') landed = t;
      if (landed && !slept && count(destruction.bodies, AWAKE) === 0) slept = t;
      return slept > 0;
    });
    const extent: string[] = [], hit = makeHit(); let standable = 0;
    for (const frame of pillar.frames.slice(1)) {
      const p = v().setFromMatrixPosition(frame.matrix); extent.push(p.x.toFixed(1)); expect(p.y).toBeGreaterThan(1.2); expect(frame.velocityAt(p, v()).length()).toBe(0);
      if (world.raycast(v(p.x, 12, p.z), v(0, -1, 0), 20, hit) && hit.frame === frame) standable++;
    }
    const sideways = pillar.frames.slice(1).map((f) => Math.abs(f.matrix.elements[14]!)); expect(Math.max(...sideways)).toBeGreaterThan(1.5);
    console.log(`asleep ${(slept - landed).toFixed(1)} s after landing; drums at x = ${extent.join(' ')}; most dangerous ${danger.toFixed(1)} m/s`);
    expect(slept - landed).toBeLessThan(12); expect(slept).toBeGreaterThan(0); expect(standable).toBe(pillar.frames.length - 1); expect(danger).toBeGreaterThan(8);
    destruction.reset(); expect(pillar.state).toBe('intact');
    expect(world.raycast(v(-10, 15, 0), v(1, 0, 0), 20, hit)).toBe(true); expect(hit.frame).toBe(pillar.frame);
  });
});

describe('campanile top', () => {
  test('loosens from the hit outward, tips, falls, breaks, resets', () => {
    const { destruction, world, breaks } = setup(); wall(world, 0, 20, 0, 8, 40, 8);
    const tower = destruction.addTower('t', { base: v(0, 40, 0) });
    tower.hit(v(4, 45, 0), v(-3e4, 0, 0)); run(destruction, 1); expect(tower.state).toBe('intact');
    const at = v(4.2, 45, 0.5); tower.hit(at, v(-6e5, 0, 0));
    let highest = 0, energy = totalEnergy(destruction.bodies), rise = 0;
    let tilted = 0, fell = 0, broke = 0, slept = 0, lowest = 1; const up = v();
    run(destruction, 40, (t) => {
      up.set(0, 1, 0).transformDirection(tower.platform.frame.matrix); if (tower.state !== 'broken') lowest = Math.min(lowest, up.y);
      if (tower.state !== 'broken') { highest = Math.max(highest, tower.platform.frame.matrix.elements[13]!); const now = totalEnergy(destruction.bodies); rise = Math.max(rise, now - energy); energy = Math.min(energy, now); }
      if (!tilted && up.y < 0.995) tilted = t;
      if (!fell && tower.platform.frame.bodyId >= 0) fell = t;
      if (!broke && tower.state === 'broken') broke = t;
      if (broke && !slept && count(destruction.bodies, AWAKE) === 0) slept = t;
      return slept > 0;
    });
    const order = tower.looseOrder.map((i) => tower.blockCentres[i]!.distanceTo(at)); let inversions = 0;
    for (let i = 1; i < order.length; i++) if (order[i]! < order[i - 1]! - 0.15) inversions++;
    console.log(`tilts at ${tilted.toFixed(2)} s, falls free at ${fell.toFixed(2)} s, breaks at ${broke.toFixed(2)} s, asleep ${(slept - broke).toFixed(1)} s later; order inversions ${inversions}/${order.length}; breaks ${breaks.map((b) => b.size.toFixed(1))}`);
    console.log(`platform never above ${highest.toFixed(2)} m (rests at 49.40), largest energy rise ${((rise / energy) * 100).toFixed(3)} %`);
    expect(highest).toBeLessThan(49.6);
    expect(order.length).toBe(60); expect(inversions).toBe(0); expect(tilted).toBeGreaterThan(0); expect(fell).toBeGreaterThan(tilted); expect(broke).toBeGreaterThan(fell); expect(slept - broke).toBeLessThan(12);
    destruction.reset(); run(destruction, 1); expect(tower.state).toBe('intact');
    const hit = makeHit(); expect(world.raycast(v(0, 60, 0), v(0, -1, 0), 30, hit)).toBe(true); expect(hit.frame).toBe(tower.platform.frame); expect(hit.point.y).toBeCloseTo(49.8, 3);
  });

  test('custom ring crown peels off along courses, falls 45 m, settles cleanly without overlap, and resets', () => {
    const { destruction, world, breaks } = setup();
    // Cylindrical tower shaft beneath the parapet up to y = 48.96 (r = 6.12 m, matching the campanile)
    const shaft = new CylinderGeometry(6.12, 6.12, 48.96, 24);
    shaft.translate(0, 24.48, 0);
    world.add(new Collider(shaft, { material: 'stone' }));
    const blocks: CrumbleBlockSpec[] = [];
    const radius = 5.38, up = v(0, 1, 0);
    // Course 0: 9 sill blocks around 300 deg; Course 1: 7 piers; Course 2: 3 arch lintels (19 blocks total)
    for (let i = 0; i < 9; i++) {
      const a = ((-60 + i * 34) * Math.PI) / 180;
      const out = v(Math.sin(a), 0, Math.cos(a));
      blocks.push({ centre: v(out.x * radius, 49.42, out.z * radius), quaternion: new Quaternion().setFromAxisAngle(up, a), size: v(2.8, 0.94, 1.65), course: 0, outward: out });
    }
    for (let i = 0; i < 7; i++) {
      const a = ((-67.5 + i * 45) * Math.PI) / 180;
      const out = v(Math.sin(a), 0, Math.cos(a));
      blocks.push({ centre: v(out.x * radius, 50.95, out.z * radius), quaternion: new Quaternion().setFromAxisAngle(up, a), size: v(2.0, 2.0, 1.65), course: 1, outward: out });
    }
    for (const deg of [0, 45, 135]) {
      const a = (deg * Math.PI) / 180;
      const out = v(Math.sin(a), 0, Math.cos(a));
      blocks.push({ centre: v(out.x * radius, 51.55, out.z * radius), quaternion: new Quaternion().setFromAxisAngle(up, a), size: v(2.1, 1.15, 1.65), course: 2, outward: out });
    }
    const crown = destruction.addTower('crown', { base: v(0, 48.96, 0), blocks, platform: false, staticColliders: false });
    expect(crown.bodyIds.length).toBe(19);
    expect(crown.frames.length).toBe(0);
    expect(crown.colliders.length).toBe(0);
    for (const id of crown.bodyIds) expect(destruction.bodies.state[id]).toBe(KINEMATIC);

    crown.hit(v(5.4, 50.5, 0), v(-1.2e6, 0, 0));
    let firstFall = 0, firstImpact = 0, settled = 0;
    const p = v();
    run(destruction, 25, (t) => {
      if (!firstFall && crown.looseOrder.length > 0) firstFall = t;
      if (!firstImpact && crown.looseOrder.length > 0) {
        for (const id of crown.bodyIds) if (destruction.bodies.getPosition(id, p).y < 2.2) { firstImpact = t; break; }
      }
      if (!settled && crown.state === 'broken') settled = t;
      return settled > 0;
    });
    const fallDuration = firstImpact - firstFall;
    const settledPos: Vector3[] = [];
    for (const id of crown.bodyIds) {
      const pos = destruction.bodies.getPosition(id, new Vector3());
      settledPos.push(pos);
      expect(destruction.bodies.state[id]).toBe(ASLEEP);
      expect(pos.y).toBeLessThan(4.5); // none stranded on the +48.96 roof
      expect(pos.y).toBeGreaterThan(0.2); // none fell through the ground
    }
    let minGap = Infinity;
    for (let i = 0; i < settledPos.length; i++) for (let j = i + 1; j < settledPos.length; j++) minGap = Math.min(minGap, settledPos[i]!.distanceTo(settledPos[j]!));
    console.log(`custom crown: first fall ${firstFall.toFixed(2)} s, first impact ${firstImpact.toFixed(2)} s (fall ${fallDuration.toFixed(2)} s), settled ${settled.toFixed(2)} s, min centre spacing ${minGap.toFixed(2)} m`);
    expect(crown.looseOrder.length).toBe(19);
    expect(fallDuration).toBeGreaterThan(2.6);
    expect(fallDuration).toBeLessThan(3.6);
    expect(minGap).toBeGreaterThan(0.95);
    expect(breaks.length).toBeGreaterThanOrEqual(1);

    // Reset puts every block cleanly back at its intact kinematic seat
    destruction.reset();
    expect(crown.state).toBe('intact');
    for (let i = 0; i < crown.bodyIds.length; i++) {
      const id = crown.bodyIds[i]!;
      expect(destruction.bodies.state[id]).toBe(KINEMATIC);
      expect(destruction.bodies.getPosition(id, p).distanceTo(blocks[i]!.centre)).toBeLessThan(1e-4);
    }
  });
});

describe('lintel', () => {
  test('cracks after standing or steps, warns, drops, settles', () => {
    for (const cause of ['player', 'creature'] as const) {
      const { destruction, world, breaks } = setup(); wall(world, -7, 14, 0, 3, 28, 3); wall(world, 7, 14, 0, 3, 28, 3);
      const lintel = destruction.addLintel('l', { from: v(-7, 28, 0), to: v(7, 28, 0) });
      let cracked = 0, fell = 0, broken = 0;
      for (let k = 0; k < 30 * 120 && !broken; k++) {
        const t = k * STEP;
        if (cause === 'creature' && k % 180 === 0) destruction.footstep(v(10, 0, 8), 0.3, 1);
        destruction.step(STEP, cause === 'player' ? lintel.frames[0]! : null);
        if (!cracked && lintel.state === 'cracking') cracked = t; if (!fell && lintel.state === 'falling') fell = t; if (lintel.state === 'broken') broken = t;
      }
      const heights = lintel.frames.map((f) => f.matrix.elements[13]!.toFixed(2));
      console.log(`${cause}: cracks ${cracked.toFixed(2)} s, falls ${fell.toFixed(2)} s, at rest ${broken.toFixed(2)} s, half heights ${heights}`);
      expect(cracked).toBeGreaterThan(1); expect(fell - cracked).toBeCloseTo(1.1, 1); expect(broken).toBeGreaterThan(fell); expect(broken - fell).toBeLessThan(14); expect(breaks.length).toBeGreaterThanOrEqual(2);
      destruction.reset(); expect(lintel.state).toBe('intact');
    }
  });
  test('recovers when left alone', () => {
    const { destruction } = setup(), lintel = destruction.addLintel('l', { from: v(-7, 28, 0), to: v(7, 28, 0) });
    for (let k = 0; k < 360; k++) destruction.step(STEP, lintel.frames[1]!);
    expect(lintel.stress).toBeGreaterThan(0.7); run(destruction, 25); expect(lintel.stress).toBe(0); expect(lintel.state).toBe('intact');
  });
});

describe('emitters', () => {
  test('chips inherit the velocity of the moving part', () => {
    const { destruction } = setup(), frame = new Frame('shin'); frame.reset(new Matrix4().makeTranslation(0, 20, 0)); frame.advance(new Matrix4().makeTranslation(9 * STEP, 20, 0), STEP);
    const made = destruction.emitters.shedChips(frame, v(1, 22, 0), v(0, 0, 1), 60); let mean = 0;
    for (let i = 0; i < 700; i++) if (destruction.bodies.state[i] !== FREE) mean += destruction.bodies.getVelocity(i, v()).x / made;
    expect(made).toBe(60); expect(mean).toBeGreaterThan(8.3); expect(mean).toBeLessThan(9.7);
  });
  test('footstep throws a closed ring outward', () => {
    const { destruction } = setup(), yaw = 0.7, centre = v(5, 0, -3); destruction.footstep(centre, yaw, 1);
    const sectors = new Set<number>(), p = v(), velocity = v(); let outward = 0, n = 0, inside = 0;
    for (let i = 0; i < 700; i++) if (destruction.bodies.state[i] !== FREE) {
      n++; destruction.bodies.getPosition(i, p).sub(centre); destruction.bodies.getVelocity(i, velocity);
      if (velocity.x * p.x + velocity.z * p.z > 0) outward++;
      const x = p.x * Math.cos(yaw) - p.z * Math.sin(yaw), z = p.x * Math.sin(yaw) + p.z * Math.cos(yaw);
      if (Math.abs(x) < 3 && Math.abs(z) < 5.5) inside++;
      sectors.add(Math.floor((Math.atan2(z / 6.5, x / 3.5) + Math.PI) / (Math.PI / 8)));
    }
    let highest = 0; run(destruction, 12, () => { for (let i = 0; i < 700; i++) if (destruction.bodies.state[i] === AWAKE) highest = Math.max(highest, destruction.bodies.getPosition(i, p).y); });
    console.log(`ring: ${n} pieces, ${outward} outward, ${sectors.size}/16 sectors, highest ${highest.toFixed(2)} m, asleep ${count(destruction.bodies, ASLEEP)}`);
    expect(outward / n).toBeGreaterThan(0.9); expect(inside).toBe(0); expect(sectors.size).toBeGreaterThanOrEqual(15); expect(count(destruction.bodies, AWAKE)).toBe(0);
  });
  test('a plate breaks once into 3-6 pieces', () => {
    for (let k = 0; k < 12; k++) {
      const { destruction, breaks } = setup(); let pieces = 0; const shatter = destruction.emitters.shatter.bind(destruction.emitters);
      destruction.emitters.shatter = (id, wanted) => (pieces = shatter(id, wanted));
      for (let skip = 0; skip < k * 3; skip++) destruction.random.next();
      destruction.emitters.plateBreak(null, v(0, 14, 0), upright, 4, 5, 0.6, v(1, 0, 2)); run(destruction, 14);
      expect(breaks.length).toBe(1); expect(pieces).toBeGreaterThanOrEqual(3); expect(pieces).toBeLessThanOrEqual(6); expect(count(destruction.bodies, AWAKE)).toBe(0);
    }
  });
});

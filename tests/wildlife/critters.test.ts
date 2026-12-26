import { describe, expect, test } from 'bun:test';
import { Vector3 } from 'three';
import { Critters, FISH, HARE_LEG, HARE_POSE_SIZE, HarePose, HareState, InsectKind } from '../../src/world/wildlife/critters';
import { createEventBus } from '../../src/core/events';
import { createValley, DT, percentile, resetWind, valleyHeight } from './puppet';

const fresh = (seed = 23) => { resetWind(); const world = createValley(); return { world, critters: new Critters(world, { seed }) }; };

describe('critters', () => {
  test('insects: sparse, only from walking in grass, ballistic, gone after a while', () => {
    const { critters } = fresh(), player = new Vector3(-60, 0, 100);
    const still = () => { player.y = valleyHeight(player.x, player.z); critters.update(DT, player); };
    for (let i = 0; i < 600; i++) still();
    expect(critters.insectActive.some((a) => a === 1)).toBe(false);
    let flushed = 0, most = 0, height = 0; const was = new Uint8Array(40), kinds = [0, 0];
    for (let i = 0; i < 120 * 20; i++) {
      player.x += 5.5 * DT; still();
      let active = 0;
      critters.insectActive.forEach((a, k) => {
        if (a) { active++; const o = k * 3, p = critters.insectPosition; height = Math.max(height, p[o + 1] - valleyHeight(p[o], p[o + 2])); expect(p[o + 1] - valleyHeight(p[o], p[o + 2])).toBeGreaterThan(-0.01); }
        if (a && !was[k]) { flushed++; kinds[critters.insectKind[k]]++; } was[k] = a;
      });
      most = Math.max(most, active);
    }
    console.log(`insects: ${flushed} in 110 m (${kinds[InsectKind.grasshopper]} grasshoppers, ${kinds[InsectKind.moth]} moths), at most ${most} at once, highest ${height.toFixed(2)} m`);
    expect(flushed).toBeGreaterThan(10); expect(flushed).toBeLessThan(60); expect(most).toBeLessThan(16); expect(height).toBeLessThan(3);
    for (let i = 0; i < 120 * 7; i++) still();
    expect(critters.insectActive.some((a) => a === 1)).toBe(false);
    player.set(-25, 0, -15); const before = critters.insectActive.slice(); // lake: nothing
    for (let i = 0; i < 1200; i++) { player.x += 4 * DT; still(); }
    expect(critters.insectActive).toEqual(before);
  });

  test('fish stay in water and flee a ripple as it reaches them', () => {
    const { critters, world } = fresh();
    expect(critters.fishCount).toBe(FISH);
    let dry = 0, calmSpeed = 0;
    const check = () => { for (let i = 0; i < critters.fishCount; i++) { const o = i * 3, p = critters.fishPosition, bed = valleyHeight(p[o], p[o + 2]), top = world.waterHeight(p[o], p[o + 2]); if (!(p[o + 1] > bed && p[o + 1] < top)) dry++; } };
    for (let i = 0; i < 120 * 40; i++) { critters.update(DT, null); if (i % 20 === 0) check(); calmSpeed = Math.max(calmSpeed, ...critters.fishSpeed); }
    const start = critters.fishPosition.slice(), source = new Vector3(start[0] + 0.8, 0, start[2]);
    const distance = (a: Float32Array, i: number) => Math.hypot(a[i * 3] - source.x, a[i * 3 + 2] - source.z);
    const close = [...Array(critters.fishCount).keys()].filter((i) => distance(start, i) < 5);
    critters.ripple(source, 1);
    const reached = new Map<number, number>(); let fastest = 0;
    for (let i = 0; i < 120 * 2; i++) { critters.update(DT, null); check(); for (const f of close) { fastest = Math.max(fastest, critters.fishSpeed[f]); if (critters.fishSpeed[f] > 0.8 && !reached.has(f)) reached.set(f, i * DT); } }
    const gained = close.map((i) => distance(critters.fishPosition, i) - distance(start, i));
    console.log(`fish: calm max ${calmSpeed.toFixed(2)} m/s, ${reached.size}/${close.length} fled at up to ${fastest.toFixed(1)} m/s, median gain ${percentile(gained, 0.5).toFixed(2)} m in 2 s, first ${Math.min(...reached.values()).toFixed(2)} s, last ${Math.max(...reached.values()).toFixed(2)} s`);
    expect(dry).toBe(0); expect(calmSpeed).toBeLessThan(0.6); expect(close.length).toBeGreaterThan(3); expect(reached.size).toBe(close.length);
    expect(percentile(gained, 0.5)).toBeGreaterThan(0.7);
  });

  test('dragonflies hover and dart above the water', () => {
    const { critters } = fresh(); expect(critters.dragonflyCount).toBeGreaterThan(4);
    let hovering = 0, total = 0, fastest = 0;
    for (let i = 0; i < 120 * 40; i++) {
      critters.update(DT, null);
      for (let k = 0; k < critters.dragonflyCount; k++) {
        const o = k * 3, p = critters.dragonflyPosition, q = critters.dragonflyPrevious, v = Math.hypot(p[o] - q[o], p[o + 1] - q[o + 1], p[o + 2] - q[o + 2]) / DT;
        total++; if (v < 0.5) hovering++; fastest = Math.max(fastest, v);
        expect(p[o + 1]).toBeGreaterThan(Math.max(0, valleyHeight(p[o], p[o + 2])) + 0.1);
      }
    }
    for (const angle of [...critters.dragonflyYaw, ...critters.dragonflyTilt]) expect(Number.isFinite(angle)).toBe(true);
    console.log(`dragonflies: ${critters.dragonflyCount}, hovering ${(100 * hovering / total).toFixed(0)} %, fastest ${fastest.toFixed(1)} m/s`);
    expect(hovering / total).toBeGreaterThan(0.35); expect(hovering / total).toBeLessThan(0.9); expect(fastest).toBeLessThan(12);
  });

  test('hares watch, bolt, stay in the meadow, and hide from the creature', () => {
    const { critters } = fresh(), player = new Vector3(critters.harePosition[0], 0, critters.harePosition[2] + 40);
    for (let i = 0; i < 240; i++) critters.update(DT, player);
    expect([...critters.hareState]).toEqual([HareState.watch, HareState.watch]);
    const angle = critters.hareYaw[0] + critters.harePose[HarePose.headYaw], to = Math.atan2(player.x - critters.harePosition[0], player.z - critters.harePosition[2]);
    expect(Math.cos(angle - to)).toBeGreaterThan(0.95); // really looking at the player
    expect(critters.harePose[HarePose.upright]).toBeGreaterThan(0.9);
    // Chase hare 0 for a minute.
    let fastest = 0, turn = 0, ran = 0, closest = Infinity;
    for (let i = 0; i < 120 * 50; i++) {
      const dx = critters.harePosition[0] - player.x, dz = critters.harePosition[2] - player.z, d = Math.hypot(dx, dz);
      player.x += (dx / d) * 6 * DT; player.z += (dz / d) * 6 * DT; player.y = valleyHeight(player.x, player.z);
      const yaw = critters.hareYaw[0]; critters.update(DT, player);
      const v = critters.hareSpeed[0]; fastest = Math.max(fastest, v); closest = Math.min(closest, d); if (critters.hareState[0] === HareState.run) ran++;
      turn = Math.max(turn, Math.abs(Math.atan2(Math.sin(critters.hareYaw[0] - yaw), Math.cos(critters.hareYaw[0] - yaw))) / DT * v);
      expect(critters.harePosition[2]).toBeGreaterThan(58);
      expect(Number.isFinite(critters.harePosition[0] + critters.harePose[HarePose.lift])).toBe(true);
    }
    console.log(`hare: top ${fastest.toFixed(1)} m/s, ran ${(ran / 60).toFixed(0)} % of the chase... closest ${closest.toFixed(1)} m, hardest turn ${turn.toFixed(1)} m/s2`);
    expect(fastest).toBeGreaterThan(9); expect(closest).toBeGreaterThan(1.5); expect(turn).toBeLessThan(13);

    const other = fresh().critters, bus = createEventBus(); other.bind(bus);
    bus.emit('creature/footstep', { position: new Vector3(other.harePosition[0] + 30, 0, other.harePosition[2]), foot: 'L', impact: 1, material: 'grass' });
    for (let i = 0; i < 120; i++) other.update(DT, null);
    expect([...other.hareState]).toEqual([HareState.hide, HareState.hide]);
    expect(other.harePose[HarePose.crouch]).toBeGreaterThan(0.95); expect(other.hareHidden[0]).toBeGreaterThan(0.8);
  });

  test('hare gait: planted feet do not slide, flights are ballistic', () => {
    const { critters } = fresh(), player = new Vector3(critters.harePosition[0] + 5, 0, critters.harePosition[2]);
    let slip = 0, checks = 0, lastFoot = 0, wasDown = false, highest = 0, airborne = 0, total = 0; const strides: number[] = [];
    for (let i = 0; i < 120 * 4; i++) {
      critters.update(DT, player);
      const pose = critters.harePose, speed = critters.hareSpeed[0], down = pose[HarePose.hindContact] === 1;
      if (speed > 5) {
        const foot = Math.tan(pose[HarePose.hindLeg]) * HARE_LEG;
        if (down && wasDown) { const v = (foot - lastFoot) / DT + speed; if (pose[HarePose.gaitPhase] > 0.03) { slip = Math.max(slip, Math.abs(v) / speed); checks++; } }
        lastFoot = foot; total++; if (!down && pose[HarePose.foreContact] === 0) airborne++; highest = Math.max(highest, pose[HarePose.lift]); strides.push(pose[HarePose.stride]);
      }
      wasDown = down && speed > 5;
    }
    console.log(`gait: slip ${(slip * 100).toFixed(1)} % of speed (${checks} checks), airborne ${(100 * airborne / total).toFixed(0)} %, bounce ${(highest * 100).toFixed(1)} cm, longest stride ${Math.max(...strides).toFixed(2)} m`);
    expect(checks).toBeGreaterThan(10); expect(slip).toBeLessThan(0.15); expect(highest).toBeLessThan(0.3); expect(Math.max(...strides)).toBeLessThan(4.2);
    expect(critters.harePose.length).toBe(2 * HARE_POSE_SIZE);
  });

  test('deterministic and cheap', () => {
    const run = () => {
      const { critters } = fresh(9), player = new Vector3(-60, 0, 100), times: number[] = [];
      for (let i = 0; i < 2400; i++) { player.x += 5 * DT; player.y = valleyHeight(player.x, player.z); const t = performance.now(); critters.update(DT, player); times.push(performance.now() - t); }
      return { p: critters.insectPosition, h: critters.harePose, f: critters.fishPosition, times };
    };
    const a = run(), b = run(); expect(a.p).toEqual(b.p); expect(a.h).toEqual(b.h); expect(a.f).toEqual(b.f);
    console.log(`critters: mean ${(b.times.reduce((x, y) => x + y, 0) / b.times.length).toFixed(3)} ms per step`);
  });
});

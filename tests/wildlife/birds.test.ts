import { describe, expect, test } from 'bun:test';
import { Vector3 } from 'three';
import { createEventBus } from '../../src/core/events';
import { BirdActivity, BirdMode, Birds } from '../../src/world/wildlife/birds';
import { createCreatureCapsules } from '../../src/world/wildlife/capsules';
import { Random } from '../../src/world/wildlife/random';
import { createCreatureRoosts } from '../../src/world/wildlife/roosts';
import { createValley, DT, percentile, Puppet, resetWind } from './puppet';

function setup(seed = 7, walking = true) {
  resetWind();
  const world = createValley(), puppet = new Puppet(walking), roosts = createCreatureRoosts(puppet.frame, new Random(3));
  return { puppet, roosts, birds: new Birds(world, createCreatureCapsules(puppet.frame), roosts, { seed, sortieInterval: 1e6 }) };
}

describe('birds', () => {
  test('scatter is a wave: farther birds leave later, everyone reacts in their own time', () => {
    const { puppet, birds } = setup();
    for (let i = 0; i < 240; i++) { puppet.step(DT); birds.update(DT, null); }
    // From one shoulder, so the front has some way to travel.
    const source = new Vector3(6, 3, 0).applyMatrix4(puppet.frame('clavL').matrix), distance: number[] = [], delay: number[] = [], began = birds.time;
    const perched = [...birds.mode.keys()].filter((i) => birds.mode[i] === BirdMode.perched), d0 = perched.map((i) => source.distanceTo(new Vector3().fromArray(birds.position, i * 3)));
    birds.scatter(source, 1);
    for (let i = 0; i < 360; i++) { puppet.step(DT); birds.update(DT, null); }
    perched.forEach((i, k) => { if (birds.launchedAt[i] >= began) { distance.push(d0[k]); delay.push(birds.launchedAt[i] - began); } });
    const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
    const near = mean(delay.filter((_, k) => distance[k] < 7)), far = mean(delay.filter((_, k) => distance[k] > 14));
    console.log(`wave: ${delay.length}/${perched.length} left, near ${near.toFixed(2)} s, far ${far.toFixed(2)} s, last ${Math.max(...delay).toFixed(2)} s`);
    expect(delay.length).toBe(perched.length);
    expect(Math.min(...delay)).toBeGreaterThan(0.05);
    expect(far - near).toBeGreaterThan(0.15);
    expect(Math.max(...delay)).toBeLessThan(2);
    expect(new Set(delay.map((d) => d.toFixed(3))).size).toBeGreaterThan(30);
  });

  test('perched birds are glued to the walking body', () => {
    const { puppet, birds, roosts } = setup();
    const local = new Map<number, Vector3>(), now = new Vector3(); let worst = 0, checks = 0;
    for (let i = 0; i < 120 * 20; i++) {
      puppet.step(DT); birds.update(DT, null);
      for (let b = 0; b < birds.count; b++) {
        if (birds.mode[b] !== BirdMode.perched || birds.activity[b] === BirdActivity.hop || birds.time - birds.landedAt[b] < 1) { local.delete(b); continue; }
        now.fromArray(birds.position, b * 3).applyMatrix4(puppet.frame(roosts[birds.roostOf[b]].frame!.id).inverse);
        const known = local.get(b);
        if (known) { worst = Math.max(worst, known.distanceTo(now)); checks++; } else local.set(b, now.clone());
      }
    }
    console.log(`perched drift ${(worst * 1000).toFixed(3)} mm over ${checks} checks`);
    expect(checks).toBeGreaterThan(100000);
    expect(worst).toBeLessThan(0.01);
  });

  test('a violent shake, a close player and a structure break each scatter; an ordinary walk and a far step do not', () => {
    const count = (b: Birds) => b.mode.reduce((n, m) => n + (m === BirdMode.perched ? 1 : 0), 0);
    const calm = setup(); const start = count(calm.birds);
    for (let i = 0; i < 120 * 10; i++) { calm.puppet.step(DT); calm.birds.update(DT, null); }
    expect(count(calm.birds)).toBeGreaterThanOrEqual(start - 1);
    calm.birds.scatter(new Vector3().setFromMatrixPosition(calm.puppet.frame('footL').matrix), 0.16);
    for (let i = 0; i < 120; i++) { calm.puppet.step(DT); calm.birds.update(DT, null); }
    expect(count(calm.birds)).toBeGreaterThanOrEqual(start - 1);

    const shaken = setup();
    for (let i = 0; i < 180; i++) { const t = i * DT; shaken.puppet.shake.set(0.8 * Math.sin(t * 6) * Math.min(1, t * 2), 0, 0); shaken.puppet.step(DT); shaken.birds.update(DT, null); }
    expect(count(shaken.birds)).toBeLessThan(start * 0.1);

    const visited = setup(), player = new Vector3(0, 3.4, 0);
    const events = createEventBus(); let announced = 0; events.on('world/birdsScatter', () => { announced++; }); visited.birds.bind(events);
    for (let i = 0; i < 240; i++) { visited.puppet.step(DT); player.set(6, 4, 0).applyMatrix4(visited.puppet.frame('clavL').matrix); visited.birds.update(DT, player); }
    for (let b = 0; b < visited.birds.count; b++) if (visited.birds.mode[b] === BirdMode.perched) expect(player.distanceTo(new Vector3().fromArray(visited.birds.position, b * 3))).toBeGreaterThan(5);
    expect(announced).toBeGreaterThan(0);

    const broken = setup(); const bus = createEventBus(); broken.birds.bind(bus);
    bus.emit('world/structureBreak', { position: new Vector3().setFromMatrixPosition(broken.puppet.frame('chest').matrix), size: 5 });
    for (let i = 0; i < 300; i++) { broken.puppet.step(DT); broken.birds.update(DT, null); }
    expect(count(broken.birds)).toBeLessThan(start * 0.1);
  });

  test('is deterministic, and costs little', () => {
    const run = () => {
      const { puppet, birds } = setup(5); const times: number[] = [];
      for (let i = 0; i < 120 * 20; i++) {
        puppet.step(DT); if (i === 240) birds.scatter(new Vector3().setFromMatrixPosition(puppet.frame('bell').matrix), 1);
        const t = performance.now(); birds.update(DT, null); times.push(performance.now() - t);
      }
      return { position: birds.position, orientation: birds.orientation, times: times.slice(1200) };
    };
    const a = run(), b = run();
    expect(a.position).toEqual(b.position); expect(a.orientation).toEqual(b.orientation);
    const mean = b.times.reduce((x, y) => x + y, 0) / b.times.length;
    console.log(`140 birds in the air: mean ${mean.toFixed(3)} ms, p99 ${percentile(b.times, 0.99).toFixed(3)} ms per step`);
    expect(mean).toBeLessThan(0.8);
  });
});

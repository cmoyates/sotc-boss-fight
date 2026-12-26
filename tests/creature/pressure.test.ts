import { expect, test } from 'bun:test';
import { dt, fixture } from './fixture';
import { makeHit } from '../../src/physics/world';
import { attacks, pressure, ride } from './pressure';

for (const [mood, bone] of attacks) {
  test(mood + ' on ' + bone + ' warns, loads the hold and leaves a braced climber a respite', () => {
    for (const moving of [false, true]) {
      const sample = pressure(mood, bone, moving, moving ? 1 : 0);
      expect(sample.warning).toBeWithin(1.2, 2.5);
      expect(sample.duration).toBeWithin(2, 5);
      expect(sample.peak).toBeWithin(10, 27);
      expect(sample.raw).toBeLessThan(45);
      expect(sample.respite).toBeWithin(12, 25);
      const waiting = ride(sample.velocities, true);
      expect(waiting.causes).toEqual([]);
      expect(waiting.mode).toBe('climb');
      expect(waiting.stamina).toBeGreaterThan(0);
      if (mood === 'shake' && bone !== 'chest') {
        const pushing = ride(sample.velocities, false);
        expect(pushing.causes.slice(0, 2)).toEqual(['slip', 'thrown']);
      }
    }
  });
}

test('losing a rider during a stamp leaves the recoil in the original knee', () => {
  const { creature, player, senses, brain, rig } = fixture();
  player.support = makeHit();
  player.support.frame = creature.view.frame('shinL');
  player.mode = 'climb';
  senses.touch = 'shinL';
  creature.force('stomp');
  while (brain.elapsed < brain.anticipation + 1.1) creature.step(dt);
  expect(Math.abs(brain.resistance.knees.L.value)).toBeGreaterThan(0.1);
  const before = rig.ordered.map(bone => bone.frame.angularVelocity.clone());
  player.support.frame = creature.view.frame('shinR');
  senses.touch = 'shinR';
  creature.force(null);
  creature.step(dt);
  rig.ordered.forEach((bone, index) => {
    expect(before[index].distanceTo(bone.frame.angularVelocity) / dt, bone.spec.name).toBeLessThan(28);
  });
  creature.dispose();
});

test('the injured Tenor keeps both feet planted while recovering from a stamp', () => {
  for (const guarding of [false, true]) {
    const { creature, player, brain, gait } = fixture();
    creature.setDrawn('knee');
    if (guarding) creature.setDrawn('shoulder');
    creature.force('dormant');
    for (let tick = 0; tick < 5 / dt; tick++) creature.step(dt);
    player.support = makeHit();
    player.support.frame = creature.view.frame('shinR');
    player.mode = 'climb';
    player.relativeVelocity.x = 1;
    creature.step(dt);
    creature.force('stomp');
    expect(brain.anticipation).toBeWithin(2.3, 2.5);
    for (let tick = 0; tick < 7 / dt; tick++) creature.step(dt);
    creature.force(null);
    const respite = brain.respite;
    expect(respite).toBeWithin(12, 25);
    let planted = 0, repeated = false;
    for (let tick = 0; tick < Math.floor(respite / dt); tick++) {
      creature.step(dt);
      repeated ||= brain.defending;
      if (brain.drive.lock && gait.feet.L.planted && gait.feet.R.planted) planted += dt;
    }
    expect(repeated).toBe(false);
    expect(planted).toBeGreaterThan(guarding ? 8 : 15);
    creature.dispose();
  }
});

test('the last climb has a longer warning and a sustained, survivable backwards heave', () => {
  for (const bone of ['neck1', 'yoke', 'head']) for (const moving of [false, true]) {
    const sample = pressure('reach', bone, moving, 1, true);
    expect(sample.warning).toBeWithin(2, 2.5);
    expect(sample.duration).toBeWithin(4.5, 5);
    expect(sample.peak).toBeWithin(10, 27);
    expect(ride(sample.velocities, true).causes).toEqual([]);
  }
});

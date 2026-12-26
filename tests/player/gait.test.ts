import { expect, test } from 'bun:test';
import { Vector3 } from 'three';
import { createPlayer } from '../../src/player';
import { BONE_INDEX } from '../../src/player/skeleton';
import { DT, Rehearsal, press } from './helpers';

const start = () => {
  const rehearsal = new Rehearsal(), player = createPlayer({ world: rehearsal.world, events: rehearsal.events, scene: null });
  player.teleport(new Vector3(), 0);
  return player;
};

/** Furthest the ball of a foot strays from where it came down, within any one stance. */
const worstSlide = (input: Parameters<typeof press>[0]) => {
  const player = start(), marks = [new Vector3(), new Vector3()], planted = [false, false], toes = [BONE_INDEX.toeL, BONE_INDEX.toeR];
  let worst = 0;
  for (let i = 0; i < 1200; i++) {
    player.step(DT, press(input), 0); player.render(1, DT);
    if (i < 480) continue; // up to speed first
    for (const side of [0, 1]) {
      const foot = player.animator.feet[side]!, toe = player.animator.rig.position[toes[side]!]!;
      if (foot.planted && !planted[side]) marks[side]!.copy(toe);
      if (foot.planted && i > 600) worst = Math.max(worst, Math.hypot(toe.x - marks[side]!.x, toe.z - marks[side]!.z));
      planted[side] = foot.planted;
    }
  }
  return worst;
};

test('a planted foot stays put while running', () => {
  expect(worstSlide({ moveY: 1 })).toBeLessThan(0.03);
  expect(worstSlide({ moveY: 1, sprint: true })).toBeLessThan(0.03);
});

test('a planted foot stays put while walking', () => { expect(worstSlide({ moveY: 0.45 })).toBeLessThan(0.045); });

test('the pose never breaks, whatever is pressed', () => {
  const player = start(); let seed = 7; const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let input = press({}), yaw = 0;
  for (let i = 0; i < 6000; i++) {
    if (i % 23 === 0) { input = press({ moveX: random() * 2 - 1, moveY: random() * 2 - 1, jump: random() < 0.3, grip: random() < 0.4, slide: random() < 0.2, sprint: random() < 0.5 }); yaw += random() - 0.5; }
    player.step(DT, input, yaw); player.render(1, DT);
    const rig = player.animator.rig, hips = rig.position[0]!;
    for (let bone = 0; bone < rig.position.length; bone++) {
      const distance = rig.position[bone]!.distanceTo(hips);
      if (!(distance < 2) || !Number.isFinite(rig.rotation[bone]!.w)) throw new Error(`bone ${bone} is ${distance} m from the hips at step ${i} in ${player.controller.mode}`);
    }
  }
});

test('knees swing through, they never flip', () => {
  for (const input of [{ moveY: 0.45 }, { moveY: 1 }, { moveY: 1, sprint: true }]) {
    const player = start(), before = [new Vector3(), new Vector3()], now = new Vector3(); let worst = 0;
    for (let i = 0; i < 900; i++) {
      player.step(DT, press(input), 0); player.render(1, DT);
      const position = player.animator.rig.position;
      for (const [side, thigh, shin] of [[0, BONE_INDEX.thighL, BONE_INDEX.shinL], [1, BONE_INDEX.thighR, BONE_INDEX.shinR]] as const) {
        now.subVectors(position[shin]!, position[thigh]!);
        if (i > 300) worst = Math.max(worst, now.distanceTo(before[side]!));
        before[side]!.copy(now);
      }
    }
    expect(worst).toBeLessThan(0.14);
  }
});

test('a first frame of no time, or of less than none, does not make the Ringer vanish', () => {
  for (const odd of [0, -0.012]) {
    const player = start(); for (let i = 0; i < 4; i++) { player.step(DT, press({}), 0); player.render(1, DT * 2); }
    player.render(1, odd); player.step(DT, press({}), 0); player.render(1, DT * 2);
    for (const joint of player.animator.rig.position) expect(joint.toArray().every(Number.isFinite)).toBe(true);
  }
});

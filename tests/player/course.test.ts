import { describe, expect, test } from 'bun:test';
import { createEventBus } from '../../src/core/events';
import { Course } from '../../src/dev/playground/course';
import { makeHit } from '../../src/physics/world';
import { createPlayer } from '../../src/player';
import { BONE_INDEX } from '../../src/player/skeleton';
import { press } from './helpers';

/** What is drawn on the playground's stations: moves that the contact meter, made for climbing, does not cover. */
const JOINTS = ['head', 'handL', 'handR', 'shinL', 'shinR', 'toeL', 'toeR', 'hips'] as const;
interface Seen { frames: number; /** Deepest any joint gets into the course, and the largest carried offset of the body, in metres. */ depth: number; carried: number; handHeld: number }

function play(station: string, seconds: number, drive: (time: number) => Parameters<typeof press>[0]): { modes: Record<string, Seen>; headToKey: number } {
  const course = new Course(), player = createPlayer({ world: course.world, scene: null, events: createEventBus() }), { animator, controller } = player, hit = makeHit(), modes: Record<string, Seen> = {}; let headToKey = Infinity;
  player.setStays(course.stays); player.teleport(course.stations.find((place) => place.name === station)!.position, 0);
  for (let time = 0; time < seconds; time += 1 / 60) {
    for (let k = 0; k < 2; k++) { course.step(1 / 120); player.step(1 / 120, press(drive(time)), 0); }
    course.render(1); player.render(1, 1 / 60);
    const { mode, airKind, vaultKind } = controller, seen = (modes[mode === 'air' ? airKind : mode === 'vault' ? vaultKind : mode] ??= { frames: 0, depth: 0, carried: 0, handHeld: 0 });
    seen.frames++; seen.carried = Math.max(seen.carried, (animator as unknown as { rootOffset: { length(): number } }).rootOffset.length()); if (animator.hands.some((hand) => hand.planted)) seen.handHeld++;
    for (const joint of JOINTS) if (course.world.closestSurface(animator.rig.position[BONE_INDEX[joint]]!, 0.8, hit)) seen.depth = Math.max(seen.depth, -hit.distance);
    if (mode === 'draw' && controller.modeTime > 0.5) { const head = animator.headPosition.clone().sub(animator.keyPosition).applyQuaternion(animator.keyRotation.clone().invert()); headToKey = Math.min(headToKey, Math.hypot(head.x, head.z)); }
  }
  return { modes, headToKey };
}

describe('drawn on the course', () => {
  test('the wall run and the pull over the top keep every limb out of the wall, and a hand bears the weight', () => {
    const { scramble, hang, mantle } = play('wall', 3.4, (time) => ({ moveY: 1, sprint: true, jump: time > 1.35 })).modes;
    for (const seen of [scramble, hang, mantle]) expect(seen!.depth).toBeLessThan(0.05);
    expect(mantle!.carried).toBeLessThan(0.15); expect(mantle!.handHeld / mantle!.frames).toBeGreaterThan(0.4);
  });
  test('hurdles and steps carry the body once, not twice', () => {
    const { vault } = play('vaults', 3.8, () => ({ moveY: 1, sprint: true })).modes, { step } = play('stairs', 3, () => ({ moveY: 1 })).modes;
    for (const seen of [vault, step]) { expect(seen!.frames).toBeGreaterThan(10); expect(seen!.carried).toBeLessThan(0.15); expect(seen!.depth).toBeLessThan(0.05); }
  });
  test('the key is drawn past the head, not through it', () => {
    expect(play('stay', 6, (time) => ({ moveY: time < 1.3 || time > 2 ? 1 : 0, grip: time > 0.6 })).headToKey).toBeGreaterThan(0.15);
  });
});

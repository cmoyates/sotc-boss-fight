import { Vector3 } from 'three';
import { makeHit } from '../../src/physics/world';
import { dt, fixture } from './fixture';

export const moves = ['brush', 'reach', 'inspect', 'shake', 'stomp', 'scrape'] as const;
export const viewpoints = {
  front: { bone: '', local: new Vector3(0, 0, 25) },
  thigh: { bone: 'thighR', local: new Vector3(0, -6, 6.15) },
  back: { bone: 'chest', local: new Vector3(4, 1, -6.7) },
  yoke: { bone: 'yoke', local: new Vector3(-10, 6, -3.65) },
};
type Viewpoint = keyof typeof viewpoints;
type Move = typeof moves[number];

export function pose(move: Move | 'patrol', view: Viewpoint, moving = false) {
  const stage = fixture(undefined, { circuit: [[0, 0], [0, 150]] });
  const { creature, senses, player } = stage;
  creature.force('patrol');
  creature.params.speed = moving ? 6 : 0;
  for (let tick = 0; tick < 4 / dt; tick++) creature.step(dt);
  creature.params.speed = 0;
  const { bone, local } = viewpoints[view];
  if (bone) {
    player.support = makeHit();
    player.support.frame = creature.view.frame(bone);
    player.mode = 'climb';
    senses.touch = bone;
  }
  function update() {
    player.position.copy(local);
    if (bone) {
      const matrix = creature.view.boneMatrix(bone);
      player.position.applyMatrix4(matrix);
      player.support!.normal.set(0, 0, Math.sign(local.z)).transformDirection(matrix);
    }
    else player.position.add(stage.gait.centre);
    player.headPosition.copy(player.position).y += 1.65;
  }
  update();
  creature.view.distress = 1;
  creature.force(move);
  return { ...stage, update };
}

// Compare with an identical stop, subtracting gait and breathing. The ground
// observer sees a half degree of motion across the knee or hand. A rider feels
// an extra 2 m/s² at the hold through the controller's 22/s acceleration filter.
// Both signals must persist for 100 ms. Release is a conservative danger time.
export function warning(move: Move, view: Viewpoint, moving: boolean) {
  const active = pose(move, view, moving), control = pose('patrol', view, moving);
  const { bone } = viewpoints[view];
  const acceleration = new Vector3(), change = new Vector3(), difference = new Vector3(), last = new Vector3();
  const observed = ['shinL', 'shinR', 'handL', 'handR'];
  let consecutive = 0, warning = 0;
  for (let tick = 0; tick < active.brain.anticipation / dt; tick++) {
    for (const stage of [active, control]) {
      stage.update();
      stage.creature.step(dt);
      stage.update();
    }
    let signal = 0;
    if (bone) {
      active.creature.view.frame(bone).velocityAt(active.player.position, difference);
      control.creature.view.frame(bone).velocityAt(control.player.position, change);
      difference.sub(change);
      acceleration.lerp(change.subVectors(difference, last).divideScalar(dt), 1 - Math.exp(-22 * dt));
      last.copy(difference);
      signal = acceleration.length() / 2;
    } else {
      for (const name of observed) {
        const a = difference.subVectors(active.rig.bones[name].position, active.player.headPosition);
        const b = change.subVectors(control.rig.bones[name].position, control.player.headPosition);
        signal = Math.max(signal, a.angleTo(b) * 360 / Math.PI);
      }
    }
    consecutive = signal >= 1 ? consecutive + 1 : 0;
    if (consecutive >= 12) {
      warning = active.brain.anticipation - active.brain.elapsed;
      break;
    }
  }
  active.creature.dispose();
  control.creature.dispose();
  return warning;
}

if (import.meta.main) {
  for (const move of moves) console.log(move, ...Object.keys(viewpoints).map(view =>
    view + ' ' + [false, true].map(moving => warning(move, view as Viewpoint, moving).toFixed(2)).join('/')));
}

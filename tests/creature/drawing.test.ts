import { expect, test } from 'bun:test';
import { Matrix4, Vector3 } from 'three';
import { BONE_BY_NAME, STAYS } from '../../src/creature/anatomy';
import { box, flatTerrain, press, Rehearsal } from '../player/helpers';
import { dt, fixture } from './fixture';

function heave(velocities: Vector3[], brace: boolean) {
  const rehearsal = new Rehearsal(flatTerrain(-100)), causes: string[] = [];
  const position = new Vector3(), transform = new Matrix4();
  const frame = rehearsal.mover('wall', box(20, 60, 1), 1, () => transform.makeTranslation(position));
  rehearsal.events.on('player/gripLost', event => causes.push(event.cause ?? ''));
  const { player } = rehearsal;
  player.stays = [{ name: 'knee', frame, localPosition: new Vector3(0, 0, 0.5),
    localDirection: new Vector3(0, 0, 1), length: 1.6, progress: 0 }];
  player.teleport(new Vector3(0, -1, 1.1), 0);
  rehearsal.run(1, press({ grip: true, moveY: 1 }));
  expect(player.mode).toBe('draw');
  player.stamina = 0.5;
  for (const velocity of velocities) {
    position.addScaledVector(velocity, dt);
    rehearsal.step(press({ grip: true, moveY: brace ? 0 : 1 }));
  }
  return { causes, mode: player.mode };
}

for (const stay of STAYS) test(stay.name + ' resists at both thirds and rewards hugging the spike', () => {
  const { creature, player, events, brain } = fixture(undefined, { circuit: [[0, 0], [0, 80]] });
  if (stay.name !== 'knee') creature.setDrawn('knee');
  if (stay.name === 'crown') creature.setDrawn('shoulder');
  const frame = creature.view.frame(stay.bone);
  const local = new Vector3(...stay.pos).sub(new Vector3(...BONE_BY_NAME[stay.bone].head));
  const velocity = () => frame.velocityAt(player.position.copy(local).applyMatrix4(frame.matrix), new Vector3());
  player.mode = 'draw';
  velocity();
  for (let tick = 0; tick < 6 / dt; tick++) creature.step(dt);
  let voices = 0;
  events.on('creature/voice', event => { if (event.kind === 'pain') voices++; });
  for (const threshold of [0.33, 0.66]) {
    const initial = velocity(), previous = initial.clone(), acceleration = new Vector3();
    const velocities: Vector3[] = [];
    let load = 0, peak = 0, release = 0, duration = 0;
    for (let tick = 0; tick < 4.5 / dt; tick++) {
      if (tick < 24) creature.pullStay(stay.name, threshold + tick * 0.002);
      creature.step(dt);
      const spasm = brain.resistance.spasm;
      if (!release && Math.abs(spasm.value) > 0.001) release = tick * dt;
      if (release && spasm.active) duration += dt;
      const current = velocity();
      velocities.push(current.clone().sub(initial));
      acceleration.lerp(current.clone().sub(previous).divideScalar(dt), 1 - Math.exp(-22 * dt));
      previous.copy(current);
      load += (acceleration.length() - load) * (1 - Math.exp(-12 * dt));
      peak = Math.max(peak, load);
    }
    expect(release).toBeWithin(0.78, 0.85);
    expect(duration).toBeWithin(1.5, 2.5);
    expect(peak).toBeWithin(14, 24);
    expect(heave(velocities, true)).toEqual({ causes: [], mode: 'draw' });
    expect(heave(velocities, false).causes[0]).toBe('drawBroken');
  }
  expect(voices).toBe(2);
  creature.setDrawn(stay.name);
  expect(brain.resistance.spasm.active).toBe(true);
  creature.dispose();
});

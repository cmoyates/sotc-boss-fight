import { expect, test } from 'bun:test';
import { Vector3 } from 'three';
import type { CreatureMood } from '../../src/contracts';
import { makeHit } from '../../src/physics/world';
import { BONE_BY_NAME, STAYS } from '../../src/creature/anatomy';
import { dt, fixture } from './fixture';

/** Someone holding on to a stay who pulls whenever the creature lets them. Returns what it did in answer. */
function pull(name: 'knee' | 'crown') {
  const { creature, player, senses, events, brain } = fixture(undefined, { circuit: [[0, 0], [0, 80]] });
  if (name === 'crown') { creature.setDrawn('knee'); creature.setDrawn('shoulder'); }
  const stay = STAYS.find((item) => item.name === name)!, frame = creature.view.frame(stay.bone);
  const local = new Vector3(...stay.pos).sub(new Vector3(...BONE_BY_NAME[stay.bone]!.head)), moods: CreatureMood[] = [];
  player.mode = 'draw'; player.support = makeHit(); player.support.frame = frame;
  for (let tick = 0; tick < 6 / dt; tick++) creature.step(dt);
  events.on('creature/mood', ({ to }) => moods.push(to));
  let progress = 0, seconds = 0;
  while (progress < 0.99 && seconds < 90) {
    player.position.copy(local).applyMatrix4(frame.matrix); senses.touch = stay.bone;
    if (!brain.defending && !brain.resistance.spasm.active) creature.pullStay(name, (progress += dt / 13.8));
    creature.step(dt); seconds += dt;
  }
  creature.dispose();
  return { moods, seconds };
}

test('the last stay is refused twice, first with the hand and then with the whole body, and can still be drawn', () => {
  const { moods, seconds } = pull('crown');
  expect(moods.filter((mood) => mood !== 'patrol')).toEqual(['reach', 'shake']);
  expect(seconds).toBeWithin(26, 45);
});

test('the first stay is not', () => {
  expect(pull('knee').moods.filter((mood) => mood !== 'patrol')).toEqual([]);
});

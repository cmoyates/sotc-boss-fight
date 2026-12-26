import type { CreatureMood } from '../../src/contracts';
import type { Stay } from '../../src/creature';
import { dt, fixture } from './fixture';

export const studies: [CreatureMood, number, Stay?][] = [
  ['dormant', 7], ['patrol', 4.3], ['drink', 12], ['rest', 11], ['toll', 4.6], ['watchMoon', 7],
  ['curious', 9], ['inspect', 7], ['wary', 4], ['brush', 5.6], ['shake', 2.85], ['stomp', 3.4],
  ['scrape', 13], ['reach', 6], ['stagger', 1.4], ['kneel', 9], ['shelter', 6], ['surrender', 10],
  ['dying', 19], ['dead', 12], ['patrol', 8, 'knee'], ['patrol', 8, 'shoulder'],
  ['patrol', 10, 'crown'], ['patrol', 27, 'tongue'],
];

export function study([mood, seconds, stay]: typeof studies[number], sample?: (stage: ReturnType<typeof fixture>, time: number) => void) {
  const tower = mood === 'rest' || mood === 'scrape';
  const stage = fixture(undefined, { circuit: tower ? [[-100, -70], [-125, -98]] : [[0, 0], [0, 140]] });
  const { creature, player } = stage;
  player.position.set(0, 0, 34);
  if (mood === 'reach') player.position.set(-3, 52, -6);
  if (mood === 'brush') player.position.set(-6, 13, 0);
  player.headPosition.copy(player.position).y += 1.7;
  creature.force(mood);
  if (stay) creature.setDrawn(stay);
  for (let step = 1; step <= Math.round(seconds / dt); step++) {
    creature.step(dt);
    if (sample && step % 24 === 0) sample(stage, step * dt);
  }
  creature.render(1, dt);
  return stage;
}

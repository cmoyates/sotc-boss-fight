import { expect, test } from 'bun:test';
import { dt, fixture } from './fixture';
import { makeHit } from '../../src/physics/world';

function still() {
  const stage = fixture(undefined, { circuit: [[0, 0], [0, 140]] });
  stage.creature.force('dormant');
  return stage;
}

test('only slow, low players gain concealment in distant grass', () => {
  function sight(grass: boolean, speed: number, height: number) {
    const { player, world, creature, senses } = still();
    world.terrain!.material = () => grass ? 'grass' : 'paving';
    player.position.set(0, 0, 65);
    player.headPosition.set(0, height, 65);
    player.velocity.x = speed;
    creature.step(dt);
    return senses.sight;
  }
  for (const [speed, height, ratio] of [[0, 1, 0.35], [3, 1, 1], [0, 1.7, 1]]) {
    const visible = sight(false, speed, height);
    expect(visible).toBeGreaterThan(0);
    expect(sight(true, speed, height) / visible).toBeCloseTo(ratio);
  }
});

test('the full toll masks new sounds for three seconds, a clink does not', () => {
  function hearing(strength: number, delay: number) {
    const { events, creature } = still();
    events.emit('creature/toll', { strength, position: creature.view.headPosition });
    for (let tick = 0; tick < delay / dt; tick++) creature.step(dt);
    events.emit('player/land', { position: creature.view.centreOfMass, material: 'stone', impact: 5, rolled: false });
    creature.step(dt);
    return creature.view.awareness;
  }
  const clink = hearing(0.17, 0);
  expect(hearing(1, 2.9) / clink).toBeCloseTo(0.3);
  expect(hearing(1, 3.1)).toBeCloseTo(clink, 6);
});

test('inspection gives a climber a respite and only a throw calms the creature', () => {
  const { creature, player, events, brain } = fixture();
  player.support = makeHit();
  player.support.frame = creature.view.frame('handL');
  player.relativeVelocity.x = 3;
  creature.view.distress = 0.65;
  let inspected = false, released = 0, nextShake = 0;
  events.on('creature/mood', ({ from, to }) => {
    if (to === 'inspect') inspected = true;
    if (from === 'inspect') released = brain.time;
    if (to === 'shake') nextShake = brain.time;
  });
  for (let tick = 0; tick < 75 / dt && !nextShake; tick++) creature.step(dt);
  expect(inspected).toBe(true);
  expect(nextShake - released).toBeGreaterThanOrEqual(6);
  events.emit('player/gripLost', { position: player.position, cause: 'slip' });
  expect(creature.view.mood).toBe('shake');
  const before = creature.view.distress;
  events.emit('player/gripLost', { position: player.position, cause: 'thrown' });
  const actions = new Set<string>();
  for (let tick = 0; tick < 9.95 / dt; tick++) {
    creature.step(dt);
    actions.add(creature.view.mood);
  }
  expect([...actions].filter(mood => /shake|inspect|brush|reach|stomp|scrape/.test(mood))).toEqual([]);
  expect(creature.view.distress).toBeLessThan(before - 0.4);
});

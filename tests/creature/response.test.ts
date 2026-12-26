import { expect, test } from 'bun:test';
import { dt, fixture } from './fixture';

test('a fresh heave moves the local stay, head and breath within 150 ms and grows with progress', () => {
  function heave(progress: number) {
    const { creature, body } = fixture();
    creature.force('dormant');
    for (let tick = 0; tick < 60; tick++) creature.step(dt);
    for (let tick = 0; tick < 18; tick++) {
      creature.pullStay('crown', progress);
      creature.step(dt);
    }
    return { local: body.flinches.crown.value, head: body.rig.bones.head.local, breath: creature.view.breath };
  }
  const calm = heave(0), first = heave(0.08), last = heave(0.9);
  expect(first.local).toBeGreaterThan(0.07);
  expect(last.local).toBeGreaterThan(first.local * 2);
  expect(first.head.angleTo(calm.head)).toBeGreaterThan(0.005);
  expect(last.head.angleTo(calm.head)).toBeGreaterThan(first.head.angleTo(calm.head));
  expect(last.breath - calm.breath).toBeGreaterThan(first.breath - calm.breath);
});

test('a damaged right knee accepts load for longer before the left foot releases', () => {
  const { creature, gait } = fixture();
  creature.force('patrol');
  creature.setDrawn('knee');
  const observed = new Map<string, number>();
  for (let tick = 0; tick < 12 / dt; tick++) {
    creature.step(dt);
    if (gait.active && gait.stepCount > 1) observed.set(gait.active.side, gait.shiftTime);
  }
  expect(observed.get('L')).toBeCloseTo(0.35);
  expect(observed.get('R')).toBeCloseTo(0.22);
});

/** The ribbons are cloth, not elastic: whatever happens to the body, they never get longer. */
import { expect, test } from 'bun:test';
import { Vector3 } from 'three';
import { PlayerCloth, type ClothEnvironment } from '../../src/player/cloth';
import { createPlayerMaterials } from '../../src/player/materials';
import { BIND_RIG, type Rig } from '../../src/player/skeleton';

const RIBBON_POINTS = 24, REST_LENGTH = 1.55;
const setup = () => {
  const rig = { ...BIND_RIG, position: BIND_RIG.position.map((v) => v.clone()), rotation: BIND_RIG.rotation.map((q) => q.clone()) } as Rig;
  const cloth = new PlayerCloth(createPlayerMaterials());
  const environment: ClothEnvironment = { velocity: new Vector3(), planePoint: null, planeNormal: new Vector3(0, 0, 1), gravityScale: 1 };
  const move = (x: number, y: number, z: number) => { for (const p of rig.position) { p.x += x; p.y += y; p.z += z; } };
  return { rig, cloth, environment, move };
};
/** Length of the longer drawn ribbon, along its middle. */
const drawnLength = (cloth: PlayerCloth): number => {
  const p = cloth.ribbons.geometry.attributes.position!, a = new Vector3(), b = new Vector3(); let longest = 0;
  for (let k = 0; k < 2; k++) {
    let length = 0;
    for (let n = 1; n < RIBBON_POINTS; n++) length += a.fromBufferAttribute(p, (k * RIBBON_POINTS + n) * 3 + 1).distanceTo(b.fromBufferAttribute(p, (k * RIBBON_POINTS + n - 1) * 3 + 1));
    longest = Math.max(longest, length);
  }
  return longest;
};
const longestDuring = (frames: number, each: (frame: number) => void, s: ReturnType<typeof setup>): number => {
  let longest = 0;
  for (let f = 0; f < frames; f++) { each(f); s.cloth.update(1 / 60, s.rig, s.environment); longest = Math.max(longest, drawnLength(s.cloth)); }
  return longest;
};

test('a jump of the body does not stretch the ribbons', () => {
  const s = setup();
  expect(longestDuring(120, (f) => { if (f % 20 === 10) s.move(f % 40 === 10 ? 2.8 : -2.8, 0.6, 0); }, s)).toBeLessThan(REST_LENGTH * 1.12);
});
test('being carried and flung at 40 m/s does not stretch the ribbons', () => {
  const s = setup();
  expect(longestDuring(120, (f) => { const v = f < 60 ? 40 : -40; s.move(v / 60, 0, 0); s.environment.velocity.set(v, 0, 0); }, s)).toBeLessThan(REST_LENGTH * 1.12);
});
test('a climbed surface that is suddenly somewhere else does not drag the ribbons there', () => {
  const s = setup(), far = new Vector3(0, 0, 6);
  expect(longestDuring(90, (f) => { s.environment.planePoint = f > 30 && f < 40 ? far : null; }, s)).toBeLessThan(REST_LENGTH * 1.12);
});

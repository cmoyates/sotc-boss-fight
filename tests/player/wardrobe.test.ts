import { expect, test } from 'bun:test';
import { Quaternion, Vector3 } from 'three';
import { inflate } from '../../src/core/tmsh';
import { BIND_RIG, BONE_COUNT, Rig } from '../../src/player/skeleton';
import { Drape, MANTLE, TAIL } from '../../src/world/ringer/drape';
import { parseFigure } from '../../src/world/ringer/figure';
import { tailor } from '../../src/world/ringer/mantle';

const asset = (name: string) => Bun.file('public/assets/player/' + name);
const rest = new Int16Array(await asset('mantle.bin').arrayBuffer());

test('the shipped figure fits the draw and download budgets and all weights bind to the rig', async () => {
  const parts = parseFigure(await inflate(await asset('figure.bin.gz').arrayBuffer()));
  expect(parts.map(part => part.name)).toEqual(['figure', 'crook']);
  const triangles = [...parts, tailor()].reduce((sum, part) => sum + part.index!.count / 3, 0);
  expect(triangles).toBeLessThan(121000);
  const files = ['mantle.bin','figure.bin.gz','fibres.bin.gz','figure-relief.ktx2','figure-colour.ktx2','ringer.tmsh.gz'];
  expect(files.reduce((size,name) => size + asset(name).size, 0)).toBeLessThan(12e6);
  for (const part of parts) {
    const { skinWeight, skinIndex, normal, position } = part.attributes;
    expect(part.index!.array.every(i => i < position.count)).toBe(true);
    expect(skinIndex.array.every(i => i < BONE_COUNT)).toBe(true);
    let error = 0;
    for (let i = 0; i < position.count; i++) {
      const sum = skinWeight.getX(i)+skinWeight.getY(i)+skinWeight.getZ(i)+skinWeight.getW(i);
      const magnitude = Math.hypot(normal.getX(i),normal.getY(i),normal.getZ(i));
      error = Math.max(error, Math.abs(sum-1), Math.abs(magnitude-1));
    }
    expect(error).toBeLessThan(.01);
  }
});

function journey() {
  const rig = new Rig(); rig.copy(BIND_RIG);
  const key = { keyPosition: new Vector3(.03, 1.29, -.22), keyRotation: new Quaternion().setFromAxisAngle(new Vector3(0,0,1),.62), keyInHands: 0 };
  const environment = { velocity: new Vector3(), planeNormal: new Vector3(0,1,0), planePoint: null, gravityScale: 1 };
  let samples = 0;
  const drape = new Drape(rest, { closestSurface(point, radius, hit) {
    samples++;
    if (Math.abs(point.y) > radius) return false;
    hit.point.copy(point).setY(0); hit.normal.set(0,1,0); hit.distance = point.y; return true;
  } }, key);
  const motion = new Vector3(), current = new Vector3(), last = new Vector3();
  let longest = 0, lowest = Infinity;
  for (let frame = 0; frame < 120; frame++) {
    const speed = frame < 40 ? 0 : frame < 80 ? 12 : -12;
    motion.set(frame === 70 ? 15 : speed/60,0,0);
    rig.translate(motion); key.keyPosition.add(motion); key.keyInHands = frame > 80 ? 1 : 0;
    environment.velocity.x = speed;
    drape.update(1/60,rig,environment);
    for (let tail=0; tail<2; tail++) {
      let length = 0;
      for (let row=0; row<TAIL; row++) {
        current.fromArray(drape.position, (MANTLE+tail*TAIL+row)*3);
        if (row) length += current.distanceTo(last);
        lowest = Math.min(lowest, current.y);
        last.copy(current);
      }
      longest = Math.max(longest,length);
    }
  }
  expect(drape.position.every(Number.isFinite)).toBe(true);
  expect(samples).toBe(120*24);
  expect(lowest).toBeGreaterThanOrEqual(0);
  expect(longest).toBeLessThan(1.55*1.12);
  const frozen = drape.position.slice();
  drape.update(0,rig,environment);
  expect(drape.position).toEqual(frozen);
  return frozen;
}

test('cloth stays on the surface through reversals and teleports and replays exactly', () => {
  expect(journey()).toEqual(journey());
});

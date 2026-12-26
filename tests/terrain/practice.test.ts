import { expect, test } from 'bun:test';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { loadSculpt, surfaceArrays } from '../../src/core/tmsh';
import { Collider, makeHit } from '../../src/physics/world';
import { loadTerrain } from '../../src/world/terrainData';
import layout from '../../public/assets/layout.json';
import { DT, press, Rehearsal } from '../player/helpers';

const root = new URL('../../public/', import.meta.url);
const { source } = await loadTerrain(new URL('assets/terrain/', root).href);
const practice = layout.practiceStay;
const socket = new Vector3().fromArray(practice.position);
const outward = new Vector3().fromArray(practice.direction);
const spawn = new Vector3(18, 26, 232);
const yaw = Math.atan2(spawn.x - socket.x, spawn.z - socket.z);
const approach = press({ moveY: 1, grip: true });

async function rehearsal() {
  const sim = new Rehearsal(source);
  for (const prop of layout.props) {
    if (!prop.collide || new Vector3().fromArray(prop.position).distanceTo(spawn) > 13) continue;
    const parts = await loadSculpt(new URL(prop.asset.slice(1), root).href);
    const geometry = parts.get(prop.part + '#c')!;
    geometry.applyMatrix4(
      new Matrix4().compose(
        new Vector3().fromArray(prop.position),
        new Quaternion().fromArray(prop.quaternion),
        new Vector3().fromArray(prop.scale),
      ),
    );
    sim.world.add(new Collider(geometry, surfaceArrays(geometry)));
  }
  sim.player.teleport(spawn, yaw);
  sim.player.stays = [
    {
      name: 'practice',
      frame: null,
      length: 0.48,
      progress: 0,
      localPosition: socket.clone(),
      localDirection: outward.clone(),
    },
  ];
  return sim;
}

test('a continuous hold from the palm climbs moss and engages the practice stay', async () => {
  const sim = await rehearsal();
  const hit = makeHit();
  for (const x of [-0.4, 0, 0.4])
    for (const z of [-0.4, 0, 0.4]) {
      expect(
        sim.world.raycast(socket.clone().add(new Vector3(x, 1, z)), new Vector3(0, -1, 0), 2, hit),
      ).toBeTrue();
      expect(hit.point.y).toBeCloseTo(socket.y, 2);
      expect(hit.normal.dot(outward)).toBeGreaterThan(0.999);
    }
  let climbed = false,
    mantled = false;
  while (sim.time < 5 && sim.player.mode !== 'draw') {
    sim.step(approach, yaw);
    if (sim.player.mode === 'climb' && sim.player.climbMaterial === 'moss') climbed = true;
    if (sim.player.mode === 'vault' && sim.player.vaultKind === 'mantle') mantled = true;
  }
  expect(climbed && mantled).toBeTrue();
  expect(sim.player.mode).toBe('draw');
  // Twelve pulls at the length of one breath each, after a step to the shaft.
  sim.run(20, approach, yaw);
  expect(sim.player.stays[0].progress).toBe(1);
});

test('a missed grip drops onto grass and the next climb reaches draw within five seconds', async () => {
  const sim = await rehearsal();
  sim.run(295 * DT, approach, yaw);
  expect(sim.player.mode).toBe('climb');
  const start = sim.time;
  while (sim.time - start < 2 && sim.player.mode !== 'ground') sim.step(press({}), yaw);
  const { x, z } = sim.player.position;
  expect(sim.player.mode).toBe('ground');
  expect(source.material(x, z)).toBe('grass');
  while (sim.time - start < 5 && sim.player.mode !== 'draw') sim.step(approach, yaw);
  expect(sim.player.mode).toBe('draw');
  console.info('Retry seconds', (sim.time - start).toFixed(2));
  expect(sim.time - start).toBeLessThan(5);
});

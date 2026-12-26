import { expect, test } from 'bun:test';
import { Matrix4, Vector3 } from 'three';
import { loadSculpt } from '../../src/core/tmsh';
import { makeHit } from '../../src/physics/world';
import { dt, fixture } from './fixture';

const parts = await loadSculpt(new URL('../../public/assets/creature/tenor.tmsh.gz', import.meta.url).href);
for (const [height, depth] of [[18, 0], [-0.6, 0.6], [-3, 3]]) {
  test(`the torn bell settles on the bed at ${height} m with ${depth} m of water`, () => {
    const { creature, world, events, rig, brain } = fixture(() => height, { circuit: [[0, 0], [0, 90]] });
    world.terrain!.water = () => depth ? height + depth : -Infinity;
    creature.attachParts(parts);
    creature.setDrawn('crown');
    for (let tick = 0; tick < 12 / dt; tick++) creature.step(dt);
    expect(creature.view.mood).toBe('surrender');
    creature.setDrawn('tongue');
    const bell = rig.bones.bell;
    let tear = -1, impact = -1, rebounds = 0, previousY = 0;
    events.on('world/structureBreak', () => {
      expect(tear).toBe(-1);
      expect(creature.view.mood).toBe('dead');
      tear = brain.elapsed;
    });
    events.on('creature/collapse', event => {
      expect(impact).toBe(-1);
      expect(event.position.y).toBeCloseTo(height);
      impact = brain.elapsed;
    });
    for (let tick = 0; tick < 38 / dt && !creature.bellFallen; tick++) {
      creature.step(dt);
      if (impact > 0 && bell.position.y > previousY + 0.005) rebounds++;
      previousY = bell.position.y;
    }
    expect(tear).toBeWithin(4.99, 5.02);
    expect(impact - tear).toBeWithin(1, 1.6);
    expect(rebounds).toBeGreaterThan(10);
    expect(creature.bellFallen).toBe(true);
    const settled = bell.frame.matrix.clone();
    expect(bell.rotation.angleTo(rig.bones.root.rotation) * 180 / Math.PI).toBeWithin(15, 30);
    expect(new Vector3(0, -9.78, -3.72).applyMatrix4(settled).y - height).toBeWithin(-1.1, -0.9);
    const rim = new Vector3(0, -9.78, 3.72).applyMatrix4(settled);
    expect(rim.y - height).toBeWithin(0, 1.5);
    for (const joint of rig.ordered) {
      if (!joint.collider || joint === bell || joint === rig.bones.tongue) continue;
      const relative = new Matrix4().multiplyMatrices(bell.frame.inverse, joint.frame.matrix);
      expect(bell.collider!.bvh.intersectsGeometry(joint.collider.geometry, relative), joint.spec.name).toBe(false);
    }
    // Sweep a 1.75 m figure down the lane between the hands, then reach the bronze.
    const point = new Vector3();
    for (let distance = 18; distance >= 0.5; distance -= 0.25) {
      for (const y of [0.29, 0.87, 1.46]) {
        point.set(rim.x, height + y, rim.z + distance);
        expect(world.sphereContacts(point, 0.28, 0).count).toBe(0);
      }
    }
    const hit = makeHit();
    point.set(rim.x, height + 1.47, rim.z + 0.5);
    expect(world.raycast(point, new Vector3(0, 0, -1), 0.78, hit)).toBe(true);
    expect(hit.frame?.id).toBe('bell');
    for (let tick = 0; tick < 240; tick++) creature.step(dt);
    expect(bell.frame.matrix.equals(settled)).toBe(true);
    expect(bell.frame.velocityAt(rim, point).length()).toBe(0);
    expect(rig.bones.tongue.frame.velocityAt(rim, point).length()).toBe(0);
    creature.dispose();
  });
}

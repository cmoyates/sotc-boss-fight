import { test, expect } from 'bun:test';
import { DoubleSide, Mesh, MeshBasicMaterial, Quaternion, Raycaster, Vector3 } from 'three';
import { loadSculpt } from '../../src/core/tmsh';
import layout from '../../public/assets/layout.json';

test('spawn rests in the hand, with a clear view and kneeler behind the fingers', async () => {
  const hand = layout.props.find(p => p.part === 'dead_hand')!;
  const figure = layout.props.find(p => p.part === 'kneeler_a')!;
  const origin = new Vector3().fromArray(hand.position);
  const offset = new Vector3().fromArray(figure.position).sub(origin);
  const facing = new Vector3(0,0,1).applyQuaternion(new Quaternion().fromArray(figure.quaternion));
  expect(facing.dot(offset.clone().setY(0).normalize())).toBeLessThan(-.99);
  const parts = await loadSculpt(new URL('../../public'+hand.asset, import.meta.url).href);
  for (const name of ['dead_hand', 'dead_hand#c']) {
    const mesh = new Mesh(parts.get(name)!, new MeshBasicMaterial({side: DoubleSide}));
    mesh.quaternion.fromArray(hand.quaternion);
    mesh.position.copy(origin);
    mesh.updateMatrixWorld();
    expect(offset.z).toBeGreaterThan(mesh.geometry.boundingBox!.max.z+1);
    for (const x of [-1,0,1]) for (const z of [-1,0,1]) {
      const ray = new Raycaster(origin.clone().add(new Vector3(x,12,z)), new Vector3(0,-1,0));
      const hit = ray.intersectObject(mesh)[0];
      expect(Math.abs(hit.point.y-26)).toBeLessThan(.06);
    }
    for (const angle of [-.1,0,.07,.2]) {
      const eye = origin.clone().add(new Vector3(0,1.7,0));
      const ray = new Raycaster(eye,new Vector3(angle,-.1,-1).normalize());
      expect(ray.intersectObject(mesh)).toHaveLength(0);
    }
  }
});

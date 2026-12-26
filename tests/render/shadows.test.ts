import { expect, test } from 'bun:test';
import { Matrix4, PerspectiveCamera, Vector3, type OrthographicCamera, type WebGLRenderer } from 'three';
import { Shadows } from '../../src/render/shadows';
import { globals } from '../../src/render/globals';

/** The cameras once added up their own positions and left for the sun: the game had no shadows and nothing said so. */
test('shadow cascades stay around the viewer, frame after frame', () => {
  const shadows = new Shadows(), cameras: OrthographicCamera[] = [];
  const renderer = { setRenderTarget() {}, clear() {}, render(_scene: unknown, camera: OrthographicCamera) { cameras.push(camera); } } as unknown as WebGLRenderer;
  const view = new PerspectiveCamera(55, 16 / 9, 0.1, 2000); view.position.set(40, 6, 120); view.lookAt(0, 20, 0); view.updateMatrixWorld();
  shadows.render(renderer, view);
  const first = [...new Set(cameras)].map((camera) => camera.matrixWorld.clone());
  for (let frame = 0; frame < 40; frame++) shadows.render(renderer, view);
  const later = [...new Set(cameras)].map((camera) => camera.matrixWorld);
  expect(later.length).toBe(4);
  later.forEach((matrix: Matrix4, i) => expect(new Vector3().setFromMatrixPosition(matrix).distanceTo(new Vector3().setFromMatrixPosition(first[i]!))).toBeLessThan(0.01));
  // What stands five metres in front of the viewer is inside the nearest cascade.
  const ahead = view.getWorldDirection(new Vector3()).multiplyScalar(5).add(view.position).applyMatrix4(globals.uShadowMatrix.value[0]!);
  for (const share of ahead.toArray()) { expect(share).toBeGreaterThan(0); expect(share).toBeLessThan(1); }
});

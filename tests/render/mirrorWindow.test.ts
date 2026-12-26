import { describe, expect, test } from 'bun:test';
import { Matrix4, PerspectiveCamera, Vector3, Vector4 } from 'three';
import { MirrorWindow } from '../../src/render/mirrorWindow';

const lake = { x: 0, z: 0, half: 50 }, pool = new MirrorWindow((x, z) => Math.hypot(x, z) < 40, lake);
const look = (eye: Vector3, at: Vector3) => { const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 5000); camera.position.copy(eye); camera.lookAt(at); camera.updateMatrixWorld(); return new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); };

describe('where the mirror image is needed', () => {
  test('a far lake is a low strip', () => {
    const eye = new Vector3(0, 4, 260), out = new Vector4(); expect(pool.fit(look(eye, new Vector3(0, 10, 0)), eye, 0, out)).toBe(true);
    expect((out.z - out.x) * (out.w - out.y)).toBeLessThan(0.2);
  });
  test('every bit of water in view lies inside', () => {
    const eye = new Vector3(30, 9, 120), matrix = look(eye, new Vector3(-10, 0, 0)), out = new Vector4(), point = new Vector4(); pool.fit(matrix, eye, 0, out);
    for (let x = -40; x <= 40; x += 1.7) for (let z = -40; z <= 40; z += 1.7) {
      if (Math.hypot(x, z) >= 40) continue; point.set(x, 0, z, 1).applyMatrix4(matrix); const u = (point.x / point.w) * 0.5 + 0.5, v = (point.y / point.w) * 0.5 + 0.5;
      if (point.w <= 0 || u < 0 || u > 1 || v < 0 || v > 1) continue;
      expect(u).toBeGreaterThanOrEqual(out.x); expect(u).toBeLessThanOrEqual(out.z); expect(v).toBeGreaterThanOrEqual(out.y); expect(v).toBeLessThanOrEqual(out.w);
    }
  });
  test('nothing to draw with the back to it, all of the lower edge when standing in it', () => {
    const eye = new Vector3(0, 4, 100), out = new Vector4(); expect(pool.fit(look(eye, new Vector3(0, 4, 300)), eye, 0, out)).toBe(false);
    const wading = new Vector3(0, 1.7, 0); expect(pool.fit(look(wading, new Vector3(0, 1.7, -50)), wading, 0, out)).toBe(true); expect([out.x, out.y, out.z]).toEqual([0, 0, 1]);
  });
});

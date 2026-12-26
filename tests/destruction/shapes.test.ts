import { describe, expect, test } from 'bun:test';
import { Vector3 } from 'three';
import { CHUNK_VARIANTS, MAX_PLANES, MAX_POINTS, pieceShapes } from '../../src/world/destruction/shapes';

describe('piece geometry', () => {
  const shapes = pieceShapes();
  test('six chunk variants', () => expect(shapes.filter((s) => s.key.startsWith('chunk')).length).toBe(CHUNK_VARIANTS));
  for (const shape of shapes) test(`${shape.key}: closed, outward, small, centred`, () => {
    const { position, normal, surface } = shape.geometry.attributes, index = shape.geometry.index!;
    const triangles = index.count / 3;
    expect(triangles).toBeLessThan(300);
    expect(surface!.normalized && surface!.itemSize === 4 && surface!.array instanceof Uint8Array).toBe(true);
    expect((surface!.array as Uint8Array)[3]).toBe(shape.key.startsWith('clod') ? 1 : 6);
    const edges = new Map<string, number>(), a = new Vector3(), b = new Vector3(), c = new Vector3(), n = new Vector3(), centre = new Vector3();
    let volume = 0, facing = 0;
    for (let t = 0; t < index.count; t += 3) {
      const ids = [index.getX(t), index.getX(t + 1), index.getX(t + 2)];
      for (let k = 0; k < 3; k++) { const key = `${ids[k]}>${ids[(k + 1) % 3]}`; edges.set(key, (edges.get(key) ?? 0) + 1); }
      a.fromBufferAttribute(position!, ids[0]!); b.fromBufferAttribute(position!, ids[1]!); c.fromBufferAttribute(position!, ids[2]!);
      const det = a.dot(n.crossVectors(b, c)) / 6;
      volume += det; centre.addScaledVector(a, det / 4).addScaledVector(b, det / 4).addScaledVector(c, det / 4);
      n.copy(b).sub(a).cross(c.sub(a)).normalize();
      a.fromBufferAttribute(normal!, ids[0]!);
      if (a.dot(n) > 0) facing++;
    }
    for (const [key, count] of edges) { expect(count).toBe(1); expect(edges.has(key.split('>').reverse().join('>'))).toBe(true); }
    expect(facing / triangles).toBeGreaterThan(0.97);
    expect(volume / shape.volume).toBeGreaterThan(0.85); expect(volume / shape.volume).toBeLessThan(1.001);
    expect(centre.divideScalar(volume).length()).toBeLessThan(0.03);
    expect(shape.points.length / 3).toBeLessThanOrEqual(MAX_POINTS); expect(shape.points.length / 3).toBeGreaterThanOrEqual(6);
    expect(shape.planes.length / 4).toBeLessThanOrEqual(MAX_PLANES);
    for (let p = 0; p < shape.points.length; p += 3) for (let q = 0; q < shape.planes.length; q += 4)
      expect(shape.planes[q]! * shape.points[p]! + shape.planes[q + 1]! * shape.points[p + 1]! + shape.planes[q + 2]! * shape.points[p + 2]! - shape.planes[q + 3]!).toBeLessThan(1e-6);
    console.log(`${shape.key}: ${triangles} triangles, ${shape.points.length / 3} contact points, ${shape.planes.length / 4} planes, extent ${shape.extent.map((e) => e.toFixed(2))}`);
  });
});

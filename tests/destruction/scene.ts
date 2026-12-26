import { BoxGeometry, Quaternion, Vector3 } from 'three';
import { Collider, World, type TerrainSource } from '../../src/physics/world';
import type { SurfaceMaterial } from '../../src/contracts';
import { AWAKE, FREE, type DebrisBodies } from '../../src/world/destruction/bodies';

export const STEP = 1 / 120;

export const terrainOf = (height: (x: number, z: number) => number, water = -Infinity, material: SurfaceMaterial = 'earth'): TerrainSource =>
  ({ height, material: () => material, water: () => water });
export function worldOf(height: (x: number, z: number) => number = () => 0, water = -Infinity, material: SurfaceMaterial = 'earth'): World {
  const world = new World(); world.terrain = terrainOf(height, water, material); return world;
}
/** Bilinear 0.5 m grid like the shipped terrain, so timings include a real lookup. */
export function gridWorld(shape: (x: number, z: number) => number, half = 128): World {
  const n = half * 4 + 1, data = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) data[j * n + i] = shape(i / 2 - half, j / 2 - half);
  return worldOf((x, z) => {
    const u = Math.max(0, Math.min(n - 1.001, (x + half) * 2)), v = Math.max(0, Math.min(n - 1.001, (z + half) * 2)), i = u | 0, j = v | 0, a = u - i, c = v - j, k = j * n + i;
    return (data[k]! * (1 - a) + data[k + 1]! * a) * (1 - c) + (data[k + n]! * (1 - a) + data[k + n + 1]! * a) * c;
  });
}
export const hills = (x: number, z: number) => 2.2 * Math.sin(x * 0.11) + 1.6 * Math.cos(z * 0.13 + x * 0.05) + 0.12 * Math.sin(x * 1.3) * Math.cos(z * 1.1);

export function wall(world: World, x: number, y: number, z: number, sx: number, sy: number, sz: number): Collider {
  const geometry = new BoxGeometry(sx, sy, sz); geometry.translate(x, y, z);
  return world.add(new Collider(geometry));
}
export const upright = new Quaternion();
export const turned = (x: number, y: number, z: number, angle: number) => new Quaternion().setFromAxisAngle(new Vector3(x, y, z).normalize(), angle);

export function totalEnergy(bodies: DebrisBodies): number {
  let sum = 0;
  for (let i = 0; i < bodies.capacity; i++) if (bodies.state[i] !== FREE) sum += bodies.energy(i);
  return sum;
}
export function count(bodies: DebrisBodies, state = AWAKE): number { let n = 0; for (const s of bodies.state) if (s === state) n++; return n; }

import { Vector3 } from 'three';
import type { MovingFrame, PhysicsWorld } from '../../contracts';
import { BONES, BONE_BY_NAME } from '../../creature/anatomy';
import { makeHit } from '../../physics/world';
import type { Random } from './random';

/** A place for one bird. Local to `frame`, or world space when frame is null. */
export interface Roost {
  frame: MovingFrame | null;
  point: Vector3;
  normal: Vector3;
}

/** Where birds like to sit on the Tenor, in bone space (bone rest rotation is identity, origin at the bone head). */
const CREATURE_AREAS: { bone: string; a: number[]; b: number[]; radius: number; count: number; spread: number }[] = [
  { bone: 'clavL', a: [0.5, 0, 0], b: [5.5, -0.5, 1], radius: 3.0, count: 44, spread: 1.0 },
  { bone: 'clavR', a: [-0.5, 0, 0], b: [-5.5, -0.5, 1], radius: 3.0, count: 44, spread: 1.0 },
  { bone: 'chest', a: [0, 0, 0], b: [0, 5.5, 1.7], radius: 5.0, count: 20, spread: 0.8 },
  { bone: 'yoke', a: [0, 3, -0.3], b: [0, 15.5, -1.5], radius: 2.0, count: 22, spread: 0.9 },
  { bone: 'head', a: [0, 0, 0], b: [0, -1, 4.5], radius: 4.4, count: 30, spread: 0.75 },
];

/** In the rest pose: is there room for a bird here, clear of every OTHER bone? */
function hasRoom(bone: string, point: Vector3, normal: Vector3): boolean {
  const own = BONE_BY_NAME[bone], q = new Vector3(), a = new Vector3(), b = new Vector3(), closest = new Vector3();
  for (const other of BONES) {
    if (other.name === bone || other.radius <= 0) continue;
    a.fromArray(other.head); b.fromArray(other.tail).sub(a);
    for (const [height, room] of [[0.2, 0.15], [1.6, 0.8]]) {
      q.fromArray(own.head).add(point).addScaledVector(normal, height);
      const t = Math.min(1, Math.max(0, closest.copy(q).sub(a).dot(b) / b.lengthSq()));
      if (closest.copy(a).addScaledVector(b, t).distanceTo(q) < other.radius + room) return false;
    }
  }
  return true;
}

/**
 * Scatter roosts over the upward-facing side of the bone capsules, at least `spacing` apart.
 * Call `snapRoosts` afterwards once the sculpted collision meshes are loaded.
 */
export function createCreatureRoosts(frame: (bone: string) => MovingFrame, random: Random, spacing = 1.0): Roost[] {
  const roosts: Roost[] = [];
  const axis = new Vector3(), normal = new Vector3(), point = new Vector3(), a = new Vector3(), b = new Vector3();
  for (const area of CREATURE_AREAS) {
    a.fromArray(area.a); b.fromArray(area.b);
    axis.copy(b).sub(a).normalize();
    const own: Roost[] = [];
    for (let attempt = 0; attempt < 3000 && own.length < area.count; attempt++) {
      normal.set(random.range(-1, 1) * area.spread, random.range(0.45, 1), random.range(-1, 1) * area.spread).normalize();
      if (normal.y < 0.5) continue;
      point.copy(a).lerp(b, random.next());
      // Remove the axial part except on the rounded ends, so the point is really on the capsule.
      const along = normal.dot(axis);
      if (Math.abs(along) > 0.05) {
        if (random.chance(0.4)) point.copy(along > 0 ? b : a);
        else { normal.addScaledVector(axis, -along).normalize(); if (normal.y < 0.5) continue; }
      }
      point.addScaledVector(normal, area.radius);
      if (own.some((r) => r.point.distanceTo(point) < spacing) || !hasRoom(area.bone, point, normal)) continue;
      own.push({ frame: frame(area.bone), point: point.clone(), normal: normal.clone() });
    }
    roosts.push(...own);
  }
  return roosts;
}

/** Fixed roosts from world positions (layout.json `birds`). */
export function createFixedRoosts(positions: ArrayLike<number>[]): Roost[] {
  return positions.map((p) => ({ frame: null, point: new Vector3(p[0], p[1], p[2]), normal: new Vector3(0, 1, 0) }));
}

/**
 * Move roosts onto the real collision surface (initialisation only: raycasts allocate).
 * Returns the number that found a surface belonging to their own frame; the others are left where they were.
 */
export function snapRoosts(roosts: Roost[], world: PhysicsWorld, reach = 5): number {
  const hit = makeHit(), origin = new Vector3(), direction = new Vector3();
  let snapped = 0;
  for (const roost of roosts) {
    direction.copy(roost.normal).multiplyScalar(-1);
    origin.copy(roost.point).addScaledVector(roost.normal, reach);
    if (roost.frame) { direction.transformDirection(roost.frame.matrix); origin.applyMatrix4(roost.frame.matrix); }
    if (!world.raycast(origin, direction, reach * 2, hit) || hit.frame !== roost.frame) continue;
    roost.point.copy(hit.point); roost.normal.copy(hit.normal);
    if (roost.frame) { roost.point.applyMatrix4(roost.frame.inverse); roost.normal.transformDirection(roost.frame.inverse); }
    snapped++;
  }
  return snapped;
}

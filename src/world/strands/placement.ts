import { Vector3 } from 'three';
import type { MovingFrame, PhysicsWorld } from '../../contracts';
import { BONE_BY_NAME } from '../../creature/anatomy';
import { makeHit } from '../../physics/world';
import type { Random } from '../wildlife/random';
import type { StrandKind, StrandSpec } from './strands';

/** What hangs where on the Tenor. Ribbons were tied by people (reachable, clustered); roots and moss grow underneath. */
const AREAS: { bones: string[]; kind: StrandKind; share: number; length: [number, number]; width: [number, number]; along: [number, number]; under: boolean }[] = [
  { bones: ['yoke'], kind: 'ribbon', share: 0.18, length: [3, 7], width: [0.12, 0.28], along: [0.3, 1], under: false },
  { bones: ['clavL', 'clavR'], kind: 'ribbon', share: 0.12, length: [2, 5], width: [0.1, 0.24], along: [0.1, 1], under: false },
  { bones: ['forearmL', 'forearmR', 'handL', 'handR'], kind: 'ribbon', share: 0.17, length: [1.5, 4], width: [0.08, 0.2], along: [0.1, 0.9], under: false },
  { bones: ['shinL', 'shinR'], kind: 'ribbon', share: 0.08, length: [1.5, 2.6], width: [0.08, 0.18], along: [0.1, 0.6], under: false },
  { bones: ['pelvis', 'chest', 'spine2'], kind: 'rope', share: 0.11, length: [5, 12], width: [0.05, 0.1], along: [0, 1], under: true },
  { bones: ['upperArmL', 'upperArmR', 'clavL', 'clavR'], kind: 'rope', share: 0.08, length: [3, 8], width: [0.04, 0.09], along: [0.2, 0.9], under: true },
  { bones: ['forearmL', 'forearmR', 'thighL', 'thighR', 'head', 'neck1'], kind: 'moss', share: 0.26, length: [0.6, 2], width: [0.15, 0.45], along: [0, 0.8], under: true },
];

/** Default dressing of the creature. Snap to the sculpt with `snapStrands` when its collision meshes are loaded. */
export function createCreatureStrands(frame: (bone: string) => MovingFrame, count: number, random: Random): StrandSpec[] {
  const specs: StrandSpec[] = [], axis = new Vector3(), side = new Vector3();
  for (const area of AREAS) {
    const amount = Math.round(area.share * count);
    for (let k = 0; k < amount && specs.length < count; k++) {
      const name = area.bones[random.integer(0, area.bones.length - 1)], bone = BONE_BY_NAME[name];
      const a = new Vector3(), b = new Vector3(bone.tail[0] - bone.head[0], bone.tail[1] - bone.head[1], bone.tail[2] - bone.head[2]);
      axis.copy(b).normalize();
      do {
        side.set(random.range(-1, 1), area.under ? random.range(-1, -0.1) : random.range(-0.5, 0.6), random.range(-1, 1));
        side.addScaledVector(axis, -side.dot(axis));
      } while (side.length() < 0.3);
      side.normalize();
      specs.push({
        kind: area.kind, frame: frame(name), point: a.clone().lerp(b, random.range(area.along[0], area.along[1])).addScaledVector(side, bone.radius),
        normal: side.clone(), length: random.range(area.length[0], area.length[1]), width: random.range(area.width[0], area.width[1]),
        capsule: { a, b, radius: bone.radius },
      });
    }
  }
  return specs;
}

/** Initialisation only: move the roots onto the real surface of their own body part. Returns how many were found. */
export function snapStrands(specs: StrandSpec[], world: PhysicsWorld, reach = 4): number {
  const hit = makeHit(), origin = new Vector3(), direction = new Vector3();
  let snapped = 0;
  for (const spec of specs) {
    origin.copy(spec.point).addScaledVector(spec.normal, reach); direction.copy(spec.normal).multiplyScalar(-1);
    if (spec.frame) { origin.applyMatrix4(spec.frame.matrix); direction.transformDirection(spec.frame.matrix); }
    if (!world.raycast(origin, direction, reach * 2, hit) || hit.frame !== spec.frame) continue;
    spec.point.copy(hit.point); spec.normal.copy(hit.normal);
    if (spec.frame) { spec.point.applyMatrix4(spec.frame.inverse); spec.normal.transformDirection(spec.frame.inverse); }
    snapped++;
  }
  return snapped;
}

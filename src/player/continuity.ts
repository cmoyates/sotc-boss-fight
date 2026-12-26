/**
 * Nothing on the body is ever suddenly somewhere else. Whatever part of the animator takes over a limb or the whole body, the
 * difference to what was drawn before is carried along as an offset that starts at rest and dies away.
 */
import { Quaternion, Vector3 } from 'three';
import { approach, clamp, flatten, saturate, SpringVector } from './math';
import { BONE_INDEX as B, BONE_PARENT, type Rig } from './skeleton';

/** Fastest turn of an elbow or a knee around the line from shoulder to hand or from hip to foot, radians per second. */
const BEND_RATE = 11;
const swing = new Vector3(), wanted = new Vector3(), cross = new Vector3(), line = new Vector3(), turn = new Quaternion(), parent = new Quaternion();

/** The joints of one limb: where it begins, bends and ends, and the bone that lies on the rock. */
export interface LimbBones { root: number; middle: number; end: number; held: number }

/** How one limb was drawn in the last frame. Places are relative to the hips. */
export class LimbMemory {
  known = false;
  /** Wrist or ankle, and how it moved. */
  readonly end = new Vector3(); readonly velocity = new Vector3();
  /** Palm or toes. */
  readonly held = new Vector3(); readonly heldRotation = new Quaternion();
  /** Direction of the elbow or knee, in the space of the bone the limb hangs from. */
  readonly bend = new Vector3();
  readonly carry = new SpringVector();
  /** The hold planner had it in the last frame. */
  owned = false;
  constructor(readonly bones: LimbBones) {}

  remember(rig: Rig, dt: number): void {
    const { end } = this.bones, hips = rig.position[B.hips]!;
    line.copy(rig.position[end]!).sub(hips); if (this.known && dt > 1e-5) this.velocity.copy(line).sub(this.end).divideScalar(dt); this.end.copy(line);
    this.rememberDrawn(rig);
    this.known = true;
  }
  /** Updates the drawn hand/foot transform and bend direction after clearance pushes, without feeding those pushes back into `smooth`. */
  rememberDrawn(rig: Rig): void {
    const { root, middle, end, held } = this.bones, hips = rig.position[B.hips]!;
    this.held.copy(rig.position[held]!).sub(hips); this.heldRotation.copy(rig.rotation[held]!);
    line.copy(rig.position[end]!).sub(rig.position[root]!).normalize(); swing.copy(rig.position[middle]!).sub(rig.position[root]!); flatten(swing, line);
    if (swing.lengthSq() > 1e-4) this.bend.copy(swing).normalize().applyQuaternion(parent.copy(rig.rotation[BONE_PARENT[root]!]!).invert()); // a straight limb keeps the direction it had
  }
  forget(): void { this.known = false; this.owned = false; this.velocity.set(0, 0, 0); this.carry.reset(swing.set(0, 0, 0)); }

  /** Turns `pole` into the direction the joint can have by now on its way to where `pole` pointed. */
  steer(rig: Rig, target: Vector3, pole: Vector3, dt: number): void {
    if (!this.known) return; const root = this.bones.root;
    line.copy(target).sub(rig.position[root]!).normalize();
    swing.copy(this.bend).applyQuaternion(rig.rotation[BONE_PARENT[root]!]!); flatten(swing, line); if (swing.lengthSq() < 1e-3) return; swing.normalize();
    const size = pole.length(); wanted.copy(pole); flatten(wanted, line); const clear = wanted.length() / Math.max(size, 1e-6); if (clear > 1e-4) wanted.normalize(); else wanted.copy(swing);
    const angle = Math.atan2(cross.crossVectors(swing, wanted).dot(line), swing.dot(wanted));
    // Where the limb points along its pole, the pole says nothing: keep what there is.
    const step = clamp(angle * approach(20, dt), -BEND_RATE * dt, BEND_RATE * dt) * saturate(clear / 0.2);
    pole.copy(swing).applyQuaternion(turn.setFromAxisAngle(line, step));
  }

  /** What has to be added to the end of the limb in this frame, so that it is no more than `allowed` metres from where it was going. */
  smooth(rig: Rig, allowed: number, dt: number): Vector3 {
    this.carry.step(cross.set(0, 0, 0), 2.8, 1, dt);
    if (!this.known || dt < 1e-5) return this.carry.value;
    wanted.copy(this.end).addScaledVector(this.velocity, dt).sub(rig.position[this.bones.end]!).add(rig.position[B.hips]!).sub(this.carry.value); const off = wanted.length();
    if (off > allowed) {
      wanted.multiplyScalar(1 - allowed / off).add(this.carry.value); if (wanted.length() > 1.3) wanted.setLength(1.3);
      const { x, y, z } = this.carry; x.value = wanted.x; y.value = wanted.y; z.value = wanted.z; this.carry.value.copy(wanted);
    }
    return this.carry.value;
  }
}

/** The same for a rotation: what is left of the last jump, as a rotation vector. */
export class RotationCarry {
  private readonly spring = new SpringVector(); private readonly offset = new Quaternion(); private readonly vector = new Vector3();
  reset(): void { this.spring.reset(this.vector.set(0, 0, 0)); }
  /** Applies the offset to `rotation`. If that lands more than `allowed` radians from `expected`, the rest is carried too. */
  apply(rotation: Quaternion, expected: Quaternion | null, allowed: number, frequency: number, dt: number): Quaternion {
    const goal = turn.copy(rotation); this.spring.step(cross.set(0, 0, 0), frequency, 1, dt); rotation.premultiply(this.toQuaternion());
    if (!expected) return rotation;
    const angle = expected.angleTo(rotation); if (angle <= allowed || angle < 1e-4) return rotation;
    parent.copy(expected).slerp(rotation, allowed / angle); rotation.copy(parent); this.offset.copy(parent).multiply(goal.invert());
    if (this.offset.w < 0) this.offset.set(-this.offset.x, -this.offset.y, -this.offset.z, -this.offset.w);
    const sine = Math.hypot(this.offset.x, this.offset.y, this.offset.z), full = 2 * Math.atan2(sine, this.offset.w); this.vector.set(this.offset.x, this.offset.y, this.offset.z).multiplyScalar(sine > 1e-6 ? full / sine : 2);
    const { x, y, z } = this.spring; x.value = this.vector.x; y.value = this.vector.y; z.value = this.vector.z; this.spring.value.copy(this.vector);
    return rotation;
  }
  private toQuaternion(): Quaternion {
    const angle = this.spring.value.length(); if (angle < 1e-6) return this.offset.identity();
    return this.offset.setFromAxisAngle(this.vector.copy(this.spring.value).divideScalar(angle), angle);
  }
}

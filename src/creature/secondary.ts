import { Quaternion, Vector3 } from 'three';
import type { Brain } from './brain';
import { EYES, BONE_BY_NAME } from './anatomy';
import { clamp, smooth, Spring } from './ik';
import type { Rig } from './rig';

const delta = new Vector3(), acceleration = new Vector3(), inverse = new Quaternion();
const axis = new Vector3();
const offsets = EYES.map(eye => new Vector3().fromArray(eye).sub(new Vector3().fromArray(BONE_BY_NAME.head.head)));

class Pendulum {
  readonly tilt = new Vector3();
  readonly velocity = new Vector3();

  step(dt: number, force: Vector3, frequencySquared: number, drag: number, limit: number) {
    this.velocity.addScaledVector(force, dt).addScaledVector(this.tilt, -frequencySquared * dt)
      .multiplyScalar(Math.exp(-drag * dt));
    const deflection = this.tilt.length();
    if (deflection > limit * 0.7)
      this.velocity.addScaledVector(this.tilt, -dt * 64 * (deflection / limit - 0.7) ** 2);
    this.tilt.addScaledVector(this.velocity, dt);
    if (this.tilt.lengthSq() > 2 * limit * limit) {
      this.tilt.setLength(limit * 1.414);
      this.velocity.addScaledVector(this.tilt, -1.2 * this.velocity.dot(this.tilt) / (limit * limit));
    }
  }

  orient(rotation: Quaternion, basis: Quaternion, weight: number) {
    axis.set(this.tilt.z, 0, -this.tilt.x);
    const magnitude = axis.length();
    rotation.setFromAxisAngle(axis.normalize(), magnitude * weight).multiply(basis);
  }
}

export class Secondary {
  readonly eyes = { openness: 0.33, aperture: 1, targets: [new Vector3(), new Vector3()] };
  readonly bell = new Pendulum();
  readonly tongue = new Pendulum();
  readonly nod = new Spring();
  readonly turn = new Spring();
  private readonly lids = new Spring(0.33);
  private readonly pivot = new Vector3();
  private readonly velocity = new Vector3();
  private started = false;
  private cooldown = 0;
  private previousAngle = 0;
  private rebound = 0;
  private lastToll = -100;
  private blink = 7;

  constructor(readonly rig: Rig, readonly brain: Brain) {}

  head(dt: number, bow: number, impact: number, recoil: number) {
    const { view, gait, time, death } = this.brain;
    const bones = this.rig.bones;
    delta.subVectors(view.gazeTarget, bones.chest.position);
    const ahead = delta.dot(gait.forward);
    const desiredPitch = Math.atan2(-delta.y, Math.max(4, Math.hypot(delta.x, delta.z)));
    const yaw = clamp(Math.atan2(delta.dot(gait.lateral), ahead), -1.03, 1.03);
    const lateral = this.turn.update(yaw * (1 - death), dt, 3.3, 0.94, 1.9);
    const down = this.nod.update(clamp(desiredPitch - bow - 0.14, -0.78, 0.83) * (1 - death)
      + death * 0.34, dt, 3.9, 0.89, 1.9);
    bones.neck1.pose(down * 0.28 - recoil * 0.054, lateral * 0.29, 0.016 * impact);
    bones.neck2.pose(down * 0.32, lateral * 0.32, -0.03 * lateral);
    bones.head.pose(down * 0.4 + impact * 0.025 - recoil * 0.095, lateral * 0.39, lateral * 0.09);
    view.headPosition.copy(bones.head.position);
    this.blink -= dt;
    if (this.blink < -0.48) this.blink = 6.5 + 4 * Math.abs(Math.sin(time));
    const interest = Math.max(view.awareness, view.mood === 'curious' || view.mood === 'inspect' ? 1 : 0);
    this.eyes.openness = clamp(this.lids.update((0.32 + interest * 0.68) * (1 - death) * (1 - clamp(recoil * 0.52)) *
      smooth(Math.abs(this.blink + 0.22) / 0.23), dt, 15));
    this.eyes.aperture = 1 - interest * 0.63;
    inverse.copy(bones.head.rotation).invert();
    for (let index = 0; index < 2; index++) {
      delta.subVectors(view.gazeTarget, bones.head.position).applyQuaternion(inverse).sub(offsets[index]).normalize();
      delta.z = Math.max(0.35, delta.z);
      this.eyes.targets[index].lerp(delta.normalize(), 1 - Math.exp(-dt * 7)).normalize();
    }
  }

  swing(dt: number, basis: Quaternion, cradle: number, pull: number) {
    const { view, gait, events, time, death, elapsed } = this.brain;
    const bones = this.rig.bones;
    const bell = bones.bell.pose();
    if (!this.started) {
      this.pivot.copy(bell.position);
      this.started = true;
    }
    delta.subVectors(bell.position, this.pivot).divideScalar(dt);
    acceleration.subVectors(delta, this.velocity).divideScalar(dt).clampLength(0, 14);
    acceleration.y = 0;
    this.pivot.copy(bell.position);
    this.velocity.copy(delta);
    const effort = view.mood === 'toll' ? smooth((elapsed - 0.8) / 1.4) * (1 - smooth((elapsed - 3.1) / 1.3)) : 0;
    const drag = 0.58 + cradle * 3 + death * 3;
    delta.copy(acceleration).multiplyScalar(0.12).addScaledVector(gait.forward, -0.48 * effort);
    this.bell.step(dt, delta, 1.62, drag, 0.51);
    delta.copy(acceleration).multiplyScalar(0.19).addScaledVector(this.bell.tilt, 0.3);
    if (this.rebound > 0) {
      delta.addScaledVector(this.bell.tilt, 15).addScaledVector(this.tongue.tilt, -15);
      this.rebound -= dt;
    }
    this.tongue.step(dt, delta, 2.55, drag * 0.6, 0.73);
    const free = (1 - 0.9 * cradle) * (1 - death);
    this.bell.orient(bell.rotation, basis, free);
    bell.position.y -= cradle * 4.5;
    const tongue = bones.tongue.pose();
    this.tongue.orient(tongue.rotation, basis, free);
    tongue.position.addScaledVector(gait.forward, pull * 0.52);
    tongue.position.y -= pull * 0.85;
    const separation = this.bell.tilt.distanceTo(this.tongue.tilt) * free;
    this.cooldown -= dt;
    const deliberate = view.mood === 'toll' && elapsed > 2 && time - this.lastToll > 10;
    const threshold = deliberate ? 0.17 : 0.255;
    if (separation >= threshold && this.previousAngle < threshold && this.cooldown <= 0 &&
        !view.drawn.tongue && !view.drawn.crown && death === 0) {
      const strength = deliberate ? 1 : clamp(this.tongue.velocity.distanceTo(this.bell.velocity) * 0.3, 0.04, 0.23);
      events.emit('creature/toll', { position: bell.position.clone(), strength });
      if (deliberate) this.lastToll = time;
      this.rebound = 0.18;
      this.cooldown = 2.5;
    }
    this.previousAngle = separation;
  }
}

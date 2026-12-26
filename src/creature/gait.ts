import { Quaternion, Vector3 } from 'three';
import type { LastWalk } from './shallows';
import { FOOTPRINT } from './anatomy';
import { angle, clamp, smooth, Spring } from './ik';
import type { EventBus, PhysicsWorld } from '../contracts';

export type Side = 'L' | 'R';
export const sides: Side[] = ['L', 'R'];
export type Obstacle = { x: number; z: number; radius: number };
export const up = new Vector3(0, 1, 0), right = new Vector3(1, 0, 0);
const normal = new Vector3(), offset = new Vector3(), pivot = new Vector3(), roll = new Quaternion();
const candidate = new Vector3(), midpoint = new Vector3(), goal = new Vector3(), acceleration = new Vector3();

class Print {
  position = new Vector3();
  rotation = new Quaternion();
  yaw = 0;

  sample(world: PhysicsWorld, x: number, z: number, yaw: number) {
    const forwardX = Math.sin(yaw), forwardZ = Math.cos(yaw);
    const { heelZ, toeZ, halfWidth } = FOOTPRINT;
    const heel = world.terrainHeight(x + forwardX * heelZ, z + forwardZ * heelZ);
    const toe = world.terrainHeight(x + forwardX * toeZ, z + forwardZ * toeZ);
    const left = world.terrainHeight(x + forwardZ * halfWidth, z - forwardX * halfWidth);
    const rightHeight = world.terrainHeight(x - forwardZ * halfWidth, z + forwardX * halfWidth);
    const centre = world.terrainHeight(x, z);
    if (!Number.isFinite(heel + toe + left + rightHeight + centre)) return false;
    const longitudinal = (heel - toe) / (toeZ - heelZ);
    const lateral = (rightHeight - left) / (2 * halfWidth);
    if (Math.hypot(longitudinal, lateral) > 0.57) return false;
    normal.set(forwardX * longitudinal + forwardZ * lateral, 1, forwardZ * longitudinal - forwardX * lateral).normalize();
    this.rotation.setFromUnitVectors(up, normal).multiply(roll.setFromAxisAngle(up, yaw));
    this.position.set(x, Math.max(centre, heel + heelZ * longitudinal, (left + rightHeight) / 2), z);
    this.yaw = yaw;
    return true;
  }

  copy(other: Print) {
    this.position.copy(other.position);
    this.rotation.copy(other.rotation);
    this.yaw = other.yaw;
  }
}

export class Foot extends Print {
  readonly start = new Print();
  readonly target = new Print();
  readonly ankle = new Vector3();
  readonly sign: number;
  planted = true;
  toePitch = 0;
  constructor(readonly side: Side) {
    super();
    this.sign = side === 'L' ? 1 : -1;
  }

  swing(phase: number, height: number, stamp: boolean) {
    // Accelerate, coast under the hip, then brake. Keep the sole high until the last third.
    const ramp = 0.25;
    const travel = phase < ramp ? phase ** 2 / (2 * ramp) :
      phase > 1 - ramp ? 1 - ramp - (1 - phase) ** 2 / (2 * ramp) : phase - ramp / 2;
    this.position.lerpVectors(this.start.position, this.target.position, travel / (1 - ramp));
    this.rotation.slerpQuaternions(this.start.rotation, this.target.rotation, stamp ? smooth(phase) : smooth((phase - 0.14) / 0.62)); // turns only while it is well off the ground
    const lift = smooth(phase / 0.48) * (1 - smooth((phase - (stamp ? 0.62 : 0.52)) / (stamp ? 0.38 : 0.48)));
    this.position.y += height * lift;
    const pitch = (stamp ? 0.088 : 0.13) * smooth(phase / 0.4) * (1 - smooth((phase - 0.4) / 0.32))
      - (stamp ? 0.05 : 0.08) * smooth((phase - 0.5) / 0.25) * (1 - smooth((phase - 0.75) / 0.25));
    const pivotZ = 4.8 - 8.3 * smooth((phase - 0.35) / 0.54);
    pivot.set(0, 0, pivotZ).applyQuaternion(this.rotation);
    this.rotation.multiply(roll.setFromAxisAngle(right, pitch));
    this.position.add(pivot).sub(offset.set(0, 0, pivotZ).applyQuaternion(this.rotation));
    this.toePitch = -0.8 * pitch;
  }

  locateAnkle() {
    this.ankle.set(0, 4.2, -1.5).applyQuaternion(this.rotation).add(this.position);
  }
}

export interface Drive {
  walk?: LastWalk;
  speed: number;
  heading: number;
  limp: boolean;
  stamp: Side | null;
  kick: boolean;
  single: boolean;
  lock: boolean;
}

export class Gait {
  readonly feet = { L: new Foot('L'), R: new Foot('R') };
  readonly centre = new Vector3();
  readonly velocity = new Vector3();
  readonly forward = new Vector3();
  readonly lateral = new Vector3();
  readonly capture = new Vector3();
  readonly transfer = new Spring();
  readonly bias = new Spring();
  readonly heading = new Spring();
  readonly elevation = new Spring();
  readonly impulse = new Vector3();
  readonly lean = new Vector3();
  readonly impacts = { L: 10, R: 10 };
  active: Foot | null = null;
  next: Side = 'L';
  elapsed = 0;
  duration = 0;
  shiftTime = 0;
  stepCount = 0;
  recovery = 0;
  height = 0;
  stamping = false;
  kicking = false;
  private readonly supportCentre = new Vector3();
  private readonly destination = new Vector3();
  private readonly from = new Vector3();
  private desiredYaw: number;
  private missed = 0;
  private readonly catchOffset = new Vector3();
  private restTime = 1;

  constructor(readonly world: PhysicsWorld, readonly events: EventBus, readonly obstacles: Obstacle[],
    x: number, z: number, yaw: number) {
    this.desiredYaw = this.heading.value = yaw;
    this.axes();
    for (const side of sides) {
      const foot = this.feet[side];
      candidate.set(x, 0, z).addScaledVector(this.lateral, 6.4 * foot.sign);
      if (!foot.sample(world, candidate.x, candidate.z, yaw)) {
        foot.position.copy(candidate);
        foot.rotation.setFromAxisAngle(up, yaw);
        foot.yaw = yaw;
      }
      foot.target.copy(foot);
      foot.locateAnkle();
    }
    this.supportCentre.lerpVectors(this.feet.L.position, this.feet.R.position, 0.5);
    this.centre.copy(this.supportCentre);
    this.elevation.value = this.centre.y;
  }

  private axes() {
    this.forward.set(Math.sin(this.heading.value), 0, Math.cos(this.heading.value));
    this.lateral.set(this.forward.z, 0, -this.forward.x);
  }

  push(delta: Vector3) {
    this.impulse.add(delta).clampLength(0, 9);
    // Capture point of an inverted pendulum at hip height. Retain it until the
    // free foot can respond, even if the shove arrived halfway through a swing.
    this.catchOffset.copy(this.impulse).multiplyScalar(Math.sqrt(28 / 9.81));
    this.catchOffset.y = 0;
    if (this.catchOffset.length() > 2.4) this.recovery = 3.6;
  }

  private plan(drive: Drive) {
    const catching = !drive.walk && this.catchOffset.lengthSq() > 2.4 ** 2;
    const side = drive.stamp ?? (catching ? (this.catchOffset.dot(this.lateral) > 0 ? 'L' : 'R') : this.next);
    const foot = this.feet[side], other = this.feet[side === 'L' ? 'R' : 'L'];
    const turning = angle(drive.heading - this.desiredYaw);
    const speed = Math.abs(drive.speed) * (drive.limp ? (side === 'R' ? 0.68 : 0.48) : 1);
    const closing = speed < 0.1 && !drive.single && !drive.stamp && !catching;
    const spread = offset.subVectors(other.position, foot.position).dot(this.forward);
    if (!drive.walk && closing && Math.abs(turning) < 0.06 && Math.abs(angle(foot.yaw - other.yaw)) < 0.08 && Math.abs(spread) < 1) return;
    let yaw = this.desiredYaw + clamp(turning, -0.54, 0.54);
    const stepForward = Math.sin(yaw), stepSouth = Math.cos(yaw);
    const stride = drive.single ? 9 : Math.sign(drive.speed) * Math.min(13.2, speed * 2.07) * clamp(1.32 - Math.abs(turning), 0, 1);
    candidate.copy(other.position);
    candidate.x += stepForward * stride + stepSouth * 12.8 * foot.sign;
    candidate.z += stepSouth * stride - stepForward * 12.8 * foot.sign;
    if (closing && Math.abs(turning) > 0.06) {
      candidate.copy(this.supportCentre);
      candidate.x += stepSouth * 6.4 * foot.sign;
      candidate.z -= stepForward * 6.4 * foot.sign;
    }
    if (catching) candidate.addScaledVector(this.catchOffset, 0.74);
    if (drive.stamp) candidate.copy(foot.position);
    if (drive.walk) {
      const planned = drive.walk.plan(candidate, foot, other, this.desiredYaw);
      if (planned === null) return;
      yaw = planned;
    }
    for (const obstacle of this.obstacles) {
      const dx = candidate.x - obstacle.x, dz = candidate.z - obstacle.z;
      const distance = Math.hypot(dx, dz), margin = obstacle.radius + 7.5;
      if (distance < margin) {
        if (drive.stamp) return;
        candidate.x += (distance ? dx / distance : 1) * (margin - distance);
        candidate.z += (distance ? dz / distance : 0) * (margin - distance);
      }
    }
    let safe = false;
    for (let attempt = 0; attempt < 5; attempt++) {
      if (drive.walk?.blocked(candidate)) return;
      if (foot.target.sample(this.world, candidate.x, candidate.z, yaw) &&
          Math.abs(foot.target.position.y - other.position.y) < 6 &&
          foot.target.position.distanceTo(other.position) < 23) {
        safe = true;
        break;
      }
      candidate.lerp(foot.position, 0.22);
    }
    if (!safe) {
      this.recovery = 2.8;
      this.missed = 0.8;
      this.next = other.side;
      return;
    }
    this.catchOffset.set(0, 0, 0);
    foot.start.copy(foot);
    this.next = other.side;
    this.active = foot;
    this.desiredYaw = yaw;
    this.elapsed = 0;
    this.stamping = !!drive.stamp;
    this.kicking = drive.kick;
    this.from.copy(this.supportCentre);
    this.destination.lerpVectors(foot.target.position, other.position, 0.5);
    const length = foot.position.distanceTo(foot.target.position);
    // L swings while the injured right knee has to accept the load.
    this.shiftTime = this.restTime > 0.3 && !catching ? 0.82 : drive.limp && side === 'L' ? 0.35 : catching ? 0.24 : 0.22;
    this.duration = this.shiftTime + (drive.stamp ? 2.85 : Math.max(1.75, Math.sqrt(length / 4.85)) *
      (drive.speed > 7 ? 0.91 : 1) * (drive.limp && side === 'L' ? 0.88 : 1));
    this.height = drive.stamp ? 3.8 : clamp(length * 0.095, 0.9, 2.85);
    if (drive.walk) {
      // Keep the bad leg low and let the hips catch up before lifting again.
      this.height = drive.walk.crossesPlayer(foot.position, foot.target.position) ? 4.5 : side === 'R' ? 0.82 : 1.65;
      this.duration = this.shiftTime + Math.max(1.57, Math.sqrt(length / 5.1));
    }
    if (!drive.stamp) this.height += 2.6 * Math.abs(angle(yaw - foot.yaw)); // the toes of a turning foot swing wide: it has to clear the ground
    this.restTime = 0;
  }

  step(dt: number, drive: Drive) {
    this.impacts.L += dt;
    this.impacts.R += dt;
    this.recovery = Math.max(0, this.recovery - dt);
    this.missed -= dt;
    this.capture.copy(this.centre).add(this.catchOffset);
    if (!this.active && !drive.lock && this.missed <= 0) this.plan(drive);
    let load = 0;
    const foot = this.active;
    if (foot) {
      // A player can step into a print after lift-off. Hold the sole aloft
      // until they clear it, including steps already in flight at surrender.
      const blocked = drive.walk?.blocked(foot.target.position);
      if (!blocked || (this.height > 3 && this.elapsed < (this.duration + this.shiftTime) / 2)) this.elapsed += dt;
      const phase = clamp((this.elapsed - this.shiftTime) / (this.duration - this.shiftTime));
      load = -foot.sign * (1 - smooth((phase - 0.58) / 0.42));
      if (phase > 0 && foot.planted) {
        foot.planted = false;
        this.events.emit('creature/footLift', { foot: foot.side, position: foot.position.clone() });
      }
      if (!foot.planted) foot.swing(phase, this.height, this.stamping);
      if (this.kicking && !foot.planted) {
        const sweep = smooth(phase / 0.36) - 0.84 * smooth((phase - 0.36) / 0.24)
          + 0.64 * smooth((phase - 0.60) / 0.19) - 0.8 * smooth((phase - 0.79) / 0.21);
        foot.position.addScaledVector(this.lateral, foot.sign * 1.72 * sweep);
      }
      this.supportCentre.lerpVectors(this.from, this.destination, clamp(this.elapsed / this.duration));
      if (phase >= 1) {
        foot.copy(foot.target);
        foot.planted = true;
        this.impacts[foot.side] = 0;
        this.active = null;
        this.stepCount++;
        this.events.emit('creature/footstep', {
          foot: foot.side, position: foot.position.clone(), impact: this.stamping ? 1.5 : this.height / 3,
          material: this.world.terrainMaterial(foot.position.x, foot.position.z),
        });
      }
    } else this.restTime += dt;

    this.heading.update(this.desiredYaw, dt, 2.65, 1, 0.57);
    this.axes();
    const transfer = this.transfer.update(load, dt, 4.3, 0.86, 9);
    this.lean.addScaledVector(this.impulse, dt);
    this.impulse.multiplyScalar(Math.exp(-1.45 * dt));
    this.lean.multiplyScalar(Math.exp(-0.86 * dt));
    goal.copy(this.supportCentre).add(this.lean);
    goal.y = this.centre.y;
    acceleration.subVectors(goal, this.centre).multiplyScalar(25).addScaledVector(this.velocity, -9).clampLength(0, 10);
    this.velocity.addScaledVector(acceleration, dt);
    this.centre.addScaledVector(this.velocity, dt);
    this.centre.y = this.elevation.update(this.supportCentre.y, dt, 4);
    midpoint.copy(this.centre).addScaledVector(this.lateral, transfer * 1.75 + this.bias.update(drive.limp ? 0.7 : 0, dt, 3.6));
    for (const side of sides) this.feet[side].locateAnkle();
    return midpoint;
  }
}

import { Quaternion, Vector3 } from 'three';
import type { PhysicsWorld } from '../../contracts';
import { WIND_DIRECTION, gustAt, windAt } from '../../core/wind';
import { makeHit } from '../../physics/world';
import type { ClothEnvironment } from '../../player/cloth';
import { BONE_INDEX, type BoneName, type Rig } from '../../player/skeleton';

export const COLUMNS = 64, ROWS = 14, MANTLE = COLUMNS * ROWS;
export const TAIL = 96, COUNT = MANTLE + 2 * TAIL;
const STEP = 1 / 120, PITCH = 1.55 / (TAIL - 1);
type Crook = { keyPosition: Vector3; keyRotation: Quaternion; keyInHands: number };
const chest = BONE_INDEX.spine3;
const neutral = new Quaternion();

class Capsule {
  readonly start = new Vector3();
  readonly delta = new Vector3();
  inverse = 0;
  constructor(readonly from: BoneName, readonly to: BoneName, readonly radius: number, readonly offset = 0) {}
  pose(rig: Rig, scratch: Vector3) {
    this.start.copy(rig.position[BONE_INDEX[this.from]]);
    this.delta.copy(rig.position[BONE_INDEX[this.to]]);
    if (this.offset) {
      scratch.set(this.offset, 0, 0).applyQuaternion(rig.rotation[chest]);
      this.start.add(scratch); this.delta.add(scratch);
    }
    this.delta.sub(this.start);
    this.inverse = 1 / Math.max(1e-9, this.delta.lengthSq());
  }
}

/** Verlet particles in world space. The two tails use a centreline with a
 * transported transverse direction. The mantle remembers its draped lengths. */
export class Drape {
  readonly position = new Float32Array(COUNT * 3);
  readonly widths = new Float32Array(TAIL * 2 * 3);
  private readonly previous = new Float32Array(COUNT * 3);
  private readonly goal = new Float32Array(COUNT * 3);
  private readonly lastRoot = new Vector3();
  private readonly shoulder = [new Quaternion(), new Quaternion()];
  private readonly fall = new Vector3();
  private readonly opened = new Vector3();
  private readonly shoulderWeight = new Float32Array(MANTLE);
  private readonly scratch = new Vector3();
  private readonly tangent = new Vector3();
  private readonly width = new Vector3();
  private readonly gust = { x: 0, z: 0 };
  private readonly links: Float32Array;
  private readonly capsules = [
    new Capsule('hips','spine2',.115,.043), new Capsule('hips','spine2',.115,-.043),
    new Capsule('spine2','neck',.111,.055), new Capsule('spine2','neck',.111,-.055),
    new Capsule('clavicleL','upperArmL',.076), new Capsule('clavicleR','upperArmR',.076),
    new Capsule('upperArmL','forearmL',.082), new Capsule('upperArmR','forearmR',.082),
    new Capsule('forearmL','handL',.048), new Capsule('forearmR','handR',.048),
    new Capsule('thighL','shinL',.093), new Capsule('thighR','shinR',.093),
    new Capsule('shinL','footL',.052), new Capsule('shinR','footR',.052),
    new Capsule('neck','head',.113),
    new Capsule('spine1','spine3',.148),
  ];
  private readonly clasp = new Vector3();
  private readonly inward = new Vector3();
  private readonly staff = new Capsule('hips','hips',.017);
  private readonly probes = Array.from({length: 24}, makeHit);
  private readonly patch = new Uint8Array(COUNT);
  private time = 0;
  private remainder = 0;
  private started = false;

  constructor(private readonly rest: Int16Array, private readonly world: Pick<PhysicsWorld,'closestSurface'>, private readonly key: Crook) {
    if (rest.length !== MANTLE * 3) throw new Error('Unexpected mantle dimensions');
    const links: number[] = [];
    const link = (i: number, j: number, stiffness: number) => {
      const a = i * 3, b = j * 3;
      const length = Math.hypot(rest[a]-rest[b], rest[a+1]-rest[b+1], rest[a+2]-rest[b+2]) * .0001;
      const left = i % ROWS === 0 ? 0 : 1, right = j % ROWS === 0 ? 0 : 1;
      if (left + right) links.push(a, b, length, stiffness * left / (left + right), stiffness * right / (left + right));
    };
    for (let c = 0; c < COLUMNS; c++) for (let r = 0; r < ROWS; r++) {
      const i = c * ROWS + r;
      const across = Math.min(1, Math.max(0, (Math.abs(rest[i*3]) - 650)/1550));
      this.shoulderWeight[i] = across * across * (3-2*across);
      this.patch[i] = (c >> 3) * 2 + (r < 8 ? 0 : 1);
      if (r) link(i - 1, i, 1);
      if (c) link(i - ROWS, i, .93);
      if (c && r) { link(i - ROWS - 1, i, .41); link(i - 1, i - ROWS, .41); }
      if (r >= 2) link(i - 2, i, .36);
      if (c >= 2) link(i - 2 * ROWS, i, .28);
    }
    for (let i = MANTLE; i < COUNT; i++) this.patch[i] = 16 + Math.floor((i - MANTLE) / 24);
    this.links = new Float32Array(links);
  }

  update(dt: number, rig: Rig, environment: ClothEnvironment) {
    const root = rig.position[0], reset = !this.started || root.distanceToSquared(this.lastRoot) > 4;
    if (!reset && dt <= 0) return;
    const rotation = rig.rotation[chest], centre = rig.position[chest], point = this.scratch;
    const { position, previous, goal, rest } = this;
    // Carry the shoulder panel over the sleeve as the elbow swings. A fast
    // backswing can cross the whole panel between collision projections.
    this.fall.set(0,-1,0).applyQuaternion(rotation);
    for (let side = 0; side < 2; side++) {
      const joint = side ? BONE_INDEX.upperArmR : BONE_INDEX.upperArmL;
      const direction = point.subVectors(rig.position[joint+1],rig.position[joint]).normalize();
      // Overhead holds lift the sleeve but the back panel still hangs down.
      const swing = this.shoulder[side].setFromUnitVectors(this.fall, direction);
      const angle = swing.angleTo(neutral);
      if (angle > 1.12) swing.slerp(neutral, 1 - 1.12 / angle);
    }
    for (let i = 0; i < MANTLE * 3; i += 3) {
      point.fromArray(rest,i).multiplyScalar(.0001).applyQuaternion(rotation).add(centre);
      const weight = this.shoulderWeight[i/3];
      if (weight) {
        const side = rest[i] < 0 ? 1 : 0;
        const pivot = rig.position[side ? BONE_INDEX.upperArmR : BONE_INDEX.upperArmL];
        this.opened.subVectors(point,pivot).applyQuaternion(this.shoulder[side]).add(pivot);
        point.lerp(this.opened,weight*.76);
      }
      point.toArray(goal,i);
    }
    for (let tail = 0; tail < 2; tail++) {
      const base = (MANTLE + tail * TAIL) * 3;
      point.set(tail ? -.074 : -.014, tail ? .111 : .133, -.158).applyQuaternion(rotation).add(centre).toArray(goal, base);
      if (reset) for (let row = 1; row < TAIL; row++) {
        point.set(0, 0, -.6 * row * PITCH).applyQuaternion(rotation);
        goal[base+row*3] = goal[base]+point.x;
        goal[base+row*3+1] = goal[base+1]+point.y-.8*row*PITCH;
        goal[base+row*3+2] = goal[base+2]+point.z;
      }
    }
    if (reset) {
      position.set(goal); previous.set(goal); this.started = true; this.remainder = 0;
    } else {
      point.subVectors(root, this.lastRoot).multiplyScalar(.93);
      for (let i = 0; i < position.length; i += 3) {
        position[i] += point.x; position[i+1] += point.y; position[i+2] += point.z;
        previous[i] += point.x; previous[i+1] += point.y; previous[i+2] += point.z;
      }
    }
    this.lastRoot.copy(root);
    for (const capsule of this.capsules) capsule.pose(rig, point);
    this.clasp.set(-.062,.132,.102).applyQuaternion(rotation).add(centre);
    this.inward.set(0,0,1).applyQuaternion(rotation);
    const staff = this.staff;
    staff.start.set(0, -.59, 0).applyQuaternion(this.key.keyRotation).add(this.key.keyPosition);
    staff.delta.set(0, 1.11, 0).applyQuaternion(this.key.keyRotation);
    staff.inverse = 1 / staff.delta.lengthSq();
    // Share one nearby tangent plane among each small patch of cloth.
    for (let k = 0; k < this.probes.length; k++) {
      const sample = k < 16 ? (Math.floor(k / 2) * 8 + 4) * ROWS + (k % 2 ? 11 : 5) : MANTLE + 24 * (k - 16) + 12;
      const hit = this.probes[k];
      if (!this.world.closestSurface(point.fromArray(position, sample * 3), k < 16 ? .18 : .24, hit)) hit.distance = Infinity;
    }
    this.remainder = Math.min(STEP * 5, this.remainder + dt);
    while (this.remainder >= STEP - 1e-9) {
      this.remainder -= STEP; this.time += STEP;
      this.advance(environment);
      for (let iteration = 0; iteration < 4; iteration++) {
        this.constrain();
        if (iteration === 1 || iteration === 3) this.collide(environment);
      }
    }
    this.transport(rotation);
  }

  private advance(environment: ClothEnvironment) {
    const { position, previous, lastRoot, gust, goal } = this;
    gustAt(lastRoot.x, lastRoot.z, gust);
    const wind = windAt(lastRoot.x, lastRoot.z) * 9;
    const x = WIND_DIRECTION.x * wind + gust.x - environment.velocity.x;
    const z = WIND_DIRECTION.z * wind + gust.z - environment.velocity.z;
    const y = -.8 * environment.velocity.y, speed = Math.hypot(x, y, z);
    const drag = Math.min(1, 14 / (speed + 6));
    for (let i = 0; i < COUNT; i++) {
      const ribbon = i >= MANTLE, row = ribbon ? (i - MANTLE) % TAIL : i % ROWS;
      const along = row / (ribbon ? TAIL - 1 : ROWS - 1);
      const offset = i * 3;
      if (!row) {
        for (let axis = offset; axis < offset+3; axis++) previous[axis] = position[axis] = goal[axis];
        continue;
      }
      const phase = this.time * (ribbon ? 5 + .72 * speed : 6 + speed) - along * (ribbon ? 9.5 : 11) + (ribbon ? i >= MANTLE + TAIL ? 2.2 : 0 : Math.floor(i / ROWS) * .28);
      const ripple = Math.sin(phase) * along * (ribbon ? 5.4 + 1.6 * Math.sin(this.time * .83 + i * 1e-3) : .6);
      const lift = ribbon
        ? speed * (Math.cos(phase*.73) * 4.3 * along + (i >= MANTLE + TAIL ? -.52 : .45))
        : Math.cos(phase*.73) * speed * along * .35;
      const catchAir = drag * (ribbon ? 3.6 + along : .22 + 2.7 * along ** 2);
      const memory = ribbon ? 0 : .21 * (1 - along) ** 3 + .009 + .049*this.shoulderWeight[i];
      const keep = ribbon ? .979 : .945;
      for (let axis = 0; axis < 3; axis++) {
        const k = offset + axis, now = position[k];
        const force = axis === 0 ? x*catchAir-z*ripple : axis === 2 ? z*catchAir+x*ripple : y*catchAir + lift - 9.81*environment.gravityScale;
        position[k] += keep * (now - previous[k]) + force * STEP * STEP + memory * (goal[k] - now);
        previous[k] = now;
      }
    }
  }

  private constrain() {
    const { links, position, previous } = this;
    for (let k = 0; k < links.length; k += 5) {
      const a = links[k], b = links[k+1];
      const x = position[b]-position[a], y = position[b+1]-position[a+1], z = position[b+2]-position[a+2];
      const strain = 1 - links[k+2] / Math.sqrt(x*x+y*y+z*z+1e-14);
      const left = strain * links[k+3], right = strain * links[k+4];
      position[a] += left*x; position[a+1] += left*y; position[a+2] += left*z;
      position[b] -= right*x; position[b+1] -= right*y; position[b+2] -= right*z;
    }
    // Follow each tie outwards. Carry past positions with large corrections
    // so that catching on a moving shoulder does not launch the free ends.
    for (let i = MANTLE; i < COUNT; i++) {
      const row = (i - MANTLE) % TAIL;
      if (!row) continue;
      const k = i * 3;
      const dx = position[k]-position[k-3], dy = position[k+1]-position[k-2], dz = position[k+2]-position[k-1];
      const pull = 1 - PITCH / Math.sqrt(dx*dx+dy*dy+dz*dz+1e-14);
      for (let axis = k; axis < k+3; axis++) {
        const bend = row > 1 ? (position[axis-6] - 2*position[axis-3] + position[axis]) * .08 : 0;
        const back = (position[axis] - position[axis-3]) * pull;
        position[axis] -= back; previous[axis] -= back * .90;
        position[axis-3] += bend;
      }
    }
  }

  private collide(environment: ClothEnvironment) {
    const { position, previous, capsules, staff } = this;
    for (let i = 0; i < COUNT; i++) {
      const ribbon = i >= MANTLE;
      if ((ribbon ? (i - MANTLE) % TAIL : i % ROWS) === 0) continue;
      const base = i * 3;
      let x = position[base], y = position[base+1], z = position[base+2];
      for (let j = 0; j <= capsules.length; j++) {
        if (j === capsules.length && this.key.keyInHands > .03) break;
        const capsule = j === capsules.length ? staff : capsules[j];
        const { start, delta, inverse } = capsule;
        const radius = capsule.radius + (ribbon ? .029 : .013);
        const px = x-start.x, py = y-start.y, pz = z-start.z;
        const t = Math.max(0, Math.min(1, (px*delta.x + py*delta.y + pz*delta.z)*inverse));
        const dx = px-delta.x*t, dy = py-delta.y*t, dz = pz-delta.z*t;
        const squared = dx*dx + dy*dy + dz*dz;
        if (capsule === staff && !ribbon) {
          // The staff is lashed over the mantle. Keep the wool on the wearer’s side.
          const depth = dx*this.inward.x + dy*this.inward.y + dz*this.inward.z;
          if (depth < radius && squared - depth*depth < .0016 && depth > -.18) {
            const push = radius-depth;
            x += this.inward.x*push; y += this.inward.y*push; z += this.inward.z*push;
          }
          continue;
        }
        if (squared >= radius*radius || squared < 1e-12) continue;
        const push = radius / Math.sqrt(squared) - 1;
        x += dx*push; y += dy*push; z += dz*push;
      }
      // The corners are caught under the brooch, including during a reach.
      if (!ribbon && (i < ROWS*6 || i >= MANTLE-ROWS*6)) {
        const dx = x-this.clasp.x, dy = y-this.clasp.y, dz = z-this.clasp.z;
        const depth = dx*this.inward.x + dy*this.inward.y + dz*this.inward.z;
        const distance = Math.sqrt(Math.max(0, dx*dx + dy*dy + dz*dz - depth*depth));
        if (depth > -.012 && distance < .048) {
          const pull = (depth+.012) * Math.min(1,(.048-distance)/.022);
          x -= pull*this.inward.x; y -= pull*this.inward.y; z -= pull*this.inward.z;
        }
      }
      const hit = this.probes[this.patch[i]], local = hit.distance !== Infinity;
      const plane = local ? hit.point : environment.planePoint;
      if (plane) {
        const n = local ? hit.normal : environment.planeNormal;
        const depth = (x-plane.x)*n.x + (y-plane.y)*n.y + (z-plane.z)*n.z - (ribbon ? .034 : .012);
        if (depth < 0 && depth > -.35) { x -= depth*n.x; y -= depth*n.y; z -= depth*n.z; }
      }
      previous[base] += (x-position[base])*.72;
      previous[base+1] += (y-position[base+1])*.72;
      previous[base+2] += (z-position[base+2])*.72;
      position[base] = x; position[base+1] = y; position[base+2] = z;
    }
  }

  private transport(rotation: Quaternion) {
    const { width, position, tangent, scratch } = this;
    for (let tail = 0; tail < 2; tail++) {
      width.set(1, 0, 0).applyQuaternion(rotation);
      const base = MANTLE + tail * TAIL;
      for (let row = 0; row < TAIL; row++) {
        tangent.fromArray(position, (base + Math.min(TAIL-1, row+1))*3)
          .sub(scratch.fromArray(position, (base + Math.max(0, row-1))*3)).normalize();
        width.addScaledVector(tangent, -width.dot(tangent));
        if (width.lengthSq() < 1e-6) width.set(0,1,0).cross(tangent);
        width.normalize();
        const along = row / (TAIL-1);
        scratch.copy(width).applyAxisAngle(tangent, .48 * Math.sin(6*along + 2*tail + this.time) * along)
          .toArray(this.widths, (tail * TAIL + row)*3);
      }
    }
  }
}

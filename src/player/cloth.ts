/**
 * Mantle and ribbon tails: position-based cloth in world space. Most of the body's travel is carried rigidly and what the
 * cloth should feel of it comes back as air drag, which keeps it stable at 20 m/s and lets it stream convincingly.
 */
import { BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, Mesh, Quaternion, Vector3 } from 'three';
import { WIND_DIRECTION, gustAt, windAt, windState } from '../core/wind';
import { PALETTE, type PlayerMaterials } from './materials';
import { clamp, lerp, saturate, smoothstep } from './math';
import { BIND_RIG, BONE_INDEX, type BoneName, type Rig } from './skeleton';

interface Capsule { from: number; to: number; radius: number; a: Vector3; b: Vector3; offset?: Vector3 }
const bone = (name: BoneName) => BONE_INDEX[name];
const capsule = (from: BoneName, to: BoneName, radius: number, offset?: Vector3): Capsule =>
  ({ from: bone(from), to: bone(to), radius, a: new Vector3(), b: new Vector3(), offset });

const COLUMNS = 27, ROWS = 9;
const RIBBON_POINTS = 24, RIBBON_LENGTH = 1.55, RIBBON_WIDTH = 0.062;
const MANTLE_COUNT = COLUMNS * ROWS, PARTICLES = MANTLE_COUNT + RIBBON_POINTS * 2;
/** Render subdivision of the mantle grid. */
export const FINE_COLUMNS = (COLUMNS - 1) * 2 + 1, FINE_ROWS = (ROWS - 1) * 2 + 1;

const scratchA = new Vector3(), scratchB = new Vector3(), scratchC = new Vector3(), scratchQ = new Quaternion();
/** Deeper than this below a surface and it is not the surface the cloth lies on: it has moved, or the body has. */
const PLANE_REACH = 0.35;
/** Metres by which the ground or the wall moves a point of the cloth at most, each time it is asked. */
const PLANE_PUSH = 0.012;
const gust = { x: 0, z: 0 };

export interface ClothEnvironment {
  /** Velocity of the body through the air. */
  velocity: Vector3;
  /** A surface the cloth must stay outside of, or null. */
  planePoint: Vector3 | null;
  planeNormal: Vector3;
  gravityScale: number;
}

export class PlayerCloth {
  readonly mantle: Mesh; readonly ribbons: Mesh;
  private readonly position = new Float32Array(PARTICLES * 3);
  private readonly previous = new Float32Array(PARTICLES * 3);
  private readonly inverseMass = new Float32Array(PARTICLES);
  /** Rest position in the space of spine3 (mantle) for pins and shape memory. */
  private readonly rest = new Float32Array(MANTLE_COUNT * 3);
  private readonly memory = new Float32Array(MANTLE_COUNT);
  /** Rest distance to the neighbour above in the mantle. */
  private readonly downLength = new Float32Array(MANTLE_COUNT);
  private readonly links: { i: number; j: number; length: number; stiffness: number }[] = [];
  private readonly capsules: Capsule[] = [
    capsule('hips', 'spine2', 0.1, new Vector3(0.045, 0, 0)), capsule('hips', 'spine2', 0.1, new Vector3(-0.045, 0, 0)),
    capsule('spine2', 'neck', 0.1, new Vector3(0.05, 0, 0)), capsule('spine2', 'neck', 0.1, new Vector3(-0.05, 0, 0)),
    capsule('clavicleL', 'upperArmL', 0.084), capsule('clavicleR', 'upperArmR', 0.084),
    capsule('upperArmL', 'forearmL', 0.074), capsule('upperArmR', 'forearmR', 0.074),
    capsule('forearmL', 'handL', 0.045), capsule('forearmR', 'handR', 0.045),
    capsule('neck', 'head', 0.125),
    capsule('thighL', 'shinL', 0.082), capsule('thighR', 'shinR', 0.082), capsule('shinL', 'footL', 0.055), capsule('shinR', 'footR', 0.055),
  ];
  private readonly fine = new Float32Array(FINE_COLUMNS * FINE_ROWS * 3);
  private readonly fineNormal = new Float32Array(FINE_COLUMNS * FINE_ROWS * 3);
  private readonly lastCentre = new Vector3();
  private started = false; private accumulator = 0; private time = 0;

  constructor(materials: PlayerMaterials) {
    this.buildMantle(); this.buildRibbons();
    this.mantle = new Mesh(this.mantleGeometry(), materials.cloth); this.mantle.name = 'mantle';
    this.ribbons = new Mesh(this.ribbonGeometry(), materials.cloth); this.ribbons.name = 'ribbons';
    for (const mesh of [this.mantle, this.ribbons]) { mesh.frustumCulled = false; mesh.castShadow = mesh.receiveShadow = true; mesh.matrixAutoUpdate = false; }
  }

  // ---------------------------------------------------------------- construction

  private buildMantle(): void {
    const chest = BIND_RIG.position[bone('spine3')]!;
    for (let c = 0; c < COLUMNS; c++) {
      const u = c / (COLUMNS - 1);
      for (let r = 0; r < ROWS; r++) {
        // From the clasp below the right collarbone, across the chest, round the back and forward again under the clasp. The upper
        // edge crosses over and falls away in a diagonal, so the front opens like a coat thrown on, not like a curtain.
        const v = r / (ROWS - 1), i = c * ROWS + r, angle = lerp(lerp(-0.62, 0.62, v ** 0.8), Math.PI * 2 - lerp(0.42, 0.95, v), u);
        const sideways = Math.sin(angle), ahead = Math.cos(angle), across = Math.abs(sideways);
        // Long over the left shoulder and back, cut short where the right arm must be free.
        const length = 0.2 + 0.2 * smoothstep(0.5, -0.6, ahead) + 0.11 * smoothstep(0.1, 1, sideways) - 0.05 * smoothstep(-0.2, -1, sideways);
        const shelf = smoothstep(0, 0.42, v); // runs out over the shoulder, then falls
        const lapped = 0.016 * smoothstep(0.2, 0.06, u); // the crossing edge lies on top
        const reach = lerp(0.09, lerp(0.132, 0.24, across ** 1.5), shelf) + 0.05 * v * v + lapped;
        const depth = ahead < 0 ? lerp(1.32, 1.12, shelf) : 1.0;
        const drop = 0.04 * shelf + length * smoothstep(0.12, 1, v) * lerp(0.98, 1.05, v);
        const x = sideways * reach, z = ahead * reach * depth - 0.022, y = 1.488 - drop + 0.02 * across * (1 - v);
        this.rest[i * 3] = x - chest.x; this.rest[i * 3 + 1] = y - chest.y; this.rest[i * 3 + 2] = z - chest.z;
        this.inverseMass[i] = r === 0 ? 0 : 1;
        this.memory[i] = lerp(0.3, 0.035, smoothstep(0, 0.9, v));
      }
    }
    for (let i = 0; i < MANTLE_COUNT; i++) if (i % ROWS) this.downLength[i] = Math.hypot(...[0, 1, 2].map((axis) => this.rest[i * 3 + axis]! - this.rest[(i - 1) * 3 + axis]!));
    const link = (i: number, j: number, stiffness: number) => {
      const length = Math.hypot(this.rest[i * 3]! - this.rest[j * 3]!, this.rest[i * 3 + 1]! - this.rest[j * 3 + 1]!, this.rest[i * 3 + 2]! - this.rest[j * 3 + 2]!);
      this.links.push({ i, j, length, stiffness });
    };
    for (let c = 0; c < COLUMNS; c++) for (let r = 0; r < ROWS; r++) {
      const i = c * ROWS + r;
      if (r + 1 < ROWS) link(i, i + 1, 1);
      if (c + 1 < COLUMNS) link(i, i + ROWS, 0.9);
      if (c + 1 < COLUMNS && r + 1 < ROWS) { link(i, i + ROWS + 1, 0.45); link(i + 1, i + ROWS, 0.45); }
      if (r + 2 < ROWS) link(i, i + 2, 0.32);
      if (c + 2 < COLUMNS) link(i, i + ROWS * 2, 0.2);
    }
  }
  private buildRibbons(): void {
    const length = RIBBON_LENGTH / (RIBBON_POINTS - 1);
    for (let k = 0; k < 2; k++) for (let n = 0; n < RIBBON_POINTS; n++) {
      const i = MANTLE_COUNT + k * RIBBON_POINTS + n;
      this.inverseMass[i] = n === 0 ? 0 : 1;
      if (n > 0) this.links.push({ i: i - 1, j: i, length, stiffness: 1 });
      if (n > 1) this.links.push({ i: i - 2, j: i, length: length * 2, stiffness: 0.12 });
    }
  }

  private mantleGeometry(): BufferGeometry {
    const geometry = new BufferGeometry(), sheet = FINE_COLUMNS * FINE_ROWS, colour = new Float32Array(sheet * 2 * 3), tint = new Color();
    for (let side = 0; side < 2; side++) for (let c = 0; c < FINE_COLUMNS; c++) for (let r = 0; r < FINE_ROWS; r++) {
      const v = r / (FINE_ROWS - 1), i = side * sheet + c * FINE_ROWS + r;
      const pleat = 0.5 + 0.5 * Math.sin((c / (FINE_COLUMNS - 1)) * 58 + Math.sin(c * 0.7) * 0.8);
      const border = smoothstep(0.86, 0.9, v) * (1 - smoothstep(0.955, 0.985, v));
      if (side === 0) tint.copy(PALETTE.vermilionGroove).lerp(PALETTE.vermilion, saturate(0.55 + 0.45 * pleat * v + 0.3 * (1 - v))).lerp(PALETTE.vermilionGroove, border * 0.8).lerp(PALETTE.ribbonTip, smoothstep(0.975, 1, v) * 0.5);
      else tint.copy(PALETTE.vermilionLining);
      colour.set([tint.r, tint.g, tint.b], i * 3);
    }
    const index: number[] = [], at = (side: number, c: number, r: number) => side * sheet + c * FINE_ROWS + r;
    for (let c = 0; c + 1 < FINE_COLUMNS; c++) for (let r = 0; r + 1 < FINE_ROWS; r++) {
      index.push(at(0, c, r), at(0, c, r + 1), at(0, c + 1, r), at(0, c + 1, r), at(0, c, r + 1), at(0, c + 1, r + 1));
      index.push(at(1, c, r), at(1, c + 1, r), at(1, c, r + 1), at(1, c + 1, r), at(1, c + 1, r + 1), at(1, c, r + 1));
    }
    for (let c = 0; c + 1 < FINE_COLUMNS; c++) {
      const r = FINE_ROWS - 1; index.push(at(0, c, r), at(0, c + 1, r), at(1, c, r), at(0, c + 1, r), at(1, c + 1, r), at(1, c, r));
    }
    for (const c of [0, FINE_COLUMNS - 1]) for (let r = 0; r + 1 < FINE_ROWS; r++) index.push(at(0, c, r), at(0, c, r + 1), at(1, c, r), at(0, c, r + 1), at(1, c, r + 1), at(1, c, r));
    this.dynamic(geometry, sheet * 2); geometry.setAttribute('color', new BufferAttribute(colour, 3)); geometry.setIndex(index);
    return geometry;
  }
  private ribbonGeometry(): BufferGeometry {
    const geometry = new BufferGeometry(), colour = new Float32Array(RIBBON_POINTS * 2 * 3 * 3), index: number[] = [], tint = new Color();
    for (let k = 0; k < 2; k++) for (let n = 0; n < RIBBON_POINTS; n++) for (let e = 0; e < 3; e++) {
      const v = n / (RIBBON_POINTS - 1), i = (k * RIBBON_POINTS + n) * 3 + e;
      tint.copy(PALETTE.vermilionGroove).lerp(PALETTE.vermilion, 0.55 + 0.45 * smoothstep(0, 0.3, v)).lerp(PALETTE.ribbonTip, 0.45 * smoothstep(0.6, 1, v));
      if (e === 1) tint.multiplyScalar(0.86);
      colour.set([tint.r, tint.g, tint.b], i * 3);
      if (n + 1 < RIBBON_POINTS && e < 2) index.push(i, i + 3, i + 1, i + 1, i + 3, i + 4);
    }
    this.dynamic(geometry, RIBBON_POINTS * 6); geometry.setAttribute('color', new BufferAttribute(colour, 3)); geometry.setIndex(index);
    return geometry;
  }
  private dynamic(geometry: BufferGeometry, count: number): void {
    for (const name of ['position', 'normal']) {
      const attribute = new BufferAttribute(new Float32Array(count * 3), 3); attribute.setUsage(DynamicDrawUsage); geometry.setAttribute(name, attribute);
    }
  }

  // ---------------------------------------------------------------- simulation

  private restWorld(i: number, rig: Rig, out: Vector3): Vector3 {
    return out.set(this.rest[i * 3]!, this.rest[i * 3 + 1]!, this.rest[i * 3 + 2]!).applyQuaternion(rig.rotation[bone('spine3')]!).add(rig.position[bone('spine3')]!);
  }
  private ribbonRoot(k: number, rig: Rig, out: Vector3): Vector3 {
    return out.set(k ? -0.035 : 0.035, 0.1, -0.125).applyQuaternion(rig.rotation[bone('spine3')]!).add(rig.position[bone('spine3')]!);
  }

  reset(rig: Rig): void {
    for (let i = 0; i < MANTLE_COUNT; i++) this.restWorld(i, rig, scratchA).toArray(this.position, i * 3);
    for (let k = 0; k < 2; k++) for (let n = 0; n < RIBBON_POINTS; n++) {
      this.ribbonRoot(k, rig, scratchA); scratchA.y -= (n * RIBBON_LENGTH) / (RIBBON_POINTS - 1) * 0.9;
      scratchB.set(0, 0, -0.012 * n).applyQuaternion(rig.rotation[bone('spine3')]!); scratchA.add(scratchB).toArray(this.position, (MANTLE_COUNT + k * RIBBON_POINTS + n) * 3);
    }
    this.previous.set(this.position); this.lastCentre.copy(rig.position[0]!); this.started = true; this.accumulator = 0;
  }

  update(dt: number, rig: Rig, environment: ClothEnvironment): void {
    const centre = rig.position[0]!;
    if (!this.started || centre.distanceTo(this.lastCentre) > 3) this.reset(rig);
    // Carry most of the travel rigidly.
    const carried = 0.9, dx = (centre.x - this.lastCentre.x) * carried, dy = (centre.y - this.lastCentre.y) * carried * 0.9, dz = (centre.z - this.lastCentre.z) * carried;
    for (let i = 0; i < PARTICLES; i++) {
      this.position[i * 3]! += dx; this.position[i * 3 + 1]! += dy; this.position[i * 3 + 2]! += dz;
      this.previous[i * 3]! += dx; this.previous[i * 3 + 1]! += dy; this.previous[i * 3 + 2]! += dz;
    }
    this.lastCentre.copy(centre);
    for (const c of this.capsules) {
      c.a.copy(rig.position[c.from]!); c.b.copy(rig.position[c.to]!);
      if (c.offset) { scratchA.copy(c.offset).applyQuaternion(rig.rotation[c.from]!); c.a.add(scratchA); scratchA.copy(c.offset).applyQuaternion(rig.rotation[c.to]!); c.b.add(scratchA); }
    }
    const step = 1 / 120;
    this.accumulator = Math.min(this.accumulator + dt, step * 5);
    while (this.accumulator >= step * 0.999) { this.accumulator -= step; this.time += step; this.simulate(step, rig, environment); }
    this.pin(rig); this.limitStretch();
    this.writeMantle(); this.writeRibbons(rig);
  }

  private pin(rig: Rig): void {
    for (let c = 0; c < COLUMNS; c++) { const i = c * ROWS; this.restWorld(i, rig, scratchA).toArray(this.position, i * 3); this.previous.set([scratchA.x, scratchA.y, scratchA.z], i * 3); }
    for (let k = 0; k < 2; k++) { const i = MANTLE_COUNT + k * RIBBON_POINTS; this.ribbonRoot(k, rig, scratchA).toArray(this.position, i * 3); this.previous.set([scratchA.x, scratchA.y, scratchA.z], i * 3); }
  }

  private simulate(dt: number, rig: Rig, environment: ClothEnvironment): void {
    const { position: p, previous: q } = this, centre = rig.position[0]!;
    const wind = windAt(centre.x, centre.z, windState.time) * 9;
    gustAt(centre.x, centre.z, gust);
    // Air speed relative to the wearer.
    const airX = WIND_DIRECTION.x * wind + gust.x - environment.velocity.x, airY = -environment.velocity.y * 0.8, airZ = WIND_DIRECTION.z * wind + gust.z - environment.velocity.z;
    const airSpeed = Math.hypot(airX, airY, airZ), gravity = -9.81 * environment.gravityScale;
    const crossX = airSpeed > 0.1 ? -airZ / airSpeed : 1, crossZ = airSpeed > 0.1 ? airX / airSpeed : 0;
    for (let i = 0; i < PARTICLES; i++) {
      if (this.inverseMass[i] === 0) continue;
      const ribbon = i >= MANTLE_COUNT, along = ribbon ? ((i - MANTLE_COUNT) % RIBBON_POINTS) / (RIBBON_POINTS - 1) : (i % ROWS) / (ROWS - 1);
      const catching = ribbon ? 3.4 + 1.2 * along : 1.5 * along * along + 0.12;
      const drag = Math.min(1, 14 / (airSpeed + 6)); // force saturates so fast falls do not turn the cloth inside out
      const which = ribbon && i >= MANTLE_COUNT + RIBBON_POINTS ? 1.9 : 0;
      const flutter = Math.sin(this.time * (7 + airSpeed * 1.15) - along * 11 + which + (ribbon ? 0 : i * 0.35)) * airSpeed * (ribbon ? 1.5 * along : 0.42 * along);
      const lift = ribbon ? Math.sin(this.time * (5 + airSpeed * 0.8) - along * 8 + which * 2) * airSpeed * 0.75 * along : 0;
      const ax = airX * catching * drag + crossX * flutter, ay = airY * catching * drag + gravity + lift, az = airZ * catching * drag + crossZ * flutter;
      const keep = ribbon ? 0.985 : 0.955;
      for (let axis = 0; axis < 3; axis++) {
        const k = i * 3 + axis, now = p[k]!;
        p[k] = now + (now - q[k]!) * keep + (axis === 0 ? ax : axis === 1 ? ay : az) * dt * dt;
        q[k] = now;
      }
    }
    this.pin(rig);
    for (let i = 0; i < MANTLE_COUNT; i++) {
      const memory = this.memory[i]!; if (this.inverseMass[i] === 0) continue;
      this.restWorld(i, rig, scratchA);
      p[i * 3]! += (scratchA.x - p[i * 3]!) * memory; p[i * 3 + 1]! += (scratchA.y - p[i * 3 + 1]!) * memory; p[i * 3 + 2]! += (scratchA.z - p[i * 3 + 2]!) * memory;
    }
    for (let iteration = 0; iteration < 5; iteration++) {
      for (const { i, j, length, stiffness } of this.links) {
        const a = i * 3, b = j * 3, dx = p[b]! - p[a]!, dy = p[b + 1]! - p[a + 1]!, dz = p[b + 2]! - p[a + 2]!;
        const distance = Math.sqrt(dx * dx + dy * dy + dz * dz) + 1e-9, wa = this.inverseMass[i]!, wb = this.inverseMass[j]!, total = wa + wb;
        if (total === 0) continue;
        const correction = ((distance - length) / distance / total) * stiffness;
        p[a]! += dx * correction * wa; p[a + 1]! += dy * correction * wa; p[a + 2]! += dz * correction * wa;
        p[b]! -= dx * correction * wb; p[b + 1]! -= dy * correction * wb; p[b + 2]! -= dz * correction * wb;
      }
      if (iteration >= 2) this.collide(environment);
    }
    this.limitStretch();
  }

  /**
   * Cloth does not stretch, however hard it is pulled: from the root outwards, whatever is too far from its neighbour is brought
   * back. The past moves along, so that being caught up adds no speed.
   */
  private limitStretch(): void {
    const p = this.position, q = this.previous;
    const follow = (i: number, leader: number, limit: number) => {
      const a = leader * 3, b = i * 3, dx = p[b]! - p[a]!, dy = p[b + 1]! - p[a + 1]!, dz = p[b + 2]! - p[a + 2]!, distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (distance <= limit) return;
      const back = limit / distance - 1;
      p[b]! += dx * back; p[b + 1]! += dy * back; p[b + 2]! += dz * back; q[b]! += dx * back; q[b + 1]! += dy * back; q[b + 2]! += dz * back;
    };
    for (let k = 0; k < 2; k++) for (let n = 1; n < RIBBON_POINTS; n++) { const i = MANTLE_COUNT + k * RIBBON_POINTS + n; follow(i, i - 1, (RIBBON_LENGTH / (RIBBON_POINTS - 1)) * 1.06); }
    for (let c = 0; c < COLUMNS; c++) for (let r = 1; r < ROWS; r++) { const i = c * ROWS + r; follow(i, i - 1, this.downLength[i]! * 1.25); }
  }

  private collide(environment: ClothEnvironment): void {
    const p = this.position, q = this.previous, plane = environment.planePoint, n = environment.planeNormal;
    for (let i = 0; i < PARTICLES; i++) {
      if (this.inverseMass[i] === 0) continue;
      const k = i * 3, ribbon = i >= MANTLE_COUNT;
      let x = p[k]!, y = p[k + 1]!, z = p[k + 2]!;
      for (let c = 0; c < this.capsules.length; c++) {
        // The head only pushes the collar's neighbours; legs and lower arms only matter to ribbons and the long hem.
        const { a, b, radius } = this.capsules[c]!, r = radius + (ribbon ? 0.012 : 0.014);
        const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
        const t = clamp(((x - a.x) * dx + (y - a.y) * dy + (z - a.z) * dz) / (dx * dx + dy * dy + dz * dz + 1e-9), 0, 1);
        const ox = x - a.x - dx * t, oy = y - a.y - dy * t, oz = z - a.z - dz * t, squared = ox * ox + oy * oy + oz * oz;
        if (squared >= r * r || squared < 1e-10) continue;
        const push = r / Math.sqrt(squared) - 1;
        x += ox * push; y += oy * push; z += oz * push;
        q[k]! += (x - q[k]!) * 0.06; q[k + 1]! += (y - q[k + 1]!) * 0.06; q[k + 2]! += (z - q[k + 2]!) * 0.06; // friction
      }
      if (plane) {
        const depth = (x - plane.x) * n.x + (y - plane.y) * n.y + (z - plane.z) * n.z - 0.015;
        if (depth < 0 && depth > -PLANE_REACH) { // a surface that turns up all at once lifts the cloth, it does not throw it over the head
          const out = Math.min(-depth, PLANE_PUSH), kept = depth < -PLANE_PUSH ? 1 : 0.2; x += n.x * out; y += n.y * out; z += n.z * out;
          q[k]! += (kept < 1 ? x - q[k]! : n.x * out) * kept; q[k + 1]! += kept < 1 ? 0 : n.y * out; q[k + 2]! += (kept < 1 ? z - q[k + 2]! : n.z * out) * kept;
        }
      }
      p[k] = x; p[k + 1] = y; p[k + 2] = z;
    }
  }

  // ---------------------------------------------------------------- meshes

  private writeMantle(): void {
    const { fine, fineNormal } = this, p = this.position;
    const cubic = (a: number, b: number, c: number, d: number) => (-a + 9 * b + 9 * c - d) / 16;
    const read = (c: number, r: number, axis: number) => p[(clamp(c, 0, COLUMNS - 1) * ROWS + clamp(r, 0, ROWS - 1)) * 3 + axis]!;
    for (let c = 0; c < FINE_COLUMNS; c++) for (let r = 0; r < FINE_ROWS; r++) for (let axis = 0; axis < 3; axis++) {
      const c0 = c >> 1, r0 = r >> 1;
      const column = (cc: number) => (r & 1 ? cubic(read(cc, r0 - 1, axis), read(cc, r0, axis), read(cc, r0 + 1, axis), read(cc, r0 + 2, axis)) : read(cc, r0, axis));
      fine[(c * FINE_ROWS + r) * 3 + axis] = c & 1 ? cubic(column(c0 - 1), column(c0), column(c0 + 1), column(c0 + 2)) : column(c0);
    }
    this.mantleNormals();
    // Stiff pleats, deeper towards the hem, then normals again so they shade.
    for (let c = 0; c < FINE_COLUMNS; c++) for (let r = 0; r < FINE_ROWS; r++) {
      const v = r / (FINE_ROWS - 1), i = (c * FINE_ROWS + r) * 3;
      const pleat = Math.sin((c / (FINE_COLUMNS - 1)) * 58 + Math.sin(c * 0.7) * 0.8) * 0.0085 * smoothstep(0.15, 1, v);
      for (let axis = 0; axis < 3; axis++) fine[i + axis]! += fineNormal[i + axis]! * pleat;
    }
    this.mantleNormals();
    const geometry = this.mantle.geometry, position = geometry.attributes.position!.array as Float32Array, normal = geometry.attributes.normal!.array as Float32Array;
    const sheet = FINE_COLUMNS * FINE_ROWS * 3;
    for (let i = 0; i < sheet; i++) {
      position[i] = fine[i]! + fineNormal[i]! * 0.004; normal[i] = fineNormal[i]!;
      position[sheet + i] = fine[i]! - fineNormal[i]! * 0.004; normal[sheet + i] = -fineNormal[i]!;
    }
    geometry.attributes.position!.needsUpdate = true; geometry.attributes.normal!.needsUpdate = true;
  }
  private mantleNormals(): void {
    const { fine, fineNormal } = this;
    for (let c = 0; c < FINE_COLUMNS; c++) for (let r = 0; r < FINE_ROWS; r++) {
      const left = Math.max(0, c - 1) * FINE_ROWS + r, right = Math.min(FINE_COLUMNS - 1, c + 1) * FINE_ROWS + r;
      const above = c * FINE_ROWS + Math.max(0, r - 1), below = c * FINE_ROWS + Math.min(FINE_ROWS - 1, r + 1);
      scratchA.fromArray(fine, right * 3).sub(scratchC.fromArray(fine, left * 3)); scratchB.fromArray(fine, below * 3).sub(scratchC.fromArray(fine, above * 3));
      scratchC.crossVectors(scratchB, scratchA).normalize().toArray(fineNormal, (c * FINE_ROWS + r) * 3);
    }
  }

  private writeRibbons(rig: Rig): void {
    const geometry = this.ribbons.geometry, position = geometry.attributes.position!.array as Float32Array, normal = geometry.attributes.normal!.array as Float32Array;
    scratchQ.copy(rig.rotation[bone('spine3')]!);
    for (let k = 0; k < 2; k++) {
      const width = scratchC.set(1, 0, 0).applyQuaternion(scratchQ); // transported down the ribbon so it never flips
      for (let n = 0; n < RIBBON_POINTS; n++) {
        const base = MANTLE_COUNT + k * RIBBON_POINTS, i = base + n;
        const before = Math.max(0, n - 1) + base, after = Math.min(RIBBON_POINTS - 1, n + 1) + base;
        scratchA.fromArray(this.position, after * 3).sub(scratchB.fromArray(this.position, before * 3)).normalize();
        width.addScaledVector(scratchA, -width.dot(scratchA)).normalize();
        const v = n / (RIBBON_POINTS - 1), half = RIBBON_WIDTH * 0.5 * (0.55 + 0.6 * smoothstep(0, 0.35, v)) * (1 - 0.25 * smoothstep(0.7, 1, v));
        const twist = Math.sin(v * 5 + k * 2 + this.time * 1.3) * 0.35 * v, cosine = Math.cos(twist), sine = Math.sin(twist);
        scratchB.crossVectors(width, scratchA);
        const wx = width.x * cosine + scratchB.x * sine, wy = width.y * cosine + scratchB.y * sine, wz = width.z * cosine + scratchB.z * sine;
        const nx = scratchB.x * cosine - width.x * sine, ny = scratchB.y * cosine - width.y * sine, nz = scratchB.z * cosine - width.z * sine;
        // The end is cut on a slant.
        const slant = n === RIBBON_POINTS - 1 ? 0.035 : 0;
        for (let e = 0; e < 3; e++) {
          const o = ((k * RIBBON_POINTS + n) * 3 + e) * 3, s = (e - 1) * half, crease = e === 1 ? -0.006 : 0, tip = slant * (e - 1);
          position[o] = this.position[i * 3]! + wx * s + nx * crease + scratchA.x * tip; position[o + 1] = this.position[i * 3 + 1]! + wy * s + ny * crease + scratchA.y * tip;
          position[o + 2] = this.position[i * 3 + 2]! + wz * s + nz * crease + scratchA.z * tip;
          normal[o] = nx + wx * (e - 1) * 0.25; normal[o + 1] = ny + wy * (e - 1) * 0.25; normal[o + 2] = nz + wz * (e - 1) * 0.25;
        }
      }
    }
    geometry.attributes.position!.needsUpdate = true; geometry.attributes.normal!.needsUpdate = true;
  }
}

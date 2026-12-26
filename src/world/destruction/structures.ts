/**
 * Collapse set pieces. The first part of each collapse is scripted physics (a hinge with the right inertia), so it always
 * looks right and can be stood on; the rest is handed to the rigid bodies.
 */
import { BoxGeometry, CylinderGeometry, Matrix4, Quaternion, Vector3 } from 'three';
import type { EventBus, MovingFrame } from '../../contracts';
import { Collider, type World } from '../../physics/world';
import { DebrisFrame, type DebrisBodies } from './bodies';
import type { DebrisEmitters } from './emitters';
import type { Random } from './random';
import { BLOCK, DRUM, SLAB } from './shapes';
import { Hinge, SolidPiece } from './solids';

export interface StructureContext { world: World; bodies: DebrisBodies; emitters: DebrisEmitters; random: Random; events: EventBus | null }
export type StructureState = 'intact' | 'cracking' | 'falling' | 'broken';

export interface Structure {
  readonly id: string;
  readonly state: StructureState;
  /** Frames the player may stand on, including those of the pieces left behind. */
  readonly frames: readonly MovingFrame[];
  readonly colliders: readonly Collider[];
  /** World impulse in N s at a world point. */
  hit(position: Vector3, impulse: Vector3): void;
  /** Once per fixed step, after the bodies. */
  step(dt: number): void;
  reset(): void;
  dispose(): void;
  /** Return true when the body belongs to this structure and its break has been dealt with. */
  bodyBroke(id: number): boolean;
}

const DENSITY = 2300;
const UP = new Vector3(0, 1, 0);
const point = new Vector3(), arm = new Vector3(), velocity = new Vector3(), pose = new Vector3(), turn = new Quaternion(), matrix = new Matrix4(), one = new Vector3(1, 1, 1), probe = new Vector3();

// ------------------------------------------------------------------ leaning pillar

export interface ToppleOptions {
  /** Centre of the foot on the ground. */
  base: Vector3;
  /** Direction it leans and falls. */
  toward: { x: number; z: number };
  height?: number; radius?: number; drums?: number;
  /** Radians it already leans. Must leave it stable. */
  lean?: number;
}

/** Leaning pillar. Pushed past its balance it falls about its base edge and breaks into drums where it lands. */
export class ToppleStructure implements Structure {
  state: StructureState = 'intact';
  readonly hinge = new Hinge();
  readonly mass: number;
  readonly height: number; readonly radius: number;
  readonly frame: DebrisFrame;
  readonly frames: MovingFrame[] = [];
  readonly colliders: Collider[] = [];
  /** Seconds since it passed its balance. */
  fallTime = 0;
  private readonly drums: SolidPiece[] = [];
  /** Its drums, held in place until it breaks. */
  readonly bodyIds: Int32Array;
  private readonly rest: Vector3[] = [];
  private readonly restTurn = new Quaternion();
  private readonly centre = new Vector3();
  private readonly pillar: Collider;
  private readonly drumHeight: number;

  constructor(readonly id: string, private readonly context: StructureContext, options: ToppleOptions) {
    const { world, bodies } = context;
    this.height = options.height ?? 28; this.radius = options.radius ?? 1.6;
    const count = options.drums ?? Math.round(this.height / (this.radius * 1.75)), H = this.height, r = this.radius;
    this.drumHeight = H / count; this.mass = DENSITY * Math.PI * r * r * H;
    const hinge = this.hinge; hinge.setDirection(options.toward.x, options.toward.z);
    hinge.edge.copy(options.base).addScaledVector(hinge.toward, r);
    const limit = Math.atan2(r, H / 2), lean = Math.min(options.lean ?? limit * 0.7, limit * 0.95), c = Math.cos(lean), s = Math.sin(lean);
    hinge.offset = -r * c + (H / 2) * s; hinge.height = r * s + (H / 2) * c;
    hinge.gyration = (3 * r * r + H * H) / 12 + r * r + (H * H) / 4;
    this.restTurn.setFromAxisAngle(hinge.axis, lean);
    for (let i = 0; i < count; i++)
      this.rest.push(new Vector3(0, (i + 0.5) * this.drumHeight, 0).addScaledVector(hinge.toward, -r).applyQuaternion(this.restTurn).add(hinge.edge));
    this.centre.copy(hinge.edge).addScaledVector(hinge.toward, hinge.offset); this.centre.y += hinge.height;
    this.frame = new DebrisFrame(`${id}/pillar`);
    this.pillar = world.add(new Collider(new CylinderGeometry(r, r, H, 20, Math.max(4, count)), { frame: this.frame, material: 'stone' }));
    this.frames.push(this.frame); this.colliders.push(this.pillar);
    this.bodyIds = new Int32Array(count).fill(-1);
    for (let i = 0; i < count; i++) {
      const piece = SolidPiece.drum(world, bodies, `${id}/drum${i}`, r * 2, this.drumHeight);
      this.drums.push(piece); this.frames.push(piece.frame); this.colliders.push(piece.collider);
    }
    this.reset();
  }

  /** Impulse at that height which just brings it over. */
  impulseToTopple(at: Vector3): number {
    const h = this.hinge, rise = Math.hypot(h.offset, h.height) - h.height;
    return (this.mass * h.gyration * Math.sqrt((2 * 9.81 * rise) / h.gyration)) / Math.max(0.5, at.y - h.edge.y);
  }

  hit(position: Vector3, impulse: Vector3): void {
    if (this.state === 'broken') return;
    arm.copy(position).sub(this.hinge.edge).cross(impulse);
    this.hinge.speed += arm.dot(this.hinge.axis) / (this.mass * this.hinge.gyration);
    if (impulse.lengthSq() > 1e8) {
      const { emitters, bodies } = this.context;
      bodies.wakeNear(position.x, position.y, position.z, 3);
      emitters.shedChips(this.frame, position, arm.copy(impulse).normalize().negate(), 8, 0.8);
    }
  }

  private pillarMatrix(): Matrix4 { this.hinge.transform(this.centre, this.restTurn, pose, turn); return matrix.compose(pose, turn, one); }

  step(dt: number): void {
    const hinge = this.hinge, { bodies } = this.context;
    if (this.state === 'broken') { for (const drum of this.drums) drum.sync(dt); return; }
    if (hinge.angle > 0 || hinge.speed !== 0) {
      hinge.advance(dt);
      if (hinge.angle <= 0) { // back on its foot: most of the rocking energy is lost
        hinge.angle = 0; hinge.speed = Math.abs(hinge.speed) < 0.004 ? 0 : -hinge.speed * 0.3; hinge.update();
      }
      for (let i = 0; i < this.drums.length; i++) { hinge.transform(this.rest[i]!, this.restTurn, pose, turn); bodies.setPose(this.bodyIds[i]!, pose, turn); }
    }
    this.frame.advance(this.pillarMatrix(), dt); this.pillar.refresh();
    if (this.state === 'intact' && hinge.angle > hinge.balance && hinge.speed > 0) {
      this.state = 'falling'; this.fallTime = 0;
      this.context.emitters.shedChips(null, point.copy(hinge.edge), hinge.toward, 14, this.radius, 0.5, 2.5);
      this.context.events?.emit('world/structureBreak', { position: hinge.edge.clone(), size: this.radius });
    }
    if (this.state === 'falling') { this.fallTime += dt; if (this.landed()) this.shatter(dt); }
  }

  /** Has the leading side met the ground or something solid? */
  private landed(): boolean {
    const { world } = this.context, hinge = this.hinge;
    if (hinge.angle > 2.4) return true; // fell over a drop
    for (let k = 3; k <= 10; k++) {
      point.set(0, (this.height * k) / 10, 0).applyQuaternion(this.restTurn).applyQuaternion(hinge.rotation).add(hinge.edge);
      if (point.y <= world.terrainHeight(point.x, point.z)) return true;
      if (hinge.angle < 0.5) continue; // still clear of its neighbours; saves queries too
      if (k % 2 === 0) {
        probe.copy(point).addScaledVector(arm.copy(hinge.toward).applyQuaternion(this.restTurn).applyQuaternion(hinge.rotation), -this.radius);
        const contacts = world.sphereContacts(probe, this.radius * 0.85, 0);
        for (let i = 0; i < contacts.count; i++) { const hit = contacts.hits[i]!; if (hit.frame !== this.frame && hit.distance < 0) return true; }
      }
    }
    return false;
  }

  private shatter(dt: number): void {
    const { bodies, emitters, random, events } = this.context, hinge = this.hinge;
    this.state = 'broken'; this.pillar.enabled = false;
    for (let i = 0; i < this.drums.length; i++) {
      const id = this.bodyIds[i]!;
      bodies.getPosition(id, pose); hinge.velocityAt(pose, velocity);
      // The joints open: drums spread along the pillar, slew and roll apart, the far ones most.
      const share = (i + 0.5) / this.drums.length;
      const fall = velocity.length();
      velocity.multiplyScalar(0.6).addScaledVector(hinge.axis, random.signed() * (0.8 + 0.16 * fall)).addScaledVector(hinge.toward, 0.2 * fall + random.signed() * 0.7);
      velocity.y += 0.6 * fall + random.next() * 0.12 * fall; // the blow is spent; what is left throws the drum about
      arm.copy(hinge.spin).multiplyScalar(0.4).addScaledVector(UP, random.signed() * (0.3 + 1.1 * share));
      bodies.setSolitary(id, 0.35);
      bodies.makeDynamic(id, velocity, arm); this.drums[i]!.attach(id, dt);
      if (i % 2 === 0) emitters.shedChips(null, pose, UP, 5, this.radius, 0.45, 2.5);
    }
    this.hinge.transform(this.centre, this.restTurn, pose, turn);
    events?.emit('world/structureBreak', { position: pose.clone(), size: this.height });
  }

  reset(): void {
    const { bodies } = this.context;
    this.state = 'intact'; this.fallTime = 0; this.hinge.reset();
    for (const drum of this.drums) drum.detach();
    for (let i = 0; i < this.bodyIds.length; i++) {
      if (this.bodyIds[i]! >= 0) bodies.release(this.bodyIds[i]!);
      const id = bodies.spawn(DRUM, this.rest[i]!, this.restTurn, this.radius * 2, this.drumHeight, this.radius * 2, DENSITY);
      if (id < 0) throw new Error('debris pool too small for structures');
      bodies.makeKinematic(id); this.bodyIds[i] = id;
    }
    this.frame.reset(this.pillarMatrix()); this.pillar.enabled = true; this.pillar.refresh();
  }
  bodyBroke(): boolean { return false; }
  dispose(): void { for (let i = 0; i < this.bodyIds.length; i++) this.context.bodies.release(this.bodyIds[i]!); this.context.world.remove(this.pillar); for (const d of this.drums) d.dispose(); }
}

// ------------------------------------------------------------------ campanile top

export interface CrumbleBlockSpec {
  /** World centre of the block's rigid box. */
  centre: Vector3;
  /** World orientation of the rigid box (+Z points radially outward unless `outward` is given). */
  quaternion: Quaternion;
  /** Full box extents (width, height, depth) in metres. */
  size: Vector3;
  /** Masonry course index (0 = lowest course, higher = upper courses). */
  course: number;
  /** Optional unit outward slip direction in XZ. */
  outward?: Vector3;
}

export interface CrumbleOptions {
  /** Centre of the underside of the section (top of the sound masonry). */
  base: Vector3;
  yaw?: number; halfWidth?: number; height?: number; courses?: number; blocksPerSide?: number; wallThickness?: number;
  /** Impulse that loosens the masonry right at the hit, N s. Weaker hits add up. */
  toughness?: number;
  /** Explicit block placements (for example a circular parapet crown) in place of the generated square walls. */
  blocks?: readonly CrumbleBlockSpec[];
  /** Whether to place a breakable roof slab on top of the courses. Defaults to true for generated walls, false for custom blocks. */
  platform?: boolean;
  /** Whether to add static box colliders for the intact blocks. Defaults to true; set false when a sculpted prop collider covers them. */
  staticColliders?: boolean;
  /** Outward slip speed range [min, max] in m/s when custom blocks release from their courses. */
  outwardSpeed?: readonly [number, number];
  /** Seconds each newly freed custom block ignores static geometry so it clears the parapet ledge cleanly. */
  ghostSeconds?: number;
  /** Seconds each newly freed block ignores pair contacts with its immediate neighbours while peeling apart. */
  solitarySeconds?: number;
}

/** The platform is let go early: the script knows nothing of the blocks it would sink into. */
const RELEASE_ANGLE = 0.2;
const HIT_REACH = 4.5; // m over which a hit fades
const CRACK_SPEED = 9, CASCADE_SPEED = 3.5; // m/s

/**
 * Masonry walls or a circular parapet crown of blocks, optionally carrying a platform. Loosens from the hit outward;
 * with a platform, the slab tips to the weak side and falls; without one, courses peel outward and settle as rubble.
 */
export class CrumbleTower implements Structure {
  state: StructureState = 'intact';
  readonly platform: SolidPiece;
  readonly frames: MovingFrame[] = [];
  readonly colliders: Collider[] = [];
  readonly hinge = new Hinge();
  /** Block indices in the order they came loose (for tests and sound). */
  readonly looseOrder: number[] = [];
  readonly blockCentres: Vector3[] = [];
  /** Rigid body id for each block, in the same order as `blockCentres` (and `options.blocks`). */
  readonly bodyIds: Int32Array;
  private readonly blockTurn: Quaternion[] = [];
  private readonly blockSize: Vector3[] = [];
  private readonly blockOutward: Vector3[] = [];
  private readonly blockColliders: Collider[] = [];
  private readonly course: number[] = [];
  private readonly damage: Float64Array;
  private readonly due: Float64Array; // time at which a block comes loose, Infinity = holds
  private readonly loose: Uint8Array;
  private readonly quarters: SolidPiece[] = [];
  private readonly platformRest = new Vector3();
  private readonly platformTurn = new Quaternion();
  private readonly platformSize: Vector3;
  private platformBody = -1;
  private readonly quarterBodies = [-1, -1, -1, -1];
  private readonly hitPoint = new Vector3();
  private readonly hitDirection = new Vector3();
  private readonly weakSide = new Vector3();
  private readonly courses: number;
  private readonly toughness: number;
  private readonly customBlocks: boolean;
  private readonly hasPlatform: boolean;
  private readonly hasStaticColliders: boolean;
  private readonly outwardSpeed: readonly [number, number];
  private readonly ghostSeconds: number;
  private readonly solitarySeconds: number;
  private time = 0; private looseCount = 0; private topLoose = 0; private topCount = 0; private cascading = false; private hinged = false; private freeAt = -1;

  constructor(readonly id: string, private readonly context: StructureContext, options: CrumbleOptions) {
    const { world, bodies } = context;
    const half = options.halfWidth ?? 4.2, height = options.height ?? 9, thick = options.wallThickness ?? 1.1, perSide = options.blocksPerSide ?? 3;
    this.customBlocks = Boolean(options.blocks && options.blocks.length > 0);
    this.hasPlatform = options.platform ?? !this.customBlocks;
    this.hasStaticColliders = options.staticColliders ?? true;
    this.outwardSpeed = options.outwardSpeed ?? [3.1, 3.8];
    this.ghostSeconds = options.ghostSeconds ?? (this.customBlocks ? 1.05 : 0);
    this.solitarySeconds = options.solitarySeconds ?? (this.customBlocks ? 0.55 : 0.45);
    this.toughness = options.toughness ?? 1.5e5;
    this.platformTurn.setFromAxisAngle(UP, options.yaw ?? 0);

    if (this.customBlocks) {
      let maxCourse = 0;
      for (const spec of options.blocks!) {
        this.blockCentres.push(spec.centre.clone());
        this.blockTurn.push(spec.quaternion.clone());
        this.blockSize.push(spec.size.clone());
        this.course.push(spec.course);
        maxCourse = Math.max(maxCourse, spec.course);
        const out = spec.outward ? spec.outward.clone().setY(0) : new Vector3(0, 0, 1).applyQuaternion(spec.quaternion).setY(0);
        if (out.lengthSq() < 1e-6) out.subVectors(spec.centre, options.base).setY(0);
        this.blockOutward.push(out.lengthSq() > 1e-6 ? out.normalize() : new Vector3(1, 0, 0));
      }
      this.courses = maxCourse + 1;
    } else {
      this.courses = options.courses ?? 5;
      const rise = height / this.courses, run = (half * 2 - thick) / perSide;
      for (let level = 0; level < this.courses; level++) for (let wall = 0; wall < 4; wall++) for (let k = 0; k < perSide; k++) {
        // Pinwheel corners; every other course runs the other way, which breaks the vertical joints.
        const flip = level % 2 ? -1 : 1, along = (-half + (k + 0.5) * run) * flip;
        const quarter = new Quaternion().setFromAxisAngle(UP, (wall * Math.PI) / 2);
        const blockQ = quarter.clone().premultiply(this.platformTurn);
        this.blockCentres.push(new Vector3(along, (level + 0.5) * rise, half - thick / 2).applyQuaternion(quarter).applyQuaternion(this.platformTurn).add(options.base));
        this.blockTurn.push(blockQ);
        this.blockOutward.push(new Vector3(0, 0, 1).applyQuaternion(blockQ));
        this.blockSize.push(new Vector3(run, rise, thick)); this.course.push(level);
      }
    }

    const count = this.blockCentres.length;
    this.bodyIds = new Int32Array(count).fill(-1); this.damage = new Float64Array(count); this.due = new Float64Array(count); this.loose = new Uint8Array(count);
    for (let i = 0; i < count; i++) {
      if (this.hasStaticColliders) {
        const size = this.blockSize[i]!, geometry = new BoxGeometry(size.x, size.y, size.z);
        geometry.applyMatrix4(matrix.compose(this.blockCentres[i]!, this.blockTurn[i]!, one));
        this.blockColliders.push(world.add(new Collider(geometry, { material: 'stone' })));
      }
      if (this.course[i] === this.courses - 1) this.topCount++;
    }
    this.colliders.push(...this.blockColliders);
    this.platformSize = new Vector3(half * 2 + 0.6, 0.8, half * 2 + 0.6);
    this.platformRest.copy(options.base); this.platformRest.y += height + 0.4;
    this.platform = SolidPiece.box(world, bodies, `${id}/platform`, this.platformSize.x, this.platformSize.y, this.platformSize.z);
    if (this.hasPlatform) {
      for (let i = 0; i < 4; i++) this.quarters.push(SolidPiece.box(world, bodies, `${id}/quarter${i}`, this.platformSize.x / 2, this.platformSize.y, this.platformSize.z / 2));
      for (const piece of [this.platform, ...this.quarters]) { this.frames.push(piece.frame); this.colliders.push(piece.collider); }
    } else {
      // No roof slab: keep the placeholder detached and out of the physics world.
      this.platform.dispose();
    }
    this.reset();
  }

  hit(position: Vector3, impulse: Vector3): void {
    if (this.state === 'broken') return;
    const strength = impulse.length() / this.toughness;
    if (strength < 0.02) return;
    this.hitPoint.copy(position); this.hitDirection.copy(impulse).normalize();
    this.context.emitters.shedChips(null, position, arm.copy(this.hitDirection).negate(), 8, 0.8);
    let any = false;
    const reach = this.customBlocks ? HIT_REACH * 2.2 : HIT_REACH;
    for (let i = 0; i < this.damage.length; i++) {
      if (this.loose[i]) continue;
      const distance = this.blockCentres[i]!.distanceTo(position);
      this.damage[i]! += strength * Math.exp(-distance / reach) * 1.4;
      if (this.damage[i]! >= 1) {
        const courseLag = this.customBlocks ? (this.courses - 1 - this.course[i]!) * 0.10 : 0;
        this.due[i] = Math.min(this.due[i]!, this.time + distance / CRACK_SPEED + courseLag);
        any = true;
      }
    }
    if (any && this.state === 'intact') this.state = 'cracking';
  }

  private loosen(i: number): void {
    const { bodies, random, emitters } = this.context;
    this.loose[i] = 1; this.looseCount++; this.looseOrder.push(i);
    if (this.blockColliders[i]) this.blockColliders[i]!.enabled = false;
    const id = this.bodyIds[i]!, centre = this.blockCentres[i]!;
    if (this.customBlocks) {
      const out = this.blockOutward[i]!;
      const level = this.course[i]!;
      const speed = random.range(this.outwardSpeed[0], this.outwardSpeed[1]) + level * 0.20;
      // Tangential axis = UP x outward (positive spin pitches the top of the block outward over its outer lip).
      probe.crossVectors(UP, out).normalize();
      velocity.copy(out).multiplyScalar(speed).addScaledVector(probe, random.signed() * 0.35);
      velocity.y = random.range(0.0, 0.22) + level * 0.08;
      arm.copy(probe).multiplyScalar(random.range(0.55, 1.15) + level * 0.12)
        .addScaledVector(UP, random.signed() * 0.24)
        .addScaledVector(out, random.signed() * 0.20);
      bodies.setMaterial(id, 0.92, 0.05, 0.14);
      bodies.makeDynamic(id, velocity, arm);
      if (this.ghostSeconds > 0) bodies.setGhost(id, this.ghostSeconds);
      if (this.solitarySeconds > 0) bodies.setSolitary(id, this.solitarySeconds);
    } else {
      const distance = centre.distanceTo(this.hitPoint), near = Math.exp(-distance / HIT_REACH);
      // Dry masonry would just stand there, so each block is squeezed out of the wall; about one in five drops inside.
      arm.set(0, 0, 1).applyQuaternion(this.blockTurn[i]!);
      velocity.copy(this.hitDirection).multiplyScalar(3.5 * near).addScaledVector(arm, random.next() < 0.2 ? -random.range(0.8, 1.6) : random.range(1.5, 3));
      bodies.makeDynamic(id, velocity, arm.set(random.signed(), random.signed(), random.signed()).multiplyScalar(0.8));
      bodies.setSolitary(id, this.solitarySeconds);
    }
    bodies.wakeNear(centre.x, centre.y, centre.z, 1.5);
    if (this.looseCount % 3 === 0) emitters.shedChips(null, centre, UP, 4, 0.8);
    if (this.course[i] === this.courses - 1) { this.topLoose++; this.weakSide.add(arm.copy(centre).sub(this.platformRest).setY(0).normalize()); }
  }

  step(dt: number): void {
    this.time += dt;
    if (this.state === 'intact') return;
    const count = this.due.length;
    for (let i = 0; i < count; i++) if (!this.loose[i] && this.due[i]! <= this.time) this.loosen(i);
    // Past a third gone, the rest follows, nearest to the hit first.
    if (!this.cascading && this.looseCount > count * 0.33) {
      this.cascading = true;
      let nearest = Infinity;
      for (let i = 0; i < count; i++) if (!this.loose[i]) nearest = Math.min(nearest, this.blockCentres[i]!.distanceTo(this.hitPoint));
      const cascade = this.customBlocks ? 5.8 : CASCADE_SPEED;
      for (let i = 0; i < count; i++) if (!this.loose[i]) {
        const courseLag = this.customBlocks ? (this.courses - 1 - this.course[i]!) * 0.10 : 0;
        this.due[i] = Math.min(this.due[i]!, this.time + 0.12 + (this.blockCentres[i]!.distanceTo(this.hitPoint) - nearest) / cascade + courseLag);
      }
      this.context.events?.emit('world/structureBreak', { position: this.hitPoint.clone(), size: this.platformSize.x });
    }
    if (this.hasPlatform) {
      this.movePlatform(dt);
    } else {
      if (this.state === 'cracking' && this.looseCount > 0) this.state = 'falling';
      if (this.state === 'falling' && this.looseCount === count) {
        let allAsleep = true;
        for (let i = 0; i < count; i++) if (!this.context.bodies.isAsleep(this.bodyIds[i]!)) { allAsleep = false; break; }
        if (allAsleep) this.state = 'broken';
      }
    }
  }

  private movePlatform(dt: number): void {
    for (const quarter of this.quarters) quarter.sync(dt);
    if (this.platformBody < 0) return;
    const { bodies } = this.context, hinge = this.hinge;
    if (this.platform.frame.bodyId >= 0) {
      this.platform.sync(dt);
      if (this.state === 'falling' && bodies.isAsleep(this.platformBody)) this.state = 'broken'; // came to rest whole on the rubble
      // Jostling with the blocks still under it must not break it before it has really fallen.
      if (this.time - this.freeAt > 0.7 && this.freeAt >= 0) { bodies.setBreakSpeed(this.platformBody, 6); this.freeAt = -1; }
      return;
    }
    if (!this.hinged && this.topLoose > 0) {
      // The remaining support furthest towards the weak side is the edge it tips over, once that lies behind the centre.
      const side = this.weakSide.lengthSq() > 0.01 ? arm.copy(this.weakSide).normalize() : arm.copy(this.hitDirection).setY(0.001).setY(0).normalize();
      if (side.lengthSq() < 0.5) side.set(1, 0, 0);
      let reach = -Infinity;
      for (let i = 0; i < this.loose.length; i++) if (!this.loose[i] && this.course[i] === this.courses - 1) reach = Math.max(reach, point.copy(this.blockCentres[i]!).sub(this.platformRest).dot(side));
      if (reach < 0.4 || this.topLoose > this.topCount * 0.5) {
        this.hinged = true; this.state = 'falling';
        const back = -Math.max(0.8, Math.min(this.platformSize.x * 0.45, -reach === Infinity ? 0.8 : Math.abs(reach)));
        hinge.reset(); hinge.setDirection(side.x, side.z);
        hinge.edge.copy(this.platformRest).addScaledVector(hinge.toward, back); hinge.edge.y -= this.platformSize.y / 2;
        hinge.offset = -back; hinge.height = this.platformSize.y / 2;
        hinge.gyration = (this.platformSize.x ** 2 + this.platformSize.y ** 2) / 12 + hinge.offset ** 2 + hinge.height ** 2;
      }
    }
    if (this.hinged) {
      // Crushed masonry still carries part of the load at first.
      const before = hinge.speed; hinge.advance(dt);
      const carried = Math.max(0, 0.6 * (1 - hinge.angle / 0.35)); hinge.speed = before + (hinge.speed - before) * (1 - carried); hinge.update();
      hinge.transform(this.platformRest, this.platformTurn, pose, turn);
      bodies.setPose(this.platformBody, pose, turn);
      this.platform.pose(matrix.compose(pose, turn, one), dt);
      if (hinge.angle > RELEASE_ANGLE || this.topLoose === this.topCount) {
        hinge.velocityAt(pose, velocity);
        bodies.makeDynamic(this.platformBody, velocity, hinge.spin); bodies.setGhost(this.platformBody, 0.4); this.freeAt = this.time;
        this.platform.frame.bodyId = this.platformBody;
      }
    } else this.platform.pose(matrix.compose(this.platformRest, this.platformTurn, one), dt);
  }

  bodyBroke(id: number): boolean {
    if (!this.hasPlatform || id !== this.platformBody) return false;
    const { bodies, emitters, random, events } = this.context, size = this.platformSize;
    bodies.getPosition(id, pose); bodies.getQuaternion(id, turn);
    const linear = bodies.getVelocity(id, new Vector3()), spin = bodies.getAngularVelocity(id, new Vector3());
    bodies.release(id); this.platformBody = -1; this.platform.detach(); this.state = 'broken';
    for (let i = 0; i < 4; i++) {
      arm.set((i & 1 ? 0.25 : -0.25) * size.x, 0, (i & 2 ? 0.25 : -0.25) * size.z).applyQuaternion(turn);
      const quarter = bodies.spawn(SLAB, point.copy(pose).add(arm), turn, size.x / 2, size.y, size.z / 2, DENSITY);
      if (quarter < 0) break;
      velocity.crossVectors(spin, arm).add(linear).addScaledVector(arm.normalize(), random.range(0.4, 1.2));
      bodies.setVelocity(quarter, velocity, spin); this.quarterBodies[i] = quarter; this.quarters[i]!.attach(quarter, 1 / 120);
    }
    emitters.shedChips(null, pose, UP, 24, size.x * 0.4, 0.5, 4);
    events?.emit('world/structureBreak', { position: pose.clone(), size: size.x * 1.5 });
    return true;
  }

  reset(): void {
    const { bodies } = this.context;
    this.state = 'intact'; this.time = 0; this.looseCount = 0; this.topLoose = 0; this.cascading = false; this.hinged = false; this.freeAt = -1; this.looseOrder.length = 0;
    this.weakSide.set(0, 0, 0); this.damage.fill(0); this.due.fill(Infinity); this.loose.fill(0); this.hinge.reset();
    for (let i = 0; i < 4; i++) {
      this.quarters[i]?.detach();
      if (this.quarterBodies[i]! >= 0) bodies.release(this.quarterBodies[i]!);
      this.quarterBodies[i] = -1;
    }
    if (this.platformBody >= 0) { bodies.release(this.platformBody); this.platformBody = -1; }
    if (this.hasPlatform) {
      this.platformBody = this.hold(SLAB, this.platformRest, this.platformTurn, this.platformSize);
      this.platform.place(matrix.compose(this.platformRest, this.platformTurn, one));
    }
    for (let i = 0; i < this.bodyIds.length; i++) {
      if (this.bodyIds[i]! >= 0) bodies.release(this.bodyIds[i]!);
      this.bodyIds[i] = this.hold(BLOCK, this.blockCentres[i]!, this.blockTurn[i]!, this.blockSize[i]!);
      if (this.blockColliders[i]) this.blockColliders[i]!.enabled = true;
    }
  }
  private hold(shape: number, position: Vector3, rotation: Quaternion, size: Vector3): number {
    const id = this.context.bodies.spawn(shape, position, rotation, size.x, size.y, size.z, DENSITY);
    if (id < 0) throw new Error('debris pool too small for structures');
    this.context.bodies.makeKinematic(id); return id;
  }
  dispose(): void {
    const { bodies, world } = this.context;
    for (const id of [...this.bodyIds, ...this.quarterBodies, this.platformBody]) if (id >= 0) bodies.release(id);
    for (const c of this.blockColliders) world.remove(c);
    if (this.hasPlatform) { this.platform.dispose(); for (const q of this.quarters) q.dispose(); }
  }
}

// ------------------------------------------------------------------ lintel

export interface LintelOptions {
  /** Middle of the underside at each end (where it sits on its pillar). */
  from: Vector3; to: Vector3;
  width?: number; height?: number;
  /** Length resting on each pillar. */
  bearing?: number;
  /** Seconds the player can stand on it. */
  patience?: number;
  /** Seconds between the crack and the drop. */
  warning?: number;
}

const STEP_REACH = 26; // m within which a footfall matters

/** Stone beam. Heavy steps nearby or a loitering player wear it out; it cracks, shivers, then drops as two halves. */
export class BreakableLintel implements Structure {
  state: StructureState = 'intact';
  readonly frames: MovingFrame[] = [];
  readonly colliders: Collider[] = [];
  /** 0 sound .. 1 cracks. */
  stress = 0;
  private readonly halves: SolidPiece[] = [];
  private readonly hinges = [new Hinge(), new Hinge()];
  private readonly rest = [new Vector3(), new Vector3()];
  private readonly turn = new Quaternion();
  private readonly size: Vector3;
  private readonly bodyIds = [-1, -1];
  private readonly middle = new Vector3();
  private readonly patience: number; private readonly warning: number;
  private timer = 0; private loaded = false; private chipTimer = 0;

  constructor(readonly id: string, private readonly context: StructureContext, options: LintelOptions) {
    const along = new Vector3().copy(options.to).sub(options.from), length = along.length(), height = options.height ?? 1.6, bearing = options.bearing ?? 1.2;
    this.patience = options.patience ?? 4; this.warning = options.warning ?? 1.1;
    this.size = new Vector3(length / 2, height, options.width ?? 2.2);
    along.normalize();
    this.turn.setFromRotationMatrix(matrix.makeBasis(along, arm.crossVectors(probe.set(-along.z, 0, along.x).normalize(), along).clone(), probe.clone()));
    this.middle.copy(options.from).add(options.to).multiplyScalar(0.5); this.middle.y += height;
    for (let i = 0; i < 2; i++) {
      const sign = i === 0 ? 1 : -1, end = i === 0 ? options.from : options.to, hinge = this.hinges[i]!;
      this.rest[i]!.copy(end).addScaledVector(along, (sign * length) / 4).addScaledVector(arm.set(0, 1, 0).applyQuaternion(this.turn), height / 2);
      hinge.setDirection(along.x * sign, along.z * sign); hinge.edge.copy(end).addScaledVector(along, sign * bearing);
      hinge.offset = length / 4 - bearing; hinge.height = height / 2;
      hinge.gyration = ((length / 2) ** 2 + height ** 2) / 12 + hinge.offset ** 2 + hinge.height ** 2;
      const piece = SolidPiece.box(context.world, context.bodies, `${id}/half${i}`, this.size.x, this.size.y, this.size.z);
      this.halves.push(piece); this.frames.push(piece.frame); this.colliders.push(piece.collider);
    }
    this.reset();
  }

  /** The player stands on it during this step. */
  load(): void { this.loaded = true; }
  creatureStep(position: Vector3, impact: number): void {
    if (this.state !== 'intact') return;
    const distance = Math.hypot(position.x - this.middle.x, position.z - this.middle.z);
    if (distance < STEP_REACH) this.wear(impact * 1.3 * (1 - distance / STEP_REACH));
  }
  hit(position: Vector3, impulse: Vector3): void {
    if (this.state === 'intact') this.wear(impulse.length() / 6e4);
    else if (this.state === 'cracking') this.timer = 0;
    this.context.emitters.shedChips(null, position, arm.copy(impulse).normalize().negate(), 6, 0.5);
  }
  private wear(amount: number): void {
    this.stress += amount;
    if (amount > 0.15) this.context.emitters.shedChips(null, point.copy(this.middle).addScaledVector(UP, -this.size.y), arm.set(0, -1, 0), 5, 1.2, 0.15, 0.4);
  }

  step(dt: number): void {
    const { bodies, emitters, events } = this.context, loaded = this.loaded; this.loaded = false;
    if (this.state === 'intact') {
      this.stress = Math.max(0, this.stress + (loaded ? dt / this.patience : -dt * 0.04));
      if (this.stress < 1) return;
      this.state = 'cracking'; this.timer = this.warning; this.chipTimer = 0;
      events?.emit('world/structureBreak', { position: this.middle.clone(), size: 1.5 });
      emitters.shedChips(null, point.copy(this.middle).addScaledVector(UP, -this.size.y), arm.set(0, -1, 0), 14, 0.8, 0.3, 0.8);
    }
    if (this.state === 'cracking') {
      this.timer -= dt; this.chipTimer -= dt;
      // Sag and shiver at the crack, up to about 5 cm.
      const progress = 1 - Math.max(0, this.timer) / this.warning;
      for (let i = 0; i < 2; i++) {
        const hinge = this.hinges[i]!; hinge.angle = progress * 0.012 + Math.sin(this.timer * 75 + i * 2) * 0.0012 * progress; hinge.speed = 0; hinge.update();
        this.follow(i, dt);
      }
      if (this.chipTimer <= 0) { this.chipTimer = 0.14; emitters.shedChips(null, point.copy(this.middle).addScaledVector(UP, -this.size.y), arm.set(0, -1, 0), 2, 0.7, 0.18, 0.4); }
      if (this.timer <= 0) { this.state = 'falling'; this.timer = 0; events?.emit('world/structureBreak', { position: this.middle.clone(), size: this.size.x }); }
      return;
    }
    let settled = 0;
    this.timer += dt;
    for (let i = 0; i < 2; i++) {
      const piece = this.halves[i]!, id = this.bodyIds[i]!;
      if (piece.frame.bodyId >= 0) { piece.sync(dt); if (bodies.isAsleep(id)) settled++; continue; }
      if (i === 1 && this.timer < 0.12) { this.follow(i, dt); continue; } // one side goes first
      const hinge = this.hinges[i]!; hinge.advance(dt); this.follow(i, dt);
      if (hinge.angle > 0.6) {
        hinge.velocityAt(bodies.getPosition(id, pose), velocity);
        velocity.addScaledVector(hinge.toward, 0.8); // slides off its seat
        bodies.makeDynamic(id, velocity, hinge.spin); bodies.setGhost(id, 0.35); piece.frame.bodyId = id;
      }
    }
    if (settled === 2) this.state = 'broken';
  }
  private follow(i: number, dt: number): void {
    this.hinges[i]!.transform(this.rest[i]!, this.turn, pose, turn);
    this.context.bodies.setPose(this.bodyIds[i]!, pose, turn);
    this.halves[i]!.pose(matrix.compose(pose, turn, one), dt);
  }

  reset(): void {
    const { bodies } = this.context;
    this.state = 'intact'; this.stress = 0; this.loaded = false; this.timer = 0;
    for (let i = 0; i < 2; i++) {
      if (this.bodyIds[i]! >= 0) bodies.release(this.bodyIds[i]!);
      const id = bodies.spawn(BLOCK, this.rest[i]!, this.turn, this.size.x, this.size.y, this.size.z, DENSITY);
      if (id < 0) throw new Error('debris pool too small for structures');
      bodies.makeKinematic(id); this.bodyIds[i] = id; this.hinges[i]!.reset();
      this.halves[i]!.place(matrix.compose(this.rest[i]!, this.turn, one));
    }
  }
  bodyBroke(): boolean { return false; }
  dispose(): void { for (const id of this.bodyIds) if (id >= 0) this.context.bodies.release(id); for (const h of this.halves) h.dispose(); }
}

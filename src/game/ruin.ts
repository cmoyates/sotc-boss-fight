import { BufferGeometry, Matrix4, Mesh, Quaternion, Vector3 } from 'three';
import { propagationDelay } from '../audio/propagation';
import type { EventBus } from '../contracts';
import type { Creature } from '../creature';
import type { Player } from '../player';
import { createSculptMaterial, trackMotion } from '../render/materials';
import type { CreatureVisual, ReleasedPart } from '../world/creatureVisual';
import { DebrisView } from '../world/debrisView';
import { Destruction, type CrumbleBlockSpec, type CrumbleTower, type ToppleStructure } from '../world/destruction';
import { AWAKE } from '../world/destruction/bodies';
import { BLOCK, DRUM, SLAB } from '../world/destruction/shapes';
import type { Particles } from '../world/particles';
import type { PropPlacement } from '../world/props';
import type { Stage } from '../world/stage';

/** Shaking a pillar can take before it goes. Every pillar gets its own value in this range. */
const TOUGHNESS = [0.75, 1.9] as const;
const SHAKE_REACH = 36, PILLAR_HEIGHT = 28, PILLAR_RADIUS = 1.7;
/** Speed at which a lintel comes apart. */
const LINTEL_BREAK_SPEED = 8;
/** Minimum horizontal clearance from the campanile axis before its crown may fall. */
const CROWN_SAFE_RADIUS = 25;
/** Parapet seat height in tower-local coordinates. */
const CROWN_LEDGE_Y = 48.96;
/** Seconds of joint dust before the parapet breaks loose. */
const CROWN_DUST_WARNING = 1.0;

interface Pillar { placement: PropPlacement; foot: Vector3; wear: number; toughness: number; falling: Falling | null }
interface Falling { structure: ToppleStructure; mesh: Mesh; shadow: Mesh; offset: Matrix4; before: Matrix4; now: Matrix4 }
type CrownPhase = 'intact' | 'armed' | 'traveling' | 'dusting' | 'falling' | 'fallen';
interface CrownState {
  placement: PropPlacement;
  matrix: Matrix4;
  base: Vector3;
  centre: Vector3;
  structure: CrumbleTower;
  meshes: Mesh[];
  shadows: Mesh[];
  phase: CrownPhase;
  timer: number;
  dustTick: number;
  trailTick: number;
  source: Vector3;
  landingBreaks: number;
  landingCooldown: number;
}

const pose = new Matrix4(), position = new Vector3(), size = new Vector3(), centre = new Vector3(), velocity = new Vector3(), scale = new Vector3(), away = new Vector3();
const turn = new Quaternion(), still = new Vector3();
const X = new Vector3(), Y = new Vector3(), Z = new Vector3(), UP = new Vector3(0, 1, 0);

/** Fit a tight tangentially-aligned box around one sculpted crown wedge block in tower-local coordinates, then lift to world space. */
function crownBlockSpec(geometry: BufferGeometry, course: number, matrix: Matrix4): CrumbleBlockSpec {
  const pos = geometry.attributes.position!, n = pos.count;
  let cx = 0, cz = 0;
  for (let i = 0; i < n; i++) { cx += pos.getX(i); cz += pos.getZ(i); }
  const angle = Math.atan2(cx / Math.max(1, n), cz / Math.max(1, n));
  const sinA = Math.sin(angle), cosA = Math.cos(angle);
  // Local tangent (+X) = (cosA, 0, -sinA), up (+Y) = (0, 1, 0), radial outward (+Z) = (sinA, 0, cosA)
  let minT = Infinity, maxT = -Infinity, minY = Infinity, maxY = -Infinity, minR = Infinity, maxR = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const t = x * cosA - z * sinA, r = x * sinA + z * cosA;
    if (t < minT) minT = t; if (t > maxT) maxT = t;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (r < minR) minR = r; if (r > maxR) maxR = r;
  }
  const midT = (minT + maxT) * 0.5, midY = (minY + maxY) * 0.5, midR = (minR + maxR) * 0.5;
  const localCentre = new Vector3(midT * cosA + midR * sinA, midY, -midT * sinA + midR * cosA);
  matrix.decompose(position, turn, scale);
  const blockCentre = localCentre.applyMatrix4(matrix);
  const blockQuat = new Quaternion().setFromAxisAngle(UP, angle).premultiply(turn);
  const outward = new Vector3(sinA, 0, cosA).applyQuaternion(turn).setY(0).normalize();
  const blockSize = new Vector3(
    Math.max(0.5, (maxT - minT) * 0.96 * scale.x),
    Math.max(0.5, (maxY - minY) * 0.98 * scale.y),
    Math.max(0.5, (maxR - minR) * 0.98 * scale.z),
  );
  return { centre: blockCentre, quaternion: blockQuat, size: blockSize, course, outward };
}

/** What the encounter does to the valley: plates and stays that fall, ground that jumps, an aqueduct that does not survive. */
export class Ruin {
  readonly destruction: Destruction;
  readonly view: DebrisView;
  readonly pillars: Pillar[] = [];
  private readonly lintels: PropPlacement[] = [];
  private readonly material = createSculptMaterial({ name: 'falling' });
  private crown: CrownState | null = null;
  private struck = 10;

  constructor(
    private readonly events: EventBus, private readonly stage: Stage, private readonly creature: Creature, private readonly player: Player,
    private readonly particles: Particles, visual: CreatureVisual,
  ) {
    this.destruction = new Destruction(stage.physics, events, 700, 11);
    const { bodies } = this.destruction, shatter = bodies.onBreak;
    this.view = new DebrisView(bodies, stage.pipeline.shadows); stage.pipeline.scene.add(this.view.object);
    bodies.onBreak = (id, speed) => { this.view.drop(id); shatter?.(id, speed); };
    visual.onRelease = (part) => this.release(part);
    events.on('creature/footstep', ({ position, foot, impact }) => {
      const e = creature.view.boneMatrix(`foot${foot}`).elements;
      this.destruction.footstep(position, Math.atan2(e[8]!, e[10]!), impact);
      this.shake(position, impact);
      this.shedFrom(foot === 'L' ? ['shinL', 'thighL'] : ['shinR', 'thighR'], impact);
    });
    events.on('creature/handImpact', ({ position, impact }) => { this.destruction.emitters.groundHeave(position, 0, impact * 0.7, 2.6, 2.6); this.shake(position, impact * 1.2); });
    events.on('creature/collapse', ({ position }) => { this.destruction.emitters.groundHeave(position, 0, 1.3, 9, 9); this.shake(position, 1.5); });
    events.on('creature/stayDrawn', ({ name }) => {
      if (name === 'tongue' || !this.crown) return;
      const { drawn } = this.creature.view;
      const count = +drawn.knee + +drawn.shoulder + +drawn.crown;
      if (count >= 2 && this.crown.phase === 'intact') {
        this.crown.phase = 'armed';
        position.setFromMatrixPosition(this.creature.view.boneMatrix('bell'));
        this.triggerCrown(position);
      }
    });
    events.on('creature/toll', ({ position: from, strength }) => {
      if (this.crown?.phase === 'armed' && strength >= 0.4) this.triggerCrown(from);
    });
  }

  /** Current phase of the campanile crown collapse (for inspection and tests). */
  get crownPhase(): CrownPhase | 'none' { return this.crown?.phase ?? 'none'; }

  /** After the scenery has loaded: find what can fall and pre-build the campanile crown's rigid bodies and meshes. */
  prepare(placements: PropPlacement[]): void {
    for (const placement of placements) {
      if (/^pillar_[ab]$/.test(placement.part)) this.pillars.push({ placement, foot: new Vector3(...placement.position), wear: 0, toughness: this.destruction.random.range(...TOUGHNESS), falling: null });
      else if (/^lintel_[ab]$/.test(placement.part)) this.lintels.push(placement);
      else if (placement.part === 'tower_crown') this.prepareCrown(placement);
    }
  }

  private prepareCrown(placement: PropPlacement): void {
    const sculpts = this.stage.props.assets.get(placement.asset);
    if (!sculpts) return;
    const crownMatrix = new Matrix4().compose(
      position.fromArray(placement.position),
      turn.fromArray(placement.quaternion),
      Array.isArray(placement.scale) ? scale.fromArray(placement.scale) : scale.setScalar(placement.scale ?? 1),
    );
    const specs: CrumbleBlockSpec[] = [];
    const meshes: Mesh[] = [];
    const shadows: Mesh[] = [];
    for (let i = 0; i < 24; i++) {
      const partName = `tower_crown_${String(i).padStart(2, '0')}`;
      const geometry = sculpts.get(partName);
      if (!geometry) break;
      const coarse = sculpts.get(`${partName}#c`) ?? geometry;
      const course = i < 9 ? 0 : i < 16 ? 1 : 2;
      specs.push(crownBlockSpec(geometry, course, crownMatrix));
      const mesh = new Mesh(geometry, this.material.color);
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(crownMatrix);
      mesh.matrixWorld.copy(crownMatrix);
      mesh.visible = false;
      trackMotion(mesh);
      this.view.object.add(mesh);
      const shadow = this.stage.pipeline.shadows.addCaster(mesh, coarse, this.material.shadow);
      shadow.visible = false;
      meshes.push(mesh);
      shadows.push(shadow);
    }
    if (specs.length === 0) return;
    const base = new Vector3(0, CROWN_LEDGE_Y, 0).applyMatrix4(crownMatrix);
    const crownCentre = new Vector3(0, CROWN_LEDGE_Y + 1.5, 0).applyMatrix4(crownMatrix);
    const structure = this.destruction.addTower('campanile-crown', {
      base,
      blocks: specs,
      platform: false,
      staticColliders: false,
      outwardSpeed: [3.1, 3.8],
      ghostSeconds: 1.05,
      solitarySeconds: 0.55,
    });
    for (let i = 0; i < specs.length; i++) this.view.follow(structure.bodyIds[i]!, meshes[i]!, shadows[i]!);
    this.crown = {
      placement,
      matrix: crownMatrix,
      base,
      centre: crownCentre,
      structure,
      meshes,
      shadows,
      phase: 'intact',
      timer: 0,
      dustTick: 0,
      trailTick: 0,
      source: new Vector3(),
      landingBreaks: 0,
      landingCooldown: 0,
    };
  }

  /** True when the player is safely outside the 25 m drop zone around the campanile. */
  private crownPlayerSafe(): boolean {
    const crown = this.crown;
    if (!crown) return false;
    const p = this.player.view.position;
    return Math.hypot(p.x - crown.base.x, p.z - crown.base.z) >= CROWN_SAFE_RADIUS;
  }

  /** Begins the campanile crown collapse from a sound source (typically the Tenor's bell). Refuses if player is within 25 m. */
  triggerCrown(from?: Vector3): boolean {
    const crown = this.crown;
    if (!crown || (crown.phase !== 'intact' && crown.phase !== 'armed')) return false;
    if (!this.crownPlayerSafe()) { crown.phase = 'armed'; return false; }
    if (from) crown.source.copy(from);
    else crown.source.setFromMatrixPosition(this.creature.view.boneMatrix('bell'));
    const distance = crown.source.distanceTo(crown.centre);
    crown.phase = 'traveling';
    crown.timer = propagationDelay(distance, 0);
    crown.dustTick = 0;
    crown.trailTick = 0;
    crown.landingBreaks = 0;
    crown.landingCooldown = 0;
    return true;
  }

  /** Put the campanile crown (and destruction pool) back to its intact starting state on restart. */
  reset(): void {
    const crown = this.crown;
    if (!crown) return;
    crown.phase = 'intact';
    crown.timer = 0;
    crown.dustTick = 0;
    crown.trailTick = 0;
    crown.landingBreaks = 0;
    crown.landingCooldown = 0;
    crown.structure.reset();
    for (let i = 0; i < crown.meshes.length; i++) {
      const mesh = crown.meshes[i]!, shadow = crown.shadows[i]!;
      mesh.visible = false;
      shadow.visible = false;
      mesh.matrix.copy(crown.matrix);
      mesh.matrixWorld.copy(crown.matrix);
      this.view.follow(crown.structure.bodyIds[i]!, mesh, shadow);
    }
    this.stage.props.setHidden(crown.placement, false);
  }

  private stepCrown(dt: number): void {
    const crown = this.crown;
    if (!crown || crown.phase === 'intact' || crown.phase === 'armed' || crown.phase === 'fallen') return;
    if (crown.landingCooldown > 0) crown.landingCooldown -= dt;

    if (crown.phase === 'traveling') {
      crown.timer -= dt;
      if (crown.timer > 0) return;
      if (!this.crownPlayerSafe()) { crown.phase = 'armed'; return; }
      crown.phase = 'dusting';
      crown.timer = CROWN_DUST_WARNING;
      crown.dustTick = 0;
      this.events.emit('world/structureBreak', { position: crown.centre.clone(), size: 5.5 });
      this.emitCrownJointDust(1.0);
      return;
    }

    if (crown.phase === 'dusting') {
      crown.timer -= dt;
      crown.dustTick -= dt;
      if (crown.dustTick <= 0) {
        crown.dustTick = 0.06;
        const intensity = 0.55 + 0.75 * (1 - Math.max(0, crown.timer) / CROWN_DUST_WARNING);
        this.emitCrownJointDust(intensity);
      }
      if (crown.timer > 0) return;
      if (!this.crownPlayerSafe()) { crown.phase = 'armed'; return; }
      // Zero-pop swap: hide static tower_crown, show all 19 pre-allocated wedge blocks, release along courses.
      this.stage.props.setHidden(crown.placement, true);
      for (let i = 0; i < crown.meshes.length; i++) {
        crown.meshes[i]!.visible = true;
        crown.shadows[i]!.visible = true;
      }
      away.subVectors(crown.source, crown.centre).setY(0);
      if (away.lengthSq() < 1e-4) away.set(1, 0, 0); else away.normalize();
      position.copy(crown.centre).addScaledVector(away, 5.4);
      velocity.copy(away).multiplyScalar(-1.6e6);
      crown.structure.hit(position, velocity);
      crown.phase = 'falling';
      return;
    }

    if (crown.phase === 'falling') {
      crown.trailTick -= dt;
      if (crown.trailTick <= 0) {
        crown.trailTick = 0.09;
        const { bodies, random } = this.destruction;
        for (let i = 0; i < crown.structure.bodyIds.length; i++) {
          const id = crown.structure.bodyIds[i]!;
          if (bodies.state[id] !== AWAKE) continue;
          bodies.getPosition(id, position);
          const ground = this.stage.physics.terrainHeight(position.x, position.z);
          if (position.y > ground + 6 && random.next() < 0.45) {
            this.particles.emit('dust', position.x, position.y, position.z, random.signed() * 0.9, random.range(-0.6, 0.8), random.signed() * 0.9, random.range(0.9, 1.8), 1.3, random.range(2.2, 3.8), 0.34);
          }
        }
      }
      if (crown.structure.state === 'broken') crown.phase = 'fallen';
    }
  }

  /** Dust and stone grit pouring out of the parapet bed joint (+48.96) and course joints before release. */
  private emitCrownJointDust(intensity: number): void {
    const crown = this.crown;
    if (!crown) return;
    const { random } = this.destruction;
    const count = Math.round(11 * intensity);
    for (let i = 0; i < count; i++) {
      // Sample along the 300-deg solid parapet arc (-74 deg .. +224 deg)
      const angle = ((-74 + random.next() * 298) * Math.PI) / 180;
      const sinA = Math.sin(angle), cosA = Math.cos(angle);
      const r = 6.20 + random.signed() * 0.14;
      const x = crown.base.x + sinA * r;
      const y = crown.base.y + (random.next() < 0.6 ? random.range(-0.05, 0.25) : random.range(0.85, 1.35));
      const z = crown.base.z + cosA * r;
      const out = random.range(1.1, 2.9) * intensity;
      this.particles.emit('dust', x, y, z, sinA * out, random.range(-2.2, -0.4), cosA * out, random.range(1.0, 2.1), random.range(1.4, 2.2), random.range(2.8, 4.6), 0.58 * Math.min(1.2, intensity));
      if (i % 3 === 0) {
        this.particles.emit('chip', x, y, z, sinA * (out + 0.7), random.range(-1.4, 0.2), cosA * (out + 0.7), random.range(0.09, 0.18), 0, random.range(1.8, 3.0), 1);
      }
    }
  }

  /** Slow, heavy ochre dust cloud rising where a multi-tonne crown block slams into the valley floor. */
  private emitCrownLandingCloud(at: Vector3, power: number, water: boolean): void {
    const { random } = this.destruction;
    this.particles.impactRing(at, 3.4, 3.4, 0, 1, Math.min(1.45, 0.95 + power * 0.45), water);
    if (water) return;
    const puffs = Math.round(18 + 12 * power);
    for (let i = 0; i < puffs; i++) {
      const a = random.next() * Math.PI * 2;
      const rad = random.range(0.4, 3.8);
      const out = random.range(1.2, 4.4) * (0.6 + 0.4 * power);
      this.particles.emit(
        'dust',
        at.x + Math.cos(a) * rad,
        at.y + random.range(0.4, 2.4),
        at.z + Math.sin(a) * rad,
        Math.cos(a) * out,
        random.range(0.9, 3.2),
        Math.sin(a) * out,
        random.range(2.8, 5.2),
        random.range(2.2, 3.6),
        random.range(7.5, 12.0),
        random.range(0.55, 0.78),
      );
    }
  }

  private isCrownDanger(at: Vector3): boolean {
    const crown = this.crown;
    if (!crown || crown.phase === 'intact' || crown.phase === 'armed') return false;
    const { bodies } = this.destruction;
    for (let i = 0; i < crown.structure.bodyIds.length; i++) {
      const id = crown.structure.bodyIds[i]!;
      if (bodies.state[id] !== AWAKE) continue;
      bodies.getPosition(id, position);
      if (position.distanceToSquared(at) < 9) return true;
    }
    return false;
  }

  /** Gravel from the joints of a leg that has just taken the weight. */
  private shedFrom(bones: string[], impact: number): void {
    for (const bone of bones) {
      const frame = this.creature.view.frame(bone), e = frame.matrix.elements;
      position.set(e[12]!, e[13]!, e[14]!); away.set(this.player.view.position.x - position.x, 0, this.player.view.position.z - position.z).normalize();
      position.addScaledVector(away, 3.2); this.destruction.emitters.shedChips(frame, position, away, Math.round(3 + 5 * impact * (1 + this.creature.view.distress)), 1.6, 0.34, 1.6);
    }
  }

  /** A blow to the ground works on every pillar in reach. Ordinary steps have been doing that for centuries and no longer matter. */
  private shake(at: Vector3, impact: number): void {
    const { drawn } = this.creature.view, wounded = +drawn.knee + +drawn.shoulder + +drawn.crown, force = Math.max(0, impact - 0.75);
    if (!wounded && impact < 1.3) return;
    for (const pillar of this.pillars) {
      if (pillar.falling) continue;
      const distance = Math.hypot(pillar.foot.x - at.x, pillar.foot.z - at.z); if (distance > SHAKE_REACH) continue;
      pillar.wear += force * (1 - distance / SHAKE_REACH) * (1 + wounded * 0.5);
      if (pillar.wear > pillar.toughness * 0.6) { position.copy(pillar.foot); position.y += PILLAR_HEIGHT * 0.94; this.destruction.emitters.shedChips(null, position, UP, 5, 1.6, 0.4, 0.8); }
      if (pillar.wear > pillar.toughness) this.topple(pillar, at);
    }
  }

  topple(pillar: Pillar, from: Vector3): void {
    const taken = this.stage.props.take(pillar.placement, this.stage.physics); if (!taken) return;
    const { bodies } = this.destruction, p = this.player.view.position, toPlayer = Math.hypot(p.x - pillar.foot.x, p.z - pillar.foot.z);
    // Away from the blow, unless somebody small is standing where it would be worth watching.
    away.subVectors(pillar.foot, from); if (toPlayer > 9 && toPlayer < 27) away.subVectors(p, pillar.foot).applyAxisAngle(UP, this.destruction.random.signed() * 0.35);
    const structure = this.destruction.addPillar(`pillar-${this.pillars.indexOf(pillar)}`, { base: pillar.foot.clone(), toward: { x: away.x, z: away.z }, height: PILLAR_HEIGHT, radius: PILLAR_RADIUS, lean: 0 });
    for (const id of structure.bodyIds) bodies.setHidden(id, true);
    const { mesh, shadow } = this.stand(taken);
    const now = structure.frame.matrix.clone();
    pillar.falling = { structure, mesh, shadow, offset: now.clone().invert().multiply(taken.matrix), before: now.clone(), now };
    position.copy(pillar.foot); position.y += PILLAR_HEIGHT * 0.8;
    structure.hit(position, velocity.set(away.x, 0, away.z).normalize().multiplyScalar(structure.impulseToTopple(position) * 1.12));
    for (const lintel of [...this.lintels]) if (Math.hypot(lintel.position[0] - pillar.foot.x, lintel.position[2] - pillar.foot.z) < 9) this.loosen(lintel);
  }

  private stand(taken: { geometry: Mesh['geometry']; coarse: Mesh['geometry']; matrix: Matrix4 }): { mesh: Mesh; shadow: Mesh } {
    const mesh = new Mesh(taken.geometry, this.material.color); mesh.matrixAutoUpdate = false; mesh.matrix.copy(taken.matrix); mesh.matrixWorld.copy(taken.matrix); mesh.frustumCulled = false;
    trackMotion(mesh); this.view.object.add(mesh);
    return { mesh, shadow: this.stage.pipeline.shadows.addCaster(mesh, taken.coarse, this.material.shadow) };
  }

  /** A lintel that has lost a pillar: a beam with nothing under one end. */
  private loosen(placement: PropPlacement): void {
    this.lintels.splice(this.lintels.indexOf(placement), 1);
    const taken = this.stage.props.take(placement, this.stage.physics); if (!taken) return;
    const { bodies } = this.destruction, { mesh, shadow } = this.stand(taken), box = (taken.geometry.boundingBox ?? (taken.geometry.computeBoundingBox(), taken.geometry.boundingBox))!;
    box.getSize(size); box.getCenter(centre).applyMatrix4(taken.matrix); taken.matrix.decompose(position, turn, scale);
    const id = bodies.spawn(BLOCK, centre, turn, size.x * 0.98, size.y * 0.98, size.z * 0.98);
    if (id < 0) return;
    bodies.setBreakSpeed(id, LINTEL_BREAK_SPEED); this.view.follow(id, mesh, shadow);
  }

  /** A plate or a stay leaves the body with the speed the body had. */
  release({ mesh, shadow, kind, bone }: ReleasedPart): void {
    const { bodies, emitters } = this.destruction, frame = bone ? this.creature.view.frame(bone) : null, geometry = mesh.geometry;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    mesh.matrixWorld.decompose(position, turn, scale);
    geometry.boundingBox!.getSize(size).multiply(scale); geometry.boundingBox!.getCenter(centre).applyMatrix4(mesh.matrixWorld);
    if (frame) position.setFromMatrixPosition(frame.matrix); else position.copy(this.player.view.position); away.subVectors(centre, position); away.y = 0; away.normalize();
    let id: number;
    if (kind === 'tongue') { // slides down out of the crown of the bell, stands for a moment on its own weight, and topples
      id = bodies.spawn(DRUM, centre, turn, size.x * 0.55, size.y * 0.97, size.x * 0.55, 5200);
      if (id < 0) return;
      bodies.setMaterial(id, 0.6, 0.12, 0.05); away.set(0, -2.2, 0);
    } else if (kind === 'stay') { // a bronze pin with a ring: long, heavy, never breaks, stays where it lands
      id = bodies.spawn(DRUM, centre, turn, size.x * 0.6, size.y, size.x * 0.6, 3600);
      if (id < 0) return;
      bodies.setMaterial(id, 0.5, 0.22, 0.04); away.set(0, 1, 0).applyQuaternion(turn).multiplyScalar(4);
    } else {
      // Slab axes: X width, Y thickness, Z height. The thinnest side of the sculpted plate becomes Y.
      X.set(1, 0, 0); Y.set(0, 1, 0); Z.set(0, 0, 1);
      if (size.z <= size.x && size.z <= size.y) { Y.set(0, 0, 1); Z.set(0, -1, 0); size.set(size.x, size.z, size.y); } else if (size.x <= size.y) { X.set(0, -1, 0); Y.set(1, 0, 0); size.set(size.y, size.x, size.z); }
      turn.multiply(new Quaternion().setFromRotationMatrix(pose.makeBasis(X, Y, Z)));
      id = bodies.spawn(SLAB, centre, turn, size.x * 0.94, Math.min(size.y, 1.6), size.z * 0.94);
      if (id < 0) return;
      bodies.setBreakSpeed(id, 7); away.multiplyScalar(2.6);
    }
    if (frame) frame.velocityAt(centre, velocity).add(away); else velocity.copy(away).multiplyScalar(0.5);
    // Without a moving body to throw it, it topples off to one side.
    if (frame) still.copy(frame.angularVelocity); else still.set(1.1, 0.2, 0.7);
    bodies.setVelocity(id, velocity, still); bodies.setGhost(id, 0.6);
    this.view.follow(id, mesh, shadow); emitters.shedChips(frame, centre, away.normalize(), kind === 'plate' ? 22 : 14, 1.6, 0.5, 3);
  }

  step(dt: number): void {
    const { destruction, player } = this, body = player.view;
    this.stepCrown(dt);
    destruction.step(dt, body.support?.frame ?? null);
    for (const { falling } of this.pillars) if (falling) { falling.before.copy(falling.now); falling.now.copy(falling.structure.frame.matrix); }
    this.struck += dt;
    if (this.struck < 0.6) return;
    centre.copy(body.position); centre.y += 0.9;
    const danger = destruction.dangerous(centre, 0.55); if (!danger || danger.mass < 25 || this.isCrownDanger(danger.position)) return;
    velocity.subVectors(danger.velocity, body.velocity); away.subVectors(centre, danger.position);
    if (velocity.dot(away) <= 0 || velocity.length() < 3) return;
    // A heavy thing passes on most of its speed. Small ones only sting.
    this.struck = 0; velocity.multiplyScalar(Math.min(0.75, danger.mass / 260)); velocity.y = Math.max(1.5, velocity.y * 0.3); velocity.clampLength(0, 14);
    player.applyImpulse(velocity);
  }

  render(alpha: number): void {
    const { bodies } = this.destruction;
    this.view.render(alpha);
    for (const pillar of this.pillars) {
      const falling = pillar.falling; if (!falling || !falling.mesh.parent) continue;
      if (falling.structure.state === 'broken') {
        falling.mesh.removeFromParent(); falling.shadow.removeFromParent();
        for (const id of falling.structure.bodyIds) bodies.setHidden(id, false);
        this.dustAlong(falling.now); continue;
      }
      for (let i = 0; i < 16; i++) pose.elements[i] = falling.before.elements[i]! + (falling.now.elements[i]! - falling.before.elements[i]!) * alpha;
      falling.mesh.matrix.multiplyMatrices(pose, falling.offset); falling.mesh.matrixWorldNeedsUpdate = true; falling.mesh.updateMatrixWorld(true);
    }
    const crown = this.crown;
    for (let i = 0; i < bodies.eventCount; i++) {
      const { kind, position: at, speed, mass } = bodies.events[i]!, power = Math.min(1.3, (mass / 9000) ** 0.4 * (speed / 9)), water = kind === 'splash';
      if (mass < 60 || power < 0.08) continue;
      const crownHit = crown && crown.phase === 'falling' && mass > 1500 && speed > 9 && Math.hypot(at.x - crown.base.x, at.z - crown.base.z) < 40;
      if (crownHit) {
        this.emitCrownLandingCloud(at, power, water);
        if (crown.landingBreaks < 2 && crown.landingCooldown <= 0) {
          crown.landingBreaks++; crown.landingCooldown = 0.55;
          this.events.emit('world/structureBreak', { position: at.clone(), size: 15 });
        }
      } else if (water) { this.stage.disturbance.splash(at.x, at.z, 1.2 + power * 4, 0.5 * power); this.particles.scuff(at, still.set(0, 0, 0), 1 + power * 5, 'spray'); }
      else if (power > 0.45) this.particles.impactRing(at, 1 + power, 1 + power, 0, 1, power * 0.5, false);
      else this.particles.scuff(at, still.set(0, 0, 0), 0.8 + power * 3, 'dust');
      this.events.emit('world/debrisImpact', { position: at.clone(), mass, speed, water });
    }
    bodies.clearEvents();
  }

  /** The whole length of a pillar meets the ground at once and disappears behind what it throws up. */
  private dustAlong(matrix: Matrix4): void {
    for (let i = 0; i <= 5; i++) {
      position.set(0, PILLAR_HEIGHT * (i / 5 - 0.5), 0).applyMatrix4(matrix); position.y = this.stage.physics.terrainHeight(position.x, position.z);
      this.particles.impactRing(position, 2.4, 2.4, 0, 1, 0.55 + i * 0.09, this.stage.physics.waterHeight(position.x, position.z) > position.y);
    }
  }
}

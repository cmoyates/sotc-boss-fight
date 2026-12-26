import { Matrix4, Mesh, Quaternion, Vector3 } from 'three';
import type { EventBus } from '../contracts';
import type { Creature } from '../creature';
import type { Player } from '../player';
import { createSculptMaterial, trackMotion } from '../render/materials';
import type { CreatureVisual, ReleasedPart } from '../world/creatureVisual';
import { DebrisView } from '../world/debrisView';
import { Destruction, type ToppleStructure } from '../world/destruction';
import { BLOCK, DRUM, SLAB } from '../world/destruction/shapes';
import type { Particles } from '../world/particles';
import type { PropPlacement } from '../world/props';
import type { Stage } from '../world/stage';

/** Shaking a pillar can take before it goes. Every pillar gets its own value in this range. */
const TOUGHNESS = [0.75, 1.9] as const;
const SHAKE_REACH = 36, PILLAR_HEIGHT = 28, PILLAR_RADIUS = 1.7;
/** Speed at which a lintel comes apart. */
const LINTEL_BREAK_SPEED = 8;

interface Pillar { placement: PropPlacement; foot: Vector3; wear: number; toughness: number; falling: Falling | null }
interface Falling { structure: ToppleStructure; mesh: Mesh; shadow: Mesh; offset: Matrix4; before: Matrix4; now: Matrix4 }

const pose = new Matrix4(), position = new Vector3(), size = new Vector3(), centre = new Vector3(), velocity = new Vector3(), scale = new Vector3(), away = new Vector3();
const turn = new Quaternion(), still = new Vector3();
const X = new Vector3(), Y = new Vector3(), Z = new Vector3(), UP = new Vector3(0, 1, 0);

/** What the encounter does to the valley: plates and stays that fall, ground that jumps, an aqueduct that does not survive. */
export class Ruin {
  readonly destruction: Destruction;
  readonly view: DebrisView;
  readonly pillars: Pillar[] = [];
  private readonly lintels: PropPlacement[] = [];
  private readonly material = createSculptMaterial({ name: 'falling' });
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
  }

  /** After the scenery has loaded: find what can fall. */
  prepare(placements: PropPlacement[]): void {
    for (const placement of placements) {
      if (/^pillar_[ab]$/.test(placement.part)) this.pillars.push({ placement, foot: new Vector3(...placement.position), wear: 0, toughness: this.destruction.random.range(...TOUGHNESS), falling: null });
      else if (/^lintel_[ab]$/.test(placement.part)) this.lintels.push(placement);
    }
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
    if (kind === 'stay') { // a bronze pin with a ring: long, heavy, never breaks, stays where it lands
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
    this.view.follow(id, mesh, shadow); emitters.shedChips(frame, centre, away.normalize(), kind === 'stay' ? 14 : 22, 1.6, 0.5, 3);
  }

  step(dt: number): void {
    const { destruction, player } = this, body = player.view;
    destruction.step(dt, body.support?.frame ?? null);
    for (const { falling } of this.pillars) if (falling) { falling.before.copy(falling.now); falling.now.copy(falling.structure.frame.matrix); }
    this.struck += dt;
    if (this.struck < 0.6) return;
    centre.copy(body.position); centre.y += 0.9;
    const danger = destruction.dangerous(centre, 0.55); if (!danger || danger.mass < 25) return;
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
    for (let i = 0; i < bodies.eventCount; i++) {
      const { kind, position: at, speed, mass } = bodies.events[i]!, power = Math.min(1.3, (mass / 9000) ** 0.4 * (speed / 9)), water = kind === 'splash';
      if (mass < 60 || power < 0.08) continue;
      if (water) { this.stage.disturbance.splash(at.x, at.z, 1.2 + power * 4, 0.5 * power); this.particles.scuff(at, still.set(0, 0, 0), 1 + power * 5, 'spray'); }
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

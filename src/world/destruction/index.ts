/**
 * Destruction and debris. One object owns the bodies, emitters and structures.
 *
 * Order in a fixed step: creature moves its frames, `destruction.step(dt, support)`, `world.refreshMovers()`, player.
 * Once per rendered frame: `writeMatrices(alpha)`, read `bodies.events`, `bodies.clearEvents()`.
 */
import { Vector3 } from 'three';
import type { EventBus, MovingFrame } from '../../contracts';
import type { World } from '../../physics/world';
import { DebrisBodies, type Danger, type PieceBatch } from './bodies';
import { DebrisEmitters } from './emitters';
import { Random } from './random';
import { BreakableLintel, CrumbleTower, ToppleStructure, type CrumbleOptions, type LintelOptions, type Structure, type StructureContext, type ToppleOptions } from './structures';

export { DebrisBodies, DebrisFrame, type Danger, type DebrisEvent, type PieceBatch } from './bodies';
export { DebrisEmitters } from './emitters';
export { pieceShapes, type PieceShape } from './shapes';
export { BreakableLintel, CrumbleTower, ToppleStructure, type CrumbleBlockSpec, type CrumbleOptions, type Structure, type StructureState } from './structures';

export class Destruction {
  readonly bodies: DebrisBodies;
  readonly emitters: DebrisEmitters;
  readonly structures: Structure[] = [];
  readonly random: Random;
  private readonly context: StructureContext;
  private readonly lintels: BreakableLintel[] = [];
  private readonly pillarDanger: Danger = { position: new Vector3(), velocity: new Vector3(), speed: 0, mass: 0, radius: 0 };

  /** capacity covers loose debris and the resting parts of structures (tower 61, pillar 10, lintel 2). */
  constructor(readonly world: World, events: EventBus | null = null, capacity = 700, private readonly seed = 1) {
    this.random = new Random(seed);
    this.bodies = new DebrisBodies(world, capacity);
    this.emitters = new DebrisEmitters(this.bodies, this.random, events);
    this.context = { world, bodies: this.bodies, emitters: this.emitters, random: this.random, events };
    this.bodies.onBreak = (id) => { for (const s of this.structures) if (s.bodyBroke(id)) return; this.emitters.shatter(id); };
  }

  addPillar(id: string, options: ToppleOptions): ToppleStructure { return this.own(new ToppleStructure(id, this.context, options)); }
  addTower(id: string, options: CrumbleOptions): CrumbleTower { return this.own(new CrumbleTower(id, this.context, options)); }
  addLintel(id: string, options: LintelOptions): BreakableLintel { const lintel = new BreakableLintel(id, this.context, options); this.lintels.push(lintel); return this.own(lintel); }
  private own<T extends Structure>(structure: T): T { this.structures.push(structure); return structure; }

  /** Everything a creature step does: throws up ground and wears lintels nearby. yaw turns the foot from +Z. */
  footstep(position: Vector3, yaw: number, impact: number): void {
    this.emitters.groundHeave(position, yaw, impact);
    for (const lintel of this.lintels) lintel.creatureStep(position, impact);
  }

  /** One fixed step. `playerSupport` is the frame the player stands on or holds, if any. */
  step(dt: number, playerSupport: MovingFrame | null = null): void {
    if (playerSupport) for (const lintel of this.lintels) if (lintel.frames[0] === playerSupport || lintel.frames[1] === playerSupport) lintel.load();
    this.bodies.step(dt);
    for (const structure of this.structures) structure.step(dt);
  }

  /** Fastest heavy thing within `radius` of the player: loose bodies and toppling pillars. The result is reused. */
  dangerous(position: Vector3, radius: number): Danger | null {
    let worst = this.bodies.dangerous(position, radius);
    for (const structure of this.structures) {
      if (!(structure instanceof ToppleStructure) || structure.state !== 'falling') continue;
      const hinge = structure.hinge, danger = this.pillarDanger;
      // Closest point on the pillar axis, then distance to its side.
      axis.set(structure.frame.matrix.elements[4]!, structure.frame.matrix.elements[5]!, structure.frame.matrix.elements[6]!);
      centre.setFromMatrixPosition(structure.frame.matrix);
      const along = Math.max(-structure.height / 2, Math.min(structure.height / 2, toPlayer.copy(position).sub(centre).dot(axis)));
      centre.addScaledVector(axis, along);
      if (centre.distanceTo(position) > radius + structure.radius) continue;
      hinge.velocityAt(centre, danger.velocity); danger.speed = danger.velocity.length();
      if (danger.speed < 2.5 || (worst && worst.speed >= danger.speed)) continue;
      danger.position.copy(centre); danger.mass = structure.mass; danger.radius = structure.radius; worst = danger;
    }
    return worst;
  }

  writeMatrices(alpha: number): readonly PieceBatch[] { return this.bodies.writeMatrices(alpha); }

  /** Back to the start: loose debris gone, structures whole. */
  reset(): void {
    this.bodies.clearExpendable(); this.random.reseed(this.seed);
    for (const structure of this.structures) structure.reset();
  }
  dispose(): void { for (const structure of this.structures) structure.dispose(); this.structures.length = 0; this.lintels.length = 0; }
}

const axis = new Vector3(), centre = new Vector3(), toPlayer = new Vector3();

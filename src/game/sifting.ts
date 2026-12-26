import { Matrix4, Quaternion, Vector3 } from 'three';
import type { EventBus } from '../contracts';
import type { Creature } from '../creature';
import type { Particles } from '../world/particles';

interface Spots { bone: string; points: Float32Array; height: number; last: Quaternion; known: boolean; debt: number }
interface Shock { spots: Spots; due: number; power: number }

const POINTS_PER_PART = 40, SPEED_OF_SHOCK = 90, matrix = new Matrix4(), turn = new Quaternion(), at = new Vector3();

/**
 * Centuries of dust lie on the Tenor's ledges. Every step shakes some of it loose, from the feet upwards, and it sifts
 * from the joints while they turn. Seen only: nothing here touches the simulation.
 */
export class Sifting {
  private readonly parts: Spots[] = [];
  private readonly shocks: Shock[] = [];
  private seed = 77;

  constructor(events: EventBus, private readonly creature: Creature, private readonly particles: Particles) {
    events.on('creature/footstep', ({ foot, impact }) => this.shake(impact, new RegExp(`^(shin|thigh|foot)${foot === 'L' ? 'R' : 'L'}`)));
    events.on('creature/handImpact', ({ impact }) => this.shake(impact * 0.8, /^(shin|thigh|foot)/));
    events.on('creature/collapse', () => this.shake(2.4, null));
    events.on('player/grab', ({ position, material }) => { if (material !== 'bronze' && material !== 'root') this.crumbs(position, 3); });
  }

  private random(): number { this.seed = (this.seed * 1664525 + 1013904223) >>> 0; return this.seed / 4294967296; }

  /** Finds the undersides of ledges, where dust falls free. Call once the sculpted parts are in. */
  prepare(): void {
    for (const { mesh, spec } of this.creature.debug.rig.ordered) {
      const position = mesh.geometry.attributes.position, normal = mesh.geometry.attributes.normal, points: number[] = []; if (!spec.radius || !position || !normal || position.count < 500) continue;
      for (let tries = 0; tries < 4000 && points.length < POINTS_PER_PART * 3; tries++) { const i = Math.floor(this.random() * position.count); if (normal.getY(i) < -0.55) points.push(position.getX(i), position.getY(i), position.getZ(i)); }
      if (points.length) this.parts.push({ bone: spec.name, points: new Float32Array(points), height: Math.max(0, spec.head[1]), last: new Quaternion(), known: false, debt: 0 });
    }
  }

  /** `spare` leaves out the leg that did not take the weight. */
  private shake(impact: number, spare: RegExp | null): void {
    for (const spots of this.parts) if (!spare?.test(spots.bone)) this.shocks.push({ spots, due: 0.05 + spots.height / SPEED_OF_SHOCK, power: impact * (1 - spots.height / 130) });
  }

  private fall(spots: Spots, amount: number, coarse: number): void {
    matrix.copy(this.creature.view.boneMatrix(spots.bone));
    for (let i = 0; i < amount; i++) {
      const pick = Math.floor(this.random() * (spots.points.length / 3)) * 3; at.fromArray(spots.points, pick).applyMatrix4(matrix);
      // One spill is a few puffs that fall at different speeds, which draws it out into a veil.
      const size = 0.35 + 0.75 * this.random() * coarse;
      for (let j = 0; j < 3; j++) this.particles.emit('dust', at.x, at.y - 0.1, at.z, (this.random() - 0.5) * 0.5, -(1.5 + 4.2 * j + 2 * this.random()), (this.random() - 0.5) * 0.5, size, 0.45 + 0.35 * j, 2.2 + 1.8 * this.random(), 0.5 * Math.min(1.3, 0.6 + coarse * 0.5));
      if (this.random() < 0.35) this.particles.emit('chip', at.x, at.y, at.z, (this.random() - 0.5) * 1.2, -0.5, (this.random() - 0.5) * 1.2, 0.03 + 0.09 * this.random() * coarse, 0, 3, 1);
    }
  }
  /** Grit under the Ringer's fingers. */
  private crumbs(position: Vector3, count: number): void {
    for (let i = 0; i < count; i++) this.particles.emit('chip', position.x, position.y - 0.05, position.z, (this.random() - 0.5) * 0.9, 0.3 * this.random(), (this.random() - 0.5) * 0.9, 0.012 + 0.02 * this.random(), 0, 1.6, 1);
    this.particles.emit('dust', position.x, position.y, position.z, 0, -0.6, 0, 0.07, 0.4, 0.9, 0.22);
  }

  update(dt: number, eye: Vector3): void {
    if (dt <= 0) return;
    for (let i = this.shocks.length - 1; i >= 0; i--) { const shock = this.shocks[i]!; shock.due -= dt; if (shock.due <= 0) { this.shocks.splice(i, 1); this.fall(shock.spots, Math.round(5 * shock.power + this.random()), Math.min(1.6, shock.power)); } }
    for (const spots of this.parts) {
      matrix.copy(this.creature.view.boneMatrix(spots.bone)); turn.setFromRotationMatrix(matrix); const speed = spots.known ? turn.angleTo(spots.last) / dt : 0; spots.last.copy(turn); spots.known = true;
      if (at.setFromMatrixPosition(matrix).distanceTo(eye) > 220) continue;
      spots.debt = Math.min(2, spots.debt + dt * Math.max(0, speed - 0.05) * 7); if (spots.debt >= 1) { spots.debt -= 1; this.fall(spots, 1, 0.6); }
    }
  }
}

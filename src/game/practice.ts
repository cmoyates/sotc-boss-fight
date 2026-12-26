import { Mesh, Quaternion, Vector3 } from 'three';
import type { Creature } from '../creature';
import { STAY_TRAVEL } from '../creature/anatomy';
import type { CreatureVisual } from '../world/creatureVisual';
import type { Particles } from '../world/particles';
import { trackMotion } from '../render/materials';
import type { Shadows } from '../render/shadows';
import type { Stay } from './playerSystem';
import type { Ruin } from './ruin';

const UP = new Vector3(0, 1, 0), SCALE = 0.44, ANSWER_AFTER = 1.6, ANSWER_LENGTH = 9;

/**
 * One stay was left in the dead hand where the game begins. Drawing it teaches the whole verb with nothing at risk,
 * and across the valley the living one stops and tolls, as if it had felt it.
 */
export class PracticeStay {
  readonly stay: Stay;
  private readonly rest: Vector3; private readonly axis: Vector3;
  private mesh: Mesh | null = null; private shadow: Mesh | null = null;
  private sinceDrawn = -1;

  constructor(socket: { position: number[]; direction: number[] }, private readonly creature: Creature, private readonly particles: Particles) {
    this.rest = new Vector3(...socket.position as [number, number, number]); this.axis = new Vector3(...socket.direction as [number, number, number]).normalize();
    this.stay = { name: 'practice', frame: null, localPosition: this.rest.clone(), localDirection: this.axis.clone(), length: STAY_TRAVEL * SCALE, progress: 0 };
  }

  /** After the creature's meshes have loaded: it is the same spike, cast smaller. */
  show(visual: CreatureVisual, parent: { add(mesh: Mesh): unknown }, shadows: Shadows): void {
    const source = visual.stays.values().next().value?.mesh; if (!source) return;
    const mesh = new Mesh(source.geometry, visual.material.color); mesh.scale.setScalar(SCALE); mesh.position.copy(this.rest);
    mesh.quaternion.setFromUnitVectors(UP, this.axis).multiply(new Quaternion().setFromAxisAngle(UP, 0.7));
    parent.add(mesh); mesh.updateMatrixWorld(true); trackMotion(mesh);
    this.mesh = mesh; this.shadow = shadows.addCaster(mesh, mesh.geometry, visual.material.shadow);
  }

  drawn(ruin: Ruin): void {
    this.sinceDrawn = 0;
    if (this.mesh && this.shadow) { this.mesh.updateMatrixWorld(true); ruin.release({ mesh: this.mesh, shadow: this.shadow, kind: 'stay', name: 'practice', bone: null }); this.mesh = null; }
    // The hand lets out the last of a very old breath.
    for (let i = 0; i < 34; i++) { const a = i * 2.4, s = 0.25 + (i % 5) * 0.12; this.particles.emit('dust', this.rest.x, this.rest.y, this.rest.z, Math.cos(a) * s, 2.6 - i * 0.05, Math.sin(a) * s, 0.16 + 0.02 * (i % 6), 0.85, 2.6 + (i % 7) * 0.35, 0.34); }
  }

  step(dt: number): void {
    if (this.sinceDrawn < 0) return;
    const before = this.sinceDrawn; this.sinceDrawn += dt;
    if (before < ANSWER_AFTER && this.sinceDrawn >= ANSWER_AFTER && this.creature.view.mood !== 'surrender') this.creature.force('toll');
    if (before < ANSWER_AFTER + ANSWER_LENGTH && this.sinceDrawn >= ANSWER_AFTER + ANSWER_LENGTH) this.creature.force(null);
  }

  render(): void { this.mesh?.position.copy(this.rest).addScaledVector(this.axis, this.stay.progress * this.stay.length); }
}

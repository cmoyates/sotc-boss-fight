/** Lines for everything the animator believes: skeleton, contacts, centre of mass, velocity, acceleration, foot plans. */
import { BufferAttribute, BufferGeometry, Color, LineBasicMaterial, LineSegments, Object3D, Vector3 } from 'three';
import type { Player } from '../../player';
import { BONE_COUNT, BONE_INDEX, BONE_PARENT } from '../../player/skeleton';

const CAPACITY = 1200;
/** Rough share of body mass at each joint, for the centre of mass marker. */
const MASS: [keyof typeof BONE_INDEX, number][] = [['hips', 0.22], ['spine2', 0.18], ['spine3', 0.16], ['head', 0.08], ['shinL', 0.12], ['shinR', 0.12], ['footL', 0.03], ['footR', 0.03], ['forearmL', 0.03], ['forearmR', 0.03]];
export class DebugOverlay {
  readonly object = new Object3D();
  private readonly position = new Float32Array(CAPACITY * 6); private readonly colour = new Float32Array(CAPACITY * 6);
  private readonly geometry = new BufferGeometry(); private count = 0;
  private readonly from = new Vector3(); private readonly to = new Vector3(); private readonly tint = new Color();
  constructor(private readonly player: Player) {
    this.geometry.setAttribute('position', new BufferAttribute(this.position, 3)); this.geometry.setAttribute('color', new BufferAttribute(this.colour, 3));
    const lines = new LineSegments(this.geometry, new LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true })); lines.frustumCulled = false; lines.renderOrder = 10; this.object.add(lines);
  }
  private line(a: Vector3, b: Vector3, colour: string): void {
    if (this.count >= CAPACITY) return; const i = this.count++ * 6; a.toArray(this.position, i); b.toArray(this.position, i + 3); this.tint.set(colour).toArray(this.colour, i); this.tint.toArray(this.colour, i + 3);
  }
  private cross(p: Vector3, size: number, colour: string): void {
    for (const axis of ['x', 'y', 'z'] as const) { this.from.copy(p); this.to.copy(p); this.from[axis] -= size; this.to[axis] += size; this.line(this.from.clone(), this.to.clone(), colour); }
  }
  private arrow(p: Vector3, v: Vector3, scale: number, colour: string): void { this.line(p, this.to.copy(p).addScaledVector(v, scale).clone(), colour); this.cross(this.to.clone(), 0.02, colour); }
  update(): void {
    this.count = 0;
    if (this.object.visible) {
      const { animator, controller } = this.player, rig = animator.rig;
      for (let i = 1; i < BONE_COUNT; i++) this.line(rig.position[BONE_PARENT[i]!]!, rig.position[i]!, '#7fe3ff');
      for (const foot of animator.feet) { this.cross(foot.target, 0.05, foot.planted ? '#4dff6a' : '#ffd24d'); if (!foot.planted) this.cross(foot.landing.world, 0.07, '#ff8a3c'); this.arrow(foot.target, foot.normal, 0.2, '#4dff6a'); }
      for (const hand of animator.hands) if (hand.weight > 0.1) { this.cross(hand.target, 0.05, hand.stepping ? '#ffd24d' : '#ff5ad1'); this.arrow(hand.target, hand.normal, 0.16, '#ff5ad1'); }
      const centre = new Vector3(); for (const [name, share] of MASS) centre.addScaledVector(rig.position[BONE_INDEX[name]]!, share); this.cross(centre, 0.09, '#ffffff');
      this.arrow(centre, controller.relativeVelocity, 0.14, '#5b8cff'); this.arrow(centre, animator.acceleration, 0.03, '#ff4d4d');
      if (controller.hasSupport) this.arrow(controller.supportHit.point, controller.groundNormal, 0.5, '#b0ff5a');
      if (controller.mode === 'climb' || controller.mode === 'hang') { const a = controller.anchorWorld(new Vector3()); this.cross(a, 0.08, '#ff3030'); this.arrow(a, controller.normalWorld(new Vector3()), 0.4, '#ff3030'); }
    }
    this.geometry.setDrawRange(0, this.count * 2); this.geometry.attributes.position!.needsUpdate = true; this.geometry.attributes.color!.needsUpdate = true;
  }
}

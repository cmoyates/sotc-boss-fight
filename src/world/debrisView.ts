import { BufferGeometry, DynamicDrawUsage, InstancedBufferAttribute, InstancedMesh, Matrix4, Object3D, type Mesh } from 'three';
import { createSculptMaterial, trackMotion } from '../render/materials';
import type { Shadows } from '../render/shadows';
import type { DebrisBodies } from './destruction';

interface Drawn { mesh: InstancedMesh; shadow: InstancedMesh; previous: InstancedBufferAttribute }
interface Follower { body: number; offset: Matrix4; mesh: Mesh; shadow: Mesh }

const pose = new Matrix4();

/**
 * Draws loose masonry. Each piece type is one instanced draw. Pieces that have a sculpted original (plates, stays, lintels)
 * show that mesh, carried by a hidden body, until the body breaks and rubble takes over.
 */
export class DebrisView {
  readonly object = new Object3D();
  private readonly drawn: Drawn[] = [];
  private readonly followers: Follower[] = [];

  constructor(private readonly bodies: DebrisBodies, shadows: Shadows) {
    const material = createSculptMaterial({ name: 'debris', instanced: true, movingInstances: true });
    for (const batch of bodies.batches) {
      const geometry = new BufferGeometry();
      for (const [name, attribute] of Object.entries(batch.geometry.attributes)) geometry.setAttribute(name, attribute);
      geometry.setIndex(batch.geometry.index);
      const previous = new InstancedBufferAttribute(batch.previousMatrices, 16), current = new InstancedBufferAttribute(batch.matrices, 16);
      previous.setUsage(DynamicDrawUsage); current.setUsage(DynamicDrawUsage); geometry.setAttribute('previousInstance', previous);
      const mesh = new InstancedMesh(geometry, material.color, 0), shadow = new InstancedMesh(geometry, material.shadow, 0);
      mesh.instanceMatrix = shadow.instanceMatrix = current; mesh.frustumCulled = shadow.frustumCulled = false; mesh.renderOrder = 1;
      trackMotion(mesh); this.object.add(mesh); shadows.scene.add(shadow);
      this.drawn.push({ mesh, shadow, previous });
    }
  }

  /** From now on `mesh`, which stands where it was last drawn, moves with the body. */
  follow(body: number, mesh: Mesh, shadow: Mesh): void {
    this.bodies.setHidden(body, true);
    const existing = this.followers.find((f) => f.mesh === mesh);
    const offset = this.bodies.getMatrix(body, new Matrix4()).invert().multiply(mesh.matrixWorld);
    if (existing) { existing.body = body; existing.offset.copy(offset); }
    else this.followers.push({ body, mesh, shadow, offset });
    mesh.matrixAutoUpdate = false;
  }
  /** The body broke or is gone: its sculpted mesh goes with it. */
  drop(body: number): void {
    const index = this.followers.findIndex((follower) => follower.body === body);
    if (index < 0) return;
    const [{ mesh, shadow }] = this.followers.splice(index, 1) as [Follower];
    mesh.removeFromParent(); shadow.removeFromParent();
  }

  render(alpha: number): void {
    this.bodies.writeMatrices(alpha).forEach((batch, i) => {
      const { mesh, shadow, previous } = this.drawn[i]!;
      mesh.count = shadow.count = batch.count; mesh.visible = shadow.visible = batch.count > 0;
      if (!batch.changed || !batch.count) return;
      for (const attribute of [mesh.instanceMatrix, previous]) { attribute.clearUpdateRanges(); attribute.addUpdateRange(0, batch.count * 16); attribute.needsUpdate = true; }
    });
    for (const { body, mesh, offset } of this.followers) {
      if (!mesh.visible) continue;
      mesh.matrix.multiplyMatrices(this.bodies.renderMatrix(body, pose), offset); mesh.matrixWorldNeedsUpdate = true; mesh.updateMatrixWorld(true);
    }
  }
}

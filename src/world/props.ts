import { BufferGeometry, InstancedMesh, Matrix4, Object3D, Quaternion, Sphere, Vector3, type PerspectiveCamera } from 'three';
import { loadSculpt, surfaceArrays } from '../core/tmsh';
import { Collider, type World } from '../physics/world';
import { createSculptMaterial, trackMotion, type GameMaterial } from '../render/materials';
import { FAR_LAYER, NEAR_LAYER, type Shadows } from '../render/shadows';

export interface PropPlacement {
  asset: string; part: string; position: [number, number, number]; quaternion: [number, number, number, number]; scale: number | [number, number, number]; collide?: boolean;
}
const largestScale = ({ scale }: PropPlacement): number => (Array.isArray(scale) ? Math.max(...scale) : scale ?? 1);

interface Batch {
  mesh: InstancedMesh; coarse: InstancedMesh | null; mirrored: InstancedMesh; near: InstancedMesh; far: InstancedMesh;
  matrices: Matrix4[]; centres: Vector3[]; radii: number[]; reach: number; placements: PropPlacement[];
}
/** Length of a typical triangle edge in metres, from a few thousand of them. */
export function edgeLength(geometry: BufferGeometry): number {
  const position = geometry.attributes.position!, index = geometry.index!, triangles = index.count / 3, step = Math.max(1, Math.floor(triangles / 2000)), corners = [new Vector3(), new Vector3(), new Vector3()] as const;
  let area = 0, counted = 0;
  for (let t = 0; t < triangles; t += step, counted++) {
    corners.forEach((corner, k) => corner.fromBufferAttribute(position, index.getX(t * 3 + k)));
    area += corners[1].sub(corners[0]).cross(corners[2].sub(corners[0])).length() / 2;
  }
  return Math.sqrt((area / Math.max(1, counted)) * 2.31);
}
/** Beyond this many edge lengths a triangle is less than two pixels wide in 1440p, and the coarse mesh takes over. */
export const DETAIL_REACH = 750;

/** A prop lifted out of the scenery so that it can move. */
export interface TakenProp { geometry: BufferGeometry; coarse: BufferGeometry; matrix: Matrix4 }

/** A static collision copy in world space, sharing nothing with the render mesh. */
function placedGeometry(source: BufferGeometry, matrix: Matrix4): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', source.attributes.position!.clone().applyMatrix4(matrix));
  geometry.setAttribute('surface', source.attributes.surface!);
  geometry.setIndex(source.index!.clone());
  geometry.computeBoundingBox(); geometry.computeBoundingSphere();
  return geometry;
}

/** All sculpted static scenery: instanced per part, detailed near, coarse far, with colliders. Trees only collide here. */
export class Props {
  readonly object = new Object3D();
  readonly material: GameMaterial = createSculptMaterial({ name: 'ruins', instanced: true });
  readonly rockMaterial: GameMaterial = createSculptMaterial({ name: 'rocks', instanced: true, stoneTint: [0.78, 0.78, 0.8] });
  readonly batches: Batch[] = [];
  readonly assets = new Map<string, Map<string, BufferGeometry>>();
  readonly colliders = new Map<PropPlacement, Collider>();
  readonly missing = new Set<string>();
  private readonly hidden = new Set<PropPlacement>();

  async load(baseUrl: string, placements: PropPlacement[], world: World, shadows: Shadows): Promise<void> {
    const { assets } = this;
    await Promise.all([...new Set(placements.map((p) => p.asset))].map(async (asset) => {
      try { assets.set(asset, await loadSculpt(asset.startsWith('/') ? asset : `${baseUrl}${asset}`)); }
      catch { this.missing.add(asset); }
    }));
    const groups = new Map<string, PropPlacement[]>();
    for (const placement of placements) {
      const key = `${placement.asset}|${placement.part}`;
      const list = groups.get(key); if (list) list.push(placement); else groups.set(key, [placement]);
    }
    const quaternion = new Quaternion(), position = new Vector3(), scale = new Vector3();
    for (const [key, list] of groups) {
      const [asset, part] = key.split('|') as [string, string];
      const geometry = assets.get(asset)?.get(part), coarse = assets.get(asset)?.get(`${part}#c`);
      if (!geometry) { this.missing.add(key); continue; }
      const material = asset.includes('rocks') ? this.rockMaterial : this.material;
      const matrices = list.map((p) => new Matrix4().compose(position.fromArray(p.position), quaternion.fromArray(p.quaternion), Array.isArray(p.scale) ? scale.fromArray(p.scale) : scale.setScalar(p.scale ?? 1)));
      const make = (g: BufferGeometry, m: GameMaterial['color']) => {
        const mesh = new InstancedMesh(g, m, matrices.length);
        matrices.forEach((matrix, i) => mesh.setMatrixAt(i, matrix));
        mesh.frustumCulled = false; mesh.instanceMatrix.needsUpdate = true;
        return mesh;
      };
      const collide = () => list.forEach((placement, i) => {
        if (placement.collide === false) return;
        const placed = placedGeometry(coarse ?? geometry, matrices[i]!);
        this.colliders.set(placement, world.add(new Collider(placed, surfaceArrays(placed))));
      });
      if (asset.endsWith('trees.tmsh.gz')) { collide(); continue; } // only to be touched; foliage.ts draws them
      const mesh = make(geometry, material.color), low = coarse ? make(coarse, material.color) : null;
      trackMotion(mesh); this.object.add(mesh); mesh.renderOrder = 1;
      if (low) { trackMotion(low); this.object.add(low); low.renderOrder = 4; }
      const mirrored = make(coarse ?? geometry, material.color); trackMotion(mirrored); mirrored.visible = false; this.object.add(mirrored);
      const near = make(coarse ?? geometry, material.shadow), far = make(coarse ?? geometry, material.shadow);
      near.layers.set(NEAR_LAYER); far.layers.set(FAR_LAYER); shadows.scene.add(near, far);
      const sphere = geometry.boundingSphere!;
      const centres = matrices.map((m) => sphere.center.clone().applyMatrix4(m)), radii = list.map((p) => sphere.radius * largestScale(p));
      this.batches.push({ mesh, coarse: low, mirrored, near, far, matrices, centres, radii, reach: Math.min(220, Math.max(30, edgeLength(geometry) * largestScale(list[0]!) * DETAIL_REACH)), placements: list });
      collide();
    }
  }

  /** Removes one prop, its shadow and its collider, and hands over what is needed to draw it elsewhere. */
  take(placement: PropPlacement, world: World): TakenProp | null {
    for (const batch of this.batches) {
      const i = batch.placements.indexOf(placement);
      if (i < 0) continue;
      const collider = this.colliders.get(placement), matrix = batch.matrices[i]!;
      if (collider) { world.remove(collider); this.colliders.delete(placement); }
      this.hidden.delete(placement);
      for (const list of [batch.placements, batch.matrices, batch.centres, batch.radii]) list.splice(i, 1);
      this.refreshFar(batch);
      return { geometry: batch.mesh.geometry, coarse: batch.near.geometry, matrix };
    }
    return null;
  }

  /** Reversibly hides or restores a static prop (mesh, shadows and collider) without allocating. */
  setHidden(placement: PropPlacement, hidden: boolean): boolean {
    for (const batch of this.batches) {
      const i = batch.placements.indexOf(placement);
      if (i < 0) continue;
      if (hidden) this.hidden.add(placement); else this.hidden.delete(placement);
      const collider = this.colliders.get(placement);
      if (collider) collider.enabled = !hidden;
      this.refreshFar(batch);
      return true;
    }
    return false;
  }

  private refreshFar(batch: Batch): void {
    let far = 0;
    for (let k = 0; k < batch.matrices.length; k++) if (!this.hidden.has(batch.placements[k]!)) batch.far.setMatrixAt(far++, batch.matrices[k]!);
    batch.far.count = far; batch.far.visible = far > 0; batch.far.instanceMatrix.needsUpdate = true;
  }

  /** Puts the light version of everything in place of the full one while the lake's mirror image is drawn, and only what `seen` by its camera. */
  showMirrored(on: boolean, eye: Vector3, seen: { intersectsSphere(s: Sphere): boolean }): void {
    for (const batch of this.batches) {
      if (on) {
        let count = 0;
        for (let i = 0; i < batch.matrices.length; i++) {
          this.sphere.center.copy(batch.centres[i]!); this.sphere.radius = batch.radii[i]!;
          // Too small to be found in the ripples.
          if (this.sphere.radius < 0.018 * (this.sphere.center.distanceTo(eye) - this.sphere.radius) || this.hidden.has(batch.placements[i]!) || !seen.intersectsSphere(this.sphere)) continue;
          batch.mirrored.setMatrixAt(count++, batch.matrices[i]!);
        }
        batch.mirrored.count = count; batch.mirrored.instanceMatrix.needsUpdate = true;
      }
      batch.mirrored.visible = on && batch.mirrored.count > 0; batch.mesh.visible = !on && batch.mesh.count > 0; if (batch.coarse) batch.coarse.visible = !on && batch.coarse.count > 0;
    }
  }

  private readonly sphere = new Sphere();
  /** Sort instances into detailed / coarse / culled for this view. */
  update(camera: PerspectiveCamera, frustum: { intersectsSphere(s: Sphere): boolean }): void {
    const eye = this.sphere.center.setFromMatrixPosition(camera.matrixWorld).clone();
    for (const batch of this.batches) {
      let detailed = 0, coarse = 0, near = 0;
      for (let i = 0; i < batch.matrices.length; i++) {
        if (this.hidden.has(batch.placements[i]!)) continue;
        const distance = Math.max(0, batch.centres[i]!.distanceTo(eye) - batch.radii[i]!);
        if (distance < 75) batch.near.setMatrixAt(near++, batch.matrices[i]!);
        this.sphere.center.copy(batch.centres[i]!); this.sphere.radius = batch.radii[i]!;
        if (!frustum.intersectsSphere(this.sphere)) continue;
        if (distance < batch.reach || !batch.coarse) batch.mesh.setMatrixAt(detailed++, batch.matrices[i]!); else batch.coarse.setMatrixAt(coarse++, batch.matrices[i]!);
      }
      batch.mesh.count = detailed; batch.mesh.visible = detailed > 0; batch.mesh.instanceMatrix.needsUpdate = true;
      if (batch.coarse) { batch.coarse.count = coarse; batch.coarse.visible = coarse > 0; batch.coarse.instanceMatrix.needsUpdate = true; }
      batch.near.count = near; batch.near.visible = near > 0; batch.near.instanceMatrix.needsUpdate = true;
    }
  }
}

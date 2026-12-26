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
  mesh: InstancedMesh; coarse: InstancedMesh | null; near: InstancedMesh; far: InstancedMesh;
  matrices: Matrix4[]; centres: Vector3[]; radii: number[]; reach: number; placements: PropPlacement[];
}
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
  readonly colliders = new Map<PropPlacement, Collider>();
  readonly missing = new Set<string>();

  async load(baseUrl: string, placements: PropPlacement[], world: World, shadows: Shadows): Promise<void> {
    const assets = new Map<string, Map<string, BufferGeometry>>();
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
      const near = make(coarse ?? geometry, material.shadow), far = make(coarse ?? geometry, material.shadow);
      near.layers.set(NEAR_LAYER); far.layers.set(FAR_LAYER); shadows.scene.add(near, far);
      const sphere = geometry.boundingSphere!;
      const centres = matrices.map((m) => sphere.center.clone().applyMatrix4(m)), radii = list.map((p) => sphere.radius * largestScale(p));
      this.batches.push({ mesh, coarse: low, near, far, matrices, centres, radii, reach: Math.max(45, sphere.radius * 9), placements: list });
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
      for (const list of [batch.placements, batch.matrices, batch.centres, batch.radii]) list.splice(i, 1);
      batch.matrices.forEach((m, k) => batch.far.setMatrixAt(k, m)); batch.far.count = batch.matrices.length; batch.far.instanceMatrix.needsUpdate = true;
      return { geometry: batch.mesh.geometry, coarse: batch.near.geometry, matrix };
    }
    return null;
  }

  private readonly sphere = new Sphere();
  /** Sort instances into detailed / coarse / culled for this view. */
  update(camera: PerspectiveCamera, frustum: { intersectsSphere(s: Sphere): boolean }): void {
    const eye = this.sphere.center.setFromMatrixPosition(camera.matrixWorld).clone();
    for (const batch of this.batches) {
      let detailed = 0, coarse = 0, near = 0;
      for (let i = 0; i < batch.matrices.length; i++) {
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

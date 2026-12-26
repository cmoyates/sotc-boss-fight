import {
  BufferGeometry, DepthFormat, DepthTexture, FloatType, LessEqualCompare, LinearFilter, Matrix4, Mesh, OrthographicCamera, PerspectiveCamera, RedFormat,
  Scene, UnsignedByteType, Vector3, WebGLRenderer, WebGLRenderTarget, type Material, type Object3D,
} from 'three';
import { globals } from './globals';

const TILE = 2048;
/** Far edge of each cascade in metres. */
const SPLITS = [13, 52, 190, 760];
/** Casters on NEAR_LAYER only appear in the two near cascades, on FAR_LAYER only in the two far ones, on CLOSE_LAYER only in the nearest, on MIDDLE_LAYER only in the second. */
export const NEAR_LAYER = 1, FAR_LAYER = 2, CLOSE_LAYER = 3, MIDDLE_LAYER = 4;

const bias = new Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
const corner = new Vector3(), centre = new Vector3(), forward = new Vector3();

export class Shadows {
  readonly scene = new Scene();
  readonly target: WebGLRenderTarget;
  private readonly cameras = SPLITS.map(() => new OrthographicCamera());
  private frame = 0;

  constructor() {
    this.target = new WebGLRenderTarget(TILE * 2, TILE * 2, { format: RedFormat, type: UnsignedByteType, depthBuffer: true });
    const depth = new DepthTexture(TILE * 2, TILE * 2, FloatType);
    depth.format = DepthFormat; depth.compareFunction = LessEqualCompare; depth.minFilter = depth.magFilter = LinearFilter;
    this.target.depthTexture = depth;
    this.target.scissorTest = true;
    this.scene.matrixWorldAutoUpdate = false;
    this.cameras.forEach((camera, i) => { camera.matrixAutoUpdate = false; camera.layers.set(0); camera.layers.enable(i < 2 ? NEAR_LAYER : FAR_LAYER); if (i < 2) camera.layers.enable(i === 0 ? CLOSE_LAYER : MIDDLE_LAYER); });
  }

  /** Mirrors a visible mesh into the shadow scene. The world matrix is shared by reference. */
  addCaster(source: Object3D, geometry: BufferGeometry, material: Material, ...layers: number[]): Mesh {
    const proxy = new Mesh(geometry, material);
    proxy.matrixAutoUpdate = false; proxy.matrixWorld = source.matrixWorld; proxy.layers.set(layers[0] ?? 0); for (const layer of layers) proxy.layers.enable(layer);
    this.scene.add(proxy);
    return proxy;
  }

  private fit(index: number, view: PerspectiveCamera): void {
    const near = index === 0 ? view.near : SPLITS[index - 1]! * 0.9, far = SPLITS[index]!;
    const tangent = Math.tan((view.fov * Math.PI) / 360), wide = tangent * view.aspect;
    forward.setFromMatrixColumn(view.matrixWorld, 2).negate();
    // Smallest sphere around the slice: constant size, so cascades never shimmer when the camera turns.
    const k = tangent * tangent + wide * wide;
    const along = Math.min(far, ((far + near) / 2) * (1 + k));
    centre.setFromMatrixPosition(view.matrixWorld).addScaledVector(forward, along);
    corner.set(wide * far, tangent * far, 0);
    const radius = Math.ceil(Math.hypot(corner.length(), far - along) * 4) / 4;
    const camera = this.cameras[index]!;
    camera.left = camera.bottom = -radius; camera.right = camera.top = radius; camera.near = 0;
    const back = index < 2 ? 320 : 900; camera.far = back + radius + (index < 2 ? 60 : 400);
    // lookAt only turns the matrix. Last frame's position has to go first, or it adds up and the camera walks off towards the sun.
    camera.matrixWorld.identity().lookAt(globals.uSunDirection.value, new Vector3(), new Vector3(0, 1, 0));
    const texel = (2 * radius) / TILE, inverse = camera.matrixWorld.clone().transpose();
    centre.applyMatrix4(inverse); centre.x = Math.floor(centre.x / texel) * texel; centre.y = Math.floor(centre.y / texel) * texel;
    centre.z += back; centre.applyMatrix4(camera.matrixWorld);
    camera.matrixWorld.setPosition(centre); camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    camera.updateProjectionMatrix();
    globals.uShadowMatrix.value[index]!.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).premultiply(bias);
    globals.uShadowTexel.value.setComponent(index, texel);
  }

  render(renderer: WebGLRenderer, view: PerspectiveCamera): void {
    globals.uShadowAtlas.value = null;
    for (let i = 0; i < 4; i++) {
      // Far cascades alternate; the creature moves little per texel there.
      if (this.frame > 1 && ((i === 2 && this.frame % 2 !== 0) || (i === 3 && this.frame % 4 !== 1))) continue;
      this.fit(i, view);
      const x = (i & 1) * TILE, y = (i >> 1) * TILE;
      this.target.viewport.set(x, y, TILE, TILE); this.target.scissor.set(x, y, TILE, TILE);
      renderer.setRenderTarget(this.target);
      renderer.clear(true, true, false);
      renderer.render(this.scene, this.cameras[i]!);
    }
    this.frame++;
    globals.uShadowAtlas.value = this.target.depthTexture;
  }
  /** After a camera cut all cascades must refresh together. */
  invalidate(): void { this.frame = 0; }
}

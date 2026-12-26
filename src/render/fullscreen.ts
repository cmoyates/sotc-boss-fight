import {
  BufferAttribute, BufferGeometry, GLSL3, Mesh, NoBlending, OrthographicCamera, RawShaderMaterial, Scene, WebGLRenderer,
  WebGLRenderTarget, type IUniform, type Blending,
} from 'three';
import { FULLSCREEN_VERTEX } from './glsl';

const triangle = new BufferGeometry();
triangle.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);

/** One full-screen shader pass. */
export class Pass {
  readonly material: RawShaderMaterial;
  private readonly scene = new Scene();
  constructor(fragmentShader: string, readonly uniforms: Record<string, IUniform>, blending: Blending = NoBlending) {
    this.material = new RawShaderMaterial({
      glslVersion: GLSL3, vertexShader: FULLSCREEN_VERTEX, fragmentShader, uniforms,
      depthTest: false, depthWrite: false, blending, toneMapped: false,
    });
    const mesh = new Mesh(triangle, this.material);
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    this.scene.matrixWorldAutoUpdate = false;
  }
  render(renderer: WebGLRenderer, target: WebGLRenderTarget | null, layer = 0): void {
    renderer.setRenderTarget(target, layer);
    renderer.render(this.scene, camera);
  }
}

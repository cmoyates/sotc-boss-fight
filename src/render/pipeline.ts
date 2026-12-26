import {
  Box3, DepthFormat, DepthTexture, FloatType, Frustum, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, Matrix4, NearestFilter, PerspectiveCamera, Plane, RGFormat, RGBAFormat, Scene,
  UnsignedByteType, Vector3, Vector4, WebGLRenderer, WebGLRenderTarget,
} from 'three';
import { globals } from './globals';
import { Pass } from './fullscreen';
import type { MirrorWindow } from './mirrorWindow';
import { Shadows } from './shadows';
import { Sky } from './sky';
import { COMPOSITE, VOLUME } from './passes/air';
import { COPY } from './passes/copy';
import { BLOOM_DOWN, BLOOM_UP, EXPOSURE, FINAL } from './passes/lens';
import { MIRROR } from './passes/mirror';
import { BODY_COUNT, OCCLUSION, OCCLUSION_BLUR } from './passes/occlusion';
import { CARRY, TEMPORAL } from './passes/temporal';

export { BODY_COUNT };

const halton = (index: number, base: number) => { let f = 1, r = 0; for (let i = index; i > 0; i = Math.floor(i / base)) { f /= base; r += f * (i % base); } return r; };

export interface PipelineSettings { renderScale: number; volumetrics: boolean; occlusion: boolean; contactShadows: boolean; reflections: boolean; localReflections: boolean; grain: number }

export class Pipeline {
  /** Opaque world. */
  readonly scene = new Scene();
  /** Drawn after a colour and depth copy: water. */
  readonly waterScene = new Scene();
  /** Blended after fog; shaders do their own depth test against uDepth. */
  readonly effectScene = new Scene();
  readonly shadows = new Shadows();
  readonly sky: Sky;
  readonly settings: PipelineSettings = { renderScale: 1, volumetrics: true, occlusion: true, contactShadows: true, reflections: true, localReflections: true, grain: 1 };
  /** Saturation, contrast, warmth of the highlights, light from the eye. */
  readonly grade = new Vector4(1.17, 1.18, 1, 0);
  fade = 1; /** Lids closing over the picture, 0 open to 1 shut. */ lids = 0; exposureBias = 0.25;
  /** Extra uniforms for passes that read the frame so far. */
  readonly frameUniforms = {
    uDepth: { value: null as unknown }, uColor: { value: null as unknown }, uNormalVelocity: { value: null as unknown }, uSurface: { value: null as unknown },
    uJitteredViewProjection: { value: new Matrix4() }, uViewMatrix: { value: new Matrix4() }, uDepthParams: { value: new Vector4(0.1, 2000, 1, 1) },
    uOpaque: { value: null as unknown }, uReflection: { value: null as unknown }, uReflectionMatrix: { value: new Matrix4() }, uReflectionWindow: { value: new Vector4(0, 0, 1, 1) }, uPixelScale: { value: 1 },
    /** Radians covered by one pixel in the middle of the picture. */
    uPixelAngle: { value: 0.001 },
  };
  /** Zero in standalone scenes without a terrain height field. */
  readonly uValleyScale = { value: 0 };
  readonly uValleyRelief = { value: null as unknown };
  /** Fine streaks for the far rain, supplied by the rain. */
  readonly uStreaks = { value: null as unknown };
  /** Runs when colour and depth of the opaque world and the water are known. */
  afterDepth: ((renderer: WebGLRenderer) => void) | null = null;
  private width = 0; private height = 0;
  private main!: WebGLRenderTarget; private composite!: WebGLRenderTarget; private opaque!: WebGLRenderTarget; private reflection!: WebGLRenderTarget;
  private occlusionA!: WebGLRenderTarget; private occlusionB!: WebGLRenderTarget; private mirror!: WebGLRenderTarget; private volume!: WebGLRenderTarget;
  private history!: WebGLRenderTarget[]; private bloomDown!: WebGLRenderTarget[]; private bloomUp!: WebGLRenderTarget[];
  private readonly exposure: WebGLRenderTarget[];
  private readonly passes;
  /** The creature's large bones as capsules: from and radius, to and half length. */
  readonly bodyFrom = new Float32Array(BODY_COUNT * 4).fill(-1e4); readonly bodyTo = new Float32Array(BODY_COUNT * 4).fill(-1e4);
  private frame = 0; private reset = true;
  private readonly unjittered = new Matrix4(); private readonly jittered = new Matrix4();
  private readonly mirrorCamera = new PerspectiveCamera();
  private readonly drawSize = { width: 0, height: 0 };

  constructor(readonly renderer: WebGLRenderer) {
    renderer.autoClear = false; renderer.info.autoReset = false;
    this.sky = new Sky(renderer);
    // Keep the sky pass compatible with the third surface attachment without editing sky.ts.
    const skyMaterial = this.sky.drawPass.material;
    if (!skyMaterial.fragmentShader.includes('location = 2')) {
      skyMaterial.fragmentShader = skyMaterial.fragmentShader
        .replace('layout(location = 1) out vec4 outNormalVelocity;', 'layout(location = 1) out vec4 outNormalVelocity; layout(location = 2) out vec4 outSurface;')
        .replace(/outNormalVelocity\s*=/, 'outSurface = vec4(0.0, 0.0, 0.0, 0.74); outNormalVelocity =');
      skyMaterial.needsUpdate = true;
    }
    const shared = { ...globals, ...this.frameUniforms };
    const pass = (code: string, extra: Record<string, { value: unknown }> = {}) => new Pass(code, { ...shared, ...extra } as never);
    this.passes = {
      occlusion: pass(OCCLUSION, { uBodyFrom: { value: this.bodyFrom }, uBodyTo: { value: this.bodyTo }, uProjectionScale: { value: [1, 1] }, uContactEnabled: { value: 1 } }),
      blur: pass(OCCLUSION_BLUR, { uSource: { value: null }, uDirection: { value: [0, 0] } }),
      mirror: pass(MIRROR, { uHalfTexel: { value: [0, 0] } }),
      volume: pass(VOLUME, { uNoise: this.sky.uniforms.uNoise, uValleyScale: this.uValleyScale, uValleyRelief: this.uValleyRelief }),
      composite: pass(COMPOSITE, { uOcclusion: { value: null }, uMirrorSsr: { value: null }, uVolume: { value: null }, uHalfTexel: { value: [0, 0] }, uStreaks: this.uStreaks }),
      temporal: pass(TEMPORAL, { uHistory: { value: null }, uReset: { value: 1 }, uTexel: { value: [0, 0] } }),
      down: pass(BLOOM_DOWN, { uSource: { value: null }, uTexel: { value: [0, 0] }, uFirst: { value: 0 } }),
      up: pass(BLOOM_UP, { uSource: { value: null }, uBase: { value: null }, uTexel: { value: [0, 0] }, uMix: { value: 0.6 } }),
      exposure: pass(EXPOSURE, { uSource: { value: null }, uPrevious: { value: null }, uRate: { value: 0.02 } }),
      copy: pass(COPY), carry: pass(CARRY, { uSource: { value: null } }),
      final: pass(FINAL, { uBloom: { value: null }, uExposure: { value: null }, uTexel: { value: [0, 0] }, uGrade: { value: this.grade }, uFade: { value: 1 }, uLids: { value: 0 }, uExposureBias: { value: 0 }, uGrain: { value: 1 } }),
    };
    const tiny = () => new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false, minFilter: NearestFilter, magFilter: NearestFilter });
    this.exposure = [tiny(), tiny()];
    this.waterScene.matrixWorldAutoUpdate = true;
  }

  resize(width: number, height: number, pixelRatio: number): void {
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height);
    this.drawSize.width = Math.round(width * pixelRatio); this.drawSize.height = Math.round(height * pixelRatio);
    const w = Math.max(2, Math.round((width * pixelRatio * this.settings.renderScale) / 2) * 2), h = Math.max(2, Math.round((height * pixelRatio * this.settings.renderScale) / 2) * 2);
    if (w === this.width && h === this.height) return;
    const sameShape = this.history && !this.reset && Math.abs((w * this.height) / (h * this.width) - 1) < 0.01, before = this.history;
    this.width = w; this.height = h;
    for (const old of [this.main, this.composite, this.opaque, this.reflection, this.occlusionA, this.occlusionB, this.mirror, this.volume, ...(this.bloomDown ?? []), ...(this.bloomUp ?? [])]) old?.dispose();
    const colour = (tw: number, th: number, extra = {}) => new WebGLRenderTarget(tw, th, { type: HalfFloatType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false, ...extra });
    this.main = new WebGLRenderTarget(w, h, { count: 3, type: HalfFloatType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: true });
    this.main.textures[1]!.minFilter = this.main.textures[1]!.magFilter = NearestFilter;
    this.main.textures[2]!.type = UnsignedByteType; this.main.textures[2]!.format = RGBAFormat; this.main.textures[2]!.minFilter = this.main.textures[2]!.magFilter = NearestFilter;
    const depth = new DepthTexture(w, h, FloatType); depth.format = DepthFormat; depth.minFilter = depth.magFilter = NearestFilter; this.main.depthTexture = depth;
    this.composite = colour(w, h); this.opaque = colour(w / 2, h / 2, { minFilter: LinearMipmapLinearFilter, generateMipmaps: true });
    this.reflection = new WebGLRenderTarget(w / 2, h / 2, { count: 1, type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: true });
    this.reflection.textures[0]!.minFilter = LinearMipmapLinearFilter; this.reflection.textures[0]!.generateMipmaps = true;
    const small = { type: UnsignedByteType, format: RGFormat }; this.occlusionA = colour(w / 2, h / 2, small); this.occlusionB = colour(w / 2, h / 2, small);
    this.mirror = colour(w / 2, h / 2);
    this.volume = colour(w / 2, h / 2); this.history = [colour(w, h), colour(w, h)];
    this.bloomDown = []; this.bloomUp = [];
    for (let i = 1; i <= 6; i++) { const bw = Math.max(2, w >> i), bh = Math.max(2, h >> i); this.bloomDown.push(colour(bw, bh)); if (i < 6) this.bloomUp.push(colour(bw, bh)); }
    if (sameShape) { const latest = (this.frame + 1) & 1; this.passes.carry.uniforms.uSource!.value = before![latest]!.texture; this.passes.carry.render(this.renderer, this.history[latest]!); } else this.reset = true;
    before?.forEach((old) => old.dispose());
    globals.uResolution.value.set(w, h);
    this.frameUniforms.uPixelScale.value = h / 900;
  }

  /** After teleports and cuts: drop history and refresh all cascades. */
  cut(): void { this.reset = true; this.shadows.invalidate(); }

  render(camera: PerspectiveCamera, dt: number): void {
    const r = this.renderer, p = this.passes, u = this.frameUniforms;
    r.info.reset();
    camera.updateMatrixWorld(); this.scene.updateMatrixWorld();
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    camera.clearViewOffset(); camera.updateProjectionMatrix();
    this.unjittered.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (this.reset) globals.uPreviousViewProjection.value.copy(this.unjittered);
    globals.uViewProjection.value.copy(this.unjittered);
    globals.uFrame.value = this.frame; globals.uCameraPosition.value.setFromMatrixPosition(camera.matrixWorld);

    this.sky.update(dt); this.sky.gather();
    this.shadows.render(r, camera);

    // Planar reflection for the lake.
    if (this.settings.reflections && this.reflectionSeen(camera)) this.renderReflection(camera);

    const jitterX = (halton((this.frame % 16) + 1, 2) - 0.5) * 2 / this.width, jitterY = (halton((this.frame % 16) + 1, 3) - 0.5) * 2 / this.height;
    camera.projectionMatrix.elements[8]! += jitterX; camera.projectionMatrix.elements[9]! += jitterY;
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    this.jittered.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    globals.uInverseViewProjection.value.copy(this.jittered).invert();
    const tangent = Math.tan((camera.fov * Math.PI) / 360);
    u.uJitteredViewProjection.value.copy(this.jittered);
    u.uViewMatrix.value.copy(camera.matrixWorldInverse);
    u.uDepthParams.value.set(camera.near, camera.far, tangent * camera.aspect, tangent);

    r.setRenderTarget(this.main); r.clear(true, true, false);
    r.render(this.scene, camera);
    this.sky.uniforms.uSkyMirror.value = 0;
    this.sky.drawPass.render(r, this.main);

    u.uColor.value = this.main.textures[0]; u.uDepth.value = this.main.depthTexture; u.uNormalVelocity.value = this.main.textures[1]; u.uSurface.value = this.main.textures[2];
    p.copy.render(r, this.opaque);
    u.uOpaque.value = this.opaque.texture; u.uReflection.value = this.reflection.textures[0];
    r.setRenderTarget(this.main); r.render(this.waterScene, camera);
    u.uPixelAngle.value = (2 * tangent) / this.height; this.afterDepth?.(r);

    const halfTexel = [2 / this.width, 2 / this.height];
    if (this.settings.occlusion) {
      p.occlusion.uniforms.uProjectionScale!.value = [0.5 / (tangent * camera.aspect), 0.5 / tangent];
      p.occlusion.uniforms.uContactEnabled!.value = this.settings.contactShadows ? 1 : 0;
      p.occlusion.render(r, this.occlusionA);
      p.blur.uniforms.uSource!.value = this.occlusionA.texture; p.blur.uniforms.uDirection!.value = [halfTexel[0], 0]; p.blur.render(r, this.occlusionB);
      p.blur.uniforms.uSource!.value = this.occlusionB.texture; p.blur.uniforms.uDirection!.value = [0, halfTexel[1]]; p.blur.render(r, this.occlusionA);
    } else { r.setClearColor(0xffffff, 1); r.setRenderTarget(this.occlusionA); r.clear(); r.setClearColor(0, 0); }
    if (this.settings.localReflections) { p.mirror.uniforms.uHalfTexel!.value = halfTexel; p.mirror.render(r, this.mirror); }
    else { r.setClearColor(0, 0); r.setRenderTarget(this.mirror); r.clear(); }
    if (this.settings.volumetrics) p.volume.render(r, this.volume);
    else { r.setClearColor(0, 1); r.setRenderTarget(this.volume); r.clear(); r.setClearColor(0, 0); }
    p.composite.uniforms.uOcclusion!.value = this.occlusionA.texture; p.composite.uniforms.uMirrorSsr!.value = this.mirror.texture; p.composite.uniforms.uVolume!.value = this.volume.texture; p.composite.uniforms.uHalfTexel!.value = halfTexel;
    p.composite.render(r, this.composite);
    if (this.effectScene.children.length) { r.setRenderTarget(this.composite); r.render(this.effectScene, camera); }

    const texel = [1 / this.width, 1 / this.height];
    const current = this.history[this.frame & 1]!, previous = this.history[(this.frame + 1) & 1]!;
    u.uColor.value = this.composite.texture;
    p.temporal.uniforms.uHistory!.value = previous.texture; p.temporal.uniforms.uReset!.value = this.reset ? 1 : 0; p.temporal.uniforms.uTexel!.value = texel;
    p.temporal.render(r, current);

    let source = current;
    this.bloomDown.forEach((target, i) => { p.down.uniforms.uSource!.value = source.texture; p.down.uniforms.uTexel!.value = [1 / source.width, 1 / source.height]; p.down.uniforms.uFirst!.value = i === 0 ? 1 : 0; p.down.render(r, target); source = target; });
    for (let i = this.bloomUp.length - 1; i >= 0; i--) { const target = this.bloomUp[i]!; p.up.uniforms.uSource!.value = source.texture; p.up.uniforms.uBase!.value = this.bloomDown[i]!.texture; p.up.uniforms.uTexel!.value = [1 / source.width, 1 / source.height]; p.up.render(r, target); source = target; }
    const exposureNow = this.exposure[this.frame & 1]!, exposureBefore = this.exposure[(this.frame + 1) & 1]!;
    p.exposure.uniforms.uSource!.value = this.bloomDown[4]!.texture; p.exposure.uniforms.uPrevious!.value = exposureBefore.texture; p.exposure.uniforms.uRate!.value = this.reset ? 1 : 1 - Math.exp(-dt * 1.1);
    p.exposure.render(r, exposureNow);

    u.uColor.value = current.texture;
    const final = p.final.uniforms;
    final.uBloom!.value = this.bloomUp[0]!.texture; final.uExposure!.value = exposureNow.texture; final.uTexel!.value = texel; final.uFade!.value = this.fade; final.uLids!.value = this.lids; final.uExposureBias!.value = this.exposureBias; final.uGrain!.value = this.settings.grain;
    p.final.render(r, null);

    globals.uPreviousViewProjection.value.copy(this.unjittered);
    camera.updateProjectionMatrix();
    this.reset = false; this.frame++;
  }

  /** Set by the world: hides things not worth reflecting. */
  beforeReflection: (() => void) | null = null;
  afterReflection: (() => void) | null = null;
  reflectionPlane = 0;
  /** Bounds of everything that mirrors. Without them the mirror image is always drawn. */
  reflectionBounds: Box3 | null = null;
  /** The part of the picture in which water can show. Without it the whole mirror image is drawn. */
  mirrorWindow: MirrorWindow | null = null;
  /** What the mirror camera sees, while the mirror image is drawn. */
  readonly mirrorFrustum = new Frustum(); readonly mirrorEye = new Vector3();
  private readonly viewFrustum = new Frustum();
  private reflectionSeen(camera: PerspectiveCamera): boolean {
    if (!this.reflectionBounds) return true;
    this.viewFrustum.setFromProjectionMatrix(this.unjittered, camera.coordinateSystem); return this.viewFrustum.intersectsBox(this.reflectionBounds);
  }

  private renderReflection(camera: PerspectiveCamera): void {
    const mirror = this.mirrorCamera, plane = this.reflectionPlane;
    mirror.matrixAutoUpdate = false; mirror.matrixWorldAutoUpdate = false;
    const flip = new Matrix4().makeScale(1, -1, 1).setPosition(0, 2 * plane, 0);
    mirror.matrixWorld.multiplyMatrices(flip, camera.matrixWorld);
    // Undo the handedness change by mirroring the camera's own x axis; the water shader flips u back through its matrix.
    mirror.matrixWorld.multiply(new Matrix4().makeScale(-1, 1, 1));
    mirror.matrixWorldInverse.copy(mirror.matrixWorld).invert();
    mirror.projectionMatrix.copy(camera.projectionMatrix);
    const clip = new Plane(new Vector3(0, 1, 0), -plane + 0.03).applyMatrix4(mirror.matrixWorldInverse);
    const c = new Vector4(clip.normal.x, clip.normal.y, clip.normal.z, clip.constant), e = mirror.projectionMatrix.elements;
    const q = new Vector4((Math.sign(c.x) + e[8]!) / e[0]!, (Math.sign(c.y) + e[9]!) / e[5]!, -1, (1 + e[10]!) / e[14]!);
    c.multiplyScalar(2 / c.dot(q)); e[2] = c.x; e[6] = c.y; e[10] = c.z + 1; e[14] = c.w;
    const eye = globals.uCameraPosition.value.clone(), viewProjection = globals.uViewProjection.value.clone();
    globals.uCameraPosition.value.setFromMatrixPosition(mirror.matrixWorld);
    const mirrorMatrix = new Matrix4().multiplyMatrices(mirror.projectionMatrix, mirror.matrixWorldInverse);
    const target = this.reflection, shown = this.frameUniforms.uReflectionWindow.value.set(0, 0, 1, 1);
    if (this.mirrorWindow && !this.mirrorWindow.fit(mirrorMatrix, eye, plane, shown)) { globals.uCameraPosition.value.copy(eye); return; }
    const left = Math.floor(shown.x * target.width), low = Math.floor(shown.y * target.height), wide = Math.ceil(shown.z * target.width) - left, high = Math.ceil(shown.w * target.height) - low;
    target.viewport.set(left, low, wide, high); target.scissor.copy(target.viewport); target.scissorTest = true;
    // The camera looks through the same window, so that what lies outside of it is left out before it is drawn.
    const crop = new Matrix4().makeScale(target.width / wide, target.height / high, 1).setPosition((target.width - 2 * left) / wide - 1, (target.height - 2 * low) / high - 1, 0);
    mirror.projectionMatrix.premultiply(crop); mirror.projectionMatrixInverse.copy(mirror.projectionMatrix).invert();
    this.frameUniforms.uReflectionMatrix.value.copy(mirrorMatrix);
    // The sky pass needs an ordinary projection, so its inverse uses the camera's.
    globals.uInverseViewProjection.value.multiplyMatrices(camera.projectionMatrix, mirror.matrixWorldInverse).premultiply(crop).invert();
    globals.uViewProjection.value.copy(mirrorMatrix); this.mirrorEye.copy(globals.uCameraPosition.value);
    this.mirrorFrustum.setFromProjectionMatrix(crop.multiplyMatrices(mirror.projectionMatrix, mirror.matrixWorldInverse), mirror.coordinateSystem);
    this.beforeReflection?.();
    this.renderer.setRenderTarget(this.reflection); this.renderer.clear(true, true, false);
    globals.uMirror.value = 1; this.sky.uniforms.uSkyMirror.value = 1; this.sky.drawPass.material.depthTest = false;
    this.sky.drawPass.render(this.renderer, this.reflection);
    this.sky.drawPass.material.depthTest = true; this.sky.uniforms.uSkyMirror.value = 0;
    this.renderer.render(this.scene, mirror); globals.uMirror.value = 0;
    this.afterReflection?.();
    globals.uCameraPosition.value.copy(eye); globals.uViewProjection.value.copy(viewProjection);
  }
  get size(): { width: number; height: number } { return { width: this.width, height: this.height }; }
}

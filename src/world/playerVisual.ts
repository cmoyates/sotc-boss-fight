/** Dresses the Ringer in the game's own materials: woven cloth that glows when backlit, shadows, and motion vectors. */
import { BufferAttribute, DataTexture, DoubleSide, DynamicDrawUsage, FloatType, RGBAFormat, SkinnedMesh, Vector3, type BufferGeometry, type Material, type Mesh } from 'three';
import type { Scans } from '../render/scans';
import type { PhysicsWorld } from '../contracts';
import { dressMantle } from './ringer/mantle';
import { loadFigure, loadFibres, textiles } from './ringer/figure';
import type { Player } from '../player';
import { FINE_COLUMNS, FINE_ROWS } from '../player/cloth';
import type { PlayerMaterials } from '../player/materials';
import { createMaterial, trackMotion, type GameMaterial } from '../render/materials';
import { NEAR_LAYER, type Shadows } from '../render/shadows';

/** Threads fade out with distance before they can shimmer. */
const WEAVE = /* glsl */ `
float weaveFade(vec2 threads) { return 1.0 - smoothstep(0.25, 0.7, max(fwidth(threads.x), fwidth(threads.y))); }
float weave(vec2 threads) { vec2 cell = fract(threads), over = sin(cell * PI); float checker = mod(floor(threads.x) + floor(threads.y), 2.0); return mix(over.x * (0.55 + 0.45 * over.y), over.y * (0.55 + 0.45 * over.x), checker); }
/** The figure dissolves when the lens is pushed into it. */
void keepOutOfLens(vec3 world) { if (distance(uCameraPosition, world) < 0.30 + 0.35 * ditherNoise(gl_FragCoord.xy)) discard; }
`;
const BODY = /* glsl */ `${WEAVE}
void surface(inout Surface s, vec3 world, vec3 view) {
  keepOutOfLens(world);
  vec3 p = vLocal, ln = normalize(vLocalNormal), w = triplanarWeights(ln); vec4 grime = triplanar(p * 1.7, w), fine = triplanar(p * 9.0, w);
  bool bone = vColor.r > 0.42 && vColor.g > 0.35;
  bool red = vColor.r > vColor.g * 2.2; s.albedo = red ? vColor * vec3(0.66, 0.46, 0.44) : vColor; s.ao = saturate(luminance(vColor) * 6.0 + 0.45);
  if (bone) { s.roughness = 0.46 + 0.2 * fine.b; s.albedo *= 0.84 + 0.22 * grime.b; s.wrap = 0.25; }
  else {
    vec2 threads = (w.x > w.z ? p.zy : p.xy) * 420.0; float fade = weaveFade(threads), cloth = weave(threads);
    s.albedo *= (0.80 + 0.38 * fine.b) * mix(1.0, 0.62 + 0.52 * cloth, fade);
    s.albedo = mix(s.albedo, vec3(0.17, 0.135, 0.095), smoothstep(0.75, 0.0, p.y) * (0.22 + 0.4 * grime.a)); // dust from the road climbs the legs
    s.roughness = 0.92; s.sheen = 0.9; s.wrap = 0.15;
    s.normal = normalize(s.normal + (fine.rgr - 0.5) * 0.28);
  }
}`;
const CLOTH = /* glsl */ `${WEAVE}
void surface(inout Surface s, vec3 world, vec3 view) {
  keepOutOfLens(world);
  vec2 threads = vUv * 520.0; float fade = weaveFade(threads), cloth = weave(threads); vec4 worn = texture(uDetail, vUv * 1.3), fine = texture(uDetail, vUv * 6.0);
  s.albedo = vColor * vec3(0.66, 0.46, 0.44) * (0.70 + 0.46 * worn.b) * mix(1.0, 0.60 + 0.50 * cloth, fade); s.albedo = mix(s.albedo, s.albedo * vec3(0.75, 0.62, 0.55), smoothstep(0.55, 0.8, worn.a) * 0.5);
  s.roughness = 0.92; s.sheen = 0.5; s.wrap = 0.08; s.translucency = 0.42; s.transmission = vec3(0.34, 0.03, 0.009) * (0.7 + 0.5 * worn.b);
  s.normal = normalize(s.normal + (fine.rgr - 0.5) * 0.22);
}`;
const METAL = /* glsl */ `${WEAVE}
void surface(inout Surface s, vec3 world, vec3 view) {
  keepOutOfLens(world); vec4 worn = triplanar(vLocal * 5.0, triplanarWeights(normalize(vLocalNormal)));
  s.albedo = vColor * (0.8 + 0.4 * worn.b); s.metallic = 0.9; s.roughness = 0.34 + 0.3 * worn.a;
}`;

export interface RingerMaterials { color: PlayerMaterials; body: GameMaterial; cloth: GameMaterial; metal: GameMaterial }
export function createRingerMaterials(): RingerMaterials {
  const body = createMaterial({ name: 'ringer-body', surface: BODY, vertexColors: true, skinned: true });
  const cloth = createMaterial({ name: 'ringer-cloth', surface: CLOTH, vertexColors: true, hasUv: true, previousPosition: true, side: DoubleSide });
  const metal = createMaterial({ name: 'ringer-metal', surface: METAL, vertexColors: true });
  return { body, cloth, metal, color: { body: body.color, cloth: cloth.color, metal: metal.color } as unknown as PlayerMaterials };
}

/** Metres along the cloth, so the weave has one scale on the mantle and the ribbons. */
function addClothCoordinates(geometry: BufferGeometry, columns: number, rows: number, width: number, height: number): void {
  const count = geometry.attributes.position!.count, uv = new Float32Array(count * 2), sheet = columns * rows;
  for (let i = 0; i < count; i++) { const k = i % sheet; uv[i * 2] = Math.floor(k / rows) / (columns - 1) * width; uv[i * 2 + 1] = (k % rows) / (rows - 1) * height; }
  geometry.setAttribute('uv', new BufferAttribute(uv, 2));
}

export class PlayerVisual {
  private readonly previousBones: DataTexture;
  private readonly clothes: Mesh[] = [];
  private figure?: Awaited<ReturnType<typeof loadFigure>>;
  private breathing = 0;
  private startDressing?: () => void;
  private readonly hoodVelocity = new Vector3();
  private readonly lastVelocity = new Vector3();

  constructor(private readonly player: Player, private readonly materials: RingerMaterials, private readonly shadows: Shadows, private readonly scans: Scans, private readonly capture: boolean, private readonly physics: PhysicsWorld) {
    const { skeleton } = player;
    if (!skeleton.boneTexture) skeleton.computeBoneTexture();
    const { width, height } = skeleton.boneTexture!.image as { width: number; height: number };
    this.previousBones = new DataTexture(new Float32Array(width * height * 4), width, height, RGBAFormat, FloatType);
    materials.body.color.uniforms.uPreviousBones!.value = this.previousBones; materials.body.shadow.uniforms.uPreviousBones!.value = this.previousBones;
  }
  private fallback(): void {
    const { cloth } = this.player;
    if (cloth) this.clothes.push(cloth.mantle, cloth.ribbons);
    if (cloth) { addClothCoordinates(cloth.mantle.geometry, FINE_COLUMNS, FINE_ROWS, 1.6, 0.6); addClothCoordinates(cloth.ribbons.geometry, 24, 3, 1.55, 0.062); }
    for (const mesh of this.clothes) {
      const previous = new BufferAttribute(new Float32Array(mesh.geometry.attributes.position!.count * 3), 3); previous.setUsage(DynamicDrawUsage);
      mesh.geometry.setAttribute('previousPosition', previous); this.register(mesh, this.materials.cloth.shadow);
    }
  }
  private register(mesh: Mesh, shadow: Material): void {
    mesh.castShadow = mesh.receiveShadow = false; mesh.frustumCulled = false; mesh.renderOrder = -1; trackMotion(mesh);
    const caster = this.shadows.addCaster(mesh, mesh.geometry, shadow, NEAR_LAYER); caster.frustumCulled = false;
  }

  async load(): Promise<void> {
    // Wait for the first hidden frame before competing with the critical assets.
    const start = this.capture ? Promise.resolve() : new Promise<void>(resolve => { this.startDressing = resolve; });
    const dressing = start.then(() => loadFigure(this.scans, textiles)).catch(error => {
      console.warn('Keeping the travelling clothes', error);
    });
    const fibres = start.then(() => loadFibres(textiles)).catch(error => console.warn('Missing cloth scans', error));
    const mantle = dressMantle(this.player, this.physics, this.shadows, textiles).catch(error => {
      console.warn('Keeping the simple mantle', error); this.fallback();
    });
    await Promise.all([this.player.ready, mantle]);
    const { body, key } = this.player.model!;
    body.castShadow = body.receiveShadow = false; body.renderOrder = -1; trackMotion(body);
    const caster = new SkinnedMesh(body.geometry, this.materials.body.shadow);
    caster.bindMode = 'detached'; caster.bind(this.player.skeleton, body.matrixWorld); caster.matrixAutoUpdate = false; caster.matrixWorld = body.matrixWorld; caster.frustumCulled = false;
    caster.layers.set(NEAR_LAYER); this.shadows.scene.add(caster);
    this.register(key, this.materials.metal.shadow);
    // Keep the simpler silhouettes as shadow proxies. The animator can keep
    // writing to the same key matrix, even when the new geometry arrives late.
    const ready = dressing.then(figure => {
      if (!figure) return;
      figure.suit.color.uniforms.uPreviousBones.value = this.previousBones;
      body.geometry = figure.body; body.material = figure.suit.color;
      key.geometry = figure.key; key.material = figure.bronze.color;
      this.figure = figure;
    });
    if (this.capture) await Promise.all([ready, fibres]);
  }

  beforeRender(dt: number): void {
    this.player.view.object.updateMatrixWorld(true);
    const strain = this.player.controller.strain;
    this.breathing += dt * (1.7 + 2.5 * strain);
    if (this.figure) {
      const { breath, previousBreath, sway, previousSway } = this.figure;
      previousBreath.value.copy(breath.value); previousSway.value.copy(sway.value);
      breath.value.copy(this.player.animator.renderFacing).multiplyScalar((.002 + .003 * strain) * Math.sin(this.breathing));
      // A damped tug on the loose crown. The brow and the mask stay on the head.
      const velocity = this.player.controller.velocity;
      const step = Math.min(dt, .04);
      if (step > 0) {
        this.hoodVelocity.addScaledVector(this.lastVelocity.sub(velocity), .035)
          .addScaledVector(sway.value, -190 * step).multiplyScalar(Math.exp(-13 * step)).clampLength(0,.30);
        sway.value.addScaledVector(this.hoodVelocity, step).clampLength(0,.012);
        this.lastVelocity.copy(velocity);
      }
    }
  }

  /** Remembers this frame's pose for the next frame's motion vectors. */
  afterRender(): void {
    if (this.startDressing) { this.startDressing(); this.startDressing = undefined; }
    (this.previousBones.image.data as unknown as Float32Array).set(this.player.skeleton.boneMatrices as unknown as Float32Array); this.previousBones.needsUpdate = true;
    for (const { geometry } of this.clothes) {
      const previous = geometry.attributes.previousPosition as BufferAttribute; (previous.array as Float32Array).set(geometry.attributes.position!.array as Float32Array); previous.needsUpdate = true;
    }
  }
}

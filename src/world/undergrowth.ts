/**
 * Small ground plants (ferns, dry tufts, tall stalks, pale cream flowers) and loose field stones placed by
 * tools/plants/place.py (places.gz) using two-level meshes from small.gz and rocks.tmsh.gz.
 *
 * Instances are bucketed into 12 m cells for tight frustum culling, swap cleanly between detailed and coarse levels,
 * fade out by shrinking, share one shader program per kind (keeping draw/program overhead tiny), cast shadows only
 * in the near cascade layer for broad ferns and loose stones, and load after start so arrival stays fast.
 */
import {
  BufferAttribute, DoubleSide, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, Object3D,
  Quaternion, Sphere, Vector3, type BufferGeometry, type IUniform, type PerspectiveCamera,
} from 'three';
import { loadSculpt } from '../core/tmsh';
import { createMaterial, trackMotion } from '../render/materials';
import { CLOSE_LAYER, type Shadows } from '../render/shadows';
import { TRAMPLE_GLSL } from './disturbance';
import type { PlantPlacement } from './foliage';
import { ATLAS_GLSL, loadBlocks } from './plantAssets';

const CELL = 12, HALF = 384, GRID = (HALF * 2) / CELL; // 64 x 64 cells
const GROW_SECONDS = 1.4;

export interface PlacesData {
  half: number;
  blocks: Record<string, Uint8Array | Uint16Array>;
  bushes: PlantPlacement[];
}

interface PlantInfo { tall: number; wide: number; size: number }
interface SmallHeader { plants: Record<string, [PlantInfo, PlantInfo]> }

interface KindSpec {
  variants: string[];
  tall: number;
  switchDist: number;
  fadeStart: number;
  fadeEnd: number;
  shadowReach: number;
  scaleMin: number;
  scaleSpan: number;
  scalePower: number;
  sink: number;
  sway: number;
  trample: number;
  crop: number;
  capacity: number;
  palette: { base: number[]; tip: number[]; dry: number[]; flower?: number[] };
}

const PLANT_SPECS: Record<'fern' | 'tuft' | 'stalk' | 'flower', KindSpec> = {
  fern: {
    variants: ['fern_b', 'fern_c', 'fern_d'], tall: 0.32,
    switchDist: 11, fadeStart: 28, fadeEnd: 44, shadowReach: 12,
    scaleMin: 0.85, scaleSpan: 0.65, scalePower: 1.0, sink: 0.03, sway: 0.24, trample: 0.70, crop: 0.25, capacity: 700,
    palette: { base: [0.056, 0.082, 0.034], tip: [0.140, 0.158, 0.058], dry: [0.215, 0.178, 0.078] },
  },
  tuft: {
    variants: ['tuft_c', 'tuft_e'], tall: 0.30,
    switchDist: 8, fadeStart: 22, fadeEnd: 34, shadowReach: 0,
    scaleMin: 0.88, scaleSpan: 0.58, scalePower: 1.0, sink: 0.025, sway: 0.36, trample: 0.85, crop: 0.15, capacity: 1400,
    palette: { base: [0.125, 0.110, 0.062], tip: [0.275, 0.228, 0.128], dry: [0.325, 0.268, 0.158] },
  },
  stalk: {
    variants: ['stalk_a', 'stalk_c'], tall: 0.35,
    switchDist: 9, fadeStart: 28, fadeEnd: 44, shadowReach: 0,
    scaleMin: 1.55, scaleSpan: 1.05, scalePower: 1.0, sink: 0.03, sway: 0.52, trample: 0.90, crop: 1.0, capacity: 1100,
    palette: { base: [0.095, 0.105, 0.052], tip: [0.215, 0.198, 0.102], dry: [0.275, 0.232, 0.128] },
  },
  flower: {
    variants: ['flower_a', 'flower_b'], tall: 0.96,
    switchDist: 11, fadeStart: 36, fadeEnd: 56, shadowReach: 0,
    scaleMin: 0.42, scaleSpan: 0.28, scalePower: 1.15, sink: 0.04, sway: 0.58, trample: 0.95, crop: 1.0, capacity: 900,
    palette: { base: [0.088, 0.110, 0.048], tip: [0.175, 0.178, 0.082], dry: [0.228, 0.198, 0.102], flower: [0.31, 0.29, 0.20] },
  },
};

const STONE_SPEC = {
  variants: ['rock_small_a', 'rock_small_c'],
  switchDist: 10, fadeStart: 22, fadeEnd: 34, shadowReach: 14, capacity: 1400,
};

const PLANT_PARS = /* glsl */ `
in vec4 aDetail; // run (0..1), frond seed, AO, kind (0 leaf / 1 flower)
in vec4 aPlace;  // xyz, scale
in vec4 aOwn;    // yaw, seed, slopeX, slopeZ
uniform float uTall; uniform float uGrow;
uniform vec4 uLod;    // switchDist, mode (-1 = near, +1 = far, 0 = shadow), fadeStart, fadeEnd
uniform vec3 uMotion; // sway, trample, sightline crop
`;

const PLANT_DEFORM = /* glsl */ `
void deform(inout vec3 p, inout vec3 n, float windTime) {
  float seed = aOwn.y, grow = clamp((uGrow - seed * 0.35) / 0.65, 0.0, 1.0);
  grow = grow * grow * (3.0 - 2.0 * grow);
  float away = distance(aPlace.xyz, uCameraPosition);
  float split = uLod.x + (seed - 0.5) * 3.5;
  bool keep = uLod.y == 0.0 ? (away < uLod.w) : (uLod.y < 0.0 ? away < split : away >= split);
  float fade = 1.0 - smoothstep(uLod.z, uLod.w, away + (seed - 0.5) * (uLod.w - uLod.z) * 0.55);
  float scale = aPlace.w * grow * fade;
  if (!keep || scale <= 0.002) { p = vec3(0.0, -9999.0, 0.0); n = vec3(0.0, 1.0, 0.0); return; }

  float run = aDetail.x, piece = aDetail.y, height = max(0.15, uTall * scale);
  vec2 xz = aPlace.xz;
  vec4 pressed = trampleAt(xz); float flat_ = pressed.b * uMotion.y * (0.85 + 0.15 * seed);
  float cropped = 1.0;
  if (uMotion.z > 0.01) {
    float camDist = distance(aPlace.xyz, uCameraPosition);
    float byLens = mix(max(0.06, (uCameraPosition.y - aPlace.y) * 0.16), 3.0, smoothstep(1.35, 2.55, camDist));
    vec2 sight = uPlayerPosition.xz - uCameraPosition.xz; float sightLength = length(sight);
    float along = sightLength > 14.0 ? 0.0 : clamp(dot(xz - uCameraPosition.xz, sight) / max(sightLength * sightLength, 0.01), 0.0, 1.0);
    float line = mix(uCameraPosition.y - 0.55, uPlayerPosition.y + 0.16, along) - aPlace.y;
    float beside = distance(xz, uCameraPosition.xz + sight * along);
    float bySight = mix(max(line * 0.72, 0.06), 3.0, max(smoothstep(0.85, 2.2, beside), smoothstep(0.92, 1.05, along)));
    cropped = mix(1.0, clamp(min(byLens, bySight) / height, 0.0, 1.0), uMotion.z);
  }

  float c = cos(aOwn.x), s = sin(aOwn.x);
  vec3 local = p * scale;
  local = vec3(c * local.x + s * local.z, local.y * (1.0 - 0.45 * flat_) * cropped, -s * local.x + c * local.z);
  vec3 normal_ = vec3(c * n.x + s * n.z, n.y, -s * n.x + c * n.z);
  local.y += (aOwn.z * local.x + aOwn.w * local.z) * 0.65;

  float g = windAt(xz); vec2 gust = gustAt(xz);
  float phase = seed * 37.0 + piece * 19.0 + dot(xz, vec2(0.7, 0.9));
  float flutter = sin(windTime * (3.6 + 3.4 * piece) + phase) * (0.14 + 0.22 * g);
  vec2 lean = WIND_DIR * (g * 0.55 + flutter) * uMotion.x + gust * (0.65 * uMotion.x);
  lean *= 1.0 - flat_;
  lean += (pressed.rg * (0.50 + 0.90 * flat_)) * uMotion.y;
  vec2 fromPlayer = xz - uPlayerPosition.xz; float near = length(fromPlayer);
  lean += fromPlayer / max(near, 0.05) * (1.15 * uMotion.y) * smoothstep(0.72, 0.14, near) * smoothstep(1.6, 0.4, abs(uPlayerPosition.y - aPlace.y));

  float bend = run * run * height;
  vec2 moved = lean * bend * 0.65;
  float dip = -0.35 * dot(moved, moved) / max(height, 0.25);
  p = aPlace.xyz + local + vec3(moved.x, dip, moved.y);
  n = normalize(normal_ + vec3(lean.x, 0.25, lean.y) * (0.35 * run));
  vSurface = vec4(aDetail.z, run, piece, aDetail.w);
  vColor = vec3(seed, g, pressed.a);
}
`;

const PLANT_CUTOUT = /* glsl */ `${ATLAS_GLSL}
void cutout() { if (uAtlasReady > 0.5 && readAtlas(vUv).a < 0.5) discard; }`;

const PLANT_SURFACE = /* glsl */ `${ATLAS_GLSL}
uniform vec3 uBase; uniform vec3 uTip; uniform vec3 uDry; uniform vec3 uFlower;
void surface(inout Surface s, vec3 world, vec3 view) {
  vec4 picture = uAtlasReady > 0.5 ? readAtlas(vUv) : vec4(1.0);
  if (picture.a < 0.5) discard;
  float ao = vSurface.r, run = vSurface.g, piece = vSurface.b, isFlower = vSurface.a;
  float plant = vColor.r, wind = vColor.g, bruise = vColor.b;
  vec3 tone = mix(uBase, uTip, smoothstep(0.08, 0.88, run * 0.75 + piece * 0.30));
  tone = mix(tone, uDry, smoothstep(0.58, 0.96, plant * 0.65 + piece * 0.45) * 0.72);
  tone *= 0.84 + 0.32 * fract(plant * 13.7 + piece * 3.1);
  if (isFlower > 0.5) {
    // Olive-straw stem below, pale warm cream blossom spike on the upper half.
    vec3 blossom = uFlower * (0.85 + 0.26 * fract(plant * 9.3 + piece * 5.7));
    tone = mix(tone, blossom, smoothstep(0.42, 0.78, run));
  }
  tone *= 1.0 - 0.26 * bruise;
  vec3 face = cross(dFdx(world), dFdy(world));
  float side = dot(face, view); if (side < 0.0) face = -face;
  float under = step(side * (gl_FrontFacing ? 1.0 : -1.0), 0.0);
  tone = mix(tone, vec3(luminance(tone)) * vec3(1.22, 1.24, 1.10), 0.22 * under);
  s.albedo = tone * mix(vec3(1.0), picture.rgb, isFlower > 0.5 ? 0.78 : 0.85);
  s.normal = normalize(normalize(face) * 0.45 + normalize(vNormal));
  s.roughness = isFlower > 0.5 ? 0.76 : mix(0.54, 0.70, under);
  s.matte = isFlower > 0.5 ? 0.90 : 0.65;
  s.ao = mix(0.24, 1.0, ao);
  s.translucency = isFlower > 0.5 ? 0.52 : 0.78;
  s.transmission = s.albedo * (isFlower > 0.5 ? vec3(0.95, 0.90, 0.65) : vec3(0.95, 0.93, 0.52));
  s.wrap = 0.32;
  s.sheen = 0.14 + 0.20 * wind;
}
`;

const STONE_PARS = /* glsl */ `
in vec4 aPlace; // xyz, scale
in vec4 aOwn;   // yaw, seed, slopeX, slopeZ
uniform float uGrow;
uniform vec4 uLod; // switchDist, mode (-1 = near, +1 = far, 0 = shadow), fadeStart, fadeEnd
`;

const STONE_DEFORM = /* glsl */ `
void deform(inout vec3 p, inout vec3 n, float windTime) {
  float seed = aOwn.y, grow = clamp((uGrow - seed * 0.35) / 0.65, 0.0, 1.0);
  grow = grow * grow * (3.0 - 2.0 * grow);
  float away = distance(aPlace.xyz, uCameraPosition);
  float split = uLod.x + (seed - 0.5) * 3.0;
  bool keep = uLod.y == 0.0 ? (away < uLod.w) : (uLod.y < 0.0 ? away < split : away >= split);
  float fade = 1.0 - smoothstep(uLod.z, uLod.w, away + (seed - 0.5) * (uLod.w - uLod.z) * 0.5);
  float scale = aPlace.w * grow * fade;
  if (!keep || scale <= 0.002) { p = vec3(0.0, -9999.0, 0.0); n = vec3(0.0, 1.0, 0.0); return; }
  float c = cos(aOwn.x), s = sin(aOwn.x);
  vec3 local = vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z) * scale;
  local.y += (aOwn.z * local.x + aOwn.w * local.z) * 0.75;
  p = aPlace.xyz + local;
  n = normalize(vec3(c * n.x + s * n.z, n.y, -s * n.x + c * n.z));
  vColor = vec3(seed, away, scale);
}
`;

const STONE_SURFACE = /* glsl */ `
void surface(inout Surface s, vec3 world, vec3 view) {
  float seed = vColor.r;
  float ao = vSurface.r, cavity = vSurface.g;
  float edge = saturate((cavity - 0.55) * 3.0), crevice = saturate((0.46 - cavity) * 3.0);
  vec3 ln = normalize(vLocalNormal), w = triplanarWeights(ln), p = vLocal;
  vec4 fine = triplanar(p * 3.6 + seed * 7.0, w);
  vec3 tone = mix(vec3(0.245, 0.238, 0.222), vec3(0.455, 0.415, 0.345), fract(seed * 23.7));
  tone *= 0.74 + 0.48 * fine.b;
  tone = mix(tone, vec3(0.11, 0.10, 0.085), saturate(crevice * 0.75 + (1.0 - ao) * 0.4));
  tone = mix(tone, tone * 1.28, edge * 0.45);
  float moss = smoothstep(0.62, 0.88, s.normal.y) * smoothstep(0.42, 0.75, fine.a + seed * 0.35 - 0.15) * step(0.45, world.y);
  tone = mix(tone, vec3(0.165, 0.175, 0.078), moss * 0.42);
  // Dust and earth anchor the underside of each loose stone into the ground.
  float seat = smoothstep(0.08, -0.04, p.y);
  tone = mix(tone, vec3(0.21, 0.175, 0.125), seat * 0.65);
  float wet = smoothstep(0.85, 0.05, world.y + (fine.b - 0.5) * 0.25);
  s.albedo = tone * mix(1.0, 0.46, wet);
  s.normal = normalize(s.normal + (fine.rgr - 0.5) * vec3(0.55, 0.18, 0.55));
  s.roughness = mix(0.86 - 0.08 * edge, 0.32, wet * 0.8);
  s.ao = ao * mix(1.0, 0.55, seat);
}
`;

class Batch {
  readonly geometry: InstancedBufferGeometry;
  readonly place: InstancedBufferAttribute;
  readonly own: InstancedBufferAttribute;
  readonly mesh: Mesh;
  count = 0;

  constructor(source: BufferGeometry, material: ReturnType<typeof createMaterial>, readonly capacity: number, shadow: boolean, renderOrder: number) {
    const geometry = (this.geometry = new InstancedBufferGeometry());
    for (const name of Object.keys(source.attributes)) geometry.setAttribute(name, source.attributes[name]!);
    geometry.setIndex(source.index);
    this.place = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(DynamicDrawUsage);
    this.own = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(DynamicDrawUsage);
    geometry.setAttribute('aPlace', this.place);
    geometry.setAttribute('aOwn', this.own);
    geometry.boundingSphere = new Sphere(new Vector3(), 1e6);
    this.mesh = new Mesh(geometry, shadow ? material.shadow : material.color);
    this.mesh.frustumCulled = false;
    if (shadow) this.mesh.layers.set(CLOSE_LAYER);
    else { this.mesh.renderOrder = renderOrder; trackMotion(this.mesh); }
    this.finish();
  }

  begin(): void { this.count = 0; }
  addSlice(placeSrc: Float32Array, ownSrc: Float32Array, start: number, length: number): void {
    const room = this.capacity - this.count;
    if (room <= 0 || length <= 0) return;
    const take = length < room ? length : room;
    (this.place.array as Float32Array).set(placeSrc.subarray(start * 4, (start + take) * 4), this.count * 4);
    (this.own.array as Float32Array).set(ownSrc.subarray(start * 4, (start + take) * 4), this.count * 4);
    this.count += take;
  }
  finish(): void {
    this.geometry.instanceCount = this.count;
    this.mesh.visible = this.count > 0;
    if (!this.count) return;
    for (const attribute of [this.place, this.own]) {
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, this.count * 4);
      attribute.needsUpdate = true;
    }
  }
}

interface VariantGroup {
  cellStart: Uint32Array;
  cellCount: Uint16Array;
  cellY: Float32Array;
  place: Float32Array;
  own: Float32Array;
  near: Batch;
  far: Batch;
  shadow: Batch | null;
  switchDist: number;
  fadeEnd: number;
  shadowReach: number;
}

/** Loads places.gz once and unpacks the shrub placements for Foliage alongside the raw blocks for Undergrowth. */
export async function loadPlaces(height: (x: number, z: number) => number): Promise<PlacesData> {
  const { header, blocks } = await loadBlocks<{ half: number }>('places.gz');
  const half = header.half, coords = blocks.bush as Uint16Array, own = blocks['bush.own'] as Uint8Array;
  const count = coords.length / 2, bushes: PlantPlacement[] = [];
  const up = new Vector3(0, 1, 0), q = new Quaternion();
  for (let i = 0; i < count; i++) {
    const x = (coords[i * 2]! / 65535) * (2 * half) - half, z = (coords[i * 2 + 1]! / 65535) * (2 * half) - half;
    const turn = own[i * 4]! / 255, size = own[i * 4 + 1]! / 255;
    let part: string, scale: number;
    if (size < 0.36) { part = 'bush_c'; scale = 0.55 + size * 1.05; }
    else if (size < 0.72) { part = 'bush_b'; scale = 0.62 + (size - 0.36) * 1.10; }
    else { part = 'bush_a'; scale = 0.72 + (size - 0.72) * 1.25; }
    q.setFromAxisAngle(up, (turn - 0.5) * 1.75);
    bushes.push({ part, position: [x, height(x, z) - 0.08 * scale, z], quaternion: [q.x, q.y, q.z, q.w], scale });
  }
  return { half, blocks: blocks as Record<string, Uint8Array | Uint16Array>, bushes };
}

/** Pre-scales packed int16 positions into metres so every variant of a kind shares one shader material. */
function smallGeometry(blocks: Record<string, unknown>, prefix: string, size: number): BufferGeometry {
  const raw = blocks[`${prefix}/position`] as Int16Array, positions = new Float32Array(raw.length);
  const scale = size / 32767;
  for (let i = 0; i < raw.length; i++) positions[i] = raw[i]! * scale;
  const geometry = new InstancedBufferGeometry() as BufferGeometry;
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new BufferAttribute(blocks[`${prefix}/normal`] as Int8Array, 3, true));
  geometry.setAttribute('uv', new BufferAttribute(blocks[`${prefix}/uv`] as Uint16Array, 2, true));
  geometry.setAttribute('aDetail', new BufferAttribute(blocks[`${prefix}/detail`] as Uint8Array, 4, true));
  geometry.setIndex(new BufferAttribute(blocks[`${prefix}/index`] as Uint16Array, 1));
  return geometry;
}

export class Undergrowth {
  readonly object = new Object3D();
  private readonly groups: VariantGroup[] = [];
  private readonly sphere = new Sphere();
  private readonly uGrow: IUniform<number> = { value: 1 };
  private growing = false;
  private atlasUniforms: Record<string, IUniform> | null = null;

  constructor(private readonly height: (x: number, z: number) => number, private readonly shadows: Shadows) {}

  bindAtlas(atlasUniforms: Record<string, IUniform>): void { this.atlasUniforms = atlasUniforms; }

  async load(places: PlacesData, growIn = false): Promise<void> {
    this.uGrow.value = growIn ? 0 : 1;
    this.growing = growIn;
    const [small, rocks] = await Promise.all([loadBlocks<SmallHeader>('small.gz'), loadSculpt('/assets/nature/rocks.tmsh.gz')]);
    const half = places.half, atlas = this.atlasUniforms ?? { uAtlas: { value: null }, uAtlasReady: { value: 0 } };
    const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

    for (const [kind, spec] of Object.entries(PLANT_SPECS) as [keyof typeof PLANT_SPECS, KindSpec][]) {
      if (growIn) await nextFrame();
      const coords = places.blocks[kind] as Uint16Array, own = places.blocks[`${kind}.own`] as Uint8Array;
      const buckets = this.bucket(coords, own, half, spec.variants.length, spec.scaleMin, spec.scaleSpan, spec.scalePower, spec.sink, true);
      const makeMaterial = (mode: number) => createMaterial({
        name: `under-${kind}-${mode}`, hasUv: true, side: DoubleSide, vertexPars: PLANT_PARS, shared: TRAMPLE_GLSL + 'uniform vec3 uPlayerPosition;',
        deform: PLANT_DEFORM, surface: PLANT_SURFACE, cutout: PLANT_CUTOUT,
        uniforms: {
          uAtlas: atlas.uAtlas!, uAtlasReady: atlas.uAtlasReady!,
          uTall: { value: spec.tall }, uGrow: this.uGrow,
          uLod: { value: [spec.switchDist, mode, spec.fadeStart, spec.fadeEnd] },
          uMotion: { value: [spec.sway, spec.trample, spec.crop] },
          uBase: { value: spec.palette.base }, uTip: { value: spec.palette.tip }, uDry: { value: spec.palette.dry },
          uFlower: { value: spec.palette.flower ?? spec.palette.tip },
        },
      });
      const nearMat = makeMaterial(-1), farMat = makeMaterial(1), shadowMat = spec.shadowReach > 0 ? makeMaterial(0) : null;
      spec.variants.forEach((name, index) => {
        const info = small.header.plants[name]!;
        const lod0 = smallGeometry(small.blocks, `${name}/0`, info[0].size), lod1 = smallGeometry(small.blocks, `${name}/1`, info[1].size);
        this.register(buckets[index]!, lod0, lod1, nearMat, farMat, shadowMat, spec.capacity, spec.switchDist, spec.fadeEnd, spec.shadowReach, 3);
      });
    }

    if (growIn) await nextFrame();
    const stoneCoords = places.blocks.stone as Uint16Array, stoneOwn = places.blocks['stone.own'] as Uint8Array;
    const stoneBuckets = this.bucket(stoneCoords, stoneOwn, half, STONE_SPEC.variants.length, 0.30, 0.56, 1.8, 0.02);
    const makeStone = (mode: number) => createMaterial({
      name: `under-stone-${mode}`, sculpted: true, vertexPars: STONE_PARS, deform: STONE_DEFORM, surface: STONE_SURFACE,
      uniforms: { uGrow: this.uGrow, uLod: { value: [STONE_SPEC.switchDist, mode, STONE_SPEC.fadeStart, STONE_SPEC.fadeEnd] } },
    });
    const stoneNear = makeStone(-1), stoneFar = makeStone(1), stoneShadow = makeStone(0);
    STONE_SPEC.variants.forEach((name, index) => {
      const fine = rocks.get(name), coarse = rocks.get(`${name}#c`);
      if (fine && coarse) this.register(stoneBuckets[index]!, fine, coarse, stoneNear, stoneFar, stoneShadow, STONE_SPEC.capacity, STONE_SPEC.switchDist, STONE_SPEC.fadeEnd, STONE_SPEC.shadowReach, 4);
    });
  }

  private register(
    bucket: { cellStart: Uint32Array; cellCount: Uint16Array; cellY: Float32Array; place: Float32Array; own: Float32Array },
    lod0: BufferGeometry, lod1: BufferGeometry,
    nearMat: ReturnType<typeof createMaterial>, farMat: ReturnType<typeof createMaterial>, shadowMat: ReturnType<typeof createMaterial> | null,
    capacity: number, switchDist: number, fadeEnd: number, shadowReach: number, renderOrder: number,
  ): void {
    const near = new Batch(lod0, nearMat, capacity, false, renderOrder);
    const far = new Batch(lod1, farMat, capacity, false, renderOrder);
    const shadow = shadowMat && shadowReach > 0 ? new Batch(lod1, shadowMat, Math.min(capacity, 500), true, renderOrder) : null;
    this.object.add(near.mesh, far.mesh);
    if (shadow) this.shadows.scene.add(shadow.mesh);
    this.groups.push({ ...bucket, near, far, shadow, switchDist, fadeEnd, shadowReach });
  }

  private bucket(
    coords: Uint16Array, own: Uint8Array, half: number, variants: number,
    scaleMin: number, scaleSpan: number, scalePower: number, sink: number, clearPalm = false,
  ): { cellStart: Uint32Array; cellCount: Uint16Array; cellY: Float32Array; place: Float32Array; own: Float32Array }[] {
    const total = coords.length / 2, cells = GRID * GRID;
    const counts = Array.from({ length: variants }, () => new Uint16Array(cells));
    const variantOf = new Int8Array(total), cellOf = new Uint16Array(total);
    for (let i = 0; i < total; i++) {
      const x = (coords[i * 2]! / 65535) * (2 * half) - half, z = (coords[i * 2 + 1]! / 65535) * (2 * half) - half;
      // Leave the spawn palm floor to the planted short turf & clover (5.2).
      if (clearPalm && Math.hypot(x - 18, z - 232) < 5.0) { variantOf[i] = -1; continue; }
      const cx = Math.max(0, Math.min(GRID - 1, Math.floor((x + HALF) / CELL)));
      const cz = Math.max(0, Math.min(GRID - 1, Math.floor((z + HALF) / CELL)));
      const cell = cz * GRID + cx, v = Math.min(variants - 1, Math.floor((own[i * 4 + 2]! / 256) * variants));
      variantOf[i] = v; cellOf[i] = cell; counts[v]![cell]!++;
    }
    const result = Array.from({ length: variants }, (_, v) => {
      const cellCount = counts[v]!, cellStart = new Uint32Array(cells), cellY = new Float32Array(cells);
      let cursor = 0;
      for (let c = 0; c < cells; c++) { cellStart[c] = cursor; cursor += cellCount[c]!; }
      return { cellStart, cellCount, cellY, place: new Float32Array(cursor * 4), own: new Float32Array(cursor * 4), write: new Uint32Array(cellStart) };
    });
    const height = this.height;
    for (let i = 0; i < total; i++) {
      const v = variantOf[i]!; if (v < 0) continue;
      const cell = cellOf[i]!, out = result[v]!;
      const slot = out.write[cell]!++;
      const x = (coords[i * 2]! / 65535) * (2 * half) - half, z = (coords[i * 2 + 1]! / 65535) * (2 * half) - half;
      const y = height(x, z);
      const sx = height(x + 0.5, z) - height(x - 0.5, z), sz = height(x, z + 0.5) - height(x, z - 0.5);
      const yaw = (own[i * 4]! / 255) * Math.PI * 2;
      const size = Math.pow(own[i * 4 + 1]! / 255, scalePower);
      const scale = scaleMin + scaleSpan * size;
      const seed = own[i * 4 + 3]! / 255;
      out.place[slot * 4] = x; out.place[slot * 4 + 1] = y - sink * scale; out.place[slot * 4 + 2] = z; out.place[slot * 4 + 3] = scale;
      out.own[slot * 4] = yaw; out.own[slot * 4 + 1] = seed; out.own[slot * 4 + 2] = sx; out.own[slot * 4 + 3] = sz;
      out.cellY[cell] = out.cellY[cell]! + y;
    }
    for (const out of result) {
      for (let c = 0; c < cells; c++) if (out.cellCount[c]! > 0) out.cellY[c] = out.cellY[c]! / out.cellCount[c]!;
    }
    return result;
  }

  update(camera: PerspectiveCamera, frustum: { intersectsSphere(sphere: Sphere): boolean }, dt = 0): void {
    if (this.growing && this.uGrow.value < 1) {
      this.uGrow.value = Math.min(1, this.uGrow.value + dt / GROW_SECONDS);
      if (this.uGrow.value >= 1) this.growing = false;
    }
    if (!this.groups.length) return;
    const { elements } = camera.matrixWorld, ex = elements[12]!, ey = elements[13]!, ez = elements[14]!;
    const cellRadius = CELL * 0.72 + 1.2;
    for (const g of this.groups) {
      g.near.begin(); g.far.begin(); g.shadow?.begin();
      const reach = g.fadeEnd + CELL * 0.75;
      const x0 = Math.max(0, Math.floor((ex - reach + HALF) / CELL));
      const x1 = Math.min(GRID - 1, Math.floor((ex + reach + HALF) / CELL));
      const z0 = Math.max(0, Math.floor((ez - reach + HALF) / CELL));
      const z1 = Math.min(GRID - 1, Math.floor((ez + reach + HALF) / CELL));
      const nearMax = g.switchDist + cellRadius + 2, farMin = Math.max(0, g.switchDist - cellRadius - 2);
      for (let cz = z0; cz <= z1; cz++) {
        const mz = -HALF + (cz + 0.5) * CELL, dz = mz - ez;
        for (let cx = x0; cx <= x1; cx++) {
          const cell = cz * GRID + cx, count = g.cellCount[cell]!;
          if (!count) continue;
          const mx = -HALF + (cx + 0.5) * CELL, dx = mx - ex, dy = g.cellY[cell]! - ey;
          const dist = Math.hypot(dx, dy, dz);
          if (dist - cellRadius > g.fadeEnd) continue;
          const start = g.cellStart[cell]!;
          if (g.shadow && dist - cellRadius < g.shadowReach) g.shadow.addSlice(g.place, g.own, start, count);
          this.sphere.center.set(mx, g.cellY[cell]! + 0.6, mz);
          this.sphere.radius = cellRadius;
          if (!frustum.intersectsSphere(this.sphere)) continue;
          if (dist < nearMax) g.near.addSlice(g.place, g.own, start, count);
          if (dist > farMin) g.far.addSlice(g.place, g.own, start, count);
        }
      }
      g.near.finish(); g.far.finish(); g.shadow?.finish();
    }
  }
}

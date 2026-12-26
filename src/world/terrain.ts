import {
  BufferAttribute, BufferGeometry, ClampToEdgeWrapping, DataTexture, DataUtils, FloatType, HalfFloatType, LinearFilter, LinearMipmapLinearFilter,
  Mesh, Object3D, RedFormat, RGBAFormat, RGFormat, Sphere, UnsignedByteType, Vector3, type Texture,
} from 'three';
import { createMaterial, trackMotion, type GameMaterial } from '../render/materials';
import { globals } from '../render/globals';

export interface TerrainFields {
  /** Square grids, rows north to south. */
  coreHeights: Float32Array; coreSize: number; coreExtent: number;
  farHeights: Float32Array; farSize: number; farExtent: number;
  splat: Uint8Array;
}

/** GLSL shared by terrain, grass and particles. */
export const TERRAIN_GLSL = /* glsl */ `
uniform sampler2D uHeightCore; uniform sampler2D uHeightFar; uniform sampler2D uSplat; uniform sampler2D uNormalCore; uniform sampler2D uNormalFar; uniform vec4 uTerrainSize; // core extent, core texels, far extent, far texels
vec2 terrainUv(vec2 xz, float extent, float texels) { return (xz / (2.0 * extent) + 0.5) * ((texels - 1.0) / texels) + 0.5 / texels; }
bool insideCore(vec2 xz) { return max(abs(xz.x), abs(xz.y)) < uTerrainSize.x - 0.5; }
float terrainHeight(vec2 xz) { return insideCore(xz) ? textureLod(uHeightCore, terrainUv(xz, uTerrainSize.x, uTerrainSize.y), 0.0).r : textureLod(uHeightFar, terrainUv(xz, uTerrainSize.z, uTerrainSize.w), 0.0).r; }
vec3 terrainNormalLod(vec2 xz, float lod) { vec2 g = insideCore(xz) ? textureLod(uNormalCore, terrainUv(xz, uTerrainSize.x, uTerrainSize.y), lod).rg : textureLod(uNormalFar, terrainUv(xz, uTerrainSize.z, uTerrainSize.w), 0.0).rg; return normalize(vec3(-g.x, 1.0, -g.y)); }
vec4 terrainSplat(vec2 xz) { return insideCore(xz) ? texture(uSplat, terrainUv(xz, uTerrainSize.x, uTerrainSize.y)) : vec4(0.3, 0.0, 0.0, 0.0); }
/** Colour of the meadow as a mass. Blades and distant ground must agree. */
vec3 meadowColor(vec2 xz, float height) {
  float broad = fbm2(xz * 0.011), medium = fbm2(xz * 0.047 + 31.0), fine = valueNoise(xz * 0.32);
  vec3 straw = vec3(0.262, 0.216, 0.132), silver = vec3(0.205, 0.216, 0.158), green = vec3(0.088, 0.122, 0.046), russet = vec3(0.235, 0.135, 0.062);
  vec3 c = mix(silver, straw, smoothstep(0.32, 0.66, broad + 0.22 * (medium - 0.5))); c = mix(c, green, smoothstep(0.54, 0.78, medium + 0.18 * (1.0 - broad)) * 0.72); c = mix(c, russet, smoothstep(0.66, 0.84, fine * 0.45 + broad * 0.62) * 0.38);
  return c * (0.86 + 0.28 * fine);
}
`;

const SURFACE = /* glsl */ `
void surface(inout Surface s, vec3 world, vec3 view) {
  vec2 xz = world.xz; float distanceToEye = distance(uCameraPosition, world); bool core = insideCore(xz);
  vec3 n = terrainNormalLod(xz, clamp(log2(distanceToEye / 140.0), 0.0, 5.0)); vec4 splat = terrainSplat(xz); float slope = 1.0 - n.y;
  vec3 w = triplanarWeights(n); vec2 a, b; float near = saturate(1.0 - distanceToEye / 45.0), mid = saturate(1.0 - distanceToEye / 420.0);
  vec4 broad = texture(uDetail, xz * 0.0061), medium = texture(uDetail, xz * 0.043), fine = texture(uDetail, xz * 0.37);
  // Rock with tilted strata. Seen from kilometres away the beds are folded and thicker, so no pattern repeats up a mountain.
  float remote = smoothstep(260.0, 1500.0, distanceToEye); vec4 folded = texture(uDetail, xz * 0.00071 + 0.37);
  vec3 rp = world + vec3(0.0, dot(world.xz, vec2(0.10, -0.06)), 0.0); rp.y += remote * ((folded.a - 0.5) * 210.0 + (broad.a - 0.5) * 46.0); vec3 rn = triplanarNormal(rp * vec3(0.05, 0.13, 0.05), n, w, 1.05 * (1.0 - 0.75 * remote), a); rn = triplanarNormal(rp * vec3(0.31, 0.62, 0.31), rn, w, 0.8 * max(mid, 0.25), b);
  float strata = texture(uDetail, vec2(rp.y * 0.031, 0.27 + 0.002 * rp.x)).a; vec3 rock = mix(vec3(0.235, 0.222, 0.205), vec3(0.405, 0.352, 0.275), mix(smoothstep(0.32, 0.68, strata), 0.25 + 0.5 * smoothstep(0.3, 0.7, texture(uDetail, vec2(rp.y * 0.0047, 0.61 + 0.0003 * rp.x)).a), remote)); rock *= 0.62 + 0.75 * b.x; rock = mix(rock, vec3(0.33, 0.335, 0.27), smoothstep(0.6, 0.75, b.y + 0.2 * n.y) * 0.45);
  float rockAmount = core ? splat.g : smoothstep(0.24, 0.40, slope + (broad.a - 0.5) * 0.22 + (medium.b - 0.5) * 0.10); rockAmount = smoothstep(0.30, 0.62, rockAmount + (a.x - 0.5) * 0.45);
  // Ground under grass: what the meadow looks like when single blades are too small to see.
  float cover = core ? splat.r : 0.55 * (1.0 - smoothstep(500.0, 900.0, world.y)); vec3 meadow = meadowColor(xz, cover); vec3 soil = mix(vec3(0.105, 0.078, 0.050), vec3(0.205, 0.160, 0.100), medium.a) * (0.65 + 0.7 * fine.b);
  float grassFar = smoothstep(18.0, 95.0, distanceToEye); float coverMask = smoothstep(0.03, 0.22, cover + (medium.b - 0.5) * 0.10);
  // Wind sheen travels across distant grass exactly as it bends the near blades.
  float gust = windAt(xz); float sheen = (gust - 0.45) * cover; vec3 grassMass = meadow * (0.72 + 0.32 * sheen + 0.12 * (fine.b - 0.5)) * mix(0.50, 0.94, grassFar);
  vec3 ground = mix(soil, grassMass, coverMask * mix(0.62, 1.0, grassFar));
  // Wet sand and paving.
  float sandAmount = smoothstep(0.30, 0.70, splat.a + (medium.b - 0.5) * 0.35); vec3 sand = mix(vec3(0.340, 0.290, 0.205), vec3(0.245, 0.215, 0.160), medium.a) * (0.85 + 0.3 * fine.b); float wet = smoothstep(0.42, 0.02, world.y + (medium.b - 0.5) * 0.18) * step(-3.0, world.y);
  ground = mix(ground, sand, sandAmount); float pavingAmount = smoothstep(0.35, 0.65, splat.b + (fine.b - 0.5) * 0.4); ground = mix(ground, mix(vec3(0.30, 0.268, 0.212), vec3(0.20, 0.182, 0.148), fine.b) , pavingAmount * 0.75);
  ground = mix(ground, rock, rockAmount);
  // Peaks go pale.
  float snow = smoothstep(560.0, 900.0, world.y + 260.0 * (broad.b - 0.5)) * smoothstep(0.62, 0.35, slope); ground = mix(ground, vec3(0.62, 0.63, 0.64), snow * 0.85);
  ground *= mix(vec3(1.0), vec3(0.36, 0.38, 0.41), wet * (1.0 - rockAmount * 0.4));
  vec3 gn = normalize(n + vec3((medium.r - 0.5) * 0.55 + (fine.r - 0.5) * 0.55 * near, 0.0, (medium.g - 0.5) * 0.55 + (fine.g - 0.5) * 0.55 * near) * (0.35 + 0.4 * sandAmount));
  s.normal = normalize(mix(gn, rn, rockAmount)); s.albedo = ground; s.roughness = mix(0.95, 0.30, wet * 0.75); s.ao = mix(1.0, 0.42 + 0.58 * grassFar, coverMask * smoothstep(0.1, 0.7, cover) * (1.0 - rockAmount)) * (0.7 + 0.3 * mix(fine.b, a.x, rockAmount));
  float grassy = coverMask * (1.0 - rockAmount) * (1.0 - sandAmount) * grassFar; s.translucency = grassy * 0.75; s.transmission = meadow * vec3(1.35, 1.30, 0.75); s.sheen = grassy * (0.55 + 0.7 * sheen); s.wrap = grassy * 0.4;
}
`;

/** Clipmap: nested square rings around the camera, displaced from the height textures, morphing into the next level. */
const DEFORM = /* glsl */ `
uniform vec2 uClipCentre;
void deform(inout vec3 p, inout vec3 n, float windTime) {
  // position.y carries the ring's cell size; xz are in cells.
  float cell = p.y; vec2 snapped = floor(uClipCentre / (cell * 2.0)) * cell * 2.0; vec2 xz = snapped + p.xz * cell; vec2 q = abs(xz - uClipCentre) / (cell * 64.0);
  float morph = smoothstep(0.72, 0.94, max(q.x, q.y)); vec2 odd = fract(p.xz * 0.5) * 2.0; xz -= odd * cell * morph;
  p = vec3(xz.x, terrainHeight(xz), xz.y); n = vec3(0.0, 1.0, 0.0);
}
`;

function slopeTexture(heights: Float32Array, size: number, spacing: number): DataTexture {
  const data = new Uint16Array(size * size * 2);
  for (let row = 0; row < size; row++) for (let column = 0; column < size; column++) {
    const left = heights[row * size + Math.max(0, column - 1)]!, right = heights[row * size + Math.min(size - 1, column + 1)]!;
    const up = heights[Math.max(0, row - 1) * size + column]!, down = heights[Math.min(size - 1, row + 1) * size + column]!;
    const i = (row * size + column) * 2;
    data[i] = DataUtils.toHalfFloat((right - left) / (2 * spacing)); data[i + 1] = DataUtils.toHalfFloat((down - up) / (2 * spacing));
  }
  const texture = new DataTexture(data, size, size, RGFormat, HalfFloatType);
  texture.minFilter = LinearMipmapLinearFilter; texture.magFilter = LinearFilter; texture.generateMipmaps = true; texture.needsUpdate = true;
  return texture;
}
function heightTexture(heights: Float32Array, size: number): DataTexture {
  const texture = new DataTexture(heights as Float32Array<ArrayBuffer>, size, size, RedFormat, FloatType);
  texture.minFilter = texture.magFilter = LinearFilter; texture.wrapS = texture.wrapT = ClampToEdgeWrapping; texture.needsUpdate = true;
  return texture;
}

function ringGeometry(level: number, cell: number): BufferGeometry {
  const half = 64, positions: number[] = [], indices: number[] = [], lookup = new Map<number, number>();
  const vertex = (x: number, z: number) => {
    const key = (x + 256) * 1024 + (z + 256);
    let index = lookup.get(key);
    if (index === undefined) { index = positions.length / 3; positions.push(x, cell, z); lookup.set(key, index); }
    return index;
  };
  for (let z = -half; z < half; z++) for (let x = -half; x < half; x++) {
    // The inner half is covered by the finer level; overlap two cells to hide snapping differences.
    if (level > 0 && x >= -half / 2 + 2 && x < half / 2 - 2 && z >= -half / 2 + 2 && z < half / 2 - 2) continue;
    const a = vertex(x, z), b = vertex(x + 1, z), c = vertex(x + 1, z + 1), d = vertex(x, z + 1);
    if ((x + z) & 1) indices.push(a, d, b, b, d, c); else indices.push(a, d, c, a, c, b);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(positions.length), 3));
  geometry.setIndex(indices);
  geometry.boundingSphere = new Sphere(new Vector3(), 1e6);
  return geometry;
}

export class TerrainView {
  readonly object = new Object3D();
  readonly shadowObject = new Object3D();
  readonly material: GameMaterial;
  readonly meshes: Mesh[] = [];
  readonly uniforms;

  constructor(fields: TerrainFields) {
    globals.uHeightCore.value = heightTexture(fields.coreHeights, fields.coreSize) as Texture;
    globals.uHeightFar.value = heightTexture(fields.farHeights, fields.farSize) as Texture;
    const splat = new DataTexture(fields.splat as Uint8Array<ArrayBuffer>, fields.coreSize, fields.coreSize, RGBAFormat, UnsignedByteType);
    splat.minFilter = LinearMipmapLinearFilter; splat.magFilter = LinearFilter; splat.generateMipmaps = true; splat.anisotropy = 8; splat.needsUpdate = true;
    globals.uSplat.value = splat;
    this.uniforms = {
      uNormalCore: { value: slopeTexture(fields.coreHeights, fields.coreSize, (2 * fields.coreExtent) / (fields.coreSize - 1)) },
      uNormalFar: { value: slopeTexture(fields.farHeights, fields.farSize, (2 * fields.farExtent) / (fields.farSize - 1)) },
      uTerrainSize: { value: [fields.coreExtent, fields.coreSize, fields.farExtent, fields.farSize] },
      uClipCentre: { value: [0, 0] as [number, number] },
    };
    this.material = createMaterial({ name: 'terrain', shared: TERRAIN_GLSL, deform: DEFORM, surface: SURFACE, uniforms: this.uniforms });
    for (let level = 0; level < 9; level++) {
      const geometry = ringGeometry(level, 0.5 * 2 ** level);
      const mesh = new Mesh(geometry, this.material.color);
      mesh.frustumCulled = false; mesh.renderOrder = 5 + level; trackMotion(mesh);
      this.meshes.push(mesh); this.object.add(mesh);
      if (level < 5) { const shadow = new Mesh(geometry, this.material.shadow); shadow.frustumCulled = false; this.shadowObject.add(shadow); }
    }
  }
  update(cameraX: number, cameraZ: number): void { this.uniforms.uClipCentre.value = [cameraX, cameraZ]; }
}

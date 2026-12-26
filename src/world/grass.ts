import {
  BufferAttribute, DoubleSide, DynamicDrawUsage, Frustum, InstancedBufferAttribute, InstancedBufferGeometry, Matrix4, Mesh, Object3D, Sphere, Vector3,
  type BufferGeometry, type IUniform, type PerspectiveCamera,
} from 'three';
import { createMaterial, trackMotion } from '../render/materials';
import { TERRAIN_GLSL } from './terrain';
import { TRAMPLE_GLSL } from './disturbance';

interface Level { patch: number; blades: number; segments: number; near: number; far: number; width: number }
/** Blade density falls with distance while width grows, so the meadow keeps its mass. Counts are multiples of 9 (one tuft). */
const LEVELS: Level[] = [
  { patch: 4, blades: 2700, segments: 5, near: 0, far: 18, width: 0.00185 }, // ~3.7 mm full base width, tapering from half length
  { patch: 8, blades: 2430, segments: 3, near: 14, far: 48, width: 0.0085 },
  { patch: 20, blades: 1890, segments: 2, near: 38, far: 195, width: 0.028 },
];

/** Shared sightline + near-lens cropping so nothing tall sits within 1.5 m of the lens and the player's legs stay visible. */
const CROP_GLSL = /* glsl */ `
float grassAllowed(vec2 xz, float level) {
  vec3 camToBase = vec3(xz.x, level, xz.y) - uCameraPosition;
  float camDist = length(camToBase);
  // Nothing within 1.5 m of the lens may rise above the bottom tenth of the frame.
  float lensMax = max(0.05, (uCameraPosition.y - level) * 0.16);
  float byLens = mix(lensMax, 3.0, smoothstep(1.35, 2.55, camDist));
  vec2 sight = uPlayerPosition.xz - uCameraPosition.xz; float sightLength = length(sight);
  float along = sightLength > 14.0 ? 0.0 : clamp(dot(xz - uCameraPosition.xz, sight) / max(sightLength * sightLength, 0.01), 0.0, 1.0);
  float line = mix(uCameraPosition.y - 0.55, uPlayerPosition.y + 0.16, along) - level;
  float beside = distance(xz, uCameraPosition.xz + sight * along);
  float bySight = mix(max(line * 0.72, 0.05), 3.0, max(smoothstep(0.85, 2.2, beside), smoothstep(0.92, 1.05, along)));
  return min(byLens, bySight);
}
`;

const DEFORM = /* glsl */ `
uniform vec4 uLevel; // near, far, width (half-width), blade segments
${CROP_GLSL}
void deform(inout vec3 p, inout vec3 n, float windTime) {
  float id = p.x, t = p.y, side = p.z;
  // Gather every 9 blades into one tuft: shared centre within 4 cm, shared height 0.45..1.25, radiating outwards.
  float tuft = floor(id / 9.0), member = id - tuft * 9.0;
  vec2 tSeed = aPatch.xy * 0.731 + vec2(tuft * 0.6180339, tuft * 0.7548776);
  vec2 tr = hash22(tSeed), tq = hash22(tSeed + 19.19);
  vec2 br = hash22(tSeed + vec2(member * 3.17 + 1.3, member * 7.31 + 2.9));
  float b2 = hash12(tSeed + vec2(member * 5.71, 7.7));
  float outAngle = (member + br.x * 0.85) * 0.6981317 + tq.y * 6.2831;
  vec2 outward = vec2(cos(outAngle), sin(outAngle));
  vec2 xz = aPatch.xy + tr * aPatch.z + outward * (sqrt(br.y) * 0.04);
  float away = distance(xz, uCameraPosition.xz);
  float cover = insideCore(xz) ? textureLod(uSplat, terrainUv(xz, uTerrainSize.x, uTerrainSize.y), 0.0).r : 0.0;
  float thin = smoothstep(0.012, 0.05, cover) * smoothstep(0.60, 0.16, cover), ragged = valueNoise(xz * 1.15 + 40.0) * 0.55 + valueNoise(xz * 3.1) * 0.45;
  cover = clamp(cover + thin * (ragged - 0.50) * 0.95, 0.0, 1.0);
  // Stochastic cross-fade per tuft between levels.
  float presence = smoothstep(uLevel.x, uLevel.x + 4.5 + uLevel.x * 0.12, away + (uLevel.x == 0.0 ? 100.0 : 0.0)) * (1.0 - smoothstep(uLevel.y * 0.80, uLevel.y, away));
  if (tq.y > presence || cover < 0.045 || (cover < 0.3 && b2 > cover * 2.6 + 0.12)) { p = vec3(0.0, -9999.0, 0.0); return; }

  float clump = valueNoise(xz * 0.55), clump2 = valueNoise(xz * 0.13 + 9.0);
  float tuftHeight = 0.45 + 0.80 * tq.x;
  float height = cover * 0.96 * tuftHeight * (0.76 + 0.34 * b2 + 0.24 * clump * clump2) + 0.04 * step(0.05, cover);
  vec4 pressed = trampleAt(xz); float flat_ = pressed.b * (0.86 + 0.14 * br.y); height *= 1.0 - 0.42 * flat_;
  float level = terrainHeight(xz);
  float allowed = grassAllowed(xz, level), cropped = clamp(allowed / max(height, 0.01), 0.0, 1.0);
  height = min(height, allowed);

  float g = windAt(xz); vec2 gust = gustAt(xz);
  float flutter = sin(windTime * (5.0 + 4.0 * b2) + tr.x * 40.0 + dot(xz, vec2(0.9, 0.7))) * 0.11 * g;
  vec2 lean = outward * (0.30 + 0.50 * br.x) + WIND_DIR * (g * 0.62 + flutter) + gust * 0.82;
  lean *= 1.0 - flat_; lean += pressed.rg * (0.55 + 1.1 * flat_) + outward * 0.25 * flat_;
  vec2 fromPlayer = xz - uPlayerPosition.xz; float near = length(fromPlayer);
  lean += fromPlayer / max(near, 0.05) * 1.25 * smoothstep(0.62, 0.12, near) * smoothstep(1.6, 0.4, abs(uPlayerPosition.y - level));

  float bend = length(lean); vec2 dir = lean / max(bend, 1e-3); bend = min(bend, 2.8);
  float theta = atan(bend) * (1.05 + 0.18 * b2);
  // Double bend for the tallest third so tips arch over and hang under their own weight; arch far tufts smoothly so ridges never bristle.
  if (tq.x > 0.666) theta = min(theta * 2.0, 2.45);
  else if (uLevel.x > 30.0) theta = min(theta * 1.45, 2.2);
  float s = max(theta, 0.02) * t; float k = height / max(theta, 0.02); float rise = k * sin(s), run = k * (1.0 - cos(s));
  float width = uLevel.z * (0.78 + 0.44 * br.y) * (0.80 + 0.28 * cover) * mix(0.50, 1.0, cropped);
  // Full width along the lower half, tapering smoothly to a fine tip from half its length.
  float profile = t < 0.5 ? 1.0 : (1.0 - pow((t - 0.5) * 2.0, 1.55));
  vec2 across = vec2(-outward.y, outward.x);
  vec3 base = vec3(xz.x, level - 0.025, xz.y); vec3 toEye = normalize(uCameraPosition - base);
  vec3 tangent = normalize(vec3(dir.x * sin(s), cos(s), dir.y * sin(s)));
  vec3 sideways = normalize(mix(vec3(across.x, 0.0, across.y), normalize(cross(tangent, toEye)), uLevel.x > 0.0 ? 0.82 : 0.35));
  p = base + vec3(dir.x * run, rise, dir.y * run) + sideways * side * width * profile;
  vec3 blade = normalize(cross(sideways, tangent)); if (dot(blade, toEye) < 0.0) blade = -blade; blade = normalize(blade + sideways * side * 0.60);
  n = normalize(mix(blade, vec3(0.0, 1.0, 0.0), uLevel.x > 35.0 ? 0.72 : 0.34));

  vec3 c = meadowColor(xz, cover);
  bool deadBlade = b2 > 0.875; // one blade in eight dead and straw-coloured
  vec3 tip = deadBlade ? vec3(0.320, 0.262, 0.155) * (0.82 + 0.36 * br.x) : c * mix(vec3(0.84, 0.94, 0.72), vec3(1.16, 1.08, 0.92), br.x);
  float dry = thin * smoothstep(0.25, 0.75, b2 * 0.5 + clump * 0.6);
  tip = mix(tip, vec3(0.315, 0.258, 0.158) * (0.75 + 0.45 * tq.x), dry);
  vec3 root = tip * 0.35;
  vColor = mix(root, tip, t * t) * (0.84 + 0.32 * br.y);
  vColor *= 1.0 - 0.28 * pressed.a;
  vUv = vec2(side, t);
  vSurface = vec4(mix(0.25, 1.0, t), deadBlade ? 1.0 : 0.0, g, fract(b2 * 17.3 + br.x * 5.1));
}
`;

const SURFACE = /* glsl */ `
void surface(inout Surface s, vec3 world, vec3 view) {
  float away = distance(world, uCameraPosition), close = 1.0 - smoothstep(3.0, 12.0, away);
  float across = vUv.x, t = vUv.y, bladeSeed = vSurface.a;
  float midrib = exp(-abs(across) * 8.5), groove = exp(-pow((abs(across) - 0.28) * 8.5, 2.0));
  float fibre = sin(across * 20.0 + bladeSeed * 19.0) * 0.5 + 0.5;
  float shadeVar = mix(1.0, 0.88 + 0.18 * fibre + 0.12 * midrib - 0.10 * groove, close);
  s.albedo = vColor * shadeVar * (0.96 + 0.08 * abs(across));
  s.roughness = mix(0.74, 0.62, midrib * close) + 0.08 * (1.0 - fibre) * close + 0.08 * vSurface.g;
  s.matte = 0.80;
  s.ao = vSurface.r * mix(1.0, 0.88 + 0.12 * fibre, close);
  // Transmission only on the upper blade (above t = 0.4) so roots stay dark and tips glow.
  s.translucency = smoothstep(0.38, 0.62, t) * mix(0.95, 0.65, vSurface.g);
  s.transmission = s.albedo * vec3(1.04, 0.98, 0.58);
  s.sheen = 0.22 + 0.30 * vSurface.b; s.wrap = 0.32;
}
`;

/** 3 % slender tall seed stalks (1.5x tall, 1.5 mm stem, 20 x 120 mm alpha-tested feathery panicle card). */
const STALK_DEFORM = /* glsl */ `
${CROP_GLSL}
void deform(inout vec3 p, inout vec3 n, float windTime) {
  float id = p.x, t = p.y, side = p.z;
  // Every 33rd blade (3 %) becomes one stalk anchored to a tuft centre.
  float tuft = floor(id / 1.0);
  vec2 tSeed = aPatch.xy * 0.731 + vec2((tuft * 3.7) * 0.6180339, (tuft * 3.7) * 0.7548776);
  vec2 tr = hash22(tSeed), tq = hash22(tSeed + 19.19); float b2 = hash12(tSeed + 7.7);
  vec2 xz = aPatch.xy + tr * aPatch.z; float away = distance(xz, uCameraPosition.xz);
  float cover = insideCore(xz) ? textureLod(uSplat, terrainUv(xz, uTerrainSize.x, uTerrainSize.y), 0.0).r : 0.0;
  float fade = 1.0 - smoothstep(26.0, 38.0, away + (tq.y - 0.5) * 8.0);
  if (cover < 0.32 || fade <= 0.005) { p = vec3(0.0, -9999.0, 0.0); return; }

  float height = cover * 1.48 * (0.68 + 0.52 * tq.x) * fade;
  vec4 pressed = trampleAt(xz); float flat_ = pressed.b * (0.85 + 0.15 * b2); height *= 1.0 - 0.45 * flat_;
  float level = terrainHeight(xz);
  float allowed = grassAllowed(xz, level), cropped = clamp(allowed / max(height, 0.01), 0.0, 1.0);
  if (cropped < 0.65) { p = vec3(0.0, -9999.0, 0.0); return; } // hide stalks in the sightline corridor rather than squashing them
  height = min(height, allowed);

  float angle = tq.y * 6.2831; vec2 facing = vec2(cos(angle), sin(angle));
  float g = windAt(xz); vec2 gust = gustAt(xz);
  float flutter = sin(windTime * (3.8 + 2.8 * b2) + tr.x * 37.0 + dot(xz, vec2(0.8, 0.6))) * 0.12 * g;
  vec2 lean = facing * (0.10 + 0.16 * b2) + WIND_DIR * (g * 0.55 + flutter) + gust * 0.72;
  lean *= 1.0 - flat_; lean += pressed.rg * (0.5 + 1.0 * flat_);
  vec2 fromPlayer = xz - uPlayerPosition.xz; float near = length(fromPlayer);
  lean += fromPlayer / max(near, 0.05) * 1.1 * smoothstep(0.62, 0.12, near) * smoothstep(1.6, 0.4, abs(uPlayerPosition.y - level));

  float bend = length(lean); vec2 dir = lean / max(bend, 1e-3); bend = min(bend, 2.2);
  float theta = atan(bend) * (0.82 + 0.25 * b2);
  float s = max(theta, 0.02) * t; float k = height / max(theta, 0.02); float rise = k * sin(s), run = k * (1.0 - cos(s));
  // 1.5 mm slender stem below; 20 mm wide x ~120 mm tall panicle card on the top 14 %.
  float inHead = smoothstep(0.84, 0.87, t);
  float halfW = mix(0.00085, 0.0105, inHead);
  vec3 base = vec3(xz.x, level - 0.02, xz.y); vec3 toEye = normalize(uCameraPosition - base);
  vec3 tangent = normalize(vec3(dir.x * sin(s), cos(s), dir.y * sin(s)));
  vec3 sideways = normalize(cross(tangent, toEye));
  p = base + vec3(dir.x * run, rise, dir.y * run) + sideways * side * halfW;
  n = normalize(mix(toEye, vec3(0.0, 1.0, 0.0), 0.35));
  vec3 c = meadowColor(xz, cover);
  vec3 stem = mix(c * 0.35, c * vec3(1.05, 1.02, 0.85), t * t);
  vec3 head = vec3(0.41, 0.35, 0.21) * (0.85 + 0.30 * b2);
  vColor = mix(stem, head, smoothstep(0.82, 0.90, t)) * (1.0 - 0.28 * pressed.a);
  vUv = vec2(side, t);
  vSurface = vec4(mix(0.25, 1.0, t), inHead, g, b2);
}
`;

const STALK_SURFACE = /* glsl */ `
void surface(inout Surface s, vec3 world, vec3 view) {
  float across = vUv.x, t = vUv.y, inHead = vSurface.g, seed = vSurface.a;
  float alpha = 1.0, grain = 0.5;
  if (inHead > 0.1) {
    // Procedural feathery oat/fescue panicle: central rachis + alternating oval grain spikelets along 120 mm.
    float u = clamp((t - 0.85) / 0.15, 0.0, 1.0);
    float rachis = smoothstep(0.11, 0.04, abs(across));
    float env = sin(u * 3.14159) * (1.0 - 0.25 * u);
    float row = u * 9.0 + seed * 3.0;
    float idx = floor(row), fracY = fract(row) - 0.5;
    float sideSign = mod(idx, 2.0) * 2.0 - 1.0;
    float gx = (across - sideSign * (0.28 + 0.44 * env * (0.65 + 0.35 * fract(idx * 0.618)))) / max(0.14, 0.32 * env);
    float gy = (fracY - across * sideSign * 0.25) / 0.42;
    float spikelet = smoothstep(1.0, 0.55, gx * gx + gy * gy);
    // Secondary tiny spikelet on opposite side for airy fullness.
    float gx2 = (across + sideSign * (0.22 + 0.30 * env)) / max(0.12, 0.24 * env);
    float gy2 = (fract(row + 0.5) - 0.5) / 0.38;
    float spikelet2 = smoothstep(1.0, 0.55, gx2 * gx2 + gy2 * gy2);
    alpha = max(rachis, max(spikelet, spikelet2));
    if (alpha < 0.45) discard;
    grain = clamp(0.45 + 0.55 * max(spikelet, spikelet2) - 0.25 * rachis, 0.0, 1.0);
  }
  s.albedo = vColor * mix(1.0, 0.72 + 0.48 * grain, inHead);
  s.roughness = mix(0.70, 0.85, inHead);
  s.matte = 0.88;
  s.ao = vSurface.r;
  s.translucency = smoothstep(0.38, 0.65, t) * 0.85;
  s.transmission = s.albedo * vec3(1.06, 1.00, 0.62);
  s.sheen = 0.26 + 0.32 * vSurface.b; s.wrap = 0.35;
}
`;

/** Planted 3-8 cm short turf & clover cards on the mossy spawn palm terrace (REFERENCE_GAP.md 5.2). */
const TURF_PARS = /* glsl */ `in vec4 aBlade; // seed, length, isClover, yaw`;
const TURF_DEFORM = /* glsl */ `
void deform(inout vec3 p, inout vec3 n, float windTime) {
  float t = vUv.y, seed = aBlade.x, isClover = aBlade.z;
  float g = windAt(p.xz);
  float sway = sin(windTime * (4.5 + 3.5 * seed) + seed * 43.0 + p.x * 2.1 + p.z * 1.7) * 0.008 * g;
  p.xz += (WIND_DIR * (0.012 * g) + vec2(sway, -sway * 0.6)) * t * t;
  vSurface = vec4(mix(0.28, 1.0, t), isClover, g, seed);
}
`;
const TURF_SURFACE = /* glsl */ `
void surface(inout Surface s, vec3 world, vec3 view) {
  float t = vUv.y, isClover = vSurface.g, seed = vSurface.a;
  if (isClover > 0.5) {
    // Three-lobed clover leaf silhouette in uv space ([-1..1] x [0..1]).
    vec2 q = vec2(vUv.x, (t - 0.5) * 2.0);
    float a = length(q - vec2(0.0, 0.42)), b = length(q - vec2(-0.38, -0.22)), c = length(q - vec2(0.38, -0.22));
    if (min(a, min(b, c)) > 0.46) discard;
  }
  vec3 lush = mix(vec3(0.048, 0.072, 0.024), vec3(0.115, 0.132, 0.042), fract(seed * 7.3));
  vec3 straw = vec3(0.215, 0.182, 0.095);
  vec3 tip = isClover > 0.5 ? lush * vec3(0.95, 1.12, 0.90) : mix(lush, straw, step(0.82, fract(seed * 13.1)) * 0.85);
  s.albedo = mix(tip * 0.35, tip, t * t) * (0.85 + 0.30 * fract(seed * 19.7));
  s.roughness = 0.78; s.matte = 0.88; s.ao = vSurface.r;
  s.translucency = smoothstep(0.35, 0.75, t) * 0.75; s.transmission = s.albedo * vec3(0.98, 0.95, 0.55);
  s.sheen = 0.18; s.wrap = 0.32;
}
`;

function bladeGeometry(blades: number, segments: number, capacity: number): InstancedBufferGeometry {
  const perBlade = segments * 2 + 1;
  const positions = new Float32Array(blades * perBlade * 3), indices: number[] = [];
  for (let blade = 0; blade < blades; blade++) {
    const start = blade * perBlade;
    for (let j = 0; j < segments; j++) for (let k = 0; k < 2; k++) positions.set([blade, j / segments, k ? 1 : -1], (start + j * 2 + k) * 3);
    positions.set([blade, 1, 0], (start + segments * 2) * 3);
    for (let j = 0; j < segments - 1; j++) { const a = start + j * 2; indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    const last = start + (segments - 1) * 2; indices.push(last, last + 1, last + 2);
  }
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new BufferAttribute(new Int8Array(blades * perBlade * 3), 3));
  geometry.setAttribute('aPatch', new InstancedBufferAttribute(new Float32Array(capacity * 3), 3).setUsage(DynamicDrawUsage));
  geometry.setIndex(indices);
  geometry.boundingSphere = new Sphere(new Vector3(), 1e6);
  return geometry;
}

/** Seed stalk geometry: 4-segment slender stem (0..0.85) + 2-segment wide panicle card (0.85..1.0). */
function stalkGeometry(stalks: number, capacity: number): InstancedBufferGeometry {
  const ts = [0, 0.28, 0.56, 0.83, 0.855, 0.93, 1.0], rows = ts.length, per = rows * 2;
  const positions = new Float32Array(stalks * per * 3), indices: number[] = [];
  for (let s = 0; s < stalks; s++) {
    const base = s * per;
    for (let j = 0; j < rows; j++) {
      positions.set([s, ts[j]!, -1], (base + j * 2) * 3);
      positions.set([s, ts[j]!, 1], (base + j * 2 + 1) * 3);
    }
    for (let j = 0; j < rows - 1; j++) { const a = base + j * 2; indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new BufferAttribute(new Int8Array(stalks * per * 3), 3));
  geometry.setAttribute('aPatch', new InstancedBufferAttribute(new Float32Array(capacity * 3), 3).setUsage(DynamicDrawUsage));
  geometry.setIndex(indices);
  geometry.boundingSphere = new Sphere(new Vector3(), 1e6);
  return geometry;
}

export class Grass {
  readonly object = new Object3D();
  readonly meshes: Mesh<InstancedBufferGeometry>[] = [];
  private readonly stalkMesh: Mesh<InstancedBufferGeometry>;
  private turfMesh: Mesh | null = null;
  private readonly turfCentre = new Vector3(18, 26, 232);
  private readonly frustum = new Frustum();
  private readonly projection = new Matrix4();
  private readonly sphere = new Sphere();
  /** Whether each 4 m cell of the core has any grass. */
  private readonly occupied: Uint8Array;
  private readonly cells = 192;
  /** 0..1, scales reach. */
  quality = 1;

  constructor(private readonly height: (x: number, z: number) => number, splat: Uint8Array, splatSize: number, terrainUniforms: Record<string, IUniform>) {
    this.occupied = new Uint8Array(this.cells * this.cells);
    for (let row = 0; row < splatSize; row += 2) for (let column = 0; column < splatSize; column += 2)
      if (splat[(row * splatSize + column) * 4]! > 11) this.occupied[Math.min(this.cells - 1, Math.floor((row / splatSize) * this.cells)) * this.cells + Math.min(this.cells - 1, Math.floor((column / splatSize) * this.cells))] = 1;
    LEVELS.forEach((level, index) => {
      const material = createMaterial({
        name: `grass${index}`, side: DoubleSide, vertexPars: 'in vec3 aPatch;', shared: TERRAIN_GLSL + TRAMPLE_GLSL + 'uniform vec3 uPlayerPosition;', deform: DEFORM, surface: SURFACE,
        uniforms: { ...terrainUniforms, uLevel: { value: [level.near, level.far, level.width, level.segments] } },
      });
      const mesh = new Mesh(bladeGeometry(level.blades, level.segments, 1200), material.color);
      mesh.frustumCulled = false; mesh.renderOrder = 2 + index; trackMotion(mesh);
      this.meshes.push(mesh); this.object.add(mesh);
    });
    const stalkMat = createMaterial({
      name: 'grass-stalks', side: DoubleSide, vertexPars: 'in vec3 aPatch;', shared: TERRAIN_GLSL + TRAMPLE_GLSL + 'uniform vec3 uPlayerPosition;', deform: STALK_DEFORM, surface: STALK_SURFACE,
      uniforms: terrainUniforms,
    });
    // 84 stalks per 4 m patch (~3 % of 2700 blades) across near and mid-near patches.
    this.stalkMesh = new Mesh(stalkGeometry(84, 320), stalkMat.color);
    this.stalkMesh.frustumCulled = false; this.stalkMesh.renderOrder = 3; trackMotion(this.stalkMesh);
    this.object.add(this.stalkMesh);
  }

  /** Plants 3-8 cm short turf and low clover cards onto the mossy patches of the spawn terrace (dead hand). */
  plantTerrace(geometry: BufferGeometry, matrix: Matrix4): void {
    const pos = geometry.attributes.position!, nor = geometry.attributes.normal!, surf = geometry.attributes.surface!, idx = geometry.index!;
    const a = new Vector3(), b = new Vector3(), c = new Vector3(), na = new Vector3(), nb = new Vector3(), nc = new Vector3(), n = new Vector3(), p = new Vector3();
    const normalMatrix = new Matrix4().extractRotation(matrix);
    // Collect upward-facing mossy triangles on the palm floor and low rim (y within 0.9 m of palm base).
    const candidates: { a: Vector3; b: Vector3; c: Vector3; n: Vector3; area: number }[] = [];
    let totalArea = 0;
    for (let i = 0; i < idx.count; i += 3) {
      const i0 = idx.getX(i), i1 = idx.getX(i + 1), i2 = idx.getX(i + 2);
      const moss = (surf.getZ(i0) + surf.getZ(i1) + surf.getZ(i2)) / 3;
      if (moss < 0.46) continue;
      a.fromBufferAttribute(pos, i0).applyMatrix4(matrix); b.fromBufferAttribute(pos, i1).applyMatrix4(matrix); c.fromBufferAttribute(pos, i2).applyMatrix4(matrix);
      if (a.y > 27.1 || a.y < 25.4 || Math.hypot(a.x - 18, a.z - 232) > 6.2) continue;
      na.fromBufferAttribute(nor, i0); nb.fromBufferAttribute(nor, i1); nc.fromBufferAttribute(nor, i2);
      n.copy(na).add(nb).add(nc).normalize().applyMatrix4(normalMatrix);
      if (n.y < 0.62) continue;
      const area = b.clone().sub(a).cross(c.clone().sub(a)).length() * 0.5;
      if (area < 1e-5) continue;
      totalArea += area;
      candidates.push({ a: a.clone(), b: b.clone(), c: c.clone(), n: n.clone(), area });
    }
    if (!candidates.length) return;
    // Deterministic PRNG for tufted short turf (3-8 cm) + clover on every fourth tuft.
    let state = 0x51a7f319;
    const rand = () => { state = (state + 0x6d2b79f5) | 0; let t = Math.imul(state ^ (state >>> 15), 1 | state); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const tufts = 1150;
    const positions: number[] = [], normals: number[] = [], uvs: number[] = [], blades: number[] = [], indices: number[] = [];
    let vertexCount = 0;
    for (let t = 0; t < tufts; t++) {
      let pick = rand() * totalArea, tri = candidates[0]!;
      for (const cand of candidates) { pick -= cand.area; if (pick <= 0) { tri = cand; break; } }
      let u = rand(), v = rand(); if (u + v > 1) { u = 1 - u; v = 1 - v; }
      p.copy(tri.a).multiplyScalar(1 - u - v).addScaledVector(tri.b, u).addScaledVector(tri.c, v);
      // Break into organic patches with bare mossy soil between them.
      const patch = Math.sin(p.x * 1.9 + 0.5) * Math.cos(p.z * 2.1 - 0.3) + 0.5 * Math.sin(p.x * 4.3 - p.z * 3.7);
      if (patch < -0.72) continue;
      const tuftSeed = rand(), count = 7;
      for (let k = 0; k < count; k++) {
        const ang = (k / count + rand() * 0.14) * Math.PI * 2, rad = Math.sqrt(rand()) * 0.035;
        const bx = p.x + Math.cos(ang) * rad, bz = p.z + Math.sin(ang) * rad, by = p.y - 0.004;
        const tall = 0.032 + 0.052 * rand() * (0.65 + 0.5 * tuftSeed);
        const lean = (0.35 + 0.55 * rand()) * tall, halfW = 0.0022 * (0.8 + 0.4 * rand());
        const dx = Math.cos(ang), dz = Math.sin(ang), sx = -dz * halfW, sz = dx * halfW;
        const seed = rand(), start = vertexCount;
        // 2-segment arched short turf blade (5 verts, 3 tris).
        const pts: [number, number, number, number, number][] = [
          [bx - sx, by, bz - sz, -1, 0], [bx + sx, by, bz + sz, 1, 0],
          [bx + dx * lean * 0.42 - sx * 0.72, by + tall * 0.62, bz + dz * lean * 0.42 - sz * 0.72, -1, 0.55],
          [bx + dx * lean * 0.42 + sx * 0.72, by + tall * 0.62, bz + dz * lean * 0.42 + sz * 0.72, 1, 0.55],
          [bx + dx * lean, by + tall * 0.92, bz + dz * lean, 0, 1],
        ];
        for (const [vx, vy, vz, uu, vv] of pts) {
          positions.push(vx, vy, vz); normals.push(tri.n.x * 0.5 + dx * 0.4, 0.85, tri.n.z * 0.5 + dz * 0.4);
          uvs.push(uu, vv); blades.push(seed, tall, 0, ang); vertexCount++;
        }
        indices.push(start, start + 1, start + 2, start + 1, start + 3, start + 2, start + 2, start + 3, start + 4);
      }
      // Every fourth tuft carries a tiny horizontal three-leaf clover card.
      if ((t & 3) === 0) {
        const ang = rand() * Math.PI * 2, r = 0.016 + 0.010 * rand(), cy = p.y + 0.022 + 0.018 * rand();
        const cx = p.x + Math.cos(ang) * 0.02, cz = p.z + Math.sin(ang) * 0.02;
        const ux = Math.cos(ang) * r, uz = Math.sin(ang) * r, vx = -uz, vz = ux, seed = rand(), start = vertexCount;
        const quad: [number, number, number, number, number][] = [
          [cx - ux - vx, cy, cz - uz - vz, -1, 0], [cx + ux - vx, cy, cz + uz - vz, 1, 0],
          [cx - ux + vx, cy + 0.004, cz - uz + vz, -1, 1], [cx + ux + vx, cy + 0.004, cz + uz + vz, 1, 1],
        ];
        for (const [qx, qy, qz, uu, vv] of quad) {
          positions.push(qx, qy, qz); normals.push(0, 1, 0); uvs.push(uu, vv); blades.push(seed, 0.03, 1, ang); vertexCount++;
        }
        indices.push(start, start + 1, start + 2, start + 1, start + 3, start + 2);
      }
    }
    const turfGeo = new InstancedBufferGeometry() as BufferGeometry;
    turfGeo.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
    turfGeo.setAttribute('normal', new BufferAttribute(new Float32Array(normals), 3));
    turfGeo.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
    turfGeo.setAttribute('aBlade', new BufferAttribute(new Float32Array(blades), 4));
    turfGeo.setIndex(indices);
    turfGeo.computeBoundingSphere();
    const turfMat = createMaterial({ name: 'spawn-turf', side: DoubleSide, hasUv: true, vertexPars: TURF_PARS, deform: TURF_DEFORM, surface: TURF_SURFACE });
    this.turfMesh = new Mesh(turfGeo, turfMat.color);
    this.turfMesh.renderOrder = 3; this.turfMesh.frustumCulled = false; trackMotion(this.turfMesh);
    this.object.add(this.turfMesh);
  }

  private hasGrass(x: number, z: number, size: number): boolean {
    const cell = 768 / this.cells;
    for (let i = Math.floor((x + 384) / cell); i <= Math.floor((x + size + 383.9) / cell); i++) for (let j = Math.floor((z + 384) / cell); j <= Math.floor((z + size + 383.9) / cell); j++)
      if (i >= 0 && j >= 0 && i < this.cells && j < this.cells && this.occupied[j * this.cells + i]) return true;
    return false;
  }

  update(camera: PerspectiveCamera): void {
    this.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projection);
    const cx = camera.matrixWorld.elements[12]!, cy = camera.matrixWorld.elements[13]!, cz = camera.matrixWorld.elements[14]!;
    if (this.turfMesh) this.turfMesh.visible = Math.hypot(cx - this.turfCentre.x, cy - this.turfCentre.y, cz - this.turfCentre.z) < 26;
    LEVELS.forEach((level, index) => {
      const mesh = this.meshes[index]!, attribute = mesh.geometry.attributes.aPatch as InstancedBufferAttribute, data = attribute.array as Float32Array;
      const reach = level.far, size = level.patch, x0 = Math.floor((cx - reach) / size), x1 = Math.ceil((cx + reach) / size), z0 = Math.floor((cz - reach) / size), z1 = Math.ceil((cz + reach) / size);
      let count = 0;
      for (let i = x0; i < x1 && count < 1200; i++) for (let j = z0; j < z1 && count < 1200; j++) {
        const x = i * size, z = j * size, dx = x + size / 2 - cx, dz = z + size / 2 - cz, distance = Math.hypot(dx, dz), half = size * 0.71;
        if (distance - half > reach || distance + half < level.near || !this.hasGrass(x, z, size)) continue;
        this.sphere.center.set(x + size / 2, this.height(x + size / 2, z + size / 2) + 0.4, z + size / 2); this.sphere.radius = half + 2.2;
        if (!this.frustum.intersectsSphere(this.sphere)) continue;
        data[count * 3] = x; data[count * 3 + 1] = z; data[count * 3 + 2] = size; count++;
      }
      mesh.geometry.instanceCount = count; mesh.visible = count > 0;
      attribute.clearUpdateRanges(); attribute.addUpdateRange(0, count * 3); attribute.needsUpdate = true;
    });
    // Seed stalks share the 4 m patch grid out to 38 m.
    const sAttr = this.stalkMesh.geometry.attributes.aPatch as InstancedBufferAttribute, sData = sAttr.array as Float32Array;
    const sReach = 38, sSize = 4, sx0 = Math.floor((cx - sReach) / sSize), sx1 = Math.ceil((cx + sReach) / sSize), sz0 = Math.floor((cz - sReach) / sSize), sz1 = Math.ceil((cz + sReach) / sSize);
    let sCount = 0;
    for (let i = sx0; i < sx1 && sCount < 320; i++) for (let j = sz0; j < sz1 && sCount < 320; j++) {
      const x = i * sSize, z = j * sSize, dx = x + sSize / 2 - cx, dz = z + sSize / 2 - cz, distance = Math.hypot(dx, dz), half = sSize * 0.71;
      if (distance - half > sReach || !this.hasGrass(x, z, sSize)) continue;
      this.sphere.center.set(x + sSize / 2, this.height(x + sSize / 2, z + sSize / 2) + 0.6, z + sSize / 2); this.sphere.radius = half + 2.2;
      if (!this.frustum.intersectsSphere(this.sphere)) continue;
      sData[sCount * 3] = x; sData[sCount * 3 + 1] = z; sData[sCount * 3 + 2] = sSize; sCount++;
    }
    this.stalkMesh.geometry.instanceCount = sCount; this.stalkMesh.visible = sCount > 0;
    sAttr.clearUpdateRanges(); sAttr.addUpdateRange(0, sCount * 3); sAttr.needsUpdate = true;
  }
}

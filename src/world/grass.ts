import {
  BufferAttribute, DoubleSide, DynamicDrawUsage, Frustum, InstancedBufferAttribute, InstancedBufferGeometry, Matrix4, Mesh, Object3D, Sphere, Vector3,
  type IUniform, type PerspectiveCamera,
} from 'three';
import { createMaterial, trackMotion } from '../render/materials';
import { TERRAIN_GLSL } from './terrain';
import { TRAMPLE_GLSL } from './disturbance';

interface Level { patch: number; blades: number; segments: number; near: number; far: number; width: number }
/** Blade density falls with distance while width grows, so the meadow keeps its mass. */
const LEVELS: Level[] = [
  { patch: 4, blades: 3200, segments: 5, near: 0, far: 16, width: 0.0033 },
  { patch: 8, blades: 2600, segments: 3, near: 12.5, far: 52, width: 0.0115 },
  { patch: 20, blades: 1900, segments: 1, near: 42, far: 215, width: 0.075 },
];

const DEFORM = /* glsl */ `
uniform vec4 uLevel; // near, far, width, blade segments
void deform(inout vec3 p, inout vec3 n, float windTime) {
  float id = p.x, t = p.y, side = p.z; vec2 seed = aPatch.xy * 0.731 + vec2(id * 0.6180339, id * 0.7548776); vec2 r = hash22(seed), q = hash22(seed + 19.19); float r2 = hash12(seed + 7.7);
  vec2 xz = aPatch.xy + r * aPatch.z; float away = distance(xz, uCameraPosition.xz); float cover = insideCore(xz) ? textureLod(uSplat, terrainUv(xz, uTerrainSize.x, uTerrainSize.y), 0.0).r : 0.0;
  // Where the meadow thins it breaks into tufts: islands of dry stalks with earth between them.
  float thin = smoothstep(0.012, 0.05, cover) * smoothstep(0.60, 0.16, cover), ragged = valueNoise(xz * 1.15 + 40.0) * 0.55 + valueNoise(xz * 3.1) * 0.45; cover = clamp(cover + thin * (ragged - 0.50) * 0.95, 0.0, 1.0);
  // Stochastic cross-fade between levels.
  float presence = smoothstep(uLevel.x, uLevel.x + 4.5 + uLevel.x * 0.12, away + (uLevel.x == 0.0 ? 100.0 : 0.0)) * (1.0 - smoothstep(uLevel.y * 0.80, uLevel.y, away));
  float clump = valueNoise(xz * 0.55), clump2 = valueNoise(xz * 0.13 + 9.0); float height = cover * 1.12 * (0.44 + 0.46 * r2 + 0.44 * clump * clump2 + 0.14 * clump2) + 0.05 * step(0.05, cover);
  if (r2 < 0.18) height *= 0.58; // shorter under-sward shoots break up the skyline
  if (q.x > presence || cover < 0.045 || (cover < 0.3 && r2 > cover * 2.6 + 0.12)) { p = vec3(0.0, -9999.0, 0.0); return; }
  bool seed_ = r2 > 0.87 && cover > 0.40; if (seed_) height *= 1.24;
  vec4 pressed = trampleAt(xz); float flat_ = pressed.b * (0.86 + 0.14 * q.y); height *= 1.0 - 0.40 * flat_;
  float angle = q.y * 6.2831; vec2 facing = vec2(cos(angle), sin(angle)); float g; { g = windAt(xz); } vec2 gust = gustAt(xz);
  float flutter = sin(windTime * (5.0 + 4.0 * r2) + r.x * 40.0 + dot(xz, vec2(0.9, 0.7))) * 0.11 * g;
  vec2 lean = facing * (0.16 + 0.40 * q.x * q.x) + WIND_DIR * (g * 0.62 + flutter) + gust * 0.82;
  lean *= 1.0 - flat_; lean += pressed.rg * (0.55 + 1.1 * flat_) + facing * 0.25 * flat_;
  vec2 fromPlayer = xz - uPlayerPosition.xz; float near = length(fromPlayer); float level = terrainHeight(xz); lean += fromPlayer / max(near, 0.05) * 1.25 * smoothstep(0.62, 0.12, near) * smoothstep(1.6, 0.4, abs(uPlayerPosition.y - level));
  // Blades never stand between the lens and the player: they are cropped to stay under the sightline.
  vec2 sight = uPlayerPosition.xz - uCameraPosition.xz; float sightLength = length(sight), along = clamp(dot(xz - uCameraPosition.xz, sight) / max(sightLength * sightLength, 0.01), 0.0, 1.0); if (sightLength > 14.0) along = 0.0;
  float line = mix(uCameraPosition.y - 0.12, uPlayerPosition.y + 0.55, along) - level; float beside = distance(xz, uCameraPosition.xz + sight * along); float allowed = mix(max(line * 0.8, 0.06), 3.0, max(smoothstep(0.7, 2.0, beside), smoothstep(0.75, 0.95, along))), cropped = clamp(allowed / height, 0.0, 1.0);
  height = min(height, allowed); seed_ = seed_ && cropped > 0.9;
  float bend = length(lean); vec2 dir = lean / max(bend, 1e-3); bend = min(bend, 2.6); float theta = atan(bend) * (1.06 + 0.22 * r2) * (seed_ ? 1.16 : 1.0); // arc of constant length
  float s = max(theta, 0.02) * t; float k = height / max(theta, 0.02); float rise = k * sin(s), run = k * (1.0 - cos(s)); float width = uLevel.z * (0.72 + 0.56 * r.y) * (0.78 + 0.32 * cover) * mix(0.45, 1.0, cropped);
  float head = smoothstep(0.58, 0.68, t) * smoothstep(1.02, 0.74, t);
  float profile = seed_ ? mix(0.32, 1.38, head) + 0.04 : (1.0 - t * t * 0.92); vec2 across = vec2(-facing.y, facing.x);
  vec3 base = vec3(xz.x, level - 0.03, xz.y); vec3 toEye = normalize(uCameraPosition - base); vec3 tangent = normalize(vec3(dir.x * sin(s), cos(s), dir.y * sin(s))); vec3 sideways = normalize(mix(vec3(across.x, 0.0, across.y), normalize(cross(tangent, toEye)), uLevel.x > 0.0 ? 0.85 : 0.40));
  p = base + vec3(dir.x * run, rise, dir.y * run) + sideways * side * width * profile; vec3 blade = normalize(cross(sideways, tangent)); if (dot(blade, toEye) < 0.0) blade = -blade; blade = normalize(blade + sideways * side * 0.62);
  n = normalize(mix(blade, vec3(0.0, 1.0, 0.0), uLevel.x > 40.0 ? 0.72 : 0.36));
  vec3 c = meadowColor(xz, cover);
  float toneMix = fract(r2 * 13.7 + q.y * 3.1);
  vec3 young = c * vec3(0.74, 0.96, 0.58), golden = c * vec3(1.12, 1.02, 0.84), weathered = vec3(0.285, 0.242, 0.148);
  vec3 bladeHue = toneMix < 0.32 ? mix(young, c, toneMix / 0.32) : (toneMix < 0.78 ? mix(c, golden, (toneMix - 0.32) / 0.46) : mix(golden, weathered, (toneMix - 0.78) / 0.22));
  vec3 root = bladeHue * vec3(0.30, 0.42, 0.24), tip = bladeHue * mix(vec3(0.92, 0.94, 0.88), vec3(1.15, 1.08, 0.96), q.x);
  vec3 dead = vec3(0.315, 0.258, 0.158) * (0.72 + 0.45 * q.x); float dry = saturate(thin * smoothstep(0.25, 0.75, r2 * 0.5 + clump * 0.6) + step(0.84, toneMix) * 0.45);
  tip = mix(tip, dead, dry); root = mix(root, dead * 0.48, dry);
  vColor = mix(root, tip, smoothstep(0.0, 0.78, t)) * (0.78 + 0.42 * r2);
  if (seed_) vColor = mix(vColor, vec3(0.405, 0.340, 0.205) * (0.86 + 0.28 * q.x), smoothstep(0.56, 0.74, t));
  vColor *= 1.0 - 0.28 * pressed.a; vUv = vec2(side, t);
  vSurface = vec4(mix(0.14 + 0.22 * (1.0 - cover), 1.0, pow(t, 1.05)), seed_ ? 1.0 : 0.0, g, toneMix);
}
`;

const SURFACE = /* glsl */ `
void surface(inout Surface s, vec3 world, vec3 view) {
  float away = distance(world, uCameraPosition), close = 1.0 - smoothstep(3.5, 13.5, away);
  float across = vUv.x, t = vUv.y, bladeSeed = vSurface.a;
  // Longitudinal midrib ridge, flanked by fine parallel blade fibres that fade smoothly with distance.
  float midrib = exp(-abs(across) * 9.0), groove = exp(-pow((abs(across) - 0.26) * 9.0, 2.0));
  float fibre = sin(across * 22.0 + bladeSeed * 19.0) * 0.5 + 0.5;
  float grain = sin(t * 64.0 + bladeSeed * 31.0) * 0.5 + 0.5;
  float shadeVar = mix(1.0, 0.86 + 0.20 * fibre + 0.14 * midrib - 0.12 * groove + 0.04 * grain, close);
  s.albedo = vColor * shadeVar * (0.96 + 0.08 * abs(across));
  s.roughness = mix(0.74, 0.62, midrib * close) + 0.08 * (1.0 - fibre) * close;
  s.matte = 0.78;
  s.ao = vSurface.r * mix(1.0, 0.86 + 0.14 * fibre, close);
  s.translucency = 0.92; s.transmission = s.albedo * vec3(0.98, 0.95, 0.60);
  s.sheen = 0.28 + 0.34 * vSurface.b; s.wrap = 0.36;
  // Seed heads: sculpted overlapping chaff spikelets along the upper ear.
  float headMask = step(0.5, vSurface.g) * smoothstep(0.56, 0.66, t);
  if (headMask > 0.01) {
    float spike = sin(t * 110.0 - abs(across) * 4.5 + bladeSeed * 20.0);
    float husk = smoothstep(-0.2, 0.7, spike), rim = smoothstep(0.55, 0.95, abs(across));
    s.albedo *= mix(1.0, 0.68 + 0.44 * husk + 0.14 * rim, headMask * close);
    s.roughness = mix(s.roughness, 0.86, headMask);
    s.matte = mix(s.matte, 0.94, headMask);
    s.sheen += 0.28 * headMask;
    s.ao *= mix(1.0, 0.76 + 0.24 * husk, headMask * close);
  }
}
`;

function bladeGeometry(level: Level, capacity: number): InstancedBufferGeometry {
  const { blades, segments } = level, perBlade = segments * 2 + 1;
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

export class Grass {
  readonly object = new Object3D();
  readonly meshes: Mesh<InstancedBufferGeometry>[] = [];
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
      const mesh = new Mesh(bladeGeometry(level, 1200), material.color);
      mesh.frustumCulled = false; mesh.renderOrder = 2 + index; trackMotion(mesh);
      this.meshes.push(mesh); this.object.add(mesh);
    });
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
    const cx = camera.matrixWorld.elements[12]!, cz = camera.matrixWorld.elements[14]!;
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
  }
}

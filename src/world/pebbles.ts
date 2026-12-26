/** Loose limestone chips on bare earth and scree near the camera. The painted pebbles in the ground take over where these fade out. */
import {
  BufferAttribute, DynamicDrawUsage, Frustum, IcosahedronGeometry, InstancedBufferAttribute, InstancedBufferGeometry, Matrix4, Mesh, Sphere, Vector3, type IUniform, type PerspectiveCamera,
} from 'three';
import { createMaterial, trackMotion } from '../render/materials';
import { TERRAIN_GLSL } from './terrain';

const PATCH = 4, REACH = 20, STONES = 90, CAPACITY = 160;

const DEFORM = /* glsl */ `
void deform(inout vec3 p, inout vec3 n, float windTime) {
  float id = n.x; vec2 seed = aPatch.xy * 0.731 + vec2(id * 0.6180339, id * 0.7548776); vec2 r = hash22(seed), q = hash22(seed + 19.19); float r2 = hash12(seed + 7.7);
  vec2 xz = aPatch.xy + r * aPatch.z; float away = distance(xz, uCameraPosition.xz); vec4 splat = insideCore(xz) ? textureLod(uSplat, terrainUv(xz, uTerrainSize.x, uTerrainSize.y), 0.0) : vec4(1.0, 0.0, 0.0, 0.0);
  // Chips gather under broken rock and along the road, and lie in drifts elsewhere.
  float drift = smoothstep(0.42, 0.75, valueNoise(xz * 0.21 + 5.0) * 0.6 + valueNoise(xz * 0.9) * 0.4), scree = smoothstep(0.03, 0.30, splat.g) * smoothstep(0.75, 0.45, splat.g);
  float room = (1.0 - smoothstep(0.02, 0.30, splat.r)) * (1.0 - smoothstep(0.3, 0.6, splat.g)) * (1.0 - 0.75 * smoothstep(0.2, 0.7, splat.a)) * (0.10 + 0.75 * drift + 0.6 * scree);
  float size = mix(0.012, 0.055, pow(r2, 5.0)) * (1.0 + 1.3 * scree * q.y); size *= 1.0 - smoothstep(float(${REACH}) * 0.55, float(${REACH}), away + 6.0 * q.x); if (q.x > room || size < 0.003) { p = vec3(0.0, -9999.0, 0.0); return; }
  // A lump of rock with five faces struck off it.
  vec3 d = normalize(p), face = d; float reach = 1.0; for (int i = 0; i < 5; i++) { vec2 h = hash22(seed + float(i) * 3.7); float a = h.x * 6.2831, z = h.y * 2.0 - 0.7; z = clamp(z, -0.7, 1.0); vec3 k = vec3(cos(a) * sqrt(max(0.0, 1.0 - z * z)), z, sin(a) * sqrt(max(0.0, 1.0 - z * z))); float cut = (0.46 + 0.28 * fract(h.x * 13.7)) / max(dot(d, k), 1e-3); if (cut < reach) { reach = cut; face = k; } }
  vec3 stretch = vec3(1.0 + 0.6 * q.y, 0.62 + 0.25 * r.x, 1.0); vec3 local = d * reach * stretch; vec3 shade_ = normalize(mix(d, face, 0.92) / stretch); float turn = q.x * 61.0; mat2 spin = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)); local.xz = spin * local.xz; shade_.xz = spin * shade_.xz;
  p = vec3(xz.x, terrainHeight(xz), xz.y) + (local + vec3(0.0, 0.12, 0.0)) * size; n = shade_;
  vColor = mix(vec3(0.270, 0.250, 0.215), vec3(0.480, 0.432, 0.350), fract(r2 * 57.0 + q.y)); vSurface = vec4(mix(0.30, 1.0, smoothstep(-0.35, 0.45, local.y)), 0.5, size, 0.0);
}
`;
const SURFACE = /* glsl */ `
void surface(inout Surface s, vec3 world, vec3 view) {
  vec4 skin = texture(uDetail, world.xz * 2.3 + world.y * 1.7); s.albedo = vColor * (0.70 + 0.55 * skin.b) * mix(0.62, 1.0, vSurface.r); s.normal = normalize(s.normal + vec3(skin.r - 0.5, 0.0, skin.g - 0.5) * 0.7); s.roughness = 0.93; s.ao = vSurface.r;
}
`;

export class Pebbles {
  readonly mesh: Mesh<InstancedBufferGeometry>;
  private readonly frustum = new Frustum();
  private readonly projection = new Matrix4();
  private readonly sphere = new Sphere();

  constructor(private readonly height: (x: number, z: number) => number, terrainUniforms: Record<string, IUniform>) {
    // Three builds its icosahedron without shared corners; sharing them saves most of the vertex work.
    const faces = new IcosahedronGeometry(1, 1).attributes.position!, shared = new Map<string, number>(), corners: number[] = [], lump: number[] = [];
    for (let i = 0; i < faces.count; i++) {
      const corner = [faces.getX(i), faces.getY(i), faces.getZ(i)], key = corner.map((value) => value.toFixed(4)).join();
      if (!shared.has(key)) { shared.set(key, corners.length / 3); corners.push(...corner); }
      lump.push(shared.get(key)!);
    }
    const count = corners.length / 3, positions = new Float32Array(STONES * corners.length), stones = new Float32Array(STONES * corners.length), indices: number[] = [];
    for (let stone = 0; stone < STONES; stone++) {
      positions.set(corners, stone * corners.length); for (const corner of lump) indices.push(stone * count + corner);
      for (let i = 0; i < count; i++) stones[(stone * count + i) * 3] = stone;
    }
    const geometry = new InstancedBufferGeometry();
    geometry.setIndex(indices);
    geometry.setAttribute('position', new BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new BufferAttribute(stones, 3)); // x = which stone this corner belongs to
    geometry.setAttribute('aPatch', new InstancedBufferAttribute(new Float32Array(CAPACITY * 3), 3).setUsage(DynamicDrawUsage));
    geometry.boundingSphere = new Sphere(new Vector3(), 1e6);
    const material = createMaterial({ name: 'pebbles', vertexPars: 'in vec3 aPatch;', shared: TERRAIN_GLSL, deform: DEFORM, surface: SURFACE, uniforms: terrainUniforms });
    this.mesh = new Mesh(geometry, material.color);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 4; trackMotion(this.mesh);
  }

  update(camera: PerspectiveCamera): void {
    this.frustum.setFromProjectionMatrix(this.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const eyeX = camera.matrixWorld.elements[12]!, eyeY = camera.matrixWorld.elements[13]!, eyeZ = camera.matrixWorld.elements[14]!, attribute = this.mesh.geometry.attributes.aPatch as InstancedBufferAttribute, data = attribute.array as Float32Array;
    let count = 0;
    for (let i = Math.floor((eyeX - REACH) / PATCH); i * PATCH < eyeX + REACH; i++) for (let j = Math.floor((eyeZ - REACH) / PATCH); j * PATCH < eyeZ + REACH && count < CAPACITY; j++) {
      const x = i * PATCH, z = j * PATCH, middleX = x + PATCH / 2, middleZ = z + PATCH / 2;
      if (Math.max(Math.abs(middleX), Math.abs(middleZ)) > 380 || Math.hypot(middleX - eyeX, middleZ - eyeZ) > REACH + PATCH * 0.71) continue;
      this.sphere.center.set(middleX, this.height(middleX, middleZ), middleZ); this.sphere.radius = PATCH;
      if (eyeY - this.sphere.center.y > REACH || !this.frustum.intersectsSphere(this.sphere)) continue;
      data[count * 3] = x; data[count * 3 + 1] = z; data[count * 3 + 2] = PATCH; count++;
    }
    this.mesh.geometry.instanceCount = count; this.mesh.visible = count > 0;
    attribute.clearUpdateRanges(); attribute.addUpdateRange(0, count * 3); attribute.needsUpdate = true;
  }
}

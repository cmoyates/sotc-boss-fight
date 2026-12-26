/** Leaves for the wind-bent trees: crossed alpha-tested cards that sway with the same wind as the grass. */
import { BufferAttribute, DoubleSide, InstancedBufferAttribute, InstancedBufferGeometry, LinearMipmapLinearFilter, Matrix4, Mesh, Object3D, Quaternion, Sphere, SRGBColorSpace, TextureLoader, Vector3 } from 'three';
import { createMaterial, trackMotion } from '../render/materials';
import type { Shadows } from '../render/shadows';
import type { PropPlacement } from './props';

const VERTEX = /* glsl */ `in vec4 aCard; in vec4 aStem; in vec4 aCrown;`;
const DEFORM = /* glsl */ `
void deform(inout vec3 p, inout vec3 n, float windTime) {
  vec3 centre = aCard.xyz; float size = aCard.w, phase = aStem.w; vec2 corner = position.xy; // x -1..1, y 0..1 from the stem
  float g = windAt(centre.xz); vec2 gust = gustAt(centre.xz);
  vec3 stem = normalize(aStem.xyz); vec3 side = normalize(cross(stem, aCrown.xyz + vec3(0.013, 0.021, 0.017))); if (position.z > 0.5) side = normalize(cross(stem, side));
  // The bough moves as one; each shoot shivers on its own.
  vec2 bough = WIND_DIR * g * (0.16 + 0.05 * sin(windTime * 1.7 + phase)) + gust * 0.22;
  float shiver = sin(windTime * (7.0 + 3.0 * fract(phase * 7.1)) + phase * 9.0 + corner.x * 1.3) * 0.13 * g; stem = normalize(stem + vec3(WIND_DIR.x, -0.12, WIND_DIR.y) * g * 0.38 + side * shiver + vec3(gust.x, 0.0, gust.y) * 0.4);
  p = centre + vec3(bough.x, -0.12 * dot(bough, bough), bough.y) + (stem * (corner.y - 0.42) + side * corner.x * 0.5) * size;
  n = normalize(aCrown.xyz * 0.75 + cross(side, stem) * sign(dot(cross(side, stem), aCrown.xyz)) * 0.45 + vec3(0.0, 0.2, 0.0));
  float quadrant = aCrown.w >= 0.0 ? floor(fract(phase * 3.7) * 2.99) : 3.0; vec2 cell = vec2(mod(quadrant, 2.0), 1.0 - floor(quadrant * 0.5));
  vUv = (cell + clamp(vec2(corner.x * 0.5 + 0.5, corner.y), 0.008, 0.992)) * 0.5; vSurface = vec4(clamp(abs(aCrown.w) * 0.75 + 0.22, 0.0, 1.0), 0.5, g, fract(phase));
}`;
const CUTOUT = /* glsl */ `
uniform sampler2D uLeaves;
float leafAlpha(vec2 uv) { vec2 texels = fwidth(uv) * 1024.0; float level = max(0.0, log2(max(texels.x, texels.y))); return texture(uLeaves, uv).a * (1.0 + level * 0.22); }
`;
const SURFACE = /* glsl */ `${CUTOUT}
void surface(inout Surface s, vec3 world, vec3 view) {
  if (leafAlpha(vUv) < 0.42) discard;
  vec3 leaf = texture(uLeaves, vUv).rgb; float grey = dot(leaf, vec3(0.3, 0.6, 0.1));
  leaf = mix(vec3(grey), leaf, 0.85) * vec3(0.55, 0.60, 0.52); leaf = mix(leaf, vec3(0.17, 0.18, 0.145), 0.3 * vSurface.b); // leaves turned by the wind show pale undersides
  s.albedo = leaf * (0.72 + 0.5 * vSurface.a) * 0.82; s.ao = vSurface.r; s.roughness = 0.62; s.translucency = 0.75; s.transmission = leaf * vec3(1.15, 1.2, 0.5); s.wrap = 0.35; s.sheen = 0.2;
}`;

type FoliageData = Record<string, number[][]>;

export class Foliage {
  readonly object = new Object3D();
  readonly count: number;

  static async load(placements: PropPlacement[], shadows: Shadows): Promise<Foliage> {
    const [data, leaves] = await Promise.all([fetch('/assets/nature/foliage.json').then((response) => response.json() as Promise<FoliageData>), new TextureLoader().loadAsync('/assets/nature/leafcluster.png')]);
    leaves.colorSpace = SRGBColorSpace; leaves.minFilter = LinearMipmapLinearFilter; leaves.anisotropy = 4; leaves.premultiplyAlpha = false;
    return new Foliage(placements, data, leaves, shadows);
  }

  private constructor(placements: PropPlacement[], data: FoliageData, leaves: unknown, shadows: Shadows) {
    const cards: number[] = [], stems: number[] = [], crowns: number[] = [];
    const matrix = new Matrix4(), rotation = new Quaternion(), position = new Vector3(), scale = new Vector3(), centre = new Vector3(), point = new Vector3(), outward = new Vector3(), stem = new Vector3();
    placements.forEach((placement, tree) => {
      const rows = data[placement.part]; if (!rows?.length) return;
      const size = Array.isArray(placement.scale) ? placement.scale[1] : placement.scale ?? 1;
      matrix.compose(position.fromArray(placement.position), rotation.fromArray(placement.quaternion), scale.setScalar(size));
      centre.set(0, 0, 0); let reach = 0;
      for (const row of rows) centre.add(point.set(row[0]!, row[1]!, row[2]!)); centre.multiplyScalar(1 / rows.length);
      for (const row of rows) reach = Math.max(reach, point.set(row[0]!, row[1]!, row[2]!).distanceTo(centre));
      const autumn = (tree * 7919) % 11 === 0;
      for (const row of rows) {
        point.set(row[0]!, row[1]!, row[2]!); outward.copy(point).sub(centre); const depth = Math.min(1, outward.length() / reach); outward.normalize();
        stem.copy(outward).multiplyScalar(0.8).add(stem.clone().set(row[3]!, row[4]!, row[5]!).multiplyScalar(0.25)); stem.y += 0.45; stem.normalize().applyQuaternion(rotation); outward.applyQuaternion(rotation);
        point.applyMatrix4(matrix); const phase = row[7]! + tree * 1.37;
        cards.push(point.x, point.y, point.z, row[6]! * size * 1.12); stems.push(stem.x, stem.y, stem.z, phase); crowns.push(outward.x, outward.y, outward.z, autumn ? -Math.max(0.01, depth) : depth);
      }
    });
    this.count = cards.length / 4;
    const geometry = new InstancedBufferGeometry();
    const corners: number[] = [], index: number[] = [];
    for (let quad = 0; quad < 2; quad++) { const base = quad * 4; corners.push(-1, 0, quad, 1, 0, quad, 1, 1, quad, -1, 1, quad); index.push(base, base + 1, base + 2, base, base + 2, base + 3); }
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(corners), 3)); geometry.setAttribute('normal', new BufferAttribute(new Float32Array(corners.length), 3)); geometry.setIndex(index);
    geometry.setAttribute('aCard', new InstancedBufferAttribute(new Float32Array(cards), 4)); geometry.setAttribute('aStem', new InstancedBufferAttribute(new Float32Array(stems), 4)); geometry.setAttribute('aCrown', new InstancedBufferAttribute(new Float32Array(crowns), 4));
    geometry.instanceCount = this.count; geometry.boundingSphere = new Sphere(new Vector3(), 1e6);
    const material = createMaterial({ name: 'leaves', vertexPars: VERTEX, deform: DEFORM, surface: SURFACE, cutout: `${CUTOUT}\nvoid cutout() { if (leafAlpha(vUv) < 0.42) discard; }`, side: DoubleSide, uniforms: { uLeaves: { value: leaves } } });
    const mesh = new Mesh(geometry, material.color); mesh.frustumCulled = false; mesh.renderOrder = 3; trackMotion(mesh); this.object.add(mesh);
    const caster = shadows.addCaster(mesh, geometry, material.shadow); caster.frustumCulled = false;
  }
}

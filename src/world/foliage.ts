/**
 * Trees and bushes grown from scans (tools/plants/trees.py): bark as a mesh, every leaf as a folded card of its own.
 *
 * Leaves are stored in random order, so any first part of the list is a fair sample of the crown. With distance fewer are
 * drawn and each grows to cover for the missing ones; every leaf shrinks away before it is dropped, so nothing pops.
 */
import { BufferAttribute, DoubleSide, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, Object3D, Quaternion, Sphere, Vector3, type BufferGeometry, type IUniform, type PerspectiveCamera } from 'three';
import { loadSculpt } from '../core/tmsh';
import { createMaterial, trackMotion } from '../render/materials';
import { FAR_LAYER, NEAR_LAYER, type Shadows } from '../render/shadows';
import { ATLAS_GLSL, atlasUniforms, loadBlocks, SPRITES_GLSL, TURN_GLSL } from './plantAssets';

export interface PlantPlacement { part: string; position: number[]; quaternion: number[]; scale: number | number[] }

/** Distance at which a crown starts to thin, how fast, and the share of its leaves that is always left. */
interface Kind { thinFrom: number; least: number; reach: number }
const TREE: Kind = { thinFrom: 14, least: 0.05, reach: 2000 }, BUSH: Kind = { thinFrom: 8, least: 0.04, reach: 260 };
const KINDS: Record<string, Kind> = { tree_a: TREE, tree_b: TREE, tree_c: TREE, dead_tree: TREE, bush_a: BUSH, bush_b: BUSH, bush_c: BUSH };
const THINNING = 1.35, SHADOW_NEAR = 60;
const shareAt = (distance: number, { thinFrom, least }: Kind) => Math.max(least, Math.min(1, Math.pow(thinFrom / Math.max(distance, 0.1), THINNING)));
/** The leaf buffers are drawn up to one of these distances, in multiples of `thinFrom`. */
const LEVELS = [0, 1.4, 2.2, 3.6, 6.5];
/** Where bark changes from the fine mesh to the coarse one, in multiples of `thinFrom`. */
const WOOD_CHANGE = 2.6;

const INSTANCE = /* glsl */ `in vec4 aPlace; in vec4 aTurn; uniform float uTall;`;

/** Moves a point of a plant with the wind. `rel` is measured from its foot in world directions. */
const SWAY = /* glsl */ `
vec3 sway(vec3 rel, vec3 root, float tall, float windTime) {
  float h = clamp(rel.y / tall, 0.0, 1.3), reach = length(rel.xz) / tall, limb = smoothstep(0.12, 0.75, reach + h * 0.35), place = dot(rel, vec3(0.83, 1.21, 0.67)) * 5.0 / tall + root.x;
  float all_ = windAt(root.xz), here = windAt(root.xz + rel.xz); vec2 gust = gustAt(root.xz);
  // The whole plant leans and recovers slowly; limbs follow the gust that reaches them, each with its own swing.
  vec2 lean = WIND_DIR * ((all_ - 0.25 * uWindStrength) * 0.055 + all_ * 0.012 * sin(windTime * 1.25 + root.z)) * tall * h * h + gust * 0.045 * tall * h * h;
  vec2 swing = (WIND_DIR * (here * 0.030 + here * 0.020 * sin(windTime * 2.3 + place)) + vec2(-WIND_DIR.y, WIND_DIR.x) * here * 0.012 * sin(windTime * 1.7 + place * 1.6) + gust * 0.03) * tall * limb;
  vec2 moved = lean + swing; float dip = here * 0.013 * sin(windTime * 2.0 + place * 1.3) * tall * limb;
  return vec3(moved.x, dip - 0.5 * dot(moved, moved) / max(rel.y, 0.4), moved.y);
}
`;

const LEAF_PARS = /* glsl */ `${INSTANCE}${SPRITES_GLSL}${TURN_GLSL}
in vec3 aAlong; in vec3 aAcross; in vec3 aOutward; in vec4 aLeaf; // aLeaf: length, width, picture, openness
uniform vec3 uLow; uniform vec3 uSpan; uniform float uLongest; uniform float uCount; uniform vec4 uThin; // from, power, least, share of the leaves drawn here
out vec2 vCorner;
${SWAY}`;
const LEAF_DEFORM = /* glsl */ `
void deform(inout vec3 p, inout vec3 n, float windTime) {
  int corner = gl_VertexID % 6; float order = float(gl_VertexID / 6) / uCount, phase = fract(order * 977.13 + aPlace.x * 0.37) * 6.2831;
  float away = distance(aPlace.xyz, uCameraPosition), share = clamp(pow(uThin.x / max(away, 0.1), uThin.y), uThin.z, 1.0) * uThin.w, size = aPlace.w * smoothstep(share, share * 0.82, order) / sqrt(share) * mix(0.92, 1.0, share);
  if (size <= 0.0) { p = vec3(0.0, -9999.0, 0.0); n = vec3(0.0, 1.0, 0.0); return; }
  vec2 at = vec2(float(corner % 3) * 0.5, float(corner / 3)); // across 0, 1/2, 1; along 0 = foot, 1 = tip
  vec3 rel = turned(aTurn, uLow + position * uSpan) * aPlace.w, along = turned(aTurn, normalize(aAlong)), across = turned(aTurn, normalize(aAcross)), face = normalize(cross(across, along));
  float wind = windAt(aPlace.xz + rel.xz); vec2 gust = gustAt(aPlace.xz);
  // Leaves stream downwind and shiver about their stalks, twisting and nodding at different speeds.
  float speed = 5.0 + 5.0 * fract(phase * 1.7), nod = sin(windTime * speed + phase) * wind * 0.30, twist = sin(windTime * speed * 1.31 + phase * 2.3) * wind * 0.55;
  along = normalize(along + vec3(WIND_DIR.x, -0.10, WIND_DIR.y) * wind * 0.42 + vec3(gust.x, 0.1, gust.y) * 0.5 + face * nod); across = normalize(across - along * dot(along, across) + face * twist); face = cross(across, along);
  float width = at.x - 0.5, fold = abs(width) * 0.55; vec3 leaf = along * aLeaf.x * (at.y - 0.02) + (across * width + face * fold) * aLeaf.y - face * at.y * at.y * aLeaf.x * 0.16;
  p = aPlace.xyz + rel + sway(rel, aPlace.xyz, uTall * aPlace.w, windTime) + leaf * uLongest * size;
  n = normalize(turned(aTurn, aOutward) + vec3(0.0, 0.25, 0.0));
  vec4 picture = uSprites[int(aLeaf.z * 255.0 + 0.5)]; vCorner = at; vUv = mix(picture.xw, picture.zy, at); vSurface = vec4(aLeaf.w, wind, fract(phase * 3.1), fract(aPlace.x * 0.317 + aPlace.z * 0.171));
}`;
const LEAF_CUTOUT = /* glsl */ `${ATLAS_GLSL}
in vec2 vCorner;
vec4 leafPicture() {
  if (uAtlasReady > 0.5) return readAtlas(vUv);
  vec2 q = vec2((vCorner.x - 0.5) / max(0.02, sin(3.1416 * pow(clamp(vCorner.y, 0.0, 1.0), 0.8)) * 0.5), 0.0); return vec4(1.0, 1.0, 1.0, 1.0 - 0.5 * abs(q.x));
}`;
const LEAF_SURFACE = /* glsl */ `${LEAF_CUTOUT}
uniform vec3 uLeafYoung; uniform vec3 uLeafOld; uniform vec3 uLeafDry;
void surface(inout Surface s, vec3 world, vec3 view) {
  vec4 picture = leafPicture(); if (picture.a < 0.5) discard;
  vec3 outward = normalize(vNormal), face = normalize(cross(dFdx(world), dFdy(world))); if (dot(face, view) < 0.0) face = -face;
  float leaf = vSurface.b, plant = vSurface.a; vec3 tone = mix(uLeafOld, uLeafYoung, smoothstep(0.15, 0.95, leaf * 0.6 + vSurface.r * 0.5)); tone = mix(tone, uLeafDry, step(0.90 - 0.10 * plant, leaf) * 0.8); tone *= 0.82 + 0.36 * fract(leaf * 7.3);
  tone = mix(tone, vec3(luminance(tone)) * vec3(1.06, 1.02, 0.84), 0.30 * plant); // no two plants are quite the same green
  float under = step(dot(cross(dFdx(world), dFdy(world)), view) * (gl_FrontFacing ? 1.0 : -1.0), 0.0); tone = mix(tone, vec3(luminance(tone)) * vec3(1.35, 1.38, 1.18), 0.35 * under); // undersides are pale and grey
  s.albedo = tone * mix(vec3(1.0), picture.rgb, 0.85); s.normal = normalize(face * 0.55 + outward); s.roughness = 0.60; s.matte = 0.92;
  s.ao = mix(0.22, 1.0, vSurface.r); s.translucency = 0.85 * smoothstep(0.05, 0.6, vSurface.r); s.transmission = tone * vec3(0.92, 0.90, 0.42) * mix(vec3(1.0), picture.rgb, 0.6); s.wrap = 0.30; s.sheen = 0.06;
}`;

const WOOD_PARS = /* glsl */ `${INSTANCE}${TURN_GLSL} flat out vec4 vTurn; flat out float vAway; uniform vec4 uShow; // appears from..to, leaves from..to, in metres
${SWAY}`;
const WOOD_DEFORM = /* glsl */ `
void deform(inout vec3 p, inout vec3 n, float windTime) {
  vec3 rel = turned(aTurn, p) * aPlace.w; p = aPlace.xyz + rel + sway(rel, aPlace.xyz, uTall * aPlace.w, windTime); n = turned(aTurn, n); vTurn = aTurn; vAway = distance(aPlace.xyz, uCameraPosition);
}`;
const WOOD_SURFACE = /* glsl */ `
flat in vec4 vTurn; flat in float vAway; uniform vec4 uShow; uniform vec3 uBark;
${TURN_GLSL}
void surface(inout Surface s, vec3 world, vec3 view) {
  float dither = ditherNoise(gl_FragCoord.xy); if (dither > (vAway - uShow.x) / (uShow.y - uShow.x) || dither <= (vAway - uShow.z) / (uShow.w - uShow.z)) discard;
  vec3 p = vLocal, ln = normalize(vLocalNormal), w = triplanarWeights(ln); float open = vSurface.r, edge = saturate((vSurface.g - 0.54) * 3.0), crevice = saturate((0.47 - vSurface.g) * 3.5);
  Scan bark = scanAround(SCAN_BARK_WILLOW, 1.0, p, dFdx(p), dFdy(p), w, 1.1); vec4 broad = triplanar(p * 0.31, w);
  // Old wood bleaches to silver on the ridges and stays brown in the furrows.
  float silver = saturate(vSurface.a * 1.1 + (bark.height - 0.5) * 0.9 + (broad.b - 0.5) * 0.8 + edge * 0.3 - crevice * 0.5); vec3 c = mix(uBark, vec3(0.300, 0.278, 0.240), silver * 0.85) * mix(vec3(1.0), bark.tint, 0.8);
  float lichen = smoothstep(0.52, 0.70, broad.a + 0.35 * vSurface.b + 0.10 * ln.y); c = mix(c, vec3(0.225, 0.240, 0.165) * (0.6 + 0.8 * bark.height), lichen * 0.55);
  c *= 1.0 - 0.55 * crevice; s.albedo = c; s.normal = normalize(turned(vTurn, normalize(ln + bark.tilt * 1.3 + (broad.rgr - 0.5) * vec3(0.35, 0.0, 0.35)))); s.roughness = 0.90; s.ao = open * mix(1.0, bark.open, 0.8) * (1.0 - 0.4 * crevice);
}`;
const PALETTES = {
  tree: { uLeafYoung: [0.158, 0.168, 0.068], uLeafOld: [0.070, 0.086, 0.040], uLeafDry: [0.235, 0.185, 0.080] },
  bush: { uLeafYoung: [0.182, 0.182, 0.098], uLeafOld: [0.088, 0.096, 0.052], uLeafDry: [0.255, 0.205, 0.110] },
};

interface LeafHeader { count: number; min: number[]; max: number[]; longest: number }

/** Instances of one plant at one level of detail. */
class Level {
  readonly geometry: InstancedBufferGeometry;
  readonly place: InstancedBufferAttribute; readonly turn: InstancedBufferAttribute;
  count = 0;
  constructor(source: BufferGeometry, readonly mesh: (geometry: InstancedBufferGeometry) => Mesh, capacity: number, indices?: number) {
    const geometry = (this.geometry = new InstancedBufferGeometry());
    for (const name of Object.keys(source.attributes)) geometry.setAttribute(name, source.attributes[name]!);
    geometry.setIndex(source.index); if (indices !== undefined) geometry.setDrawRange(0, indices);
    this.place = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(DynamicDrawUsage); this.turn = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(DynamicDrawUsage);
    geometry.setAttribute('aPlace', this.place); geometry.setAttribute('aTurn', this.turn); geometry.boundingSphere = new Sphere(new Vector3(), 1e6);
    this.drawn = mesh(geometry); this.drawn.frustumCulled = false; this.finish();
  }
  readonly drawn: Mesh;
  begin(): void { this.count = 0; }
  add(plant: Standing): void { this.place.array.set(plant.place, this.count * 4); this.turn.array.set(plant.turn, this.count++ * 4); }
  finish(): void {
    this.geometry.instanceCount = this.count; this.drawn.visible = this.count > 0; if (!this.count) return;
    for (const attribute of [this.place, this.turn]) { attribute.clearUpdateRanges(); attribute.addUpdateRange(0, this.count * 4); attribute.needsUpdate = true; }
  }
}
interface Standing { place: number[]; turn: number[]; middle: Vector3; radius: number }
interface Species { kind: Kind; standing: Standing[]; leaves: Level[]; wood: Level[]; shadowNear: Level[]; shadowFar: Level[] }

function leafGeometry({ count }: LeafHeader, blocks: Awaited<ReturnType<typeof loadBlocks>>['blocks']): BufferGeometry {
  const repeat = <T extends Uint16Array | Int8Array | Uint8Array>(source: T, width: number, made: T): T => {
    for (let leaf = 0; leaf < count; leaf++) for (let corner = 0; corner < 6; corner++) for (let k = 0; k < width; k++) (made as Uint8Array)[(leaf * 6 + corner) * (width === 3 ? 4 : width) + k] = source[leaf * width + k]!;
    return made;
  };
  const directions = (name: string) => new BufferAttribute(repeat(blocks[name] as Int8Array, 3, new Int8Array(count * 24)), 4, true);
  const index = new Uint32Array(count * 12);
  for (let leaf = 0; leaf < count; leaf++) { const a = leaf * 6; index.set([a, a + 1, a + 4, a, a + 4, a + 3, a + 1, a + 2, a + 5, a + 1, a + 5, a + 4], leaf * 12); }
  const geometry = new InstancedBufferGeometry() as BufferGeometry;
  geometry.setAttribute('position', new BufferAttribute(repeat(blocks.foot as Uint16Array, 3, new Uint16Array(count * 24)), 4, true));
  geometry.setAttribute('aAlong', directions('along')); geometry.setAttribute('aAcross', directions('across')); geometry.setAttribute('aOutward', directions('outward'));
  geometry.setAttribute('aLeaf', new BufferAttribute(repeat(blocks.size as Uint8Array, 4, new Uint8Array(count * 24)), 4, true)); geometry.setIndex(new BufferAttribute(index, 1));
  return geometry;
}

export class Foliage {
  readonly object = new Object3D();
  private readonly species: Species[] = [];
  private readonly sphere = new Sphere();

  constructor(private readonly shadows: Shadows) {}

  async load(placements: PlantPlacement[]): Promise<void> {
    const parts = [...new Set(placements.map((placement) => placement.part))].filter((part) => KINDS[part]);
    await Promise.all(parts.map(async (part) => {
      const [wood, leaves] = await Promise.all([loadSculpt(`/assets/plants/${part}.wood.gz`), part.startsWith('dead') ? null : loadBlocks<LeafHeader>(`${part}.leaves.gz`)]);
      this.plant(part, wood, leaves, placements.filter((placement) => placement.part === part));
    }));
  }

  private plant(part: string, wood: Map<string, BufferGeometry>, leaves: Awaited<ReturnType<typeof loadBlocks<LeafHeader>>> | null, placements: PlantPlacement[]): void {
    const kind = KINDS[part]!, fine = wood.get(part)!, coarse = wood.get(`${part}#f`)!, bounds = fine.boundingBox!, tall = bounds.max.y, capacity = placements.length, bush = part.startsWith('bush'), order = bush ? 4 : 1;
    const middle = fine.boundingSphere!.center, radius = fine.boundingSphere!.radius * 1.15, turn = new Quaternion();
    const standing = placements.map(({ position, quaternion, scale: size }): Standing => { const scale = Array.isArray(size) ? size[1]! : size; return { place: [...position, scale] as number[], turn: quaternion, middle: middle.clone().applyQuaternion(turn.fromArray(quaternion)).multiplyScalar(scale).add(new Vector3().fromArray(position)), radius: radius * scale }; });
    const species: Species = { kind, standing, leaves: [], wood: [], shadowNear: [], shadowFar: [] };
    const visible = (material: ReturnType<typeof createMaterial>, renderOrder: number) => (geometry: InstancedBufferGeometry) => { const mesh = new Mesh(geometry, material.color); mesh.renderOrder = renderOrder; trackMotion(mesh); this.object.add(mesh); return mesh; };
    const casting = (material: ReturnType<typeof createMaterial>, layer: number) => (geometry: InstancedBufferGeometry) => { const mesh = new Mesh(geometry, material.shadow); mesh.layers.set(layer); this.shadows.scene.add(mesh); return mesh; };
    const change = WOOD_CHANGE * kind.thinFrom, bark = (show: number[]) => createMaterial({
      name: `${part}-bark`, sculpted: true, vertexPars: WOOD_PARS, deform: WOOD_DEFORM, surface: WOOD_SURFACE, uniforms: { uTall: { value: tall }, uShow: { value: show }, uBark: { value: bush ? [0.150, 0.122, 0.096] : [0.165, 0.130, 0.098] } },
    });
    const near = bark([-2, -1, change, change * 1.2]), far = bark([change, change * 1.2, 1e6, 1e6 + 1]);
    species.wood.push(new Level(fine, visible(near, order), capacity), new Level(coarse, visible(far, order), capacity));
    species.shadowNear.push(new Level(coarse, casting(near, NEAR_LAYER), capacity)); species.shadowFar.push(new Level(coarse, casting(near, FAR_LAYER), capacity));
    if (leaves) {
      const { header } = leaves, source = leafGeometry(header, leaves.blocks), palette = bush ? PALETTES.bush : PALETTES.tree;
      const material = (share: number, least = kind.least) => createMaterial({
        name: `${part}-leaves`, vertexPars: LEAF_PARS, deform: LEAF_DEFORM, surface: LEAF_SURFACE, cutout: `${LEAF_CUTOUT}\nvoid cutout() { if (leafPicture().a < 0.5) discard; }`, side: DoubleSide,
        uniforms: {
          ...atlasUniforms, uTall: { value: tall }, uLow: { value: header.min }, uSpan: { value: header.max.map((high, axis) => high - header.min[axis]!) }, uLongest: { value: header.longest }, uCount: { value: header.count },
          uThin: { value: [kind.thinFrom, THINNING, least, share] }, ...Object.fromEntries(Object.entries(palette).map(([name, value]) => [name, { value } as IUniform])),
        },
      });
      const shown = material(1), dappled = material(0.2), massed = material(1, 0.03), upTo = (share: number) => Math.min(header.count, Math.ceil(header.count * share)) * 12;
      for (const level of LEVELS) species.leaves.push(new Level(source, visible(shown, order + 1), capacity, upTo(shareAt(level * kind.thinFrom, kind))));
      species.shadowNear.push(new Level(source, casting(dappled, NEAR_LAYER), capacity, upTo(0.2)));
      // The far cascades are redrawn every few frames over the whole valley: a few large leaves are enough.
      species.shadowFar.push(new Level(source, casting(massed, FAR_LAYER), capacity, upTo(shareAt(40, kind))));
    }
    this.species.push(species);
  }

  /** Sorts every plant into the level of detail for its distance and leaves out what is not in view. */
  update(camera: PerspectiveCamera, frustum: { intersectsSphere(sphere: Sphere): boolean }): void {
    const { elements } = camera.matrixWorld, x = elements[12]!, y = elements[13]!, z = elements[14]!;
    for (const { kind, standing, leaves, wood, shadowNear, shadowFar } of this.species) {
      const all = [...leaves, ...wood, ...shadowNear, ...shadowFar]; for (const level of all) level.begin();
      for (const plant of standing) {
        const distance = Math.hypot(plant.place[0]! - x, plant.place[1]! - y, plant.place[2]! - z); if (distance > kind.reach) continue;
        if (distance < SHADOW_NEAR) for (const level of shadowNear) level.add(plant);
        if (distance > 25) for (const level of shadowFar) level.add(plant);
        this.sphere.center.copy(plant.middle); this.sphere.radius = plant.radius; if (!frustum.intersectsSphere(this.sphere)) continue;
        if (leaves.length) { let level = leaves.length - 1; while (level > 0 && distance < LEVELS[level]! * kind.thinFrom) level--; leaves[level]!.add(plant); }
        const change = WOOD_CHANGE * kind.thinFrom; if (distance < change * 1.2) wood[0]!.add(plant); if (distance > change) wood[1]!.add(plant);
      }
      for (const level of all) level.finish();
    }
  }
}

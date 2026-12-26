/** Turns the baked sculpture into one skinned mesh: region-aware smooth weights and vertex colours, computed once at load. */
import { BufferAttribute, BufferGeometry, Color, Mesh, SkinnedMesh, Vector3, type Skeleton } from 'three';
import { loadSculpt } from '../core/tmsh';
import { PALETTE, type PlayerMaterials } from './materials';
import { lerp, saturate, smoothstep } from './math';
import { BIND_RIG, BONE_COUNT, BONE_INDEX, type BoneName } from './skeleton';

/** Baked apart for a finer grain where it matters; skinned as one mesh. */
const BODY_PARTS = ['body', 'forearms', 'bandages', 'hands', 'boots', 'head', 'trim'];
export const RINGER_URL = 'assets/player/ringer.tmsh.gz';

/** Bone segments in the bind pose. `soft` is how gradually the bone hands over to its neighbours, metres. */
type Segment = { bone: number; a: Vector3; b: Vector3; soft: number };
const joint = (name: BoneName) => BIND_RIG.position[BONE_INDEX[name]]!;
const segment = (bone: BoneName, from: Vector3, to: Vector3, soft: number): Segment => ({ bone: BONE_INDEX[bone], a: from, b: to, soft });
const offset = (v: Vector3, x: number, y: number, z: number) => new Vector3(v.x + x, v.y + y, v.z + z);
const extend = (from: Vector3, to: Vector3, amount: number) => to.clone().addScaledVector(to.clone().sub(from), amount);

function segmentsFor(): Segment[][] {
  const hips = segment('hips', offset(joint('hips'), -0.05, 0.02, 0), offset(joint('hips'), 0.05, 0.02, 0), 0.026);
  const spine1 = segment('spine1', joint('spine1'), joint('spine2'), 0.03), spine2 = segment('spine2', joint('spine2'), joint('spine3'), 0.03);
  const spine3 = segment('spine3', joint('spine3'), offset(joint('neck'), 0, -0.02, 0), 0.035);
  const neck = segment('neck', joint('neck'), joint('head'), 0.02), head = segment('head', joint('head'), offset(joint('head'), 0, 0.2, 0), 0.03);
  const side = (s: 'L' | 'R') => ({
    clavicle: segment(`clavicle${s}`, joint(`clavicle${s}`), joint(`upperArm${s}`), 0.035),
    upperArm: segment(`upperArm${s}`, joint(`upperArm${s}`), joint(`forearm${s}`), 0.026),
    forearm: segment(`forearm${s}`, joint(`forearm${s}`), joint(`hand${s}`), 0.017),
    hand: segment(`hand${s}`, joint(`hand${s}`), joint(`fingers${s}`), 0.012),
    fingers: segment(`fingers${s}`, joint(`fingers${s}`), joint(`fingerTips${s}`), 0.007),
    tips: segment(`fingerTips${s}`, joint(`fingerTips${s}`), extend(joint(`fingers${s}`), joint(`fingerTips${s}`), 0.9), 0.007),
    thumb: segment(`thumb${s}`, offset(joint(`thumb${s}`), 0, 0, 0.012), offset(joint(`thumb${s}`), s === 'L' ? 0.03 : -0.03, -0.035, 0.026), 0.007),
    thigh: segment(`thigh${s}`, joint(`thigh${s}`), joint(`shin${s}`), 0.028),
    shin: segment(`shin${s}`, joint(`shin${s}`), joint(`foot${s}`), 0.022),
    foot: segment(`foot${s}`, joint(`foot${s}`), joint(`toe${s}`), 0.014),
    toe: segment(`toe${s}`, joint(`toe${s}`), offset(joint(`toe${s}`), 0, 0, 0.07), 0.012),
  });
  const L = side('L'), R = side('R');
  const leg = (l: typeof L) => [hips, spine1, l.thigh, l.shin, l.foot, l.toe];
  const arm = (l: typeof L) => [spine3, l.clavicle, l.upperArm, l.forearm, l.hand, l.fingers, l.tips, l.thumb];
  return [
    [hips, spine1, spine2, spine3, neck, L.clavicle, R.clavicle, L.upperArm, R.upperArm, L.thigh, R.thigh],
    leg(L), leg(R), arm(L), arm(R), [head, neck], [spine3, neck, head, L.clavicle, R.clavicle],
  ];
}

const MATERIAL_COLOURS: [Color, Color][] = [
  [PALETTE.tunic, PALETTE.tunicGroove], [PALETTE.wrap, PALETTE.wrapGroove], [PALETTE.tunic, PALETTE.tunicGroove], [PALETTE.sash, PALETTE.sashGroove],
  [PALETTE.vermilion, PALETTE.vermilionGroove], [PALETTE.bone, PALETTE.bone], [PALETTE.slit, PALETTE.slit], [PALETTE.boot, PALETTE.bootGroove],
  [PALETTE.bronze, PALETTE.bronzeGroove], [PALETTE.trouser, PALETTE.trouserGroove], [PALETTE.skin, PALETTE.skinGroove], [PALETTE.sole, PALETTE.soleGroove],
];

function segmentDistance(x: number, y: number, z: number, { a, b }: Segment): number {
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
  const t = saturate(((x - a.x) * dx + (y - a.y) * dy + (z - a.z) * dz) / (dx * dx + dy * dy + dz * dz));
  return Math.hypot(x - a.x - dx * t, y - a.y - dy * t, z - a.z - dz * t);
}

const [TUNIC, BOOT, TROUSER, SOLE] = [2, 7, 9, 11];
/** How dusty a surface is, from the ground up and along the hem of the tunic. `y` is the height in the bind pose. */
function dustiness(material: number, y: number): number {
  if (material === BOOT || material === SOLE) return 0.3 * (1 - smoothstep(0.0, 0.13, y));
  if (material === TROUSER) return 0.22 * (1 - smoothstep(0.4, 0.62, y));
  return material === TUNIC ? 0.3 * (1 - smoothstep(0.81, 0.93, y)) : 0;
}
function colourise(surface: ArrayLike<number>, count: number, colours: Float32Array, at: number, height?: ArrayLike<number>): void {
  const colour = new Color();
  for (let i = 0; i < count; i++) {
    const occlusion = surface[i * 4]! / 255, packed = surface[i * 4 + 3]!, shade = (packed & 15) / 15;
    const [bright, dark] = MATERIAL_COLOURS[packed >> 4] ?? MATERIAL_COLOURS[0]!;
    colour.copy(dark).lerp(bright, shade).lerp(PALETTE.dust, height ? dustiness(packed >> 4, height[i * 3 + 1]!) : 0).multiplyScalar(lerp(0.42, 1, occlusion));
    colours[(at + i) * 3] = colour.r; colours[(at + i) * 3 + 1] = colour.g; colours[(at + i) * 3 + 2] = colour.b;
  }
}
function floatNormals(geometry: BufferGeometry, out: Float32Array, at: number): void {
  const normal = geometry.attributes.normal!;
  for (let i = 0; i < normal.count; i++) {
    const x = normal.getX(i), y = normal.getY(i), z = normal.getZ(i), scale = 1 / Math.max(1e-6, Math.hypot(x, y, z));
    out[(at + i) * 3] = x * scale; out[(at + i) * 3 + 1] = y * scale; out[(at + i) * 3 + 2] = z * scale;
  }
}

export function buildBodyGeometry(parts: BufferGeometry[]): BufferGeometry {
  const vertices = parts.reduce((sum, part) => sum + part.attributes.position!.count, 0);
  const position = new Float32Array(vertices * 3), normal = new Float32Array(vertices * 3), colour = new Float32Array(vertices * 3);
  const dense = new Float32Array(vertices * BONE_COUNT), indices: number[] = [], regions = segmentsFor();
  let base = 0;
  for (const part of parts) {
    const count = part.attributes.position!.count, surface = part.attributes.surface!.array;
    position.set(part.attributes.position!.array as Float32Array, base * 3);
    floatNormals(part, normal, base); colourise(surface, count, colour, base, part.attributes.position!.array);
    for (let i = 0; i < count; i++) {
      const segments = regions[Math.round(surface[i * 4 + 2]!)] ?? regions[0]!;
      const x = position[(base + i) * 3]!, y = position[(base + i) * 3 + 1]!, z = position[(base + i) * 3 + 2]!;
      let nearest = Infinity;
      const distances = segments.map((s) => { const d = segmentDistance(x, y, z, s); nearest = Math.min(nearest, d); return d; });
      segments.forEach((s, k) => { dense[(base + i) * BONE_COUNT + s.bone] = Math.exp(-(distances[k]! - nearest) / s.soft); });
    }
    const index = part.index!;
    for (let i = 0; i < index.count; i++) indices.push(index.getX(i) + base);
    base += count;
  }
  const normalise = (weights: Float32Array) => {
    for (let v = 0; v < vertices; v++) {
      let sum = 0; for (let b = 0; b < BONE_COUNT; b++) sum += weights[v * BONE_COUNT + b]!;
      for (let b = 0; b < BONE_COUNT; b++) weights[v * BONE_COUNT + b]! /= sum;
    }
  };
  normalise(dense);
  // Diffuse over the surface so region borders (hip creases, armpits) blend instead of tearing.
  let weights = dense, next = new Float32Array(dense.length);
  for (let pass = 0; pass < 4; pass++) {
    next.set(weights);
    for (let t = 0; t < indices.length; t += 3) {
      for (let e = 0; e < 3; e++) {
        const from = indices[t + e]! * BONE_COUNT, to = indices[t + ((e + 1) % 3)]! * BONE_COUNT;
        for (let b = 0; b < BONE_COUNT; b++) next[to + b]! += weights[from + b]! * 0.3;
      }
    }
    normalise(next);
    [weights, next] = [next, weights];
  }
  const skinIndex = new Uint16Array(vertices * 4), skinWeight = new Float32Array(vertices * 4);
  const order = Array.from({ length: BONE_COUNT }, (_, b) => b);
  for (let v = 0; v < vertices; v++) {
    const row = v * BONE_COUNT;
    order.sort((p, q) => weights[row + q]! - weights[row + p]!);
    let sum = 0; for (let k = 0; k < 4; k++) sum += weights[row + order[k]!]!;
    for (let k = 0; k < 4; k++) { skinIndex[v * 4 + k] = order[k]!; skinWeight[v * 4 + k] = weights[row + order[k]!]! / sum; }
  }
  const geometry = new BufferGeometry();
  geometry.name = 'ringer';
  geometry.setAttribute('position', new BufferAttribute(position, 3));
  geometry.setAttribute('normal', new BufferAttribute(normal, 3));
  geometry.setAttribute('color', new BufferAttribute(colour, 3));
  geometry.setAttribute('skinIndex', new BufferAttribute(skinIndex, 4));
  geometry.setAttribute('skinWeight', new BufferAttribute(skinWeight, 4));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

function buildKeyGeometry(part: BufferGeometry): BufferGeometry {
  const count = part.attributes.position!.count, normal = new Float32Array(count * 3), colour = new Float32Array(count * 3);
  floatNormals(part, normal, 0); colourise(part.attributes.surface!.array, count, colour, 0);
  const geometry = new BufferGeometry();
  geometry.name = 'hook-key';
  geometry.setAttribute('position', part.attributes.position!);
  geometry.setAttribute('normal', new BufferAttribute(normal, 3)); geometry.setAttribute('color', new BufferAttribute(colour, 3));
  geometry.setIndex(part.index);
  return geometry;
}

export interface RingerModel { body: SkinnedMesh; key: Mesh }
export async function loadRinger(skeleton: Skeleton, materials: PlayerMaterials, url = RINGER_URL): Promise<RingerModel> {
  const parts = await loadSculpt(url);
  const body = new SkinnedMesh(buildBodyGeometry(BODY_PARTS.map((name) => parts.get(name)!)), materials.body);
  body.name = 'ringer'; body.bindMode = 'detached';
  body.bind(skeleton, body.matrixWorld);
  body.frustumCulled = false; body.castShadow = body.receiveShadow = true;
  const key = new Mesh(buildKeyGeometry(parts.get('key')!), materials.metal);
  key.name = 'hook-key'; key.matrixAutoUpdate = false; key.frustumCulled = false; key.castShadow = key.receiveShadow = true;
  return { body, key };
}

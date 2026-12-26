/**
 * A hare modelled as blended volumes and meshed once at start-up, with skin weights for its skeleton.
 * Standing on all fours at the origin, +Z forward, metres.
 */
import { BufferAttribute, BufferGeometry, InstancedBufferGeometry, Matrix4, Sphere, Vector3 } from 'three';

type Triple = [number, number, number];
export interface HareBone { name: string; parent: number; head: Triple; tail: Triple }
interface NamedBone { name: string; parent: string; head: Triple; tail: Triple }

const pair = (name: string, parent: string, head: Triple, tail: Triple): NamedBone[] => (['L', 'R'] as const).map((side) => {
  const x = side === 'L' ? 1 : -1;
  return { name: name + side, parent: /^(foreUpper|thigh|shank)$/.test(parent) ? parent + side : parent, head: [head[0] * x, head[1], head[2]], tail: [tail[0] * x, tail[1], tail[2]] };
});
const SKELETON: NamedBone[] = [
  { name: 'pelvis', parent: '', head: [0, 0.285, -0.17], tail: [0, 0.3, -0.05] },
  { name: 'spine', parent: 'pelvis', head: [0, 0.3, -0.05], tail: [0, 0.285, 0.09] },
  { name: 'chest', parent: 'spine', head: [0, 0.285, 0.09], tail: [0, 0.285, 0.175] },
  { name: 'neck', parent: 'chest', head: [0, 0.3, 0.165], tail: [0, 0.375, 0.235] },
  { name: 'head', parent: 'neck', head: [0, 0.385, 0.24], tail: [0, 0.365, 0.345] },
  ...pair('ear', 'head', [0.018, 0.418, 0.232], [0.04, 0.548, 0.205]),
  ...pair('foreUpper', 'chest', [0.046, 0.25, 0.15], [0.046, 0.155, 0.118]),
  ...pair('foreLower', 'foreUpper', [0.046, 0.155, 0.118], [0.042, 0.012, 0.15]),
  ...pair('thigh', 'pelvis', [0.058, 0.265, -0.14], [0.08, 0.165, -0.05]),
  ...pair('shank', 'thigh', [0.08, 0.165, -0.05], [0.066, 0.072, -0.195]),
  ...pair('hindFoot', 'shank', [0.066, 0.072, -0.195], [0.06, 0.012, -0.06]),
  { name: 'tail', parent: 'pelvis', head: [0, 0.3, -0.215], tail: [0, 0.345, -0.255] },
];
export const HARE_BONES: HareBone[] = SKELETON.map((bone) => ({ ...bone, parent: SKELETON.findIndex((other) => other.name === bone.parent) }));
const boneIndex = (name: string) => HARE_BONES.findIndex((bone) => bone.name === name);

/** An ellipsoid; `inverse` takes a point into its own axes. */
interface Lump { bone: number; centre: Vector3; radii: Vector3; inverse: Matrix4; blend: number }
/** A round, tapered bone. */
interface Limb { bone: number; a: Vector3; b: Vector3; radiusA: number; radiusB: number; blend: number }

/** Muscle and skull: bone, centre, radii, pitch, blend width. */
const LUMPS: [bone: string, centre: Triple, radii: Triple, pitch: number, blend: number][] = [
  ['chest', [0, 0.268, 0.115], [0.066, 0.08, 0.1], 0.1, 0.03], ['spine', [0, 0.268, 0.01], [0.071, 0.078, 0.13], 0, 0.03], ['pelvis', [0, 0.268, -0.13], [0.078, 0.084, 0.11], -0.12, 0.03],
  ['neck', [0, 0.335, 0.195], [0.036, 0.046, 0.068], -0.9, 0.03],
  ['head', [0, 0.388, 0.258], [0.0345, 0.042, 0.052], 0.1, 0.02], ['head', [0.013, 0.368, 0.296], [0.0185, 0.026, 0.036], 0.25, 0.016], ['head', [-0.013, 0.368, 0.296], [0.0185, 0.026, 0.036], 0.25, 0.016], ['head', [0, 0.369, 0.322], [0.0165, 0.0195, 0.022], 0.2, 0.014],
  ['thighL', [0.062, 0.232, -0.108], [0.036, 0.074, 0.07], 0.5, 0.02], ['thighR', [-0.062, 0.232, -0.108], [0.036, 0.074, 0.07], 0.5, 0.02],
  ['foreUpperL', [0.048, 0.238, 0.142], [0.026, 0.056, 0.04], 0.2, 0.02], ['foreUpperR', [-0.048, 0.238, 0.142], [0.026, 0.056, 0.04], 0.2, 0.02],
  ['tail', [0, 0.325, -0.24], [0.021, 0.03, 0.027], 0.5, 0.012],
];
const LIMBS: [bone: string, radiusA: number, radiusB: number, blend: number][] = [
  ['foreUpper', 0.026, 0.017, 0.02], ['foreLower', 0.0155, 0.0105, 0.012], ['thigh', 0.045, 0.027, 0.02], ['shank', 0.023, 0.0115, 0.01], ['hindFoot', 0.0125, 0.0135, 0.01],
];

function volumes(): { lumps: Lump[]; limbs: Limb[] } {
  const lumps = LUMPS.map(([bone, centre, radii, pitch, blend]): Lump => ({ bone: boneIndex(bone), centre: new Vector3(...centre), radii: new Vector3(...radii), inverse: new Matrix4().makeRotationX(pitch).setPosition(...centre).invert(), blend }));
  const limbs: Limb[] = [];
  for (const side of ['L', 'R']) {
    // Ears are long leaves, thin from front to back.
    const ear = HARE_BONES[boneIndex(`ear${side}`)]!, root = new Vector3(...ear.head), up = new Vector3(...ear.tail).sub(root).normalize(), across = new Vector3(1, 0, 0).addScaledVector(up, -up.x).normalize(), centre = new Vector3(...ear.tail).lerp(root, 0.5);
    lumps.push({ bone: boneIndex(ear.name), centre, radii: new Vector3(0.0175, 0.072, 0.0085), inverse: new Matrix4().makeBasis(across, up, across.clone().cross(up)).setPosition(centre).invert(), blend: 0.01 });
    for (const [name, radiusA, radiusB, blend] of LIMBS) { const bone = HARE_BONES[boneIndex(name + side)]!; limbs.push({ bone: boneIndex(bone.name), a: new Vector3(...bone.head), b: new Vector3(...bone.tail), radiusA, radiusB, blend }); }
    const paw = 0.042 * (side === 'L' ? 1 : -1);
    limbs.push({ bone: boneIndex(`foreLower${side}`), a: new Vector3(paw, 0.013, 0.148), b: new Vector3(paw, 0.01, 0.178), radiusA: 0.0125, radiusB: 0.0105, blend: 0.008 });
  }
  return { lumps, limbs };
}

const point = new Vector3(), offset = new Vector3(), axis = new Vector3();
function lumpDistance({ inverse, radii }: Lump, x: number, y: number, z: number): number {
  point.set(x, y, z).applyMatrix4(inverse).divide(radii);
  const near = point.length(), steep = point.divide(radii).length();
  return steep < 1e-9 ? -Math.min(radii.x, radii.y, radii.z) : (near * (near - 1)) / steep;
}
function limbDistance({ a, b, radiusA, radiusB }: Limb, x: number, y: number, z: number): number {
  axis.subVectors(b, a); offset.set(x, y, z).sub(a);
  const t = Math.min(1, Math.max(0, offset.dot(axis) / axis.lengthSq()));
  return offset.addScaledVector(axis, -t).length() - radiusA - (radiusB - radiusA) * t;
}

const CELL = 0.0085, LOW = new Vector3(-0.13, -0.02, -0.3), NX = 32, NY = 72, NZ = 80;
const cellAt = (i: number, j: number, k: number) => (k * NY + j) * NX + i;

function sampleField({ lumps, limbs }: { lumps: Lump[]; limbs: Limb[] }): Float32Array {
  const field = new Float32Array(NX * NY * NZ).fill(1);
  const blendIn = (low: Vector3, high: Vector3, blend: number, distance: (x: number, y: number, z: number) => number) => {
    const from = low.sub(LOW).divideScalar(CELL).floor().max(point.set(0, 0, 0)), to = high.sub(LOW).divideScalar(CELL).ceil().min(point.set(NX - 1, NY - 1, NZ - 1));
    for (let k = from.z; k <= to.z; k++) for (let j = from.y; j <= to.y; j++) for (let i = from.x; i <= to.x; i++) {
      const index = cellAt(i, j, k), a = field[index]!, b = distance(LOW.x + i * CELL, LOW.y + j * CELL, LOW.z + k * CELL), h = Math.max(blend - Math.abs(a - b), 0) / blend;
      field[index] = Math.min(a, b) - h * h * blend * 0.25;
    }
  };
  for (const lump of lumps) { const reach = Math.max(lump.radii.x, lump.radii.y, lump.radii.z) + lump.blend * 2; blendIn(lump.centre.clone().subScalar(reach), lump.centre.clone().addScalar(reach), lump.blend, (x, y, z) => lumpDistance(lump, x, y, z)); }
  for (const limb of limbs) { const reach = Math.max(limb.radiusA, limb.radiusB) + limb.blend * 2; blendIn(limb.a.clone().min(limb.b).subScalar(reach), limb.a.clone().max(limb.b).addScalar(reach), limb.blend, (x, y, z) => limbDistance(limb, x, y, z)); }
  return field;
}

/** Surface nets: one vertex in every cell the surface passes through, one quad for every grid edge it crosses. */
function extractSurface(field: Float32Array): { positions: Float32Array; indices: number[] } {
  const vertexOf = new Int32Array(field.length).fill(-1), positions: number[] = [], indices: number[] = [], values = new Float32Array(8);
  for (let k = 0; k < NZ - 1; k++) for (let j = 0; j < NY - 1; j++) for (let i = 0; i < NX - 1; i++) {
    let inside = 0;
    for (let c = 0; c < 8; c++) { values[c] = field[cellAt(i + (c & 1), j + ((c >> 1) & 1), k + (c >> 2))]!; if (values[c]! < 0) inside++; }
    if (inside === 0 || inside === 8) continue;
    let x = 0, y = 0, z = 0, crossings = 0;
    for (let a = 0; a < 8; a++) for (let bit = 1; bit < 8; bit <<= 1) {
      if (a & bit || values[a]! < 0 === values[a | bit]! < 0) continue;
      const t = values[a]! / (values[a]! - values[a | bit]!);
      x += (a & 1) + (bit === 1 ? t : 0); y += ((a >> 1) & 1) + (bit === 2 ? t : 0); z += (a >> 2) + (bit === 4 ? t : 0); crossings++;
    }
    vertexOf[cellAt(i, j, k)] = positions.length / 3;
    positions.push(LOW.x + (i + x / crossings) * CELL, LOW.y + (j + y / crossings) * CELL, LOW.z + (k + z / crossings) * CELL);
  }
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => { if (flip) indices.push(a, c, b, a, d, c); else indices.push(a, b, c, a, c, d); };
  for (let k = 1; k < NZ - 1; k++) for (let j = 1; j < NY - 1; j++) for (let i = 1; i < NX - 1; i++) {
    const inside = field[cellAt(i, j, k)]! < 0, v = (x: number, y: number, z: number) => vertexOf[cellAt(i - x, j - y, k - z)]!;
    if (inside !== field[cellAt(i + 1, j, k)]! < 0) quad(v(0, 1, 1), v(0, 0, 1), v(0, 0, 0), v(0, 1, 0), !inside);
    if (inside !== field[cellAt(i, j + 1, k)]! < 0) quad(v(1, 0, 1), v(1, 0, 0), v(0, 0, 0), v(0, 0, 1), !inside);
    if (inside !== field[cellAt(i, j, k + 1)]! < 0) quad(v(1, 1, 0), v(0, 1, 0), v(0, 0, 0), v(1, 0, 0), !inside);
  }
  return { positions: new Float32Array(positions), indices };
}

/** Four strongest bones per vertex, by distance to the volume each bone carries. */
function bindSkin(positions: Float32Array, { lumps, limbs }: { lumps: Lump[]; limbs: Limb[] }): { joints: Float32Array; weights: Float32Array } {
  const count = positions.length / 3, joints = new Float32Array(count * 4), weights = new Float32Array(count * 4), influence = new Float32Array(HARE_BONES.length);
  const raise = (bone: number, distance: number) => { influence[bone] = Math.max(influence[bone]!, Math.exp(-Math.max(-0.02, distance) / 0.011)); };
  for (let i = 0; i < count; i++) {
    const x = positions[i * 3]!, y = positions[i * 3 + 1]!, z = positions[i * 3 + 2]!; let total = 0;
    influence.fill(0); for (const lump of lumps) raise(lump.bone, lumpDistance(lump, x, y, z)); for (const limb of limbs) raise(limb.bone, limbDistance(limb, x, y, z));
    for (let slot = i * 4; slot < i * 4 + 4; slot++) {
      let best = 0; for (let bone = 1; bone < influence.length; bone++) if (influence[bone]! > influence[best]!) best = bone;
      joints[slot] = best; weights[slot] = influence[best]!; total += influence[best]!; influence[best] = 0;
    }
    for (let slot = i * 4; slot < i * 4 + 4; slot++) weights[slot]! /= total;
  }
  return { joints, weights };
}

export function hareGeometry(): InstancedBufferGeometry {
  const body = volumes(), { positions, indices } = extractSurface(sampleField(body)), { joints, weights } = bindSkin(positions, body);
  const plain = new BufferGeometry(); plain.setAttribute('position', new BufferAttribute(positions, 3)); plain.setIndex(indices); plain.computeVertexNormals();
  const geometry = new InstancedBufferGeometry(); geometry.setAttribute('position', plain.attributes.position!); geometry.setAttribute('normal', plain.attributes.normal!); geometry.setIndex(plain.index!);
  geometry.setAttribute('aJoints', new BufferAttribute(joints, 4)); geometry.setAttribute('aWeights', new BufferAttribute(weights, 4)); geometry.boundingSphere = new Sphere(new Vector3(), 1e6);
  return geometry;
}

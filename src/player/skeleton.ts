/**
 * The Ringer's skeleton. Body space: +Y up, +Z forward, +X the character's LEFT.
 *
 * In the zero pose every bone has identity rotation, legs and arms hang straight down (-Y) and palms face the thighs. Joint
 * angles are Euler angles applied as flex(X) * side(Z) * twist(Y), which keeps "swing the limb forward" a single number and
 * lets poses be blended as plain arrays. The mesh is bound in an A-pose (see BIND_POSE), which is just another pose.
 */
import { Bone, Euler, Matrix4, Quaternion, Skeleton, Vector3 } from 'three';
import { DEGREES, clamp } from './math';

export const BONE_NAMES = [
  'hips', 'spine1', 'spine2', 'spine3', 'neck', 'head',
  'clavicleL', 'upperArmL', 'forearmL', 'handL', 'fingersL', 'fingerTipsL', 'thumbL',
  'clavicleR', 'upperArmR', 'forearmR', 'handR', 'fingersR', 'fingerTipsR', 'thumbR',
  'thighL', 'shinL', 'footL', 'toeL',
  'thighR', 'shinR', 'footR', 'toeR',
] as const;
export type BoneName = (typeof BONE_NAMES)[number];
export const BONE_COUNT = BONE_NAMES.length;
export const BONE_INDEX = Object.fromEntries(BONE_NAMES.map((name, index) => [name, index])) as Record<BoneName, number>;

/** Pelvis height when standing straight; the body pivots about this point. */
export const PELVIS_HEIGHT = 0.97;
export const THIGH = 0.445, SHIN = 0.425, UPPER_ARM = 0.285, FOREARM = 0.265, HAND = 0.17;
/** Ankle to ball of the foot, and to the heel's ground point, in foot space. */
export const BALL_OFFSET = new Vector3(0, -0.058, 0.125);
export const HEEL_OFFSET = new Vector3(0, -0.075, -0.052);
export const ANKLE_HEIGHT = 0.075;
export const TOE_LENGTH = 0.075;

type Definition = [name: BoneName, parent: BoneName | null, x: number, y: number, z: number];
const SIDED = (side: 'L' | 'R', s: number): Definition[] => [
  [`clavicle${side}`, 'spine3', 0.025 * s, 0.105, 0.012],
  [`upperArm${side}`, `clavicle${side}`, 0.135 * s, -0.008, -0.014],
  [`forearm${side}`, `upperArm${side}`, 0, -UPPER_ARM, 0],
  [`hand${side}`, `forearm${side}`, 0, -FOREARM, 0],
  [`fingers${side}`, `hand${side}`, 0, -0.088, 0.004],
  [`fingerTips${side}`, `fingers${side}`, 0, -0.045, 0],
  [`thumb${side}`, `hand${side}`, -0.006 * s, -0.03, 0.026],
  [`thigh${side}`, 'hips', 0.09 * s, -0.025, 0],
  [`shin${side}`, `thigh${side}`, 0, -THIGH, 0],
  [`foot${side}`, `shin${side}`, 0, -SHIN, 0],
  [`toe${side}`, `foot${side}`, BALL_OFFSET.x, BALL_OFFSET.y, BALL_OFFSET.z],
];
const DEFINITIONS: Definition[] = [
  ['hips', null, 0, 0, 0],
  ['spine1', 'hips', 0, 0.1, -0.006],
  ['spine2', 'spine1', 0, 0.12, -0.004],
  ['spine3', 'spine2', 0, 0.13, 0.002],
  ['neck', 'spine3', 0, 0.155, -0.012],
  ['head', 'neck', 0, 0.085, 0.014],
  ...SIDED('L', 1), ...SIDED('R', -1),
];
export const BONE_PARENT: number[] = new Array(BONE_COUNT);
export const BONE_OFFSET: Vector3[] = new Array(BONE_COUNT);
for (const [name, parent, x, y, z] of DEFINITIONS) {
  BONE_PARENT[BONE_INDEX[name]] = parent ? BONE_INDEX[parent] : -1;
  BONE_OFFSET[BONE_INDEX[name]] = new Vector3(x, y, z);
}

// ------------------------------------------------------------------ pose arrays

/** bone * 3 Euler angles (x flex, y twist, z side), then root offset x, y, z in body space. */
export type Pose = Float32Array;
export const POSE_SIZE = BONE_COUNT * 3 + 3;
export const ROOT_OFFSET = BONE_COUNT * 3;
export const createPose = (): Pose => new Float32Array(POSE_SIZE);

/** Range of motion, degrees, as [flexMin, flexMax, twistMin, twistMax, sideMin, sideMax] for the LEFT side in raw axes. */
const RANGE: Partial<Record<string, [number, number, number, number, number, number]>> = {
  spine1: [-25, 40, -25, 25, -22, 22], spine2: [-25, 38, -28, 28, -22, 22], spine3: [-22, 35, -28, 28, -20, 20],
  neck: [-40, 42, -45, 45, -28, 28], head: [-45, 40, -50, 50, -25, 25],
  clavicle: [-20, 20, -28, 28, -10, 42],
  upperArm: [-200, 75, -110, 110, -45, 80], forearm: [-152, 2, -100, 100, -8, 8], hand: [-35, 35, -60, 60, -85, 80],
  fingers: [-12, 12, -12, 12, -100, 22], fingerTips: [-6, 6, -6, 6, -110, 8], thumb: [-60, 45, -60, 60, -60, 50],
  thigh: [-135, 45, -50, 55, -35, 75], shin: [-1, 155, -12, 12, -4, 4], foot: [-38, 58, -22, 22, -24, 24], toe: [-62, 38, -4, 4, -4, 4],
};
const LIMIT_LOW = new Float32Array(POSE_SIZE).fill(-Infinity), LIMIT_HIGH = new Float32Array(POSE_SIZE).fill(Infinity);
BONE_NAMES.forEach((name, bone) => {
  const right = name.endsWith('R'), range = RANGE[name.replace(/[LR]$/, '')];
  if (!range) return;
  const [flexLow, flexHigh, twistLow, twistHigh, sideLow, sideHigh] = range;
  const set = (axis: number, low: number, high: number) => {
    LIMIT_LOW[bone * 3 + axis] = low * DEGREES; LIMIT_HIGH[bone * 3 + axis] = high * DEGREES;
  };
  set(0, flexLow, flexHigh);
  set(1, right ? -twistHigh : twistLow, right ? -twistLow : twistHigh);
  set(2, right ? -sideHigh : sideLow, right ? -sideLow : sideHigh);
});
export function limitPose(pose: Pose): void {
  for (let i = 0; i < ROOT_OFFSET; i++) pose[i] = clamp(pose[i]!, LIMIT_LOW[i]!, LIMIT_HIGH[i]!);
}

const MIRROR_OF = BONE_NAMES.map((name) =>
  name.endsWith('L') ? BONE_INDEX[(name.slice(0, -1) + 'R') as BoneName]
    : name.endsWith('R') ? BONE_INDEX[(name.slice(0, -1) + 'L') as BoneName] : BONE_INDEX[name]);
export function mirrorPose(source: Pose, out: Pose = createPose()): Pose {
  for (let bone = 0; bone < BONE_COUNT; bone++) {
    const from = MIRROR_OF[bone]! * 3;
    out[bone * 3] = source[from]!; out[bone * 3 + 1] = -source[from + 1]!; out[bone * 3 + 2] = -source[from + 2]!;
  }
  out[ROOT_OFFSET] = -source[ROOT_OFFSET]!;
  out[ROOT_OFFSET + 1] = source[ROOT_OFFSET + 1]!; out[ROOT_OFFSET + 2] = source[ROOT_OFFSET + 2]!;
  return out;
}

// ------------------------------------------------------------------ forward kinematics

const euler = new Euler(0, 0, 0, 'XZY');
const local = new Quaternion();

/** World-space joint positions and rotations. IK edits these directly; the mesh is driven from them. */
export class Rig {
  readonly position: Vector3[] = Array.from({ length: BONE_COUNT }, () => new Vector3());
  readonly rotation: Quaternion[] = Array.from({ length: BONE_COUNT }, () => new Quaternion());

  /** `pelvis` is the world position of the hips joint before the pose's root offset. */
  solve(pose: Pose, pelvis: Vector3, body: Quaternion): void {
    const root = this.position[0]!;
    root.set(pose[ROOT_OFFSET]!, pose[ROOT_OFFSET + 1]!, pose[ROOT_OFFSET + 2]!).applyQuaternion(body).add(pelvis);
    this.rotation[0]!.copy(body).multiply(poseRotation(pose, 0, local));
    for (let bone = 1; bone < BONE_COUNT; bone++) this.solveBone(pose, bone);
  }
  solveBone(pose: Pose, bone: number): void {
    const parent = BONE_PARENT[bone]!;
    this.rotation[bone]!.copy(this.rotation[parent]!).multiply(poseRotation(pose, bone, local));
    this.position[bone]!.copy(BONE_OFFSET[bone]!).applyQuaternion(this.rotation[parent]!).add(this.position[parent]!);
  }
  /** Re-solve only the bones below `ancestor` from the pose. */
  solveBelow(pose: Pose, ancestor: number): void {
    for (const bone of DESCENDANTS[ancestor]!) this.solveBone(pose, bone);
  }
  translate(offset: Vector3): void { for (const p of this.position) p.add(offset); }
  copy(other: Rig): void {
    for (let i = 0; i < BONE_COUNT; i++) { this.position[i]!.copy(other.position[i]!); this.rotation[i]!.copy(other.rotation[i]!); }
  }
}
export const DESCENDANTS: number[][] = BONE_NAMES.map((_, ancestor) => {
  const list: number[] = [];
  for (let bone = ancestor + 1; bone < BONE_COUNT; bone++) {
    for (let p = BONE_PARENT[bone]!; p >= 0; p = BONE_PARENT[p]!) if (p === ancestor) { list.push(bone); break; }
  }
  return list;
});
export function poseRotation(pose: Pose, bone: number, out: Quaternion): Quaternion {
  euler.set(pose[bone * 3]!, pose[bone * 3 + 1]!, pose[bone * 3 + 2]!, 'XZY');
  return out.setFromEuler(euler);
}

// ------------------------------------------------------------------ two-bone IK

const toTarget = new Vector3(), hingeX = new Vector3(), axisY = new Vector3(), axisZ = new Vector3(), bend = new Vector3();
const basis = new Matrix4();
/**
 * Places `end` at `target` by rotating `upper` and `lower`. `pole` points from the limb towards the knee or elbow.
 * `foldsForward` is true for elbows (the forearm folds towards +Z) and false for knees.
 */
export function solveTwoBone(
  rig: Rig, upper: number, lower: number, end: number, upperLength: number, lowerLength: number,
  target: Vector3, pole: Vector3, foldsForward: boolean, softness = 0.965,
): number {
  const root = rig.position[upper]!;
  toTarget.copy(target).sub(root);
  const wanted = Math.max(toTarget.length(), 1e-4);
  // Stop just short of straight so the joint never snaps, easing in over the last few centimetres.
  const reach = upperLength + lowerLength, soft = reach * softness;
  const eased = wanted > soft ? soft + (reach * 0.998 - soft) * (1 - Math.exp(-(wanted - soft) / (reach * 0.998 - soft))) : wanted;
  const distance = Math.max(eased, Math.abs(upperLength - lowerLength) + 0.03);
  toTarget.multiplyScalar(1 / wanted);
  bend.copy(pole).addScaledVector(toTarget, -pole.dot(toTarget));
  if (bend.lengthSq() < 1e-8) bend.set(0, 0, 1).applyQuaternion(rig.rotation[upper]!).addScaledVector(toTarget, -bend.dot(toTarget));
  bend.normalize();
  const along = (upperLength * upperLength - lowerLength * lowerLength + distance * distance) / (2 * distance);
  const out = Math.sqrt(Math.max(0, upperLength * upperLength - along * along));
  const joint = rig.position[lower]!.copy(root).addScaledVector(toTarget, along).addScaledVector(bend, out);
  const tip = rig.position[end]!.copy(root).addScaledVector(toTarget, distance);
  hingeX.crossVectors(toTarget, bend).multiplyScalar(foldsForward ? 1 : -1).normalize();
  setLimb(rig.rotation[upper]!, root, joint);
  setLimb(rig.rotation[lower]!, joint, tip);
  return wanted - distance;
}
function setLimb(rotation: Quaternion, from: Vector3, to: Vector3): void {
  axisY.copy(from).sub(to).normalize();
  axisZ.crossVectors(hingeX, axisY);
  rotation.setFromRotationMatrix(basis.makeBasis(hingeX, axisY, axisZ));
}

// ------------------------------------------------------------------ three.js binding

export const BIND_POSE = createPose();
{
  const set = (name: BoneName, x: number, y: number, z: number) => {
    const i = BONE_INDEX[name] * 3;
    BIND_POSE[i] = x * DEGREES; BIND_POSE[i + 1] = y * DEGREES; BIND_POSE[i + 2] = z * DEGREES;
  };
  set('upperArmL', 0, 0, 42); set('upperArmR', 0, 0, -42);
  set('thighL', 0, 0, 5); set('thighR', 0, 0, -5);
  set('footL', 0, 0, -5); set('footR', 0, 0, 5);
}
/** Joint transforms of the bind pose, standing on y = 0 at the origin facing +Z. */
export const BIND_RIG = new Rig();
BIND_RIG.solve(BIND_POSE, new Vector3(0, PELVIS_HEIGHT, 0), new Quaternion());

const unitScale = new Vector3(1, 1, 1);
/** Flat list of bones whose world matrices are written directly, so no scene-graph traversal is needed. */
export function createThreeSkeleton(): Skeleton {
  const bones: Bone[] = [], inverses: Matrix4[] = [];
  BONE_NAMES.forEach((name, index) => {
    const bone = new Bone();
    bone.name = name;
    bone.matrixAutoUpdate = false; bone.matrixWorldAutoUpdate = false;
    bone.matrixWorld.compose(BIND_RIG.position[index]!, BIND_RIG.rotation[index]!, unitScale);
    bones.push(bone);
    inverses.push(bone.matrixWorld.clone().invert());
  });
  return new Skeleton(bones, inverses);
}
export function writeSkeleton(rig: Rig, skeleton: Skeleton): void {
  for (let i = 0; i < BONE_COUNT; i++) {
    const bone = skeleton.bones[i]!;
    bone.matrixWorld.compose(rig.position[i]!, rig.rotation[i]!, unitScale);
    bone.matrix.copy(bone.matrixWorld);
  }
}

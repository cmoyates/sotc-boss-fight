/**
 * Key poses, authored as joint angles in degrees. Everything is written for the moment the LEFT foot strikes or the LEFT hand
 * reaches; the other side is a mirror. Signs are anatomical: flex forward, abduct outward, twist outward, spine pitch forward,
 * yaw to the left, roll to the right.
 */
import { DEGREES, lerp, saturate, smoothstep } from './math';
import { BONE_INDEX, POSE_SIZE, ROOT_OFFSET, createPose, limitPose, mirrorPose, type BoneName, type Pose } from './skeleton';

type Triple = readonly [number, number, number];
export interface PoseSpec {
  /** pitch, yaw, roll */
  hips?: Triple;
  /** Shared out over three vertebrae. */
  spine?: Triple; neck?: Triple; head?: Triple;
  /** raise, forward */
  clavL?: readonly [number, number]; clavR?: readonly [number, number];
  /** flex, abduct, twist */
  armL?: Triple; armR?: Triple;
  /** flex, supinate */
  elbowL?: readonly [number, number]; elbowR?: readonly [number, number];
  /** curl towards the palm, deviate */
  handL?: readonly [number, number]; handR?: readonly [number, number];
  /** 0 flat .. 1 fist */
  fistL?: number; fistR?: number;
  /** flex, abduct, twist */
  legL?: Triple; legR?: Triple;
  kneeL?: number; kneeR?: number;
  /** pitch: positive points the toes */
  footL?: number; footR?: number;
  /** positive bends the toes up */
  toeL?: number; toeR?: number;
  /** Pelvis offset from standing height, metres: left, up, forward */
  root?: Triple;
}

export function definePose(spec: PoseSpec, base?: Pose): Pose {
  const pose = base ? base.slice() : createPose();
  const set = (bone: BoneName, x: number, y: number, z: number) => {
    const i = BONE_INDEX[bone] * 3; pose[i] = x * DEGREES; pose[i + 1] = y * DEGREES; pose[i + 2] = z * DEGREES;
  };
  if (spec.hips) set('hips', ...spec.hips);
  if (spec.spine) {
    const [p, y, r] = spec.spine;
    set('spine1', p * 0.3, y * 0.25, r * 0.35); set('spine2', p * 0.36, y * 0.35, r * 0.35); set('spine3', p * 0.34, y * 0.4, r * 0.3);
  }
  if (spec.neck) set('neck', ...spec.neck);
  if (spec.head) set('head', ...spec.head);
  for (const side of ['L', 'R'] as const) {
    const s = side === 'L' ? 1 : -1;
    const clav = spec[`clav${side}`], arm = spec[`arm${side}`], elbow = spec[`elbow${side}`], hand = spec[`hand${side}`], fist = spec[`fist${side}`];
    const leg = spec[`leg${side}`], knee = spec[`knee${side}`], foot = spec[`foot${side}`], toe = spec[`toe${side}`];
    if (clav) set(`clavicle${side}`, 0, -clav[1] * s, clav[0] * s);
    if (arm) set(`upperArm${side}`, -arm[0], arm[2] * s, arm[1] * s);
    if (elbow) set(`forearm${side}`, -elbow[0], elbow[1] * s, 0);
    if (hand) set(`hand${side}`, hand[1], 0, -hand[0] * s);
    if (fist !== undefined) {
      set(`fingers${side}`, 0, 0, -(8 + 72 * fist) * s); set(`fingerTips${side}`, 0, 0, -(10 + 85 * fist) * s);
      set(`thumb${side}`, -8 * fist, 20 * fist * s, -(5 + 38 * fist) * s);
    }
    if (leg) set(`thigh${side}`, -leg[0], leg[2] * s, leg[1] * s);
    if (knee !== undefined) set(`shin${side}`, knee, 0, 0);
    if (foot !== undefined) set(`foot${side}`, foot, 0, 0);
    if (toe !== undefined) set(`toe${side}`, -toe, 0, 0);
  }
  if (spec.root) pose.set(spec.root, ROOT_OFFSET);
  limitPose(pose);
  return pose;
}

// ------------------------------------------------------------------ standing

export const IDLE = definePose({
  hips: [1, 5, -3], spine: [3, -4, 4], neck: [6, -2, 0], head: [-5, -2, -1.5],
  clavL: [-1, 2], clavR: [-3, 3], armL: [-4, 13, 6], armR: [2, 11, -2], elbowL: [17, -18], elbowR: [24, -22],
  handL: [10, 0], handR: [12, 0], fistL: 0.32, fistR: 0.38,
  legL: [0, 4, 9], legR: [5, 6, 13], kneeL: 2, kneeR: 11, footL: 2, footR: 5, root: [0.02, -0.004, 0],
});
const RELAXED = IDLE;
export const CROUCH = definePose({
  hips: [22, 0, 0], spine: [26, 0, 0], neck: [-14, 0, 0], head: [-18, 0, 0], clavL: [4, 10], clavR: [4, 10],
  armL: [30, 24, 10], armR: [22, 26, 8], elbowL: [62, -20], elbowR: [70, -20], handL: [5, 0], handR: [5, 0], fistL: 0.3, fistR: 0.3,
  legL: [82, 12, 12], legR: [74, 14, 14], kneeL: 98, kneeR: 104, footL: -14, footR: -8, root: [0, -0.36, -0.06],
}, RELAXED);
/** Low on a moving back: one hand down, the other out for balance. */
export const BRACE_LOW = definePose({
  hips: [30, -8, 4], spine: [34, -10, 6], neck: [-20, 6, 0], head: [-22, 6, 0], clavL: [2, 16], clavR: [12, -4],
  armL: [64, 14, 6], armR: [4, 62, 10], elbowL: [12, -30], elbowR: [38, -10], handL: [-40, 0], handR: [-10, 0], fistL: 0.05, fistR: 0.1,
  legL: [96, 24, 22], legR: [62, 30, 26], kneeL: 118, kneeR: 108, footL: -16, footR: 4, root: [0, -0.46, -0.05],
}, RELAXED);
/** Something enormous overhead: chest open, weight back on the heels, arms forgotten. The look itself is added on top. */
export const AWE = definePose({
  hips: [-2, 2, -1], spine: [-2, 2, 0], neck: [0, 0, 0], head: [0, 0, 2], clavL: [-3, -8], clavR: [-3, -8],
  armL: [-9, 15, 24], armR: [-7, 13, 22], elbowL: [12, 18], elbowR: [14, 16], fistL: 0.12, fistR: 0.12,
  legL: [-2, 4, 9], legR: [1, 6, 13], kneeL: 2, kneeR: 6, footL: 0, footR: 0, root: [0.01, 0, -0.03],
}, RELAXED);
export const STUMBLE = definePose({
  hips: [18, 8, 7], spine: [22, 16, 10], neck: [-16, -8, 0], head: [-10, -8, -4], clavL: [16, 6], clavR: [10, -4],
  armL: [58, 74, 0], armR: [-28, 62, 0], elbowL: [34, -10], elbowR: [40, 0], fistL: 0.08, fistR: 0.08,
  legL: [38, 6, 6], legR: [-14, 10, 8], kneeL: 42, kneeR: 38, footL: -4, footR: 22,
}, RELAXED);
/** Weight thrown back over a planted lead foot: hard stops and reversals. */
export const BRAKE = definePose({
  hips: [-6, -12, 4], spine: [10, -10, 5], neck: [2, 8, 0], head: [-2, 10, 0], clavL: [8, -4], clavR: [6, 10],
  armL: [-24, 46, 10], armR: [46, 34, 0], elbowL: [46, -10], elbowR: [58, -24], fistL: 0.2, fistR: 0.25,
  legL: [48, 6, 8], legR: [6, 9, 12], kneeL: 26, kneeR: 58, footL: -16, footR: 20, root: [0, -0.14, -0.13],
}, RELAXED);
export const FLINCH = definePose({
  hips: [12, 0, 0], spine: [24, -12, 6], neck: [14, -10, 0], head: [8, -14, 4], clavL: [30, 14], clavR: [26, 14],
  armL: [84, 26, -26], armR: [52, 22, -20], elbowL: [112, -28], elbowR: [104, -28], handL: [-20, 0], fistL: 0.1, fistR: 0.4,
  root: [0, -0.09, -0.02],
}, RELAXED);

// ------------------------------------------------------------------ gaits: contact, down, pass, up for the left foot

const WALK_KEYS: PoseSpec[] = [
  { // contact: legs open, heel about to roll, arms at their widest
    hips: [2, -7, 1], spine: [3, 13, -1], neck: [3, -4, 0], head: [-3, -3, 0], clavL: [-1, -5], clavR: [-1, 6],
    armL: [-24, 9, 4], armR: [20, 7, 0], elbowL: [12, -14], elbowR: [27, -20], handL: [6, 0], handR: [12, 0], fistL: 0.3, fistR: 0.34,
    legL: [27, 1, 5], legR: [-19, 2, 6], kneeL: 5, kneeR: 21, footL: 8, footR: 20, toeR: 16, root: [0.004, 0, 0],
  },
  { // down: weight arrives over the left leg, right hip drops
    hips: [3, -5, 5], spine: [4, 8, -5], neck: [4, -2, -1], head: [-3, -2, 0], clavL: [-1, -3], clavR: [-1, 4],
    armL: [-20, 9, 4], armR: [18, 7, 0], elbowL: [11, -14], elbowR: [28, -20], handL: [9, 0], handR: [9, 0], fistL: 0.3, fistR: 0.34,
    legL: [22, -1, 5], legR: [-9, 3, 6], kneeL: 17, kneeR: 50, footL: 4, footR: 24, toeR: 8, root: [0.02, 0, 0],
  },
  { // pass: tall over the left leg, right knee comes through
    hips: [2, 0, 4], spine: [3, 1, -4], neck: [3, 0, 0], head: [-3, 0, 0], clavL: [-1, 0], clavR: [-1, 0],
    armL: [-3, 9, 4], armR: [0, 8, 2], elbowL: [15, -16], elbowR: [19, -18], handL: [11, 0], handR: [5, 0], fistL: 0.31, fistR: 0.32,
    legL: [4, -2, 5], legR: [21, 2, 5], kneeL: 6, kneeR: 58, footL: 0, footR: 2, root: [0.024, 0, 0],
  },
  { // up: heel lifts, right leg swings long
    hips: [2, 5, 1], spine: [3, -9, -1], neck: [3, 3, 0], head: [-3, 2, 0], clavL: [-1, 4], clavR: [-1, -3],
    armL: [14, 8, 2], armR: [-17, 9, 4], elbowL: [21, -18], elbowR: [14, -15], handL: [9, 0], handR: [6, 0], fistL: 0.33, fistR: 0.3,
    legL: [-13, 0, 5], legR: [31, 1, 5], kneeL: 4, kneeR: 27, footL: 9, footR: -3, toeL: 10, root: [0.012, 0, 0],
  },
];
const RUN_KEYS: PoseSpec[] = [
  { // contact: a light heel just ahead of the hips, knee almost straight
    hips: [6, -8, 2], spine: [5, 22, -2], neck: [-3, -9, 0], head: [-5, -4, 0], clavL: [1, -9], clavR: [1, 9],
    armL: [-42, 13, 10], armR: [26, 10, -16], elbowL: [84, -20], elbowR: [98, -36], handL: [4, 0], handR: [10, 0], fistL: 0.5, fistR: 0.55,
    legL: [36, -1, 3], legR: [2, 1, 3], kneeL: 16, kneeR: 88, footL: 11, footR: 26, root: [0, 0, 0],
  },
  { // mid-stance: weight over the foot, the other heel folded up behind
    hips: [8, -4, 5], spine: [7, 10, -5], neck: [-5, -4, 0], head: [-5, -3, 0], clavL: [-3, -6], clavR: [-3, 6],
    armL: [-30, 12, 8], armR: [16, 10, -12], elbowL: [88, -20], elbowR: [94, -34], handL: [9, 0], handR: [14, 0], fistL: 0.5, fistR: 0.55,
    legL: [20, -3, 3], legR: [28, 1, 3], kneeL: 42, kneeR: 98, footL: 0, footR: 16, root: [0.014, 0, 0],
  },
  { // push: hip and knee open, up on the ball of the foot
    hips: [7, 3, 3], spine: [5, -6, -3], neck: [-4, 2, 0], head: [-5, 1, 0], clavL: [0, 0], clavR: [0, 0],
    armL: [-6, 11, 0], armR: [-12, 11, 2], elbowL: [92, -26], elbowR: [86, -26], handL: [7, 0], handR: [4, 0], fistL: 0.5, fistR: 0.5,
    legL: [-8, -1, 4], legR: [47, 1, 3], kneeL: 20, kneeR: 78, footL: 22, footR: 2, toeL: 22, root: [0.01, 0, 0.006],
  },
  { // flight: short and low
    hips: [5, 8, 0], spine: [4, -21, 0], neck: [-3, 9, 0], head: [-4, 4, 0], clavL: [3, 7], clavR: [3, -7],
    armL: [20, 11, -12], armR: [-37, 13, 8], elbowL: [98, -34], elbowR: [84, -22], handL: [2, 0], handR: [1, 0], fistL: 0.52, fistR: 0.5,
    legL: [-14, 1, 4], legR: [48, 0, 3], kneeL: 38, kneeR: 46, footL: 36, footR: 0, toeL: 4, root: [0, 0, 0.004],
  },
];
const SPRINT_KEYS: PoseSpec[] = [
  { // contact: forefoot, close under the hips
    hips: [11, -11, 2], spine: [8, 30, -2], neck: [-8, -13, 0], head: [-9, -6, 0], clavL: [3, -14], clavR: [3, 14],
    armL: [-58, 15, 14], armR: [46, 9, -18], elbowL: [104, -16], elbowR: [76, -34], handL: [0, 0], handR: [4, 0], fistL: 0.25, fistR: 0.25,
    legL: [32, -2, 2], legR: [16, 1, 2], kneeL: 22, kneeR: 120, footL: 5, footR: 28, root: [0, 0, 0.01],
  },
  { // mid-stance: barely sinks
    hips: [13, -5, 5], spine: [10, 14, -5], neck: [-9, -6, 0], head: [-9, -4, 0], clavL: [-2, -9], clavR: [-2, 9],
    armL: [-46, 14, 12], armR: [30, 10, -14], elbowL: [100, -18], elbowR: [82, -32], handL: [4, 0], handR: [8, 0], fistL: 0.25, fistR: 0.25,
    legL: [18, -4, 2], legR: [48, 1, 2], kneeL: 35, kneeR: 124, footL: 8, footR: 16, root: [0.01, 0, 0.012],
  },
  { // push: one long line from toe to head, the other knee high
    hips: [12, 5, 3], spine: [8, -9, -3], neck: [-8, 4, 0], head: [-8, 2, 0], clavL: [2, 2], clavR: [2, -2],
    armL: [-8, 12, 0], armR: [-18, 13, 4], elbowL: [94, -26], elbowR: [88, -24], handL: [4, 0], handR: [2, 0], fistL: 0.25, fistR: 0.25,
    legL: [-10, -2, 3], legR: [72, 0, 2], kneeL: 16, kneeR: 92, footL: 30, footR: 0, toeL: 26, root: [0.008, 0, 0.02],
  },
  { // flight
    hips: [10, 11, 0], spine: [7, -29, 0], neck: [-7, 13, 0], head: [-8, 6, 0], clavL: [5, 12], clavR: [5, -12],
    armL: [40, 9, -16], armR: [-54, 15, 12], elbowL: [78, -34], elbowR: [102, -18], handL: [-2, 0], handR: [-4, 0], fistL: 0.25, fistR: 0.25,
    legL: [-18, 1, 4], legR: [64, -1, 2], kneeL: 38, kneeR: 58, footL: 42, footR: 2, toeL: 6, root: [0, 0, 0.018],
  },
];
/** Crouched walk: same rhythm, knees never straighten. */
const SNEAK_KEYS: PoseSpec[] = WALK_KEYS.map((key, i) => ({
  ...key, hips: [20, key.hips![1], key.hips![2]], spine: [28, key.spine![1], key.spine![2]], neck: [-18, 0, 0], head: [-20, 0, 0],
  armL: [key.armL![0] + 34, 20, 6], armR: [key.armR![0] + 34, 20, 6], elbowL: [66, -20], elbowR: [66, -20],
  legL: [[74, 66, 46, 32][i]!, 6, 8], legR: [[30, 44, 66, 80][i]!, 6, 8], kneeL: [70, 82, 78, 74][i]!, kneeR: [82, 104, 108, 84][i]!, root: [0.01, -0.29, -0.04],
}));

export type Cycle = Pose[];
const buildCycle = (keys: PoseSpec[]): Cycle => {
  const half = keys.map((key) => definePose(key));
  return [...half, ...half.map((pose) => mirrorPose(pose))];
};
export const WALK = buildCycle(WALK_KEYS), RUN = buildCycle(RUN_KEYS), SPRINT = buildCycle(SPRINT_KEYS), SNEAK = buildCycle(SNEAK_KEYS);

/** Closed Catmull-Rom through the cycle. Phase 0..1, 0 = left contact. */
export function sampleCycle(cycle: Cycle, phase: number, out: Pose, weight = 1, add = false): void {
  const count = cycle.length, x = (phase - Math.floor(phase)) * count, i = Math.floor(x), f = x - i;
  const a = cycle[(i + count - 1) % count]!, b = cycle[i % count]!, c = cycle[(i + 1) % count]!, d = cycle[(i + 2) % count]!;
  const f2 = f * f, f3 = f2 * f;
  const wa = (-f + 2 * f2 - f3) * 0.5 * weight, wb = (2 - 5 * f2 + 3 * f3) * 0.5 * weight, wc = (f + 4 * f2 - 3 * f3) * 0.5 * weight, wd = (f3 - f2) * 0.5 * weight;
  if (add) for (let k = 0; k < POSE_SIZE; k++) out[k]! += a[k]! * wa + b[k]! * wb + c[k]! * wc + d[k]! * wd;
  else for (let k = 0; k < POSE_SIZE; k++) out[k] = a[k]! * wa + b[k]! * wb + c[k]! * wc + d[k]! * wd;
}
/** Smooth path through keys placed at arbitrary times. */
export function sampleSequence(keys: { at: number; pose: Pose }[], time: number, out: Pose): void {
  let i = 0; while (i < keys.length - 2 && time > keys[i + 1]!.at) i++;
  const from = keys[i]!, to = keys[i + 1]!, t = saturate((time - from.at) / (to.at - from.at)), s = t * t * (3 - 2 * t);
  for (let k = 0; k < POSE_SIZE; k++) out[k] = lerp(from.pose[k]!, to.pose[k]!, s);
}
export const blendPose = (into: Pose, from: Pose, amount: number) => { if (amount > 0) for (let k = 0; k < POSE_SIZE; k++) into[k]! += (from[k]! - into[k]!) * amount; };

// ------------------------------------------------------------------ air. Left leg leads.

export const LAUNCH = definePose({
  hips: [8, 6, 0], spine: [-6, -12, 0], neck: [-8, 6, 0], head: [-10, 2, 0], clavL: [10, 6], clavR: [22, 10],
  armL: [-24, 26, 8], armR: [118, 18, -8], elbowL: [58, -16], elbowR: [52, -24], fistL: 0.4, fistR: 0.25,
  legL: [74, 2, 4], legR: [-26, 4, 6], kneeL: 92, kneeR: 10, footL: 12, footR: 46, toeR: 4,
}, RELAXED);
export const RISE = definePose({
  hips: [10, 5, 0], spine: [2, -10, 0], neck: [-6, 5, 0], head: [-6, 2, 0], clavL: [14, 2], clavR: [18, 8],
  armL: [-14, 48, 6], armR: [82, 34, -4], elbowL: [52, -10], elbowR: [48, -22], fistL: 0.25, fistR: 0.2,
  legL: [70, 4, 4], legR: [-22, 6, 6], kneeL: 84, kneeR: 40, footL: 18, footR: 42,
}, RELAXED);
export const APEX = definePose({
  hips: [14, 3, 0], spine: [14, -6, 0], neck: [-2, 3, 0], head: [4, 1, 0], clavL: [16, 2], clavR: [16, 4],
  armL: [14, 72, 4], armR: [42, 64, 0], elbowL: [38, -8], elbowR: [40, -14], fistL: 0.12, fistR: 0.12,
  legL: [62, 6, 5], legR: [6, 8, 7], kneeL: 78, kneeR: 66, footL: 16, footR: 30,
}, RELAXED);
export const FALL = definePose({
  hips: [6, 2, 0], spine: [6, -3, 0], neck: [8, 2, 0], head: [10, 0, 0], clavL: [34, 0], clavR: [33, 0],
  armL: [34, 74, 0], armR: [42, 70, 0], elbowL: [42, 0], elbowR: [46, 0], handL: [-14, 0], handR: [-14, 0], fistL: 0.06, fistR: 0.06,
  legL: [36, 9, 6], legR: [12, 11, 8], kneeL: 48, kneeR: 44, footL: 14, footR: 22,
}, RELAXED);
export const PRELAND = definePose({
  hips: [6, 0, 0], spine: [16, 0, 0], neck: [6, 0, 0], head: [6, 0, 0], clavL: [12, 6], clavR: [12, 6],
  armL: [26, 58, 4], armR: [22, 60, 4], elbowL: [48, -10], elbowR: [50, -10], fistL: 0.12, fistR: 0.12,
  legL: [30, 6, 6], legR: [20, 7, 8], kneeL: 28, kneeR: 26, footL: 4, footR: 8,
}, RELAXED);
/** Arms back, chest open: long confident downhill leaps. */
export const SOAR = definePose({
  hips: [20, 0, 0], spine: [2, 0, 0], neck: [-14, 0, 0], head: [-14, 0, 0], clavL: [4, -14], clavR: [4, -14],
  armL: [-34, 44, 18], armR: [-30, 46, 18], elbowL: [22, 8], elbowR: [24, 8], handL: [-12, 0], handR: [-12, 0], fistL: 0.05, fistR: 0.05,
  legL: [58, 4, 4], legR: [-12, 5, 6], kneeL: 82, kneeR: 34, footL: 20, footR: 44,
}, RELAXED);
export const LAND = definePose({
  hips: [30, 0, 0], spine: [34, 0, 0], neck: [-8, 0, 0], head: [-12, 0, 0], clavL: [0, 14], clavR: [0, 14],
  armL: [38, 42, 8], armR: [26, 48, 8], elbowL: [44, -20], elbowR: [40, -14], handL: [-20, 0], handR: [-14, 0], fistL: 0.08, fistR: 0.1,
  legL: [92, 14, 12], legR: [84, 16, 14], kneeL: 108, kneeR: 112, footL: -14, footR: -6, root: [0, -0.42, -0.06],
}, RELAXED);
export const FLAIL: Pose[] = [
  definePose({ spine: [4, 14, 6], hips: [4, -6, 0], neck: [8, 0, 0], head: [10, 0, 0], clavL: [34, 6], clavR: [14, -8], armL: [150, 40, 0], armR: [-20, 72, 0], elbowL: [28, 0], elbowR: [40, 0], fistL: 0, fistR: 0, legL: [54, 10, 6], legR: [-10, 12, 8], kneeL: 60, kneeR: 34, footL: 10, footR: 30 }, RELAXED),
  definePose({ spine: [10, 0, -4], hips: [6, 0, 0], neck: [8, 0, 0], head: [8, 0, 0], clavL: [36, 0], clavR: [36, 0], armL: [82, 73, 0], armR: [66, 75, 0], elbowL: [24, 0], elbowR: [30, 0], fistL: 0, fistR: 0, legL: [20, 14, 8], legR: [24, 12, 6], kneeL: 60, kneeR: 58, footL: 24, footR: 20 }, RELAXED),
  definePose({ spine: [4, -14, -6], hips: [4, 6, 0], neck: [8, 0, 0], head: [10, 0, 0], clavL: [14, -8], clavR: [34, 6], armL: [-20, 72, 0], armR: [150, 40, 0], elbowL: [40, 0], elbowR: [28, 0], fistL: 0, fistR: 0, legL: [-10, 12, 8], legR: [54, 10, 6], kneeL: 34, kneeR: 60, footL: 30, footR: 10 }, RELAXED),
  definePose({ spine: [-4, 0, 4], hips: [0, 0, 0], neck: [8, 0, 0], head: [10, 0, 0], clavL: [36, 0], clavR: [36, 0], armL: [126, 68, 0], armR: [136, 64, 0], elbowL: [40, 0], elbowR: [36, 0], fistL: 0, fistR: 0, legL: [24, 12, 6], legR: [20, 14, 8], kneeL: 40, kneeR: 44, footL: 16, footR: 20 }, RELAXED),
];

// ------------------------------------------------------------------ ground tricks

export const TUCK = definePose({
  hips: [20, 0, 0], spine: [74, 0, 0], neck: [34, 0, 0], head: [32, 0, 0], clavL: [4, 22], clavR: [4, 22],
  armL: [66, 14, -20], armR: [58, 16, -20], elbowL: [96, -30], elbowR: [104, -30], fistL: 0.2, fistR: 0.2,
  legL: [122, 9, 6], legR: [114, 11, 6], kneeL: 136, kneeR: 130, footL: 14, footR: 18,
}, RELAXED);
/** Entering a roll: arms reach for the ground over the leading shoulder. */
export const DIVE = definePose({
  hips: [34, -8, 0], spine: [48, -18, 6], neck: [26, 8, 0], head: [20, 6, 0], clavL: [12, 20], clavR: [6, 10],
  armL: [104, 12, -10], armR: [72, 20, -10], elbowL: [44, -30], elbowR: [66, -30], handL: [-40, 0], handR: [-30, 0], fistL: 0.05, fistR: 0.1,
  legL: [84, 6, 4], legR: [44, 8, 6], kneeL: 96, kneeR: 74, footL: 10, footR: 34, toeR: 20,
}, RELAXED);
/** On one hip, lead leg long, back hand trailing. */
export const SLIDE = definePose({
  hips: [-50, 16, -12], spine: [28, 6, 8], neck: [18, -14, 0], head: [8, -14, 2], clavL: [10, 14], clavR: [6, -14],
  armL: [52, 34, 0], armR: [-46, 40, 20], elbowL: [44, -16], elbowR: [26, 10], handL: [-8, 0], handR: [-46, 0], fistL: 0.15, fistR: 0.02,
  legL: [46, 4, 6], legR: [66, 26, 34], kneeL: 16, kneeR: 112, footL: 6, footR: 26, root: [0, -0.73, -0.12],
}, RELAXED);
export const VAULT = definePose({ // left hand plants, legs swing through on the right
  hips: [18, -14, 26], spine: [24, 8, 14], neck: [-6, 6, -14], head: [-8, 8, -12], clavL: [-14, 6], clavR: [16, 4],
  armL: [22, 24, 6], armR: [44, 62, 0], elbowL: [10, -20], elbowR: [50, -14], handL: [-60, 0], fistL: 0.02, fistR: 0.2,
  legL: [76, 6, 0], legR: [86, 26, 8], kneeL: 92, kneeR: 66, footL: 20, footR: 26, root: [-0.05, -0.06, 0.02],
}, RELAXED);
/** A low obstacle at speed is hurdled: push off, leading leg over and through, the other folded out to the side, and down onto the first. */
export const HURDLE_RISE = definePose({
  hips: [16, -4, 0], spine: [18, 8, 0], neck: [-8, -2, 0], head: [-10, -2, 0], clavL: [4, 0], clavR: [10, 14],
  armL: [-34, 30, 4], armR: [62, 20, 0], elbowL: [62, -12], elbowR: [58, -22], fistL: 0.2, fistR: 0.15,
  legL: [98, 4, 2], legR: [-22, 6, 4], kneeL: 92, kneeR: 16, footL: -8, footR: 44, toeR: 26, root: [0, 0.02, 0],
}, RELAXED);
export const HURDLE_OVER = definePose({
  hips: [30, -8, -6], spine: [26, 14, 4], neck: [-18, -4, 0], head: [-18, -4, 2], clavL: [2, 4], clavR: [12, 18],
  armL: [-24, 46, 4], armR: [74, 26, 0], elbowL: [58, -10], elbowR: [30, -18], fistL: 0.2, fistR: 0.1,
  legL: [88, 4, 0], legR: [18, 50, 30], kneeL: 26, kneeR: 104, footL: -10, footR: 20, toeR: 6, root: [0, -0.06, 0],
}, RELAXED);
export const HURDLE_DOWN = definePose({
  hips: [12, 4, 0], spine: [16, -8, 0], neck: [-6, 2, 0], head: [-6, 2, 0], clavL: [10, 12], clavR: [4, 2],
  armL: [40, 30, 2], armR: [-22, 36, 4], elbowL: [64, -16], elbowR: [54, -10], fistL: 0.15, fistR: 0.2,
  legL: [22, 5, 4], legR: [70, 14, 8], kneeL: 12, kneeR: 98, footL: 14, footR: 16, toeR: 4,
}, RELAXED);
export const HOP_UP = definePose({
  hips: [26, 0, 0], spine: [30, -6, 0], neck: [-12, 2, 0], head: [-12, 2, 0], clavL: [4, 14], clavR: [10, 6],
  armL: [48, 22, 0], armR: [6, 44, 4], elbowL: [48, -20], elbowR: [56, -14], fistL: 0.15, fistR: 0.2,
  legL: [100, 6, 4], legR: [22, 6, 6], kneeL: 104, kneeR: 62, footL: -6, footR: 34, toeR: 16, root: [0, -0.1, 0],
}, RELAXED);
/** The second half of a hop: the leading leg reaches for the step, the other one comes through under the body. */
export const HOP_REACH = definePose({
  hips: [14, 0, 0], spine: [18, 6, 0], neck: [-10, -2, 0], head: [-10, -2, 0], clavL: [8, 6], clavR: [4, 14],
  armL: [-14, 34, 2], armR: [44, 20, 0], elbowL: [50, -14], elbowR: [66, -20], fistL: 0.2, fistR: 0.15,
  legL: [52, 6, 4], legR: [46, 6, 5], kneeL: 34, kneeR: 98, footL: 4, footR: 18, toeR: 6, root: [0, -0.04, 0],
}, RELAXED);
export const MANTLE_PULL = definePose({
  hips: [6, 0, 0], spine: [4, 0, 0], neck: [-16, 0, 0], head: [-18, 0, 0], clavL: [18, 10], clavR: [18, 10],
  armL: [96, 26, 0], armR: [92, 28, 0], elbowL: [112, -10], elbowR: [116, -10], handL: [-30, 0], handR: [-30, 0], fistL: 0.35, fistR: 0.35,
  legL: [64, 12, 10], legR: [8, 10, 10], kneeL: 92, kneeR: 34, footL: -6, footR: 30, toeR: 20,
}, RELAXED);
export const MANTLE_PRESS = definePose({
  hips: [44, 0, 6], spine: [34, 6, 6], neck: [-18, 0, 0], head: [-20, 0, 0], clavL: [-16, 8], clavR: [-16, 8],
  armL: [10, 18, 6], armR: [6, 18, 6], elbowL: [16, -26], elbowR: [18, -26], handL: [-68, 0], handR: [-68, 0], fistL: 0.05, fistR: 0.05,
  legL: [112, 24, 14], legR: [2, 8, 8], kneeL: 118, kneeR: 30, footL: -6, footR: 40, toeR: 8, root: [0, -0.04, -0.04],
}, RELAXED);
export const MANTLE_STEP = definePose({
  hips: [34, 6, 0], spine: [30, -6, 0], neck: [-14, 0, 0], head: [-16, 0, 0], clavL: [0, 10], clavR: [0, 4],
  armL: [16, 20, 6], armR: [-10, 26, 6], elbowL: [34, -20], elbowR: [44, -16], fistL: 0.15, fistR: 0.2,
  legL: [94, 10, 8], legR: [20, 8, 8], kneeL: 102, kneeR: 60, footL: -10, footR: 30, toeR: 22, root: [0, -0.24, 0],
}, RELAXED);
export const SCRAMBLE: Pose[] = [
  definePose({
    hips: [-8, 8, 0], spine: [-4, -10, 0], neck: [-20, 2, 0], head: [-24, 0, 0], clavL: [30, 6], clavR: [12, 4],
    armL: [158, 12, 0], armR: [88, 22, 0], elbowL: [26, -10], elbowR: [82, -10], handL: [-30, 0], handR: [-34, 0], fistL: 0.05, fistR: 0.05,
    legL: [14, 6, 6], legR: [98, 10, 8], kneeL: 20, kneeR: 104, footL: 6, footR: -20, toeL: 26,
  }, RELAXED),
];
SCRAMBLE.push(mirrorPose(SCRAMBLE[0]!));
/** Flat on the chest after a great fall: one arm thrown ahead, one under the body, a knee drawn up. */
export const PRONE = definePose({
  hips: [-4, 8, 4], spine: [-6, 12, 6], neck: [-14, 30, 0], head: [-10, 34, 0], clavL: [30, 6], clavR: [-6, 8],
  armL: [142, 34, 0], armR: [22, 48, 0], elbowL: [38, -20], elbowR: [74, -40], handL: [6, 0], handR: [18, 0], fistL: 0.18, fistR: 0.3,
  legL: [-4, 12, 8], legR: [34, 38, 26], kneeL: 12, kneeR: 66, footL: 46, footR: 40,
}, RELAXED);
export const GETUP = definePose({
  hips: [44, 10, 6], spine: [42, 10, 8], neck: [6, 0, 0], head: [2, 0, 0], clavL: [-6, 16], clavR: [0, 6],
  armL: [58, 16, 0], armR: [66, 14, 0], elbowL: [16, -30], elbowR: [40, -20], handL: [-66, 0], handR: [-20, 0], fistL: 0.03, fistR: 0.3,
  legL: [104, 14, 8], legR: [36, 14, 10], kneeL: 116, kneeR: 112, footL: -4, footR: 36, toeR: 36, root: [0, -0.5, -0.05],
}, RELAXED);

// ------------------------------------------------------------------ climbing. Body faces the wall; hands and feet are placed by IK.

export const CLIMB = definePose({
  hips: [-4, 0, 0], spine: [-7, 0, 0], neck: [-14, 0, 0], head: [-18, 0, 0], clavL: [20, 8], clavR: [20, 8],
  armL: [138, 26, 0], armR: [138, 26, 0], elbowL: [52, -10], elbowR: [52, -10], handL: [-14, 0], handR: [-14, 0], fistL: 0.42, fistR: 0.42,
  legL: [58, 34, 34], legR: [58, 34, 34], kneeL: 84, kneeR: 84, footL: -12, footR: -12, toeL: 14, toeR: 14,
}, RELAXED);
/** Full stretch to the left hand. */
export const CLIMB_REACH = definePose({
  hips: [-3, 6, 10], spine: [-8, 9, -14], neck: [-16, 8, 6], head: [-18, 8, 6], clavL: [38, 8], clavR: [4, 10],
  armL: [168, 14, 0], armR: [104, 34, 0], elbowL: [16, -6], elbowR: [98, -14], handL: [-10, 0], handR: [-24, 0], fistL: 0.2, fistR: 0.5,
  legL: [22, 26, 28], legR: [84, 40, 38], kneeL: 38, kneeR: 112, footL: 4, footR: -16, toeL: 18, toeR: 14,
}, RELAXED);
export const HANG = definePose({
  hips: [2, 0, 0], spine: [-6, 0, 0], neck: [-10, 0, 0], head: [-12, 0, 0], clavL: [38, 4], clavR: [38, 4],
  armL: [172, 10, 0], armR: [172, 10, 0], elbowL: [10, -6], elbowR: [10, -6], handL: [0, 0], handR: [0, 0], fistL: 0.62, fistR: 0.62,
  legL: [8, 5, 6], legR: [16, 7, 8], kneeL: 20, kneeR: 34, footL: 28, footR: 32,
}, RELAXED);
export const LEDGE_HANG = definePose({
  hips: [-6, 0, 0], spine: [-4, 0, 0], neck: [-16, 0, 0], head: [-18, 0, 0], clavL: [36, 4], clavR: [36, 4],
  armL: [168, 12, 0], armR: [168, 12, 0], elbowL: [18, -6], elbowR: [18, -6], handL: [20, 0], handR: [20, 0], fistL: 0.45, fistR: 0.45,
  legL: [44, 14, 12], legR: [26, 12, 12], kneeL: 62, kneeR: 40, footL: -6, footR: 2, toeL: 14, toeR: 14,
}, RELAXED);

// ------------------------------------------------------------------ drawing a stay. Hands go on the key by IK.

export const HEAVE_SET = definePose({
  hips: [22, 0, 0], spine: [26, 0, 0], neck: [-4, 0, 0], head: [0, 0, 0], clavL: [4, 24], clavR: [4, 24],
  armL: [86, 6, 0], armR: [78, 8, 0], elbowL: [44, -20], elbowR: [52, -20], fistL: 0.95, fistR: 0.95,
  legL: [84, 14, 14], legR: [66, 18, 18], kneeL: 88, kneeR: 66, footL: -8, footR: -8, root: [0, -0.1, 0],
}, RELAXED);
export const HEAVE_PULL = definePose({
  hips: [-16, 0, 0], spine: [-24, 0, 0], neck: [-14, 0, 6], head: [-24, 0, 8], clavL: [14, -10], clavR: [14, -10],
  armL: [70, 10, 0], armR: [62, 12, 0], elbowL: [16, -20], elbowR: [20, -20], fistL: 1, fistR: 1,
  legL: [58, 16, 16], legR: [42, 20, 20], kneeL: 40, kneeR: 24, footL: -10, footR: -10, root: [0, -0.03, -0.06],
}, RELAXED);

export const MIRRORED = new Map<Pose, Pose>();
/** `side` 1 = as authored (left leads), 0 = mirrored; values between blend. */
export function sided(pose: Pose, side: number, out: Pose): Pose {
  let other = MIRRORED.get(pose); if (!other) MIRRORED.set(pose, (other = mirrorPose(pose)));
  const s = smoothstep(0, 1, side);
  for (let k = 0; k < POSE_SIZE; k++) out[k] = lerp(other[k]!, pose[k]!, s);
  return out;
}

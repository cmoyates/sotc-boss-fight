/** Cameras and test poses for judging the Tenor. Rotations are radians, YXZ, on top of the rest pose. */
export const VIEWS: Record<string, { eye: number[]; at: number[]; fov?: number }> = {
  front: { eye: [0, 30, 125], at: [0, 33, 0], fov: 33 },
  back: { eye: [0, 34, -125], at: [0, 33, 0], fov: 33 },
  side: { eye: [125, 32, 0], at: [0, 33, 0], fov: 33 },
  threeQuarter: { eye: [72, 26, 98], at: [0, 33, 0], fov: 34 },
  backQuarter: { eye: [-78, 44, -92], at: [0, 33, 0], fov: 34 },
  ground: { eye: [13, 1.7, 40], at: [0, 34, 0], fov: 74 },
  far: { eye: [150, 22, 330], at: [0, 32, 0], fov: 24 },
  under: { eye: [2, 1.7, 16], at: [0, 40, 0], fov: 78 },
  face: { eye: [5, 47, 32], at: [0, 50.5, 9], fov: 34 },
  faceSide: { eye: [22, 53, 24], at: [0, 51, 8], fov: 36 },
  chest: { eye: [9, 36, 31], at: [0, 41, 0], fov: 42 },
  chestSide: { eye: [-28, 41, 14], at: [0, 41, -1], fov: 42 },
  inside: { eye: [5.1, 43.3, 2.6], at: [-3, 42, -2], fov: 78 },
  shoulders: { eye: [22, 62, 18], at: [5, 47, -1], fov: 45 },
  back1: { eye: [-9, 47, -28], at: [0, 44, -6], fov: 45 },
  yoke: { eye: [6, 62, 22], at: [0, 57, -4], fov: 55 },
  yokeBack: { eye: [-10, 62, -28], at: [0, 56, -4], fov: 50 },
  pelvis: { eye: [8, 27, 27], at: [0, 29, 0], fov: 42 },
  pelvisBack: { eye: [-9, 30, -27], at: [0, 30, 0], fov: 42 },
  knee: { eye: [14, 13, 21], at: [6.8, 14, 2.5], fov: 42 },
  kneeBack: { eye: [-15, 16, -17], at: [-6.8, 13, 0], fov: 42 },
  leg: { eye: [27, 12, 26], at: [7, 14, 0], fov: 42 },
  legBack: { eye: [21, 12, -28], at: [7, 14, 0], fov: 42 },
  foot: { eye: [14, 5, 17], at: [6.4, 2.4, 1], fov: 42 },
  footBack: { eye: [13, 4, -15], at: [6.4, 3, -1], fov: 42 },
  hand: { eye: [21, 11, 20], at: [13.4, 9.8, 5], fov: 42 },
  handBack: { eye: [8, 11, -10], at: [13.4, 10, 5], fov: 42 },
  forearm: { eye: [32, 25, 17], at: [14, 24, 0], fov: 42 },
  forearmTop: { eye: [24, 27, 22], at: [14, 24, 0], fov: 42 },
  upperArm: { eye: [29, 40, 16], at: [12, 40, -1], fov: 45 },
  stay: { eye: [-14, 15.6, -10], at: [-6.8, 14, -3], fov: 40 },
  stayShoulder: { eye: [11, 50, -17], at: [5.2, 45.6, -7], fov: 38 },
  stayCrown: { eye: [5, 60, -14], at: [0, 56.4, -5.5], fov: 45 },
  scar: { eye: [-2.5, 12, 15], at: [-6.8, 9.6, 2], fov: 42 },
  spineBare: { eye: [-6, 45, -20], at: [0, 42, -7], fov: 45 },
  near: { eye: [11.6, 10.2, 5.6], at: [8.2, 9.6, 1.2], fov: 60 },
  nearBack: { eye: [-10.5, 14.6, -5.4], at: [-6.8, 13.4, -1.4], fov: 65 },
  nearFace: { eye: [3.4, 50.3, 17], at: [1.2, 50.8, 12], fov: 55 },
  nearShoulder: { eye: [6.2, 50.3, 6.4], at: [3.5, 47.2, -1.5], fov: 65 },
  nearForearm: { eye: [19.4, 24.8, 5.8], at: [15.6, 24, 1.2], fov: 62 },
};

for (const distance of [500, 200, 60]) {
  VIEWS[`ink_front_${distance}`] = { eye: [0, 12, distance], at: [0, 32, 0], fov: 55 };
  VIEWS[`ink_side_${distance}`] = { eye: [distance, 12, 0], at: [0, 32, 0], fov: 55 };
  VIEWS[`ink_back_${distance}`] = { eye: [0, 12, -distance], at: [0, 32, 0], fov: 55 };
}

type Pose = { lift?: number; bones: Record<string, number[]> };
const fingers = (side: 'L' | 'R', curl: number): Record<string, number[]> =>
  Object.fromEntries(['A', 'B', 'C'].flatMap((f) => [[`finger${f}1${side}`, [curl, 0, 0]], [`finger${f}2${side}`, [curl * 1.2, 0, 0]]]));

export const POSES: Record<string, Pose> = {
  rest: { bones: {} },
  walk: {
    lift: -0.6,
    bones: {
      spine1: [0.06, 0.08, 0.04], spine2: [0.05, 0.08, 0], chest: [0.02, 0.06, -0.05], head: [-0.1, -0.15, 0],
      thighL: [-0.62, 0, 0.03], shinL: [0.62, 0, 0], footL: [-0.05, 0, 0], thighR: [0.34, 0, 0], shinR: [0.3, 0, 0], footR: [-0.32, 0, 0], toesR: [-0.35, 0, 0],
      upperArmL: [0.34, 0, 0.05], forearmL: [-0.35, 0, 0], upperArmR: [-0.42, 0, -0.05], forearmR: [-0.4, 0, 0], ...fingers('R', 0.25), bell: [0.12, 0, 0.1],
    },
  },
  reach: {
    bones: {
      spine1: [0.12, -0.12, 0], spine2: [0.12, -0.15, 0], chest: [0.1, -0.2, 0.05], neck1: [-0.12, 0.15, 0], head: [0.1, 0.25, 0.08],
      upperArmL: [-0.87, 0.1, 0.35], forearmL: [-0.75, 0, 0], handL: [-0.35, 0, 0], ...fingers('L', 0.35), upperArmR: [0.25, 0, -0.2], forearmR: [-0.6, 0, 0], ...fingers('R', 0.5),
    },
  },
  kneel: {
    lift: -12.6,
    bones: {
      pelvis: [0.2, 0, 0], spine1: [0.2, 0, 0], spine2: [0.18, 0, 0], chest: [0.1, 0, 0], neck1: [-0.25, 0, 0], head: [-0.25, 0, 0],
      thighL: [-1.1, 0, 0.12], shinL: [1.5, 0, 0], thighR: [0.05, 0, -0.1], shinR: [1.35, 0, 0], footR: [0.4, 0, 0],
      upperArmL: [-0.5, 0, 0.2], forearmL: [-0.5, 0, 0], upperArmR: [-0.6, 0, -0.1], forearmR: [-0.4, 0, 0],
    },
  },
  extremes: {
    bones: {
      spine1: [-0.3, 0, 0.2], spine2: [-0.3, 0, 0.2], chest: [-0.2, 0.2, 0], neck1: [0.4, 0, 0], neck2: [0.3, 0.3, 0],
      thighL: [-0.87, 0, 0.35], shinL: [0.87, 0, 0], thighR: [0.87, 0, 0], shinR: [0.6, 0, 0],
      upperArmL: [0, 0, 0.87], forearmL: [-0.87, 0, 0], upperArmR: [-0.87, 0, -0.5], forearmR: [-0.87, 0, 0],
    },
  },
};

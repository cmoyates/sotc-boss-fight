export { createCameraRig } from './rig';
export type { CameraDebugState, CreateCameraRigOptions, TollCameraRig } from './rig';

export { OcclusionSolver } from './occlusion';
export type { OcclusionResult, ProbeDebug, ProbeStatus } from './occlusion';

export { CameraShake } from './shake';
export type { ShakeOutput } from './shake';

export { PhotoCameraController } from './photo';
export type { PhotoAuxInput } from './photo';

export {
  AngularSpring,
  clamp,
  CriticallyDampedSpring,
  DampedOscillator,
  DEG2RAD,
  expDamp,
  lerp,
  RAD2DEG,
  shortestAngleDelta,
  smoothstep,
  wrapAngle,
} from './spring';

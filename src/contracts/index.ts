/**
 * Shared contracts between systems. Change these only with care: several systems are built in parallel against them.
 * Units: metres, seconds, radians. Y up. East = +X, South = +Z, North = -Z.
 */
import type { Matrix4, Quaternion, Vector3, Object3D, Camera } from 'three';

export type SurfaceMaterial =
  | 'grass' | 'earth' | 'sand' | 'rock' | 'paving' | 'water'
  | 'stone' | 'moss' | 'bronze' | 'root' | 'wood' | 'bone';

/** A rigid reference frame that things can stand on or hold: a creature body part, a moving platform. */
export interface MovingFrame {
  readonly id: string;
  /** Local-to-world this fixed step, and on the previous one. Rigid (no scale). */
  readonly matrix: Matrix4;
  readonly previousMatrix: Matrix4;
  readonly inverse: Matrix4;
  /** World velocity of the material point currently at `worldPoint`, including rotation. */
  velocityAt(worldPoint: Vector3, out: Vector3): Vector3;
  /** Angular velocity, world axes, rad/s. */
  readonly angularVelocity: Vector3;
}

export interface SurfaceHit {
  point: Vector3;
  /** Unit, points out of the solid. */
  normal: Vector3;
  distance: number;
  material: SurfaceMaterial;
  /** 0 = cannot be held (polished bronze), ~0.45 = bare stone, 1 = moss / root / rope. */
  grip: number;
  /** null means the static world. */
  frame: MovingFrame | null;
}

export interface PhysicsWorld {
  /** Terrain only. */
  terrainHeight(x: number, z: number): number;
  terrainNormal(x: number, z: number, out: Vector3): Vector3;
  terrainMaterial(x: number, z: number): SurfaceMaterial;
  /** Water surface height, or -Infinity where there is none. */
  waterHeight(x: number, z: number): number;
  /** Nearest hit against terrain, static meshes and moving colliders. Direction must be unit. */
  raycast(origin: Vector3, direction: Vector3, maxDistance: number, out: SurfaceHit): boolean;
  /** Closest surface point within maxDistance of a point. */
  closestSurface(point: Vector3, maxDistance: number, out: SurfaceHit): boolean;
  /**
   * All contacts of a sphere, one per collider plus one for terrain, deepest first. `distance` is signed
   * separation (negative = penetrating). Returns the count; hits are pooled and valid until the next call.
   */
  sphereContacts(centre: Vector3, radius: number, margin: number): { count: number; hits: SurfaceHit[] };
}

// ------------------------------------------------------------------ input

/** One fixed step of intent. Recordable and replayable. Sticks are already dead-zoned and curved. */
export interface InputFrame {
  moveX: number; // -1..1, right +
  moveY: number; // -1..1, forward +
  lookX: number; // radians this frame, right +
  lookY: number; // radians this frame, up +
  jump: boolean;
  grip: boolean; // hold to grab / cling / draw a stay (R2, or left mouse)
  slide: boolean; // slide, roll, drop (Circle, or Ctrl / C)
  sprint: boolean; // (L3 toggle or full stick past 0.95 for 0.4 s; Shift)
  focus: boolean; // look at the creature (L2, right mouse)
  interact: boolean; // (Square, E) strike the bell
}

// ------------------------------------------------------------------ player

export type PlayerMode =
  | 'ground' | 'air' | 'slide' | 'roll' | 'climb' | 'hang' | 'vault' | 'tumble' | 'draw' | 'swim' | 'dead';

/** What the rest of the game may read about the player. Interpolated positions are for rendering. */
export interface PlayerView {
  mode: PlayerMode;
  /** Feet position, simulation space. */
  position: Vector3;
  /** Feet position interpolated for this rendered frame. */
  renderPosition: Vector3;
  velocity: Vector3;
  /** Velocity relative to the supporting frame. */
  relativeVelocity: Vector3;
  /** Where the body is facing, unit, horizontal. */
  facing: Vector3;
  /** Body up; leans away from +Y while climbing. */
  up: Vector3;
  headPosition: Vector3;
  support: SurfaceHit | null;
  /** 1 = fresh, 0 = grip fails. */
  stamina: number;
  /** 0..1 how hard the arms are shaking. */
  strain: number;
  heightAboveGround: number;
  /** Seconds in the current mode. */
  modeTime: number;
  object: Object3D;
}

// ------------------------------------------------------------------ creature

export type CreatureMood =
  | 'dormant' | 'patrol' | 'drink' | 'rest' | 'toll' | 'watchMoon'
  | 'curious' | 'inspect' | 'wary' | 'brush' | 'shake' | 'stomp' | 'scrape' | 'reach'
  | 'stagger' | 'kneel' | 'shelter' | 'surrender' | 'dying' | 'dead';

export interface CreatureView {
  mood: CreatureMood;
  /** 0 unaware .. 1 knows exactly where the player is. */
  awareness: number;
  /** 0 calm .. 1 frantic. */
  distress: number;
  /** Which stays are drawn. */
  drawn: { knee: boolean; shoulder: boolean; crown: boolean; tongue: boolean };
  /** Progress 0..1 per stay while being drawn. */
  drawProgress: { knee: number; shoulder: number; crown: number; tongue: number };
  /** World transform of a bone, simulation-rate (render-interpolated copies live on the Object3D). */
  boneMatrix(name: string): Matrix4;
  /** Current render-interpolated world matrix. */
  boneRenderMatrix(name: string): Matrix4;
  frame(name: string): MovingFrame;
  headPosition: Vector3;
  gazeTarget: Vector3;
  /** 0..1 breath phase; the wind follows it. */
  breath: number;
  centreOfMass: Vector3;
  object: Object3D;
}

// ------------------------------------------------------------------ events (audio, particles, camera, haptics listen)

export interface GameEvents {
  'player/footstep': { position: Vector3; material: SurfaceMaterial; speed: number; foot: 'L' | 'R' };
  'player/jump': { position: Vector3; power: number };
  /** impact: closing speed in m/s. A standing jump lands at about 7.5, a tumble starts near 21. */
  'player/land': { position: Vector3; material: SurfaceMaterial; impact: number; rolled: boolean };
  'player/grab': { position: Vector3; material: SurfaceMaterial; oneHanded: boolean };
  /** cause: one hand slipped, thrown clear, the pull on a stay was broken off, or the arms gave out. */
  'player/gripLost': { position: Vector3; cause?: 'slip' | 'thrown' | 'drawBroken' | 'exhausted' };
  'player/slide': { position: Vector3; material: SurfaceMaterial; active: boolean };
  'player/hurt': { position: Vector3; severity: number };
  'player/heave': { position: Vector3; progress: number };
  'player/practiceDrawn': { position: Vector3 };
  'player/splash': { position: Vector3; strength: number; footstep?: boolean };
  /** impact: 0..1.5, 1 = ordinary full step. */
  'creature/footstep': { position: Vector3; foot: 'L' | 'R'; impact: number; material: SurfaceMaterial };
  'creature/footLift': { position: Vector3; foot: 'L' | 'R' };
  'creature/handImpact': { position: Vector3; impact: number };
  'creature/toll': { position: Vector3; strength: number };
  'creature/voice': { position: Vector3; kind: 'groan' | 'curious' | 'alarm' | 'pain' | 'sigh' | 'lament' };
  'creature/strain': { bone: string; amount: number };
  'creature/notice': { position: Vector3; first: boolean };
  'creature/mood': { from: CreatureMood; to: CreatureMood };
  'creature/stayDrawn': { name: 'knee' | 'shoulder' | 'crown' | 'tongue'; position: Vector3 };
  'creature/plateBreak': { position: Vector3; size: number };
  'creature/collapse': { position: Vector3 };
  'world/structureBreak': { position: Vector3; size: number };
  /** A loose piece of masonry strikes something. mass in kg, speed in m/s. Only pieces worth hearing. */
  'world/debrisImpact': { position: Vector3; mass: number; speed: number; water: boolean };
  'world/birdsScatter': { position: Vector3 };
  'world/bellStruck': { position: Vector3 };
  'game/stage': { stage: GameStage };
  'game/title': { eyeOpen: boolean };
}

export type GameStage =
  | 'arrival' | 'indifference' | 'noticed' | 'struggle' | 'surrender' | 'silence' | 'choice' | 'remain' | 'leave';

export interface EventBus {
  on<K extends keyof GameEvents>(type: K, handler: (event: GameEvents[K]) => void): () => void;
  emit<K extends keyof GameEvents>(type: K, event: GameEvents[K]): void;
}

// ------------------------------------------------------------------ audio

/** Snapshot handed to the audio engine every rendered frame. */
export interface AudioState {
  dt: number;
  time: number;
  listenerPosition: Vector3;
  listenerForward: Vector3;
  listenerUp: Vector3;
  player: PlayerView;
  creature: CreatureView;
  stage: GameStage;
  /** Elapsed encounter time in this stage, including time before audio was unlocked. */
  stageTime?: number;
  /** The last fade to black. The bell can still be heard after this reaches one. */
  endingFade?: number;
  /** 0..1 overall wind strength, 0 after the end. */
  wind: number;
  /** 0..1 how much of the listener's surroundings is tall grass / water / stone. */
  grassNearby: number;
  waterNearby: number;
  /** For occlusion rays between a source and the listener. */
  world: PhysicsWorld;
  paused: boolean;
}
export interface AudioEngine {
  /** Must be callable from a user gesture. Resolves when essential sounds are ready. */
  unlock(): Promise<void>;
  update(state: AudioState): void;
  setVolumes(v: { master: number; music: number; effects: number }): void;
  dispose(): void;
}

// ------------------------------------------------------------------ camera

export interface CameraRig {
  camera: Camera;
  /** Yaw used to turn stick input into world direction. */
  yaw: number;
  update(dt: number, input: InputFrame, player: PlayerView, creature: CreatureView): void;
  addImpulse(worldPosition: Vector3, strength: number): void;
}

export type { Matrix4, Quaternion, Vector3 };

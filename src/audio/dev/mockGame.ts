/** A creature and a player made of numbers, so the audio can be driven without the rest of the game. */
import { Matrix4, Object3D, Vector3 } from 'three';
import type { AudioState, CreatureView, EventBus, GameStage, MovingFrame, PhysicsWorld, PlayerView, SurfaceHit, SurfaceMaterial } from '../../contracts';
import { BONES } from '../../creature/anatomy';

export interface Dials {
  distance: number; bearing: number; playerSpeed: number; height: number; stamina: number; strain: number;
  awareness: number; distress: number; wind: number; grass: number; water: number;
  onCreature: boolean; walking: boolean; playerWalking: boolean; paused: boolean; pillar: boolean;
  ground: SurfaceMaterial; stage: GameStage;
}

export const DEFAULT_DIALS: Dials = {
  distance: 90, bearing: 0, playerSpeed: 0, height: 0, stamina: 1, strain: 0, awareness: 0, distress: 0, wind: 0.6, grass: 0.8, water: 0,
  onCreature: false, walking: true, playerWalking: false, paused: false, pillar: false, ground: 'grass', stage: 'arrival',
};

class MockFrame implements MovingFrame {
  readonly matrix = new Matrix4();
  readonly previousMatrix = new Matrix4();
  readonly inverse = new Matrix4();
  readonly angularVelocity = new Vector3();
  constructor(readonly id: string) {}
  velocityAt(_point: Vector3, out: Vector3) { return out.set(0, 0, 0); }
}

/** Flat ground, the creature's trunk, and a pillar that can be put in front of the listener. */
class MockWorld implements PhysicsWorld {
  readonly posts: { x: number; z: number; low: number; high: number; radius: number; frame: MovingFrame | null }[] = [];
  terrainHeight() { return 0; }
  terrainNormal(_x: number, _z: number, out: Vector3) { return out.set(0, 1, 0); }
  terrainMaterial() { return 'earth' as const; }
  waterHeight() { return -Infinity; }
  closestSurface() { return false; }
  sphereContacts() { return { count: 0, hits: [] }; }
  raycast(origin: Vector3, direction: Vector3, maxDistance: number, out: SurfaceHit): boolean {
    let nearest = maxDistance;
    let found = false;
    for (const { x, z, low, high, radius, frame } of this.posts) {
      const across = direction.x ** 2 + direction.z ** 2;
      if (across < 1e-9) continue;
      const dx = origin.x - x, dz = origin.z - z;
      const half = dx * direction.x + dz * direction.z;
      const inside = half * half - across * (dx * dx + dz * dz - radius * radius);
      if (inside < 0) continue;
      const distance = (-half - Math.sqrt(inside)) / across;
      const y = origin.y + direction.y * distance;
      if (distance < 0 || distance > nearest || y < low || y > high) continue;
      nearest = distance;
      found = true;
      out.frame = frame;
    }
    if (found) {
      out.distance = nearest;
      out.point.copy(origin).addScaledVector(direction, nearest);
    }
    return found;
  }
}

const STEP_SECONDS = 2.9;

export class MockGame {
  readonly dials: Dials = { ...DEFAULT_DIALS };
  readonly frames = new Map(BONES.map((bone) => [bone.name, new MockFrame(bone.name)]));
  readonly player: PlayerView;
  readonly creature: CreatureView;
  readonly state: AudioState;
  private readonly world = new MockWorld();
  time = 0;
  /** Sudden swing of a hand: seconds left. */
  private swing = 0;
  private stepClock = 0;
  private lifted = false;
  private left = true;
  private playerStep = 0;
  private playerLeft = true;

  constructor(readonly events: EventBus) {
    const zero = () => new Vector3();
    this.player = {
      mode: 'ground', position: zero(), renderPosition: zero(), velocity: zero(), relativeVelocity: zero(), facing: new Vector3(0, 0, -1),
      up: new Vector3(0, 1, 0), headPosition: zero(), support: null, stamina: 1, strain: 0, heightAboveGround: 0, modeTime: 0, object: new Object3D(),
    };
    const frame = (name: string) => this.frames.get(name)!;
    this.creature = {
      mood: 'patrol', awareness: 0, distress: 0, drawn: { knee: false, shoulder: false, crown: false, tongue: false },
      drawProgress: { knee: 0, shoulder: 0, crown: 0, tongue: 0 }, breath: 0, headPosition: zero(), gazeTarget: zero(), centreOfMass: zero(),
      frame, boneMatrix: (name) => frame(name).matrix, boneRenderMatrix: (name) => frame(name).matrix, object: new Object3D(),
    };
    this.state = {
      dt: 0, time: 0, listenerPosition: zero(), listenerForward: new Vector3(0, 0, -1), listenerUp: new Vector3(0, 1, 0), player: this.player,
      creature: this.creature, stage: 'arrival', wind: 0.6, grassNearby: 0, waterNearby: 0, world: this.world, paused: false,
    };
  }

  bone(name: string): Vector3 {
    return new Vector3().setFromMatrixPosition(this.frames.get(name)!.matrix);
  }
  swingHand(): void { this.swing = 1.1; }

  step(dt: number): AudioState {
    const { dials, creature, player, state } = this;
    this.time += dt;
    const origin = new Vector3(Math.sin(dials.bearing) * dials.distance, 0, -Math.cos(dials.bearing) * dials.distance);
    if (dials.onCreature) origin.set(-3, 0, -4);
    this.swing = Math.max(0, this.swing - dt);
    const reach = Math.sin((1 - this.swing / 1.1) * Math.PI) * (this.swing > 0 ? 14 : 0);
    const walk = dials.walking && dials.stage !== 'silence' && dials.stage !== 'choice' ? 1 : 0;
    for (const bone of BONES) {
      const frame = this.frames.get(bone.name)!;
      frame.previousMatrix.copy(frame.matrix);
      const lean = bone.name.startsWith('hand') ? reach : 0;
      const stride = bone.name === `foot${this.left ? 'L' : 'R'}` && walk && this.lifted ? 6 * Math.sin(Math.PI * Math.min(1, (this.stepClock - 0.7) / (STEP_SECONDS - 0.7))) : 0;
      frame.matrix.makeTranslation(origin.x + bone.head[0], origin.y + bone.head[1] + stride, origin.z + bone.head[2] + lean);
      const phase = (this.stepClock / STEP_SECONDS + (this.left ? 0 : 1)) * Math.PI + bone.head[1] * 0.05;
      const side = bone.name.endsWith('L') ? 1 : bone.name.endsWith('R') ? -1 : 0.25;
      frame.angularVelocity.set(walk * (0.1 + 0.5 * dials.distress + 0.35 * Math.abs(side)) * Math.sin(phase) * side * (bone.head[1] % 1 > 0.4 ? 1 : 0.6), 0, 0);
    }
    const trunk = this.bone('spine2');
    this.world.posts.length = 0;
    this.world.posts.push({ x: trunk.x, z: trunk.z, low: 28, high: 42, radius: 4.5, frame: this.frames.get('spine2')! });
    if (dials.pillar) this.world.posts.push({ x: 0, z: -5, low: 0, high: 60, radius: 2.5, frame: null });
    creature.headPosition.copy(this.bone('head'));
    creature.centreOfMass.copy(this.bone('spine1'));
    creature.awareness = dials.awareness;
    creature.distress = dials.distress;
    const breathing = dials.stage === 'silence' || dials.stage === 'choice' || dials.stage === 'leave' ? 0 : 1;
    creature.breath = breathing * (0.5 - 0.5 * Math.cos((this.time / (8.8 - 3.2 * dials.distress)) * Math.PI * 2));

    if (walk) {
      this.stepClock += dt;
      const foot = this.left ? 'L' : 'R';
      const position = this.bone(`foot${foot}`).setY(origin.y);
      if (!this.lifted && this.stepClock > 0.7) {
        this.lifted = true;
        this.events.emit('creature/footLift', { position, foot });
      }
      if (this.stepClock > STEP_SECONDS) {
        this.stepClock = 0;
        this.lifted = false;
        this.left = !this.left;
        this.events.emit('creature/footstep', { position, foot, impact: 1, material: dials.water > 0.6 ? 'water' : 'earth' });
      }
    }

    const height = dials.onCreature ? Math.max(dials.height, 4) : dials.height;
    player.position.set(0, height, 0);
    player.headPosition.set(0, height + 1.6, 0);
    player.velocity.set(0, 0, -dials.playerSpeed);
    player.relativeVelocity.copy(player.velocity);
    player.heightAboveGround = height;
    player.stamina = dials.stamina;
    player.strain = dials.strain;
    player.support = dials.onCreature
      ? { point: player.position, normal: player.up, distance: 0, material: 'stone', grip: 0.5, frame: this.frames.get('chest')! } : null;
    if (dials.playerWalking && dials.playerSpeed > 0.3) {
      this.playerStep += dt * (1.6 + dials.playerSpeed * 0.21);
      if (this.playerStep > 1) {
        this.playerStep = 0;
        this.playerLeft = !this.playerLeft;
        this.events.emit('player/footstep', { position: player.position, material: dials.ground, speed: dials.playerSpeed, foot: this.playerLeft ? 'L' : 'R' });
      }
    }

    state.dt = dt;
    state.time = this.time;
    state.listenerPosition.set(0, height + 1.8, 3);
    state.stage = dials.stage;
    state.wind = dials.wind;
    state.grassNearby = dials.grass;
    state.waterNearby = dials.water;
    state.paused = dials.paused;
    return state;
  }

  /** Emit a named situation. Everything the mixer page's buttons and the test scenes do goes through here. */
  readonly actions: Record<string, () => void> = {
    toll: () => this.events.emit('creature/toll', { position: this.bone('bell'), strength: 1 }),
    'bell brush': () => this.events.emit('creature/toll', { position: this.bone('bell'), strength: 0.15 }),
    footstep: () => this.events.emit('creature/footstep', { position: this.bone('footL').setY(0), foot: 'L', impact: 1, material: 'earth' }),
    'footstep in water': () => this.events.emit('creature/footstep', { position: this.bone('footL').setY(0), foot: 'L', impact: 1, material: 'water' }),
    stomp: () => this.events.emit('creature/footstep', { position: this.bone('footL').setY(0), foot: 'L', impact: 1.5, material: 'rock' }),
    'foot lift': () => this.events.emit('creature/footLift', { position: this.bone('footR').setY(0), foot: 'R' }),
    'hand impact': () => this.events.emit('creature/handImpact', { position: this.bone('handL').setY(0), impact: 1 }),
    'hand sweep': () => this.swingHand(),
    'joint strain': () => this.events.emit('creature/strain', { bone: 'shinR', amount: 0.9 }),
    ...Object.fromEntries((['groan', 'curious', 'alarm', 'pain', 'sigh', 'lament'] as const).map((kind) =>
      [`voice: ${kind}`, () => this.events.emit('creature/voice', { position: this.creature.headPosition, kind })])),
    'first notice': () => this.events.emit('creature/notice', { position: this.creature.headPosition, first: true }),
    'plate break': () => this.events.emit('creature/plateBreak', { position: this.bone('shinR'), size: 3 }),
    collapse: () => this.events.emit('creature/collapse', { position: this.bone('root') }),
    'structure break': () => this.events.emit('world/structureBreak', { position: new Vector3(20, 0, -30), size: 5 }),
    'birds scatter': () => this.events.emit('world/birdsScatter', { position: new Vector3(-12, 8, -14) }),
    ...Object.fromEntries((['knee', 'shoulder', 'crown'] as const).map((name) => [`draw ${name} stay`, () => this.draw(name)])),
    'strike the bell': () => this.events.emit('world/bellStruck', { position: new Vector3(0, 1.5, -2) }),
    jump: () => this.events.emit('player/jump', { position: this.player.position, power: 0.8 }),
    'land light': () => this.events.emit('player/land', { position: this.player.position, material: this.dials.ground, impact: 7.5, rolled: false }),
    'land heavy': () => this.events.emit('player/land', { position: this.player.position, material: this.dials.ground, impact: 18, rolled: false }),
    roll: () => this.events.emit('player/land', { position: this.player.position, material: this.dials.ground, impact: 14, rolled: true }),
    'grab stone': () => this.events.emit('player/grab', { position: this.player.position, material: 'stone', oneHanded: false }),
    'grab moss': () => this.events.emit('player/grab', { position: this.player.position, material: 'moss', oneHanded: false }),
    'grab bronze': () => this.events.emit('player/grab', { position: this.player.position, material: 'bronze', oneHanded: true }),
    ...Object.fromEntries((['slip', 'thrown', 'drawBroken', 'exhausted'] as const).map((cause) =>
      [`grip lost: ${cause}`, () => this.events.emit('player/gripLost', { position: this.player.position, cause })])),
    ...Object.fromEntries([0.1, 0.5, 0.9].map((progress) => [`heave at ${progress * 100}%`, () => {
      this.player.mode = 'draw';
      this.events.emit('player/heave', { position: this.player.position, progress });
    }])),
    splash: () => this.events.emit('player/splash', { position: this.player.position, strength: 0.8 }),
    slide: () => {
      const active = this.player.mode !== 'slide';
      this.player.mode = active ? 'slide' : 'ground';
      this.events.emit('player/slide', { position: this.player.position, material: this.dials.ground, active });
    },
  };

  private draw(name: 'knee' | 'shoulder' | 'crown'): void {
    this.creature.drawn[name] = true;
    this.player.mode = 'ground';
    this.creature.drawProgress[name] = 1;
    const bone = { knee: 'shinR', shoulder: 'chest', crown: 'yoke' }[name];
    this.events.emit('creature/stayDrawn', { name, position: this.bone(bone) });
    this.events.emit('creature/voice', { position: this.creature.headPosition, kind: 'pain' });
    if (name !== 'crown') this.events.emit('creature/plateBreak', { position: this.bone(bone), size: 3 });
  }

  resetStays(): void {
    for (const name of ['knee', 'shoulder', 'crown', 'tongue'] as const) {
      this.creature.drawn[name] = false;
      this.creature.drawProgress[name] = 0;
    }
  }
}

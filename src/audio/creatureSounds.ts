import type { AudioState, CreatureView, EventBus, Matrix4, MovingFrame } from '../contracts';
import { BONE_BY_NAME } from '../creature/anatomy';
import type { Mixer, Point } from './mixer';
import { clamp01, ramp } from './propagation';
import type { LoopName, SoundName } from './soundMap';

/** Joints worth hearing, by the size of stone that turns in them. */
const JOINTS: [bone: string, loop: LoopName, size: number][] = [
  ['thighL', 'grindHuge', 1.3], ['thighR', 'grindHuge', 1.3], ['shinL', 'grindHuge', 1.1], ['shinR', 'grindHuge', 1.1],
  ['upperArmL', 'grindHuge', 1.1], ['upperArmR', 'grindHuge', 1.1], ['spine1', 'grindHuge', 1.4], ['chest', 'grindHuge', 1.4],
  ['forearmL', 'grindLarge', 0.9], ['forearmR', 'grindLarge', 0.9], ['neck1', 'grindLarge', 1], ['head', 'grindLarge', 0.9],
  ['footL', 'grindSmall', 0.8], ['footR', 'grindSmall', 0.8], ['handL', 'grindSmall', 0.7], ['handR', 'grindSmall', 0.7],
];
const LOOP_NAMES: LoopName[] = ['grindHuge', 'grindLarge', 'grindSmall'];
/** Below this a brush of the clapper, above it a real toll. The creature emits both. */
const FULL_TOLL = 0.35;
/** Takes of the bronze complaint low enough to be used beside the bell without being taken for it. */
const LOW_BRONZE = [0, 1, 2, 5];
const NEAR_THE_BELL = new Set(['head', 'neck1', 'chest', 'spine1', 'upperArmL', 'upperArmR']);
/** Seconds from the start of the falling-foot swell to its loudest moment. */
const SWELL_LEAD = 0.72;
/** Bone-local rest position of the middle of the hollow chest. */
const CHEST_CENTRE = { x: 0, y: 39, z: 0.5 };

interface Joint { bone: string; loop: LoopName; size: number; frame: MovingFrame; parent: MovingFrame | null; speed: number; armed: boolean }

export class CreatureSounds {
  private creature: CreatureView | null = null;
  private joints: Joint[] = [];
  private breathBefore = 0;
  private breathFlow = 0;
  private strainReadyAt = new Map<string, number>();
  private nextStress = 6;
  private readonly hands = [{ bone: 'handL', last: null as Point | null, speed: 0 }, { bone: 'handR', last: null as Point | null, speed: 0 }];
  private readonly feet = ['footL', 'footR'].map((bone) => ({ bone, last: NaN, fall: 0, armed: true }));
  private tension = 0;
  private stage = 'arrival';
  private readonly scratch: Point = { x: 0, y: 0, z: 0 };
  private readonly unsubscribe: (() => void)[];
  /** 0..1, decays: something huge has just come very close. */
  danger = 0;
  onNearMiss: () => void = () => {};

  constructor(private readonly mixer: Mixer, events: EventBus) {
    const { picker } = mixer;
    this.unsubscribe = [
      events.on('creature/footstep', ({ position, foot, impact, material }) => {
        const throughBody = mixer.contact > 0.5;
        const gain = 20 * Math.log10(Math.max(0.12, Math.min(impact, 1.5)));
        const at = { position, gain, throughBody, part: `foot${foot}` };
        mixer.play('stepThump', at);
        if (material === 'water') mixer.play('stepWater', at);
        else {
          // The stone answers the weight a little late, never by the same amount.
          mixer.play('stepCrack', { ...at, delay: picker.between(0, 0.05), gain: gain + (material === 'grass' || material === 'sand' ? -6 : 0) });
          mixer.play('stepDebris', { ...at, delay: picker.between(0.02, 0.09), gain: gain + (material === 'grass' ? -5 : 0) });
        }
        const distance = mixer.distanceTo(position);
        if (distance < 9 && !throughBody) this.nearMiss(distance, 9);
      }),
      events.on('creature/footLift', ({ position, foot }) => {
        mixer.play('footLift', { position, part: `foot${foot}`, throughBody: mixer.contact > 0.5 });
        if (picker.between(0, 1) < 0.5) mixer.play('root', { position, delay: 0.4 });
      }),
      events.on('creature/handImpact', ({ position, impact }) => {
        mixer.play('handImpact', { position, gain: 20 * Math.log10(Math.max(0.12, impact)), throughBody: mixer.contact > 0.5 });
        if (impact > 0.4) mixer.play('stepDebris', { position, gain: -4 });
        const distance = mixer.distanceTo(position);
        if (distance < 10) this.nearMiss(distance, 10);
      }),
      events.on('creature/toll', ({ position, strength }) => this.toll(position, strength)),
      events.on('creature/voice', ({ kind }) => {
        mixer.play(kind, { track: this.headTracker, part: 'head' });
        const travel = this.creature ? mixer.distanceTo(this.creature.headPosition) / 343 : 0;
        if (kind === 'lament') mixer.duck('lament', 1, travel);
        else if (kind === 'alarm' || kind === 'pain') mixer.duck('cry', 1, travel);
      }),
      events.on('creature/notice', ({ position, first }) => {
        if (!first) mixer.play('curious', { position, gain: -3 });
      }),
      events.on('creature/strain', ({ bone, amount }) => this.strain(bone, amount)),
      events.on('creature/plateBreak', ({ position, size }) => {
        const gain = 3 * Math.log2(Math.max(0.3, size / 3));
        mixer.play('plateBreak', { position, gain });
        mixer.play('stepThump', { position, gain: gain - 5, delay: 0.9 });
      }),
      events.on('creature/collapse', ({ position }) => {
        mixer.play('collapse', { position });
        mixer.duck('collapse');
      }),
      events.on('creature/stayDrawn', ({ name, position }) => {
        // Each comes out of a different place and rings differently. The last hardly rings at all.
        mixer.play('spikeFree', { position, variant: { knee: 0, shoulder: 1, crown: 2, tongue: 1 }[name], gain: name === 'tongue' ? -7 : 0 });
        mixer.duck('stayDrawn');
        // With the crown gone nothing holds the bell: it drops into the cradle of the chest and cracks.
        if (name === 'crown') mixer.play('bellBroken', { track: this.boneTracker('bell'), part: 'bell', delay: 1.7 });
      }),
      events.on('world/structureBreak', ({ position, size }) => mixer.play('structureBreak', { position, gain: 3 * Math.log2(Math.max(0.3, size / 4)) })),
      events.on('world/bellStruck', ({ position }) => {
        mixer.play('bellHuman', { position });
        mixer.duck('human');
      }),
    ];
  }

  update(state: AudioState): void {
    const { creature, dt } = state;
    const { mixer } = this;
    if (creature !== this.creature) this.bind(creature);
    this.stage = state.stage;
    const alive = creature.mood !== 'dead';
    this.danger *= Math.exp(-dt / 1.6);

    this.grinds(dt, alive);
    this.breathe(state, alive);
    this.sweepHands(dt);
    this.fallingFeet(state);
    this.stress(state, alive);

    // Inside: what the hands and feet can hear.
    const calm = 1 - 0.5 * creature.distress;
    const strained = Math.max(this.tension, creature.distress * 0.6, state.player.strain * 0.4);
    this.tension *= Math.exp(-dt / 2.5);
    mixer.loop('insideHeart', alive ? mixer.contact : 0, { rate: 1 + 0.45 * creature.distress, time: 0.8 });
    mixer.loop('insideResonance', alive ? mixer.contact * (0.5 + 0.5 * mixer.insideChest) * calm : 0, { time: 0.8 });
    mixer.loop('insideTension', alive ? mixer.contact * strained : 0, { rate: 0.9 + 0.2 * creature.distress, time: 0.4 });
  }

  dispose(): void {
    this.unsubscribe.forEach((off) => off());
  }

  /** How far the point is into the hollow chest, 0..1. */
  chestAmount(point: Point): number {
    const matrix = this.creature && matrixOf(this.creature, 'chest');
    if (!matrix) return 0;
    const head = BONE_BY_NAME.chest!.head;
    transform(matrix, CHEST_CENTRE.x - head[0], CHEST_CENTRE.y - head[1], CHEST_CENTRE.z - head[2], this.scratch);
    return ramp(Math.hypot(point.x - this.scratch.x, point.y - this.scratch.y, point.z - this.scratch.z), 11, 5);
  }

  private toll(position: Point, strength: number): void {
    const { mixer } = this;
    const drawn = this.creature?.drawn;
    if (strength < FULL_TOLL) {
      mixer.play('bellClink', { position, part: 'bell', gain: 20 * Math.log10(Math.max(0.1, strength / 0.2)) });
      return;
    }
    const wounds = drawn ? Number(drawn.knee) + Number(drawn.shoulder) + Number(drawn.crown) : 0;
    const distance = mixer.distanceTo(position);
    // Near contact it comes up through the stone at once, otherwise it has to cross the valley.
    const throughBody = mixer.contact > 0.5;
    const gain = 20 * Math.log10(Math.min(1.2, strength));
    const at = { position, gain, throughBody, variant: 0, part: 'bell' };
    if (distance > 230 && wounds === 0) mixer.play('tollDistant', { ...at, delay: 0 });
    else {
      // One bell in several voices, all started on the same sample. Whatever has been taken from it stays silent.
      mixer.play('tollStrike', at);
      mixer.play('tollCore', at);
      if (!drawn?.knee) mixer.play('tollKnee', at);
      if (!drawn?.shoulder) mixer.play('tollShoulder', at);
      if (!drawn?.crown) mixer.play('tollCrown', at);
      if (wounds) mixer.play('tollWound', { ...at, gain: gain - 9 + 3 * wounds });
    }
    mixer.duck('toll', 0.35 + 0.65 * ramp(distance, 420, 40), throughBody ? 0 : distance / 343);
  }

  private strain(bone: string, amount: number): void {
    const { mixer } = this;
    this.tension = Math.max(this.tension, amount);
    const now = mixer.context.currentTime;
    if (amount < 0.05 || now < (this.strainReadyAt.get(bone) ?? 0)) return; // emitted every step while a stay is pulled
    this.strainReadyAt.set(bone, now + mixer.picker.between(0.5, 1.5) * (1.4 - 0.7 * clamp01(amount)));
    const roll = mixer.picker.between(0, 1);
    const sound: SoundName = roll < 0.5 ? 'grind' : roll < 0.75 ? 'bronze' : 'root';
    this.complain(sound, bone, -7 + 9 * clamp01(amount));
  }

  /** One creak, groan of metal or grind from somewhere on the body. */
  private complain(sound: SoundName, bone: string, gain: number): void {
    const { mixer } = this;
    const variant = sound === 'bronze' && NEAR_THE_BELL.has(bone) ? LOW_BRONZE[Math.floor(mixer.picker.between(0, LOW_BRONZE.length))] : undefined;
    mixer.play(sound, { track: this.boneTracker(bone), part: bone, gain, variant, throughBody: mixer.contact > 0.5 });
  }

  /** The air a foot pushes ahead of it is heard before the foot lands, so the landing has to be seen coming. */
  private fallingFeet({ world, dt }: AudioState): void {
    if (dt <= 0 || !this.creature) return;
    for (const foot of this.feet) {
      if (!positionOf(this.creature, foot.bone, this.scratch)) continue;
      const { x, y, z } = this.scratch;
      const height = y - BONE_BY_NAME[foot.bone]!.head[1] - world.terrainHeight(x, z);
      if (!Number.isNaN(foot.last)) foot.fall += (Math.max(-40, Math.min(40, (foot.last - y) / dt)) - foot.fall) * Math.min(1, dt * 12);
      foot.last = y;
      if (foot.fall < -1) foot.armed = true;
      if (!foot.armed || foot.fall < 2 || height < 0.4 || height / foot.fall > SWELL_LEAD) continue;
      foot.armed = false;
      const distance = this.mixer.distanceTo(this.scratch);
      if (distance > 45) continue;
      const lead = height / foot.fall;
      this.mixer.play('stepAir', { track: this.boneTracker(foot.bone), part: foot.bone, skip: Math.max(0, SWELL_LEAD - lead), gain: -9 + 13 * ramp(distance, 40, 7) });
    }
  }

  /** The loudest joint of each size gets that size's continuous grind; a joint that starts to move speaks once. */
  private grinds(dt: number, alive: boolean): void {
    const { mixer } = this;
    const best: Record<string, Joint | null> = { grindHuge: null, grindLarge: null, grindSmall: null };
    for (const joint of this.joints) {
      const own = joint.frame.angularVelocity, parent = joint.parent?.angularVelocity;
      const relative = Math.hypot(own.x - (parent?.x ?? 0), own.y - (parent?.y ?? 0), own.z - (parent?.z ?? 0));
      joint.speed += (relative - joint.speed) * Math.min(1, dt * 9);
      if (joint.armed && joint.speed > 0.16) {
        joint.armed = false;
        mixer.play('grind', {
          track: this.boneTracker(joint.bone), part: joint.bone, gain: -8 + 10 * ramp(joint.speed, 0.16, 0.9) + 3 * (joint.size - 1),
          rate: 1.25 - 0.25 * joint.size, throughBody: mixer.contact > 0.5,
        });
      } else if (joint.speed < 0.05) joint.armed = true;
      const current = best[joint.loop];
      if (!current || joint.speed * joint.size > current.speed * current.size) best[joint.loop] = joint;
    }
    for (const name of LOOP_NAMES) {
      const joint = best[name];
      if (!joint) continue;
      const effort = alive ? ramp(joint.speed, 0.03, 0.8) : 0;
      positionOf(this.creature!, joint.bone, this.scratch);
      mixer.loop(name, effort ** 0.8, { position: this.scratch, part: joint.bone, rate: 0.82 + 0.4 * effort, time: 0.12 });
    }
  }

  private breathe({ creature, dt, stage }: AudioState, alive: boolean): void {
    if (dt <= 0) return;
    const flow = (creature.breath - this.breathBefore) / dt;
    this.breathBefore = creature.breath;
    // `breath` is how full the chest is, so its slope is the air moving. Ignore jumps from resets.
    if (Math.abs(flow) < 5) this.breathFlow += (flow - this.breathFlow) * Math.min(1, dt * 6);
    const present = alive && stage !== 'choice' && stage !== 'leave' && stage !== 'remain' ? 1 : 0;
    const strength = (0.55 + 0.45 * creature.distress) * present;
    const inward = clamp01(this.breathFlow / 0.4), outward = clamp01(-this.breathFlow / 0.4);
    const rate = 0.92 + 0.25 * creature.distress;
    this.mixer.loop('breathIn', inward ** 0.8 * strength, { position: creature.headPosition, part: 'head', rate, time: 0.3 });
    this.mixer.loop('breathOut', outward ** 0.8 * strength, { position: creature.headPosition, part: 'head', rate, time: 0.3 });
  }

  private sweepHands(dt: number): void {
    if (dt <= 0 || !this.creature) return;
    for (const hand of this.hands) {
      if (!positionOf(this.creature, hand.bone, this.scratch)) continue;
      const { x, y, z } = this.scratch;
      if (hand.last) {
        const speed = Math.hypot(x - hand.last.x, y - hand.last.y, z - hand.last.z) / dt;
        hand.speed += (Math.min(speed, 60) - hand.speed) * Math.min(1, dt * 10);
        const distance = this.mixer.distanceTo(this.scratch);
        if (hand.speed > 11 && distance < 45) {
          // Full force is for a hand that really nearly had you.
          this.mixer.play('handSweep', { track: this.boneTracker(hand.bone), part: hand.bone, gain: -14 + 6 * ramp(hand.speed, 11, 26) + 11 * ramp(distance, 26, 5), rate: 0.85 + 0.3 * ramp(hand.speed, 11, 26), skip: 0.35 });
          if (distance < 9) this.nearMiss(distance, 9);
        }
      }
      hand.last ??= { x, y, z };
      Object.assign(hand.last, { x, y, z });
    }
  }

  /** Metal and sinew complaining on their own, more often the worse it feels. */
  private stress({ dt, creature }: AudioState, alive: boolean): void {
    this.nextStress -= dt * (1 + 3 * creature.distress);
    if (this.nextStress > 0 || !alive || this.mixer.life < 0.7) return;
    const { picker } = this.mixer;
    this.nextStress = picker.between(7, 22);
    const [bone] = JOINTS[Math.floor(picker.between(0, JOINTS.length))]!;
    this.complain(picker.between(0, 1) < 0.45 ? 'bronze' : 'root', bone, -5 + 5 * creature.distress);
  }

  private nearMiss(distance: number, reach: number): void {
    this.danger = 1;
    if (distance < reach * 0.8 && this.stage !== 'silence') this.onNearMiss();
  }

  private bind(creature: CreatureView): void {
    this.creature = creature;
    this.joints = [];
    for (const [bone, loop, size] of JOINTS) {
      const frame = frameOf(creature, bone);
      if (frame) this.joints.push({ bone, loop, size, frame, parent: frameOf(creature, BONE_BY_NAME[bone]!.parent!), speed: 0, armed: true });
    }
  }

  private readonly headTracker = (out: Point) => {
    if (this.creature) Object.assign(out, { x: this.creature.headPosition.x, y: this.creature.headPosition.y, z: this.creature.headPosition.z });
  };

  private readonly trackers = new Map<string, (out: Point) => void>();
  private boneTracker(bone: string): (out: Point) => void {
    let tracker = this.trackers.get(bone);
    if (!tracker) this.trackers.set(bone, (tracker = (out) => { if (this.creature) positionOf(this.creature, bone, out); }));
    return tracker;
  }
}

/** Views under construction throw for bones they do not have yet; sound should not take the game down for that. */
function frameOf(creature: CreatureView, bone: string): MovingFrame | null {
  try {
    return creature.frame(bone) ?? null;
  } catch {
    return null;
  }
}
function matrixOf(creature: CreatureView, bone: string): Matrix4 | null {
  try {
    return creature.boneMatrix(bone) ?? null;
  } catch {
    return null;
  }
}
function positionOf(creature: CreatureView, bone: string, out: Point): boolean {
  const matrix = matrixOf(creature, bone);
  if (!matrix) return false;
  transform(matrix, 0, 0, 0, out);
  return true;
}
function transform({ elements: m }: Matrix4, x: number, y: number, z: number, out: Point): void {
  out.x = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!;
  out.y = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!;
  out.z = m[2]! * x + m[6]! * y + m[10]! * z + m[14]!;
}

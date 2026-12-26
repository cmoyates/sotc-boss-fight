import type { AudioState, EventBus, SurfaceMaterial } from '../contracts';
import { Breathing, type BreathStage } from './breathing';
import type { Mixer } from './mixer';
import { approach, clamp01, ramp } from './propagation';
import type { LoopName, SoundName } from './soundMap';

const FOOTSTEP: Record<SurfaceMaterial, SoundName> = {
  grass: 'stepGrass', earth: 'stepEarth', sand: 'stepSand', rock: 'stepRock', paving: 'stepPaving', water: 'stepShallows',
  stone: 'stepRock', moss: 'stepMoss', bronze: 'stepBronze', root: 'stepWood', wood: 'stepWood', bone: 'stepRock',
};
const GRAB: Partial<Record<SurfaceMaterial, SoundName>> = {
  moss: 'grabSoft', root: 'grabSoft', wood: 'grabSoft', grass: 'grabSoft', earth: 'grabSoft', bronze: 'grabBronze',
};
const SLIDE: Partial<Record<SurfaceMaterial, LoopName>> = {
  grass: 'slideGrass', earth: 'slideSoft', sand: 'slideSoft', moss: 'slideSoft', water: 'slideWater',
};
const SLIDES: LoopName[] = ['slideStone', 'slideGrass', 'slideSoft', 'slideWater'];

/** Landing speeds in m/s: an ordinary jump comes down at about 7.5, a tumble begins near 21. */
const ORDINARY_LANDING = 7.5, HEAVY_LANDING = 13, TUMBLE = 21;
/** Hops closer together than this lose their puff of air. */
const HOP_SECONDS = 1.4;
const HEAVE_TAKES = 3;
const BREATHS = [
  { sound: 'Gentle', gain: -4, length: 1.35, rest: 1.5 },
  { sound: 'Effort', gain: -2, length: 0.7, rest: 0.26 },
  { sound: 'Exhausted', gain: -1, length: 0.52, rest: 0.1 },
  { sound: 'Exhausted', gain: 3, length: 0.42, rest: 0 },
] as const satisfies Record<BreathStage, object>;

export class PlayerSounds {
  private readonly breathing = new Breathing();
  private lastJump = -10;
  private hops = 0;
  private heaving = 0;
  private breathTimer = 1;
  private inhaling = true;
  private sliding: LoopName | null = null;
  private rustleTimer = 0;
  private clothTimer = 1;
  private lastDraw = 0;
  private drawSpeed = 0;
  private readonly unsubscribe: (() => void)[];

  constructor(private readonly mixer: Mixer, events: EventBus) {
    this.unsubscribe = [
      events.on('player/footstep', ({ material, speed }) => {
        const effort = ramp(speed, 1, 9);
        mixer.play(FOOTSTEP[material], { gain: -5 + 8 * effort, rate: 0.97 + 0.08 * effort });
      }),
      events.on('player/jump', ({ power }) => {
        const now = mixer.context.currentTime;
        this.hops = now - this.lastJump < HOP_SECONDS ? Math.min(this.hops + 1, 3) : 0;
        this.lastJump = now;
        mixer.play('jump', { gain: -3 + 4 * clamp01(power) - 3 * this.hops });
        if ((power > 0.7 && !this.hops) || this.breathing.stage >= 2) mixer.play('effort', { gain: -8 });
      }),
      events.on('player/land', ({ material, impact, rolled }) => {
        const soft = material === 'moss' || material === 'grass' ? -5 : 0;
        if (rolled) mixer.play('roll', { gain: soft });
        else if (impact > HEAVY_LANDING) mixer.play('landHeavy', { gain: -3 + 7 * ramp(impact, HEAVY_LANDING, TUMBLE) });
        else mixer.play('landLight', { gain: -9 + 4 * ramp(impact, 3, ORDINARY_LANDING) + 7 * ramp(impact, ORDINARY_LANDING, HEAVY_LANDING) });
        mixer.play(FOOTSTEP[material], { gain: 2, delay: 0.01 });
        if (material === 'water' && impact > 4) {
          mixer.play('splash', { gain: -8 + 9 * ramp(impact, 4, 16) });
        }
      }),
      events.on('player/grab', ({ material, oneHanded }) => {
        mixer.play(GRAB[material] ?? 'grabStone', { gain: oneHanded ? 2 : 0 });
        if (oneHanded) mixer.play('effort', { delay: 0.05, gain: -3 });
      }),
      events.on('player/gripLost', ({ cause = 'slip' }) => this.gripLost(cause)),
      events.on('player/slide', ({ material, active }) => { this.sliding = active ? SLIDE[material] ?? 'slideStone' : null; }),
      events.on('player/hurt', ({ severity }) => mixer.play('effort', { gain: 5 * clamp01(severity), rate: 0.94 })),
      events.on('player/heave', ({ progress }) => {
        // Three sets of takes: hardly moving, moving, almost out. Each pull is worth more than the one before.
        const set = Math.min(2, Math.floor(progress * 3));
        const variant = set * HEAVE_TAKES + mixer.picker.next(`heave${set}`, HEAVE_TAKES);
        this.heaving = mixer.play('heave', { variant, gain: -2 + 5 * progress, rate: 1 - 0.05 * progress });
        mixer.duck('heave', 0.5 + 0.5 * progress, 0.28);
      }),
      events.on('creature/stayDrawn', () => this.stopHeaving(0.08)),
      events.on('player/practiceDrawn', () => {
        this.stopHeaving(0.08);
        mixer.play('spikeFree', { variant: 1, gain: -6, rate: 1.18 });
      }),
      events.on('player/splash', ({ strength, footstep }) => {
        // The animator also emits splash on every wet stride. Its slap and spray are already in the step.
        if (!footstep) mixer.play('splash', { gain: -6 + 8 * clamp01(strength) });
      }),
    ];
  }

  update(state: AudioState): void {
    const { player, creature, dt } = state;
    const { mixer } = this;
    const speed = player.velocity.length();
    if (this.heaving && player.mode !== 'draw') this.stopHeaving(0.12);
    const relativeSpeed = player.relativeVelocity.length();

    for (const name of SLIDES) {
      const active = this.sliding === name && player.mode === 'slide';
      const pace = ramp(relativeSpeed, 1.5, 14);
      mixer.loop(name, active ? 0.35 + 0.65 * pace : 0, { rate: 0.85 + 0.4 * pace, time: active ? 0.05 : 0.12 });
    }

    // The spike sounds only while it actually moves.
    const progress = Math.max(creature.drawProgress.knee % 1, creature.drawProgress.shoulder % 1, creature.drawProgress.crown % 1, creature.drawProgress.tongue % 1);
    if (dt > 0) this.drawSpeed = approach(this.drawSpeed, Math.max(0, progress - this.lastDraw) / dt, dt, 0.12);
    this.lastDraw = progress;
    mixer.loop('spikeSlide', player.mode === 'draw' ? ramp(this.drawSpeed, 0.01, 0.35) : 0, { rate: 0.8 + 0.5 * progress, time: 0.06 });

    // Cloth: air over the ribbons, whether you move or the wind does.
    const airspeed = Math.hypot(speed, state.wind * 7);
    mixer.loop('clothStream', ramp(airspeed, 5, 26) ** 1.2, { rate: 0.8 + 0.6 * ramp(airspeed, 4, 28), time: 0.2 });
    // At rest the bed already carries the wind. Repeated loose folds can read as another breathing cycle.
    const moving = ramp(relativeSpeed, 0.5, 5);
    this.clothTimer -= dt * (0.65 + 1.85 * moving) * ramp(airspeed, 1.5, 16);
    if (this.clothTimer <= 0) {
      this.clothTimer = mixer.picker.between(0.5, 2.6);
      mixer.play('cloth', { gain: -12 + 6 * moving + 8 * ramp(airspeed, 3, 20) });
    }

    this.rustleTimer -= dt * ramp(relativeSpeed, 0.5, 7);
    if (this.rustleTimer <= 0 && player.mode === 'ground' && state.grassNearby > 0.35) {
      this.rustleTimer = mixer.picker.between(0.24, 0.42);
      mixer.play('rustle', { gain: -7 + 8 * ramp(relativeSpeed, 1, 8) * state.grassNearby });
    }

    this.breathe(state, relativeSpeed);
  }

  dispose(): void {
    this.unsubscribe.forEach((off) => off());
  }

  private stopHeaving(fade: number): void {
    if (this.heaving) this.mixer.stop(this.heaving, fade);
    this.heaving = 0;
  }

  /** Four ways to lose hold, told apart by what the hand and the lungs do. */
  private gripLost(cause: 'slip' | 'thrown' | 'drawBroken' | 'exhausted'): void {
    const { mixer } = this;
    if (cause === 'slip') mixer.play('slip', { gain: -5 }); // one hand: a scrape, and the other still holds
    else if (cause === 'thrown') {
      mixer.play('slip', { gain: 2, rate: 1.12 });
      mixer.play('cloth', { gain: 7, delay: 0.05 });
      mixer.play('effort', { gain: 3, delay: 0.06 });
    } else if (cause === 'drawBroken') {
      this.stopHeaving(0.06);
      mixer.play('grabBronze', { gain: 3, rate: 0.84 }); // the spike knocks back against its socket
      mixer.play('slip', { gain: -3, delay: 0.03 });
      mixer.play('effort', { delay: 0.12 });
    } else {
      mixer.play('breathExhaustedOut', { gain: 3 }); // the breath goes first, then the fingers
      mixer.play('slip', { gain: -2, rate: 0.88, delay: 0.09 });
      this.breathTimer = 0.55;
      this.inhaling = true;
    }
  }

  private breathe({ player, dt, stage: encounter }: AudioState, speed: number): void {
    const { mixer, breathing } = this;
    const running = player.mode === 'ground' ? 0.5 * ramp(speed, 5, 10) : 0;
    const climbing = player.mode === 'climb' || player.mode === 'hang' ? 0.28 : player.mode === 'draw' ? 0.6 : 0;
    const before = breathing.stage;
    breathing.update(player.stamina, Math.max(running, climbing), dt);
    if (player.mode === 'dead' || player.mode === 'draw') return; // the heave already includes the breath
    // A stage begins with a breath of its own, at once: it is the only warning there is.
    if (breathing.stage > before) {
      this.inhaling = true;
      this.breathTimer = Math.min(this.breathTimer, 0.12);
    }
    this.breathTimer -= dt;
    if (this.breathTimer > 0) return;

    const stage = breathing.sounding;
    // When everything has stopped, so has this: a held breath, until effort forces it out.
    if ((mixer.life < 0.2 || encounter === 'leave') && stage === 0 && speed < 0.5) return;
    const { sound, gain, length, rest } = BREATHS[stage];
    const inward = this.inhaling;
    this.inhaling = !inward;
    if (breathing.stage >= 2) mixer.duck('gasp', breathing.stage === 3 ? 1 : 0.6);
    mixer.play(`breath${sound}${inward ? 'In' : 'Out'}`, { gain: gain + 2 * breathing.exertion + (breathing.stage ? 3 : 0), rate: stage === 3 ? 1.07 : 1 });
    // At the very end the voice comes with it.
    if (stage === 3 && !inward && mixer.picker.between(0, 1) < 0.45) mixer.play('effort', { gain: -5 });
    this.breathTimer = length * mixer.picker.between(0.9, 1.14) + (inward ? 0.05 : rest * mixer.picker.between(0.6, 1.3));
  }
}

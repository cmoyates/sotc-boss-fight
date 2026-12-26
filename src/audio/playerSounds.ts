import type { AudioState, EventBus, SurfaceMaterial } from '../contracts';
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

/** Landing speed in m/s (gravity is 19.6): a small hop is about 6, a two-storey drop 14. */
const HEAVY_LANDING = 11;

export class PlayerSounds {
  private exertion = 0;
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
        mixer.play('jump', { gain: -3 + 4 * clamp01(power) });
        if (power > 0.6 || this.exertion > 0.6) mixer.play('effort', { gain: -7 });
      }),
      events.on('player/land', ({ material, impact, rolled }) => {
        if (rolled) mixer.play('roll');
        else if (impact > HEAVY_LANDING) mixer.play('landHeavy', { gain: 5 * ramp(impact, HEAVY_LANDING, 20) });
        else mixer.play('landLight', { gain: -7 + 8 * ramp(impact, 2, HEAVY_LANDING) });
        mixer.play(FOOTSTEP[material], { gain: 2, delay: 0.01 });
        if (material === 'water') mixer.play('splash', { gain: -4 + 5 * ramp(impact, 3, 12) });
      }),
      events.on('player/grab', ({ material, oneHanded }) => {
        mixer.play(GRAB[material] ?? 'grabStone', { gain: oneHanded ? 2 : 0 });
        if (oneHanded) mixer.play('effort', { delay: 0.05, gain: -3 });
      }),
      events.on('player/gripLost', () => {
        mixer.play('slip');
        mixer.play('effort', { delay: 0.1 });
      }),
      events.on('player/slide', ({ material, active }) => { this.sliding = active ? SLIDE[material] ?? 'slideStone' : null; }),
      events.on('player/hurt', ({ severity }) => mixer.play('effort', { gain: 5 * clamp01(severity), rate: 0.94 })),
      events.on('player/heave', ({ progress }) => mixer.play('heave', { gain: -2 + 4 * progress, rate: 1 - 0.06 * progress })),
      events.on('player/splash', ({ strength }) => mixer.play('splash', { gain: -6 + 8 * clamp01(strength) })),
    ];
  }

  update(state: AudioState): void {
    const { player, creature, dt } = state;
    const { mixer } = this;
    const speed = player.velocity.length();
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
    this.clothTimer -= dt * 2.5 * ramp(airspeed, 1.5, 16); // no wind, no cloth
    if (this.clothTimer <= 0) {
      this.clothTimer = mixer.picker.between(0.5, 2.6);
      mixer.play('cloth', { gain: -6 + 8 * ramp(airspeed, 3, 20) });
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

  private breathe({ player, dt }: AudioState, speed: number): void {
    const { mixer } = this;
    const running = player.mode === 'ground' ? 0.5 * ramp(speed, 5, 10) : 0;
    const climbing = player.mode === 'climb' || player.mode === 'hang' ? 0.3 : player.mode === 'draw' ? 0.75 : 0;
    const target = clamp01(Math.max(running, climbing, 0.95 * (1 - player.stamina), player.strain));
    // Out of breath quickly, back in breath slowly.
    this.exertion = approach(this.exertion, target, dt, target > this.exertion ? 2.2 : 7);
    if (player.mode === 'dead') return;
    this.breathTimer -= dt;
    if (this.breathTimer > 0) return;

    const level = this.exertion;
    // When everything has stopped, so has this: a held breath, until effort forces it out.
    if (mixer.life === 0 && level < 0.33 && speed < 0.5) return;
    const strength = level < 0.33 ? 'Gentle' : level < 0.7 ? 'Effort' : 'Exhausted';
    const inward = this.inhaling;
    this.inhaling = !inward;
    mixer.play(`breath${strength}${inward ? 'In' : 'Out'}`, { gain: strength === 'Gentle' ? -4 + 10 * level : -3 + 5 * level });
    // Breaths have a rest after the out, which vanishes with effort.
    const length = { Gentle: 1.35, Effort: 0.68, Exhausted: 0.47 }[strength];
    this.breathTimer = length * mixer.picker.between(0.92, 1.12) + (inward ? 0.05 : { Gentle: 1.5, Effort: 0.22, Exhausted: 0.06 }[strength]);
  }
}

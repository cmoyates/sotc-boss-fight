import { Vector3 } from 'three';
import type { EventBus, GameStage, InputFrame } from '../contracts';
import { windState } from '../core/wind';
import type { Creature, Stay as StayName } from '../creature';
import { BONE_BY_NAME, STAYS, STAY_TRAVEL } from '../creature/anatomy';
import type { Sky } from '../render/sky';
import type { Pipeline } from '../render/pipeline';
import { globals } from '../render/globals';
import { Atmosphere } from '../render/atmosphere';
import type { CreatureVisual } from '../world/creatureVisual';
import { Weather, type WeatherInput } from '../world/weather';
import type { PlayerSystem, Stay } from './playerSystem';
import type { PracticeStay } from './practice';
import type { Ruin } from './ruin';

const ease = (value: number, target: number, rate: number, dt: number) => value + (target - value) * (1 - Math.exp(-rate * dt));
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** Seconds the eye stays shut after each strike. The last one is never answered. */
const LULL = [24, 15, 9];
/** How long the opening eye waits for the next strike before the bell-ringer has, in effect, walked away. */
const PATIENCE = 26;
/** Seconds of stillness that count as having knelt. */
const SETTLE = 1.2;
/** Which loose masonry falls when each stay comes out. */
const PLATES: Record<string, string> = { knee: 'plate_shin', shoulder: 'plate_back' };

export interface Places { spawn: Vector3; spawnYaw: number }

/** Seconds from the moment the eye is in sight until it is open, and how long it waits in the silence to be seen. */
const EYE_OPENS = 20, PATIENCE_OF_THE_EYE = 62;

/**
 * The arc of the encounter. It never scripts the creature: it hands the player the stays, watches what has been drawn,
 * and turns the sky, the wind and the light to match. Everything here is a function of the drawn stays and of time.
 */
export class Encounter {
  stage: GameStage = 'arrival';
  stageTime = 0;
  private readonly stays: Stay[];
  private readonly tongue: Stay;
  private readonly bell = new Vector3();
  private readonly scratch = new Vector3();
  /** Seconds the surrendered creature has knelt without sinking further. The bell's tongue is offered only after it settles. */
  private kneeling = 0; private pelvisHeight = 0;
  private moon = 0; private stir = 0; private strikes = 0; private sinceStrike = 0; private interactWasDown = false; private afterTolls = 0;
  /** Seconds of black still owed; the game reads `finished` to begin again. */
  fade = 0; finished = false;
  /** How far the lids have closed over the picture itself, 0 to 1. */
  private lids = 0;
  /** Read by the renderer, and later by the sound of rain and wind. */
  readonly weather = new Weather();
  private readonly atmosphere: Atmosphere;
  private readonly weatherInput: WeatherInput = { stage: 'arrival', stageTime: 0, drawn: 0, distress: 0, eyeOpen: 0 };
  private skyIsStale = false;
  /** 0 is black, 1 is the full picture: the valley comes up out of the dark when the game starts. */
  arrival = 1; arrivalSeconds = 1;

  constructor(
    private readonly events: EventBus, private readonly creature: Creature, private readonly player: PlayerSystem,
    private readonly visual: CreatureVisual, private readonly pipeline: Pipeline, private readonly places: Places,
    private readonly practice: PracticeStay | null, private readonly ruin: Ruin,
  ) {
    const { view } = creature;
    this.atmosphere = new Atmosphere(pipeline);
    this.stays = STAYS.map((spec) => ({
      name: spec.name, frame: view.frame(spec.bone), localPosition: new Vector3(...spec.pos).sub(new Vector3(...BONE_BY_NAME[spec.bone]!.head)),
      localDirection: new Vector3(...spec.dir).normalize(), length: STAY_TRAVEL, progress: 0,
    }));
    this.tongue = { name: 'tongue', frame: view.frame('tongue'), localPosition: new Vector3(0, -7.6, 0.75), localDirection: new Vector3(0, -0.55, 0.83).normalize(), length: 2.4, progress: 0 };
    player.setStays(this.available());
    player.onDraw = (name) => {
      if (name === 'practice') {
        if (this.practice!.stay.progress >= 1) {
          this.practice!.drawn(this.ruin);
          events.emit('player/practiceDrawn', { position: this.practice!.stay.localPosition });
          player.setStays(this.available());
        }
        return;
      }
      const stay = name === 'tongue' ? this.tongue : this.stays.find((s) => s.name === name)!;
      if (stay.progress >= 1) { this.creature.setDrawn(name as StayName); player.setStays(this.available()); } else this.creature.pullStay(name as StayName, stay.progress);
    };
    events.on('creature/notice', () => { if (this.stage === 'arrival' || this.stage === 'indifference') this.enter('noticed'); });
    events.on('creature/toll', () => { if (this.stage === 'arrival') this.enter('indifference'); });
    events.on('creature/stayDrawn', ({ name }) => {
      const prefix = PLATES[name];
      if (prefix) for (const plate of [...visual.plates.keys()]) if (plate.startsWith(prefix)) visual.breakPlate(plate);
      if (name === 'tongue') this.enter('silence'); else this.enter(this.count === 3 ? 'surrender' : 'struggle');
    });
  }
  get count(): number { const { drawn } = this.creature.view; return +drawn.knee + +drawn.shoulder + +drawn.crown; }
  private available(): Stay[] {
    const left = this.stays.filter((stay) => stay.progress < 1); if (this.practice && this.practice.stay.progress < 1) left.push(this.practice.stay);
    return this.stage === 'surrender' && this.tongueOffered && this.tongue.progress < 1 ? [this.tongue] : left;
  }
  get tongueOffered(): boolean { return this.kneeling > SETTLE; }

  enter(stage: GameStage): void {
    if (stage === this.stage) return;
    this.stage = stage; this.stageTime = 0;
    this.player.setStays(this.available());
    this.events.emit('game/stage', { stage });
  }

  private sense(): WeatherInput {
    const { weatherInput: input } = this;
    input.stage = this.stage; input.stageTime = this.stageTime; input.drawn = this.count; input.distress = this.creature.view.distress; input.eyeOpen = this.moon;
    return input;
  }

  /** Development only: arrive at a later part of the encounter with the world in the right state. */
  jump(stage: GameStage, drawn?: StayName[]): void {
    const wanted: Partial<Record<GameStage, StayName[]>> = { struggle: ['knee'], surrender: ['knee', 'shoulder', 'crown'], silence: ['knee', 'shoulder', 'crown', 'tongue'], choice: ['knee', 'shoulder', 'crown', 'tongue'] };
    for (const name of drawn ?? wanted[stage] ?? []) { const stay = name === 'tongue' ? this.tongue : this.stays.find((s) => s.name === name)!; if (stay.progress < 1) { stay.progress = 1; this.creature.setDrawn(name); } }
    if (stage === 'choice') this.moon = 1;
    this.enter(stage);
    this.weather.settle(this.sense()); this.skyIsStale = true;
  }

  step(dt: number, input: InputFrame): void {
    this.stageTime += dt; this.practice?.step(dt); this.weather.step(dt, this.sense());
    const { view } = this.creature, position = this.player.view.position;
    if (this.stage === 'surrender') {
      // It walks to the water first. Until it has knelt there, the bell stays out of reach.
      const height = view.boneMatrix('pelvis').elements[13]!, offered = this.tongueOffered;
      this.kneeling = view.mood === 'surrender' && Math.abs(height - this.pelvisHeight) < 0.6 * dt ? this.kneeling + dt : offered ? this.kneeling : 0;
      this.pelvisHeight = height;
      if (offered !== this.tongueOffered || this.stageTime < 0.1) this.player.setStays(this.available());
    }
    if (this.stage === 'silence') {
      // The eye waits until it can be seen. The body it belonged to may stand in the way, and then the light behind it is all there is, for a while.
      if (this.watched > 1.2 || this.stageTime > PATIENCE_OF_THE_EYE) this.opening += dt;
      else if (this.stageTime > 20) this.watched = this.seesMoon(position) ? this.watched + dt : 0;
      if (this.opening > EYE_OPENS + 2) this.enter('choice');
    }
    const pressed = input.interact && !this.interactWasDown; this.interactWasDown = input.interact; this.sinceStrike += dt;
    if (this.stage === 'choice' || this.stage === 'remain') {
      this.bell.setFromMatrixPosition(view.boneMatrix('bell'));
      const near = this.creature.bellFallen && Math.hypot(this.bell.x - position.x, this.bell.z - position.z) < 9.5;
      const listening = this.stage === 'choice' || (this.strikes <= LULL.length && this.sinceStrike > 4);
      if (near && pressed && listening) this.strike();
      else if (this.stage === 'choice' && this.stageTime > 4 && this.places.spawn.distanceTo(position) < 9 && this.homeFor(dt) > (this.seesMoon(position) ? 0.4 : 9)) this.enter('leave');
      else if (this.stage === 'remain' && this.strikes <= LULL.length && this.sinceStrike > LULL[this.strikes - 1]! + PATIENCE) this.enter('choice');
    }
    if (this.stage === 'remain' && this.strikes > LULL.length) {
      // The dark comes down over the work, and in the dark the work goes on.
      this.fade = Math.min(1, this.fade + (this.sinceStrike > 7 ? dt / 9 : 0));
      if (this.fade >= 1 && this.sinceStrike > 19 + this.afterTolls * 7 && this.afterTolls < 2) { this.afterTolls++; this.events.emit('world/bellStruck', { position: this.bell.clone() }); }
      this.title(this.sinceStrike, 31, 43, false);
    }
    if (this.stage === 'leave') {
      // The valley breathes in, and then the one who looks through these eyes blinks: heavy once, and then shut.
      const t = this.stageTime; this.lids = 0.62 * smooth(10.9, 12.0, t) - 0.3 * smooth(12.1, 12.8, t) + 0.68 * smooth(12.95, 13.3, t);
      if (t > 13.3) { this.fade = 1; this.title(t, 17, 43, true); }
    }
  }
  private strike(): void {
    this.strikes++; this.sinceStrike = 0;
    this.events.emit('world/bellStruck', { position: this.bell.clone() });
    this.enter('remain');
  }
  /** In the dark, the name. Then it is over, and the valley remembers how. */
  private title(time: number, from: number, until: number, eyeOpen: boolean): void {
    if (time > from && !this.titled) {
      this.titled = true;
      this.events.emit('game/title', { eyeOpen });
      this.onTitle?.(eyeOpen);
    }
    if (time > until) this.finished = true;
  }
  /** Whether nothing stands between a head at this place and the moon. Set by the game. */
  seesMoon: (feet: Vector3) => boolean = () => true;
  private watched = 0; private opening = 0; private home = 0;
  /** Seconds spent at home. Whoever stands there with the eye before them is soon done, whoever is behind a stone gets time to come out. */
  private homeFor(dt: number): number { return this.home += dt; }
  /** How much something asks to be looked at. The kneeling giant, by whoever is on the ground before it; and the eye, from before the lids part, so that nobody has their back to it. */
  get regard(): number { return this.stage === 'surrender' ? (this.regardsCreature ? smooth(1, 4, this.stageTime) * (1 - smooth(SETTLE + 1, SETTLE + 6, this.kneeling)) : 0) : this.stage === 'silence' ? smooth(0, 1.5, this.opening) : this.stage === 'choice' ? 1 - smooth(5, 10, this.stageTime) : this.stage === 'leave' ? smooth(0.5, 3, this.stageTime) : 0; }
  get regardsCreature(): boolean { return this.stage === 'surrender' && this.player.view.mode === 'ground' && this.player.view.support?.frame == null; }
  private titled = false;
  onTitle: ((eyeOpen: boolean) => void) | null = null;

  /** Wind, sky and light. The wind is the creature's breath: it swells and falls with it and stops when it stops. */
  render(dt: number, sky: Sky): void {
    if (this.arrival < 1) this.arrival = Math.min(1, this.arrival + dt / this.arrivalSeconds);
    this.practice?.render();
    const { view } = this.creature, over = this.stage === 'silence' || this.stage === 'choice' || this.stage === 'leave', t = this.stageTime;
    const breath = 0.86 + 0.24 * Math.sin(view.breath * Math.PI * 2) + 0.45 * view.distress;
    const inhale = this.stage === 'leave' ? smooth(1.2, 11, t) : 0;
    const wind = this.stage === 'silence' ? breath * (1 - smooth(3, 22, t)) : this.stage === 'leave' ? -1.25 * inhale : over ? 0 : this.stage === 'remain' ? 0.46 * smooth(4, 14, this.sinceStrike) * (1 - this.moon * 1.5) : breath;
    // At the very end the valley breathes in: every blade and ribbon leans towards the open eye.
    windState.strength = ease(windState.strength, wind, over ? 1.6 : 0.9, dt);
    sky.cloudSpeed = this.weather.state.fall * Math.max(-1, Math.min(1, windState.strength * 1.1));
    const reopening = this.strikes > LULL.length ? 0 : 0.62 * smooth(0, PATIENCE, this.sinceStrike - (LULL[this.strikes - 1] ?? 0));
    const opening = this.stage === 'silence' ? smooth(4, EYE_OPENS, this.opening) : this.stage === 'choice' || this.stage === 'leave' ? 1 : 0;
    if (this.stage === 'choice' || this.stage === 'leave') this.moon = ease(this.moon, 1, 0.7, dt);
    else if (this.stage === 'remain') this.moon = this.sinceStrike < 3 ? this.moon : ease(this.moon, reopening, 0.55, dt);
    else this.moon = opening;
    this.stir = ease(this.stir, over ? 1 : this.count * 0.27, 0.22, dt);
    sky.uniforms.uMoonOpen.value = this.moon; sky.uniforms.uMoonStir.value = this.stir;
    // The pupil finds the only warm thing left in the valley, slowly.
    const gaze = sky.uniforms.uMoonGaze.value as Vector3, p = this.player.view.renderPosition;
    this.scratch.set(Math.max(-1, Math.min(1, p.x / 260)) * 0.9, -0.55, this.moon > 0.5 ? 0.105 + 0.11 * inhale : 0.15); gaze.lerp(this.scratch, 1 - Math.exp(-dt * 0.5 * this.moon));
    globals.uDread.value = this.moon;
    this.visual.lamp = ease(this.visual.lamp, this.stage === 'silence' ? 1 - smooth(1, 13, t) : over || this.stage === 'remain' ? 0 : 1, 3, dt);
    this.pipeline.fade = (1 - this.fade) * this.arrival; this.pipeline.lids = this.lids;
    this.atmosphere.update(dt, this.weather.state, windState.strength);
    if (this.skyIsStale) { sky.rebuild(); this.skyIsStale = false; }
  }
}

import { Vector3 } from 'three';
import type { EventBus, GameStage, InputFrame } from '../contracts';
import { windState } from '../core/wind';
import type { Creature, Stay as StayName } from '../creature';
import { BONE_BY_NAME, STAYS } from '../creature/anatomy';
import type { Sky } from '../render/sky';
import type { Pipeline } from '../render/pipeline';
import { globals } from '../render/globals';
import type { CreatureVisual } from '../world/creatureVisual';
import type { PlayerSystem, Stay } from './playerSystem';

const ease = (value: number, target: number, rate: number, dt: number) => value + (target - value) * (1 - Math.exp(-rate * dt));
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** Which loose masonry falls when each stay comes out. */
const PLATES: Record<string, string> = { knee: 'plate_shin', shoulder: 'plate_back' };

export interface Places { spawn: Vector3; spawnYaw: number }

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
  private moon = 0; private stir = 0; private ringing = 0; private struck = false;
  /** Seconds of black still owed; the game reads `finished` to begin again. */
  fade = 0; finished = false;

  constructor(
    private readonly events: EventBus, private readonly creature: Creature, private readonly player: PlayerSystem,
    private readonly visual: CreatureVisual, private readonly pipeline: Pipeline, private readonly places: Places,
  ) {
    const { view } = creature;
    this.stays = STAYS.map((spec) => ({
      name: spec.name, frame: view.frame(spec.bone), localPosition: new Vector3(...spec.pos).sub(new Vector3(...BONE_BY_NAME[spec.bone]!.head)),
      localDirection: new Vector3(...spec.dir).normalize(), length: spec.length, progress: 0,
    }));
    this.tongue = { name: 'tongue', frame: view.frame('tongue'), localPosition: new Vector3(0, -7.6, 0.75), localDirection: new Vector3(0, -0.55, 0.83).normalize(), length: 2.4, progress: 0 };
    player.setStays([...this.stays]);
    player.onDraw = (name) => {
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
    const left = this.stays.filter((stay) => stay.progress < 1);
    return this.stage === 'surrender' && this.tongue.progress < 1 ? [this.tongue] : left;
  }

  enter(stage: GameStage): void {
    if (stage === this.stage) return;
    this.stage = stage; this.stageTime = 0;
    this.player.setStays(this.available());
    this.events.emit('game/stage', { stage });
  }

  /** Development only: arrive at a later part of the encounter with the world in the right state. */
  jump(stage: GameStage): void {
    const wanted: Partial<Record<GameStage, StayName[]>> = { struggle: ['knee'], surrender: ['knee', 'shoulder', 'crown'], silence: ['knee', 'shoulder', 'crown', 'tongue'], choice: ['knee', 'shoulder', 'crown', 'tongue'] };
    for (const name of wanted[stage] ?? []) { const stay = name === 'tongue' ? this.tongue : this.stays.find((s) => s.name === name)!; if (stay.progress < 1) { stay.progress = 1; this.creature.setDrawn(name); } }
    if (stage === 'choice') this.moon = 1;
    this.enter(stage);
  }

  step(dt: number, input: InputFrame): void {
    this.stageTime += dt;
    const { view } = this.creature, position = this.player.view.position;
    if (this.stage === 'surrender' && this.stageTime < 0.1) this.player.setStays(this.available());
    if (this.stage === 'silence' && this.stageTime > 46) this.enter('choice');
    if (this.stage === 'choice') {
      this.bell.setFromMatrixPosition(view.boneMatrix('bell'));
      const near = Math.hypot(this.bell.x - position.x, this.bell.z - position.z) < 9.5;
      if (near && input.interact && !this.struck) { this.struck = true; this.ringing = 1; this.events.emit('world/bellStruck', { position: this.bell.clone() }); this.enter('remain'); }
      else if (this.stageTime > 4 && this.places.spawn.distanceTo(position) < 7) this.enter('leave');
    }
    if (this.stage === 'remain' && this.stageTime > 34) this.fade = Math.min(1, this.fade + dt / 7);
    if (this.stage === 'leave' && this.stageTime > 9) this.fade = Math.min(1, this.fade + dt * (this.stageTime > 13 ? 12 : 0));
    if (this.fade >= 1 && this.stageTime > (this.stage === 'remain' ? 46 : 20)) this.finished = true;
  }

  /** Wind, sky and light. The wind is the creature's breath: it swells and falls with it and stops when it stops. */
  render(dt: number, sky: Sky): void {
    const { view } = this.creature, over = this.stage === 'silence' || this.stage === 'choice' || this.stage === 'leave', t = this.stageTime;
    const breath = 0.86 + 0.24 * Math.sin(view.breath * Math.PI * 2) + 0.45 * view.distress;
    const wind = this.stage === 'silence' ? breath * (1 - smooth(3, 22, t)) : over ? 0 : this.stage === 'remain' ? 0.42 * smooth(5, 16, t) : breath;
    windState.strength = ease(windState.strength, wind, over ? 1.6 : 0.9, dt);
    sky.cloudSpeed = Math.min(1, windState.strength * 1.1);
    const opening = this.stage === 'silence' ? smooth(27, 45, t) : this.stage === 'choice' || this.stage === 'leave' ? 1 : this.stage === 'remain' ? 1 - smooth(3, 13, t) : 0;
    this.moon = this.stage === 'choice' || this.stage === 'leave' ? ease(this.moon, 1, 0.7, dt) : opening;
    this.stir = ease(this.stir, over ? 1 : this.count * 0.27, 0.22, dt);
    sky.uniforms.uMoonOpen.value = this.moon; sky.uniforms.uMoonStir.value = this.stir;
    // The pupil finds the only warm thing left in the valley, slowly.
    const gaze = sky.uniforms.uMoonGaze.value as Vector3, p = this.player.view.renderPosition;
    this.scratch.set(Math.max(-1, Math.min(1, p.x / 260)) * 0.9, -0.55, this.moon > 0.5 ? 0.105 : 0.15); gaze.lerp(this.scratch, 1 - Math.exp(-dt * 0.5 * this.moon));
    globals.uDread.value = this.moon;
    this.visual.lamp = ease(this.visual.lamp, this.stage === 'silence' ? 1 - smooth(1, 13, t) : over || this.stage === 'remain' ? 0 : 1, 3, dt);
    this.pipeline.grade.x = ease(this.pipeline.grade.x, this.moon * 0.42, 1, dt);
    this.pipeline.fade = 1 - this.fade;
    this.ringing *= Math.exp(-dt * 0.08);
  }
}

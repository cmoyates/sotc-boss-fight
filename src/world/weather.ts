import { Vector3 } from 'three';
import type { GameStage } from '../contracts';

/**
 * The weather is the creature's mood. A pure function of the encounter, eased in fixed steps so that every run is the same;
 * the renderer, and later the sound, only read it.
 */
export interface WeatherState {
  /** 0 = the open afternoon, 1 = a closed storm deck. */
  cloud: number;
  /** Thickness of the air, 1 = the golden haze of the start. */
  haze: number;
  /** How many drops are in the air, 0..1. */
  rain: number;
  /** How fast they fall: 1 in the open, 0 when everything has stopped and they hang. */
  fall: number;
  /** Swell of the present squall, 0..1. */
  squall: number;
  /** Film of water on everything, 0..1. Comes quickly, dries slowly. */
  wetness: number;
  /** Water standing in the hollows, 0..1. Slower than the film both ways. */
  puddles: number;
  /** 1 = gold, 0 = cold daylight. */
  warmth: number;
  /** Share of the sun that is left, and of the light that comes from the open eye. */
  sun: number; eye: number;
}

export interface WeatherInput {
  stage: GameStage; stageTime: number;
  /** Stays drawn out of the body, 0..3. */
  drawn: number;
  /** 0..1, the creature's own. */
  distress: number;
  /** How far the eye is open, 0..1. */
  eyeOpen: number;
}

type Target = Pick<WeatherState, 'cloud' | 'haze' | 'rain' | 'squall' | 'warmth'>;

const clamp = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
/** Squalls come in trains: a slow swell carrying shorter gusts. Never quite silent, never quite regular. */
export const squallAt = (time: number) => clamp(0.52 + 0.34 * Math.sin(time * 0.21 - 0.6) + 0.26 * Math.sin(time * 0.083 + 1.1) + 0.12 * Math.sin(time * 0.67));

/** What the sky is heading for. */
export function weatherTarget({ stage, stageTime, drawn, distress }: WeatherInput): Target {
  switch (stage) {
    case 'arrival': return { cloud: 0, haze: 1, rain: 0, squall: 0, warmth: 1 };
    case 'indifference': return { cloud: 0.04, haze: 0.95, rain: 0, squall: 0, warmth: 0.95 };
    case 'noticed': return { cloud: 0.20, haze: 0.85, rain: 0, squall: 0, warmth: 0.75 };
    case 'struggle': {
      const squall = clamp(squallAt(stageTime) + 0.35 * distress);
      // After the first stay the cloud gathers and the sun comes through in shafts. After the second it breaks.
      if (drawn < 2) return { cloud: 0.60, haze: 1.05, rain: 0.20 * smooth(40, 110, stageTime) * squall, squall: squall * 0.5, warmth: 0.32 };
      return { cloud: 0.94, haze: 1.25, rain: 0.45 + 0.55 * squall, squall, warmth: 0 };
    }
    case 'surrender': return { cloud: 0.80, haze: 1.15, rain: 0.42 - 0.20 * smooth(5, 80, stageTime), squall: 0, warmth: 0.18 };
    case 'silence': return { cloud: 0.86, haze: 0.9, rain: 0.34, squall: 0, warmth: 0.05 };
    case 'choice': case 'leave': return { cloud: 0.86, haze: 0.8, rain: 0.34, squall: 0, warmth: 0 };
    // It breathes again, and what hung in the air comes down. Then the evening clears.
    case 'remain': return { cloud: 0.42, haze: 1, rain: 0.30 * (1 - smooth(5, 30, stageTime)), squall: 0, warmth: 0.8 };
  }
}

/** Seconds in which most of a change happens. */
const PACE: Record<keyof Target, number> = { cloud: 26, haze: 22, rain: 9, squall: 5, warmth: 24 };
/** Seconds of full rain that soak dry stone, and that dry it again. */
const SOAK = 14, DRY = 210, FILL = 75, DRAIN = 320;

export class Weather {
  readonly state: WeatherState = { cloud: 0, haze: 1, rain: 0, fall: 1, squall: 0, wetness: 0, puddles: 0, warmth: 1, sun: 1, eye: 0 };
  /** Development only: values that stay where they are put. */
  held: Partial<WeatherState> | null = null;

  step(dt: number, input: WeatherInput): void {
    const { state } = this, target = weatherTarget(input);
    this.still(input);
    for (const key of ['cloud', 'haze', 'rain', 'squall', 'warmth'] as const) {
      // A change in density would create or erase drops in midair.
      const elapsed = key === 'rain' ? dt * state.fall : dt;
      // Rain comes out of a sky that has closed first.
      const aim = key === 'rain' && input.stage === 'struggle' ? target.rain * smooth(0.66, 0.88, state.cloud + (input.drawn < 2 ? 0.3 : 0)) : target[key];
      state[key] += (aim - state[key]) * (1 - Math.exp((-2.2 * elapsed) / PACE[key]));
    }
    // Nothing soaks in and nothing dries while the world is stopped.
    const running = state.fall * dt;
    state.wetness = clamp(state.wetness + running * (Math.min(1, state.rain * 2.2) * (1.02 - state.wetness) * (3 / SOAK) - (state.rain < 0.05 ? 1 / DRY : 0)));
    state.puddles = clamp(state.puddles + running * (state.rain * (1.05 - state.puddles) * (2.4 / FILL) - (state.rain < 0.05 ? 1 / DRAIN : 0)));
    if (this.held) Object.assign(state, this.held);
  }

  /** Everything that follows from the moment alone: what hangs still, and which of the two lights is burning. */
  private still({ stage, stageTime, eyeOpen }: WeatherInput): void {
    const { state } = this;
    state.fall = stage === 'silence' ? 1 - smooth(4, 21, stageTime) : stage === 'choice' || stage === 'leave' ? 0 : stage === 'remain' ? smooth(0.2, 2.4, stageTime) : 1;
    if (stage === 'remain' && eyeOpen > 0.3) state.fall = 1 - smooth(0.3, 0.6, eyeOpen);
    // The sun is gone before the other light comes: there is never a moment with two shadows.
    state.sun = 1 - smooth(0.0, 0.26, eyeOpen); state.eye = smooth(0.26, 0.95, eyeOpen);
  }

  /** Arrive in the middle of the story: the sky has had all the time it needed. */
  settle(input: WeatherInput): void {
    const { state } = this, late = { ...input, stageTime: Math.max(input.stageTime, 60) };
    Object.assign(state, weatherTarget(late)); this.still(input);
    const soaked = input.drawn >= 2 || input.stage === 'silence' || input.stage === 'choice' || input.stage === 'leave' || input.stage === 'remain';
    state.wetness = soaked ? 1 : clamp(state.rain * 3); state.puddles = soaked ? 0.85 : clamp(state.rain * 1.5);
    if (this.held) Object.assign(state, this.held);
  }
}

const GOLD = new Vector3(8.6, 6.5, 4.25), DAYLIGHT = new Vector3(6.9, 6.7, 6.3), EYELIGHT = new Vector3(3.5, 4.15, 3.75);
/** Light on the ground from whichever of the two is burning. */
export function keyLight(state: WeatherState, out: Vector3): Vector3 {
  if (state.eye > 0) return out.copy(EYELIGHT).multiplyScalar(state.eye);
  return out.copy(DAYLIGHT).lerp(GOLD, state.warmth).multiplyScalar(state.sun * (1 - 0.35 * smooth(0.6, 1, state.cloud)));
}

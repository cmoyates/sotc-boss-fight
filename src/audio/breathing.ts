/** The player's breath is the stamina display. There is no other, so its stages must be impossible to confuse. */
import { approach, clamp01 } from './propagation';

/** 0 calm, 1 working (half gone), 2 failing (a quarter left), 3 about to fall (a tenth). */
export type BreathStage = 0 | 1 | 2 | 3;
const ENTER: readonly number[] = [0.5, 0.25, 0.1];
/** Each stage is left only well above where it was entered. */
const LEAVE: readonly number[] = [0.98, 0.6, 0.3];

export class Breathing {
  stage: BreathStage = 0;
  /** 0..1 within and across stages, for level and pace. */
  exertion = 0;

  update(stamina: number, bodyEffort: number, dt: number): void {
    let stage: number = this.stage;
    while (stage < 3 && stamina <= ENTER[stage]!) stage++;
    while (stage > 0 && stamina >= LEAVE[stage - 1]!) stage--;
    this.stage = stage as BreathStage;
    // Running or hauling makes breath work too, but only spent stamina can make it fail.
    const target = clamp01(Math.max(Math.min(bodyEffort, 0.6), stage ? 0.3 + 0.7 * (1 - stamina) : 0));
    this.exertion = approach(this.exertion, target, dt, target > this.exertion ? 1.6 : 5);
  }

  get sounding(): BreathStage {
    return Math.max(this.stage, this.exertion > 0.33 ? 1 : 0) as BreathStage;
  }
}

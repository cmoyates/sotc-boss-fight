import { Spring, clamp } from './ik';
import type { Brain } from './brain';

export type Zone = 'leg' | 'hips' | 'arm' | 'back' | 'crown';
export function zone(name: string): Zone {
  if (/foot|toes|shin/.test(name)) return 'leg';
  if (/Arm|forearm|hand|thumb|finger/.test(name)) return 'arm';
  if (/head|neck|yoke/.test(name)) return 'crown';
  if (/clav|chest|spine2/.test(name)) return 'back';
  return 'hips';
}

// Drive a finite stroke against inertia, reverse when the joint actually
// crosses its travel limit, and brake to rest even if contact is interrupted.
class Stroke extends Spring {
  private direction = 1;
  step(dt: number, strength: number) {
    if (!strength) {
      this.direction = 1;
      return this.update(0, dt, 6, 1, 18);
    }
    if (this.direction * this.value > 0.33) this.direction *= -1;
    return this.update(this.direction * 0.86, dt, 8, 0.76, strength);
  }
}

export class Resistance {
  readonly hips = new Stroke();
  readonly roll = new Stroke();
  readonly bow = new Stroke();
  readonly knee = new Stroke();
  readonly arm = new Stroke();
  active = false;

  step(dt: number, brain: Brain) {
    const { view, elapsed, anticipation, location } = brain;
    const time = elapsed - anticipation;
    this.active = brain.defending && time > 0 && time < 3.3;
    const part = this.active ? zone(location) : null;
    const force = 16 + 6 * clamp(view.distress);
    this.hips.step(dt, part === 'hips' ? force : 0);
    this.roll.step(dt, part === 'back' ? force : 0);
    this.bow.step(dt, part === 'crown' ? force : 0);
    this.knee.step(dt, part === 'leg' ? force : 0);
    this.arm.step(dt, part === 'arm' ? force : 0);
  }
}

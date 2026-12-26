import { Spring, clamp, smooth } from './ik';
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

type Stay = 'knee' | 'shoulder' | 'crown';

// The socket pulls against a yielding stay. Reverse the force at each
// centre crossing, so the strain lasts long enough to brace against.
export class Spasm {
  private time = Infinity;
  private torn = false;
  private readonly displacement = new Spring();
  readonly recoil = new Spring();
  site: Stay = 'knee';
  get active() { return this.time < (this.torn ? 1.5 : 2.7); }
  get warning() { return this.torn ? 0 : smooth(this.time / 0.65) * (1 - smooth((this.time - 0.8) / 0.55)); }
  get value() { return this.displacement.value; }

  begin(site: Stay, torn = false) {
    this.site = site;
    this.time = 0;
    this.torn = torn;
  }

  step(dt: number) {
    this.time += dt;
    // Losing the back stay releases the chest forward, away from the
    // loosening shaft. Leave room for the climber to fall past the ribs.
    this.recoil.update(this.torn && this.site === 'shoulder' && this.time < 1.1 ? 0.34 : 0, dt, 4, 0.95, 1.55);
    const age = this.time - (this.torn ? 0 : 0.8);
    const spring = this.displacement;
    if (!this.active || age <= 0) {
      spring.update(0, dt, 6, 1, 18);
      return;
    }
    // A short first thrust seeds the swing. Brake against the pin and
    // drive back the other way at its neutral position.
    const force = this.torn ? 27 : 21;
    const direction = age < 0.17 ? 1 : -Math.sign(spring.value);
    spring.velocity += dt * (force * direction - spring.velocity * 0.41);
    spring.value += spring.velocity * dt;
  }
}

export class Resistance {
  readonly spasm = new Spasm();
  readonly hips = new Stroke();
  readonly roll = new Stroke();
  readonly bow = new Stroke();
  readonly knees = { L: new Stroke(), R: new Stroke() };
  bowScale = 0.043;
  readonly arm = new Stroke();
  active = false;

  step(dt: number, brain: Brain) {
    const { view, elapsed, anticipation, location } = brain;
    this.spasm.step(dt);
    const time = elapsed - anticipation;
    const duration = brain.guarding && view.mood === 'reach' ? 4.7 : 3.3;
    this.active = brain.defending && !this.spasm.active && time > 0 && time < duration;
    const part = this.active ? zone(location) : null;
    const force = 16 + 6 * clamp(view.distress);
    this.hips.step(dt, part === 'hips' ? force : 0);
    const upperArm = part === 'arm' && location.startsWith('upperArm');
    this.roll.step(dt, part === 'back' ? Math.max(19, force) : upperArm ? 18 : 0);
    this.bow.step(dt, part === 'crown' ? (location === 'head' ? Math.min(force, brain.guarding ? 15 : 21) : force) : 0);
    // Let the first joint settle in place if a grip transfers mid-stroke.
    if (part === 'crown') this.bowScale = brain.guarding && location === 'head' ? 0.034 : 0.043;
    this.knees.L.step(dt, part === 'leg' && brain.side === 'L' ? force : 0);
    this.knees.R.step(dt, part === 'leg' && brain.side === 'R' ? force : 0);
    this.arm.step(dt, part === 'arm' ? force : 0);
  }
}

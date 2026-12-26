import { Vector3 } from 'three';
import { clamp, DEG2RAD, DampedOscillator } from './spring';

export interface ShakeOutput {
  /** Radians */
  pitch: number;
  /** Radians */
  yaw: number;
  /** Radians (strictly bounded well below 3 deg) */
  roll: number;
  /** Metres vertical micro-jolt */
  offsetY: number;
}

interface PendingImpulse {
  delay: number;
  strength: number;
  dirSign: number;
}

/**
 * Physically filtered rotational camera shake (footsteps, collapses, tolls) plus
 * subtle low-frequency handheld breathing. Typical footsteps stay below 0.6 deg.
 */
export class CameraShake {
  private readonly pitchOsc = new DampedOscillator();
  private readonly yawOsc = new DampedOscillator();
  private readonly rollOsc = new DampedOscillator();
  private readonly bounceOsc = new DampedOscillator();
  private readonly pending: PendingImpulse[] = [];

  private breathTime = 0;
  private impulseCount = 0;

  readonly output: ShakeOutput = { pitch: 0, yaw: 0, roll: 0, offsetY: 0 };

  reset(): void {
    this.pitchOsc.reset();
    this.yawOsc.reset();
    this.rollOsc.reset();
    this.bounceOsc.reset();
    this.pending.length = 0;
    this.output.pitch = 0;
    this.output.yaw = 0;
    this.output.roll = 0;
    this.output.offsetY = 0;
  }

  /**
   * Queue a distance-attenuated, ground-wave-delayed rotational impulse.
   * `strength`: ~0.6 for normal creature footstep, ~1.5 for collapse.
   */
  addImpulse(worldPosition: Vector3, strength: number, listenerPosition: Vector3): void {
    if (strength <= 1e-4) return;
    const dist = listenerPosition.distanceTo(worldPosition);
    // Inverse-square rolloff with 30 m half-amplitude reference so footsteps read across the meadow.
    const atten = 1 / (1 + (dist / 30) * (dist / 30));
    const eff = strength * atten;
    if (eff < 0.015) return;

    // Ground seismic wave (~210 m/s), capped so distant steps still feel connected.
    const delay = Math.min(0.38, dist / 210);
    const dirSign = (this.impulseCount++ & 1) === 0 ? 1 : -1;
    if (this.pending.length >= 16) this.pending.shift();
    this.pending.push({ delay, strength: Math.min(2.0, eff), dirSign });
  }

  step(dt: number, comfortScale: number): Readonly<ShakeOutput> {
    if (dt <= 0) return this.output;
    this.breathTime += dt;

    for (let i = this.pending.length - 1; i >= 0; i--) {
      const p = this.pending[i]!;
      p.delay -= dt;
      if (p.delay <= 0) {
        this.applyImpulseNow(p.strength, p.dirSign);
        this.pending.splice(i, 1);
      }
    }

    // Natural low-frequency damped resonance: ~2.6-3.8 Hz with healthy damping (zeta ~0.42).
    const pitchShake = this.pitchOsc.step(20.5, 0.42, dt);
    const yawShake = this.yawOsc.step(17.2, 0.46, dt);
    const rollShake = this.rollOsc.step(15.0, 0.48, dt);
    const bounceShake = this.bounceOsc.step(22.0, 0.45, dt);

    // Slow organic handheld breathing (~0.07 deg amplitude, irrational frequencies so it never loops visibly).
    const t = this.breathTime;
    const breathPitch = (Math.sin(t * 0.93) * 0.65 + Math.sin(t * 0.41 + 1.2) * 0.35) * (0.065 * DEG2RAD);
    const breathYaw = (Math.sin(t * 0.67 + 0.7) * 0.6 + Math.sin(t * 0.29 + 2.4) * 0.4) * (0.055 * DEG2RAD);
    const breathRoll = Math.sin(t * 0.51 + 1.9) * (0.045 * DEG2RAD);
    const breathY = Math.sin(t * 0.93 + 0.4) * 0.012;

    const scale = clamp(comfortScale, 0, 1);
    const breathScale = 0.25 + 0.75 * scale;

    // Hard safety clamps: typical footsteps stay < 0.6 deg, extreme collapses stay < 1.35 deg.
    this.output.pitch = clamp(pitchShake * scale + breathPitch * breathScale, -1.4 * DEG2RAD, 1.4 * DEG2RAD);
    this.output.yaw = clamp(yawShake * scale + breathYaw * breathScale, -1.1 * DEG2RAD, 1.1 * DEG2RAD);
    this.output.roll = clamp(rollShake * scale + breathRoll * breathScale, -1.2 * DEG2RAD, 1.2 * DEG2RAD);
    this.output.offsetY = clamp(bounceShake * scale + breathY * breathScale, -0.14, 0.14);
    return this.output;
  }

  private applyImpulseNow(strength: number, dirSign: number): void {
    // At strength=0.65 (typical close creature footstep), peak pitch deflection is ~0.35-0.48 deg (< 0.6 deg).
    const baseAngle = 0.52 * DEG2RAD * strength;
    this.pitchOsc.impulse(-baseAngle * 16.5);
    this.yawOsc.impulse(dirSign * baseAngle * 7.5);
    this.rollOsc.impulse(dirSign * baseAngle * 9.5);
    this.bounceOsc.impulse(-0.045 * strength * 18.0);
  }
}

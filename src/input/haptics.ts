import type { EventBus } from '../contracts';
import type { PlayerView } from '../contracts';
import type { SettingsStore } from '../ui/settings';
import { Vector3 } from 'three';

export interface DualRumbleEffect {
  startDelay: number;
  duration: number;
  weakMagnitude: number;
  strongMagnitude: number;
}

export interface VibrationActuatorLike {
  playEffect?(type: 'dual-rumble', params: DualRumbleEffect): Promise<string> | void;
  pulse?(value: number, duration: number): Promise<boolean> | void;
  reset?(): Promise<string> | void;
}

export interface HapticGamepadLike {
  vibrationActuator?: VibrationActuatorLike | null;
  hapticActuators?: ReadonlyArray<VibrationActuatorLike>;
}

export interface HapticsOptions {
  events: EventBus;
  settings: SettingsStore;
  getGamepad?: () => HapticGamepadLike | null;
}

export interface HapticsUpdateContext {
  player: Pick<PlayerView, 'position' | 'strain'>;
  paused: boolean;
}

export interface HapticsOutput {
  strong: number;
  weak: number;
}

export interface HapticsSystem {
  update(dt: number, ctx: HapticsUpdateContext): void;
  trigger(params: {
    strong: number;
    weak: number;
    attack?: number;
    hold?: number;
    decay: number;
    delay?: number;
  }): void;
  getCurrentOutput(): Readonly<HapticsOutput>;
  dispose(): void;
}

interface ActivePulse {
  delay: number;
  elapsed: number;
  attack: number;
  hold: number;
  decay: number;
  strong: number;
  weak: number;
}

const clamp01 = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 1 : v);

/** Soft saturation curve so overlapping impulses add feel without harsh clipping or fighting. */
function softMix(sum: number): number {
  if (sum <= 0) return 0;
  return clamp01(1 - Math.exp(-sum * 1.35));
}

function findDefaultGamepad(): HapticGamepadLike | null {
  if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return null;
  const pads = navigator.getGamepads();
  for (let i = 0; i < pads.length; i++) {
    const p = pads[i];
    if (p && p.connected) return p as unknown as HapticGamepadLike;
  }
  return null;
}

/**
 * Dual-rumble haptics mixer driven by the game EventBus + player grip strain.
 * All impulses pass through a single envelope mixer and shut off cleanly while paused.
 */
export function createHaptics(options: HapticsOptions): HapticsSystem {
  const { events, settings } = options;
  const getGamepad = options.getGamepad ?? findDefaultGamepad;

  const pulses: ActivePulse[] = [];
  const listenerPos = new Vector3();
  const output: HapticsOutput = { strong: 0, weak: 0 };

  let strainPhase = 0;
  let lastSentStrong = 0;
  let lastSentWeak = 0;
  let sendCooldown = 0;
  let wasPaused = false;
  let isPaused = false;

  const trigger: HapticsSystem['trigger'] = ({
    strong,
    weak,
    attack = 0.012,
    hold = 0.02,
    decay,
    delay = 0,
  }) => {
    if (isPaused) return;
    if (strong <= 1e-4 && weak <= 1e-4) return;
    // Cap pool size so extreme storms never allocate unboundedly.
    if (pulses.length >= 32) pulses.shift();
    pulses.push({
      delay: Math.max(0, delay),
      elapsed: 0,
      attack: Math.max(0.001, attack),
      hold: Math.max(0, hold),
      decay: Math.max(0.01, decay),
      strong: clamp01(strong),
      weak: clamp01(weak),
    });
  };

  /** Distance attenuation and seismic/acoustic travel delay. */
  const distanceAtten = (worldPos: Vector3, refDist: number, waveSpeed: number, maxDelay = 0.45) => {
    const dist = listenerPos.distanceTo(worldPos);
    const scale = 1 / (1 + (dist / refDist) * (dist / refDist));
    const delay = Math.min(maxDelay, dist / waveSpeed);
    return { scale, delay };
  };

  const unsubs: Array<() => void> = [];

  unsubs.push(
    events.on('creature/footstep', (e) => {
      const { scale, delay } = distanceAtten(e.position, 32, 185, 0.42);
      const amp = clamp01(e.impact * scale);
      if (amp < 0.02) return;
      trigger({
        strong: amp * 0.9,
        weak: amp * 0.35,
        attack: 0.025,
        hold: 0.055,
        decay: 0.28 + amp * 0.14,
        delay,
      });
    }),
  );

  unsubs.push(
    events.on('creature/handImpact', (e) => {
      const { scale, delay } = distanceAtten(e.position, 28, 195, 0.38);
      const amp = clamp01(e.impact * scale);
      if (amp < 0.02) return;
      trigger({
        strong: amp * 0.85,
        weak: amp * 0.45,
        attack: 0.018,
        hold: 0.045,
        decay: 0.24,
        delay,
      });
    }),
  );

  unsubs.push(
    events.on('creature/collapse', (e) => {
      const { scale, delay } = distanceAtten(e.position, 55, 175, 0.48);
      const amp = clamp01(0.35 + 0.65 * scale);
      trigger({
        strong: amp * 1.0,
        weak: amp * 0.65,
        attack: 0.04,
        hold: 0.25,
        decay: 0.95,
        delay,
      });
    }),
  );

  // Struck by hand, the bell comes back up the arm: a crack, then the long beating hum of the bronze.
  unsubs.push(
    events.on('world/bellStruck', (e) => {
      const { scale } = distanceAtten(e.position, 14, 120, 0.5);
      if (scale < 0.02) return;
      trigger({ strong: scale, weak: scale, attack: 0.004, hold: 0.05, decay: 0.18 });
      for (let i = 0; i < 6; i++) trigger({ strong: scale * 0.55 * 0.7 ** i, weak: scale * 0.42 * 0.74 ** i, attack: 0.12, hold: 0.06, decay: 0.34, delay: 0.16 + i * 0.42 });
    }),
  );

  unsubs.push(
    events.on('world/debrisImpact', (e) => {
      const { scale, delay } = distanceAtten(e.position, 9, 70, 0.4), amp = clamp01(Math.min(1, (e.mass / 6000) ** 0.35 * (e.speed / 12)) * scale);
      if (amp < 0.06) return;
      trigger({ strong: amp * 0.8, weak: amp * 0.35, attack: 0.006, hold: 0.02, decay: 0.12 + amp * 0.12, delay });
    }),
  );

  unsubs.push(
    events.on('creature/toll', (e) => {
      const { scale, delay } = distanceAtten(e.position, 95, 340, 0.65);
      const amp = clamp01(e.strength * (0.22 + 0.78 * scale));
      if (amp < 0.02) return;
      trigger({
        strong: amp * 0.65,
        weak: amp * 0.5,
        attack: 0.06,
        hold: 0.22,
        decay: 1.35,
        delay,
      });
    }),
  );

  unsubs.push(
    events.on('player/land', (e) => {
      const rollFactor = e.rolled ? 0.52 : 1.0;
      const amp = clamp01((e.impact - 3) / 18) * rollFactor; // impact is in m/s
      if (amp < 0.03) return;
      trigger({
        strong: amp * 0.72,
        weak: amp * 0.48,
        attack: 0.008,
        hold: 0.018,
        decay: 0.14 + amp * 0.08,
      });
    }),
  );

  unsubs.push(
    events.on('player/grab', (e) => {
      const hardBoost = e.oneHanded ? 1.25 : 1.0;
      const matBoost = e.material === 'stone' || e.material === 'rock' || e.material === 'bone' ? 1.15 : 0.85;
      const amp = clamp01(0.32 * hardBoost * matBoost);
      trigger({
        strong: amp * 0.35,
        weak: amp * 0.78,
        attack: 0.005,
        hold: 0.015,
        decay: 0.08,
      });
    }),
  );

  unsubs.push(
    events.on('player/gripLost', ({ cause = 'slip' }) => {
      // Fingers scrape off, arms fade out, a throw hits, a broken draw snaps.
      trigger({
        slip: { strong: 0.2, weak: 0.7, attack: 0.008, hold: 0.05, decay: 0.2 },
        exhausted: { strong: 0.14, weak: 0.45, attack: 0.09, hold: 0.08, decay: 0.4 },
        thrown: { strong: 0.72, weak: 0.5, attack: 0.005, hold: 0.05, decay: 0.22 },
        drawBroken: { strong: 0.6, weak: 0.85, attack: 0.004, hold: 0.02, decay: 0.12 },
      }[cause]);
    }),
  );

  unsubs.push(
    events.on('player/heave', (e) => {
      const p = clamp01(e.progress);
      trigger({
        strong: 0.38 + p * 0.55,
        weak: 0.28 + p * 0.5,
        attack: 0.02,
        hold: 0.07,
        decay: 0.24,
      });
    }),
  );

  unsubs.push(
    events.on('creature/stayDrawn', () => {
      trigger({
        strong: 0.95,
        weak: 0.8,
        attack: 0.03,
        hold: 0.18,
        decay: 0.65,
      });
    }),
  );

  const sendToGamepad = (strong: number, weak: number, force = false) => {
    const pad = getGamepad();
    if (!pad) return;
    const actuator = pad.vibrationActuator ?? pad.hapticActuators?.[0];
    if (!actuator) return;

    const changed = Math.abs(strong - lastSentStrong) > 0.02 || Math.abs(weak - lastSentWeak) > 0.02;
    if (!force && !changed && sendCooldown > 0) return;

    lastSentStrong = strong;
    lastSentWeak = weak;
    sendCooldown = 0.045; // Refresh actuator before the 90 ms command expires.

    try {
      if (strong <= 0.001 && weak <= 0.001) {
        if (typeof actuator.reset === 'function') {
          void actuator.reset();
        } else if (typeof actuator.playEffect === 'function') {
          void actuator.playEffect('dual-rumble', {
            startDelay: 0,
            duration: 16,
            strongMagnitude: 0,
            weakMagnitude: 0,
          });
        }
        return;
      }

      if (typeof actuator.playEffect === 'function') {
        void actuator.playEffect('dual-rumble', {
          startDelay: 0,
          duration: 95,
          strongMagnitude: clamp01(strong),
          weakMagnitude: clamp01(weak),
        });
      } else if (typeof actuator.pulse === 'function') {
        void actuator.pulse(clamp01(Math.max(strong, weak)), 95);
      }
    } catch {
      // Ignore browser permission/disconnect races on Gamepad vibrationActuator.
    }
  };

  return {
    trigger,

    update(dt: number, ctx: HapticsUpdateContext): void {
      listenerPos.copy(ctx.player.position);
      isPaused = ctx.paused;

      if (ctx.paused) {
        output.strong = 0;
        output.weak = 0;
        if (!wasPaused) {
          pulses.length = 0;
          sendToGamepad(0, 0, true);
          wasPaused = true;
        }
        return;
      }
      wasPaused = false;

      if (sendCooldown > 0) sendCooldown -= dt;

      const intensity = settings.get().hapticsIntensity;
      let strongSum = 0;
      let weakSum = 0;

      // Advance all active one-shot envelopes.
      for (let i = pulses.length - 1; i >= 0; i--) {
        const p = pulses[i]!;
        if (p.delay > 0) {
          p.delay -= dt;
          if (p.delay > 0) continue;
          p.elapsed = -p.delay;
          p.delay = 0;
        } else {
          p.elapsed += dt;
        }

        const total = p.attack + p.hold + p.decay;
        if (p.elapsed >= total) {
          pulses.splice(i, 1);
          continue;
        }

        let env: number;
        if (p.elapsed < p.attack) {
          env = p.elapsed / p.attack;
        } else if (p.elapsed < p.attack + p.hold) {
          env = 1;
        } else {
          const decayT = (p.elapsed - p.attack - p.hold) / p.decay;
          // Quadratic release feels natural in eccentric-mass rumble motors.
          env = (1 - decayT) * (1 - decayT);
        }

        strongSum += p.strong * env;
        weakSum += p.weak * env;
      }

      // Continuous grip strain tremor bed from player.strain (0..1).
      const strain = clamp01(ctx.player.strain);
      if (strain > 0.12) {
        const s = (strain - 0.12) / 0.88;
        strainPhase += dt * (9 + s * 16);
        const pulseWave = 0.65 + 0.35 * Math.sin(strainPhase);
        weakSum += s * s * 0.52 * pulseWave;
        strongSum += s * s * 0.24 * (0.5 + 0.5 * Math.sin(strainPhase * 0.45));
      }

      output.strong = softMix(strongSum) * intensity;
      output.weak = softMix(weakSum) * intensity;

      sendToGamepad(output.strong, output.weak);
    },

    getCurrentOutput(): Readonly<HapticsOutput> {
      return output;
    },

    dispose(): void {
      for (const unsub of unsubs) unsub();
      unsubs.length = 0;
      pulses.length = 0;
      output.strong = 0;
      output.weak = 0;
      sendToGamepad(0, 0, true);
    },
  };
}

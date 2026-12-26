/** How sound travels in the valley. Pure functions, no WebAudio. */

export const SPEED_OF_SOUND = 343;
/** Through stone and bronze it is practically at once. */
const SPEED_IN_STONE = 3600;

export const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
/** 0 at `from`, 1 at `to`, linear between; works in either direction. */
export const ramp = (x: number, from: number, to: number) => clamp01((x - from) / (to - from));
export const decibels = (db: number) => 10 ** (db / 20);
/** One step of exponential smoothing, frame-rate independent. */
export const approach = (current: number, target: number, dt: number, timeConstant: number) =>
  target + (current - target) * Math.exp(-dt / timeConstant);

export function propagationDelay(distance: number, contact = 0): number {
  const throughAir = distance / SPEED_OF_SOUND;
  return throughAir + (distance / SPEED_IN_STONE - throughAir) * clamp01(contact);
}

/** Inverse distance beyond `reference`, eased to exactly zero at `maximum` so voices can be dropped without a step. */
export function distanceGain(distance: number, reference: number, rolloff: number, maximum: number): number {
  if (distance >= maximum) return 0;
  const inverse = reference / (reference + rolloff * Math.max(0, distance - reference));
  const edge = ramp(distance, maximum, maximum * 0.7);
  return inverse * edge * edge * (3 - 2 * edge);
}

/** What is left of a sound behind something solid: half the level, and nothing much above 900 Hz. */
export const OCCLUDED_LEVEL = 0.5;
const OCCLUDED_CUTOFF = 900;

/** Lowpass cutoff (Hz) for air absorption: open nearby, about 5 kHz at 150 m, 1.4 kHz at half a kilometre. */
export function airCutoff(distance: number, occlusion = 0): number {
  const air = 19000 / (1 + (Math.max(0, distance) / 70) ** 1.32);
  return Math.max(160, air * Math.min(1, OCCLUDED_CUTOFF / air) ** clamp01(occlusion));
}

/** The further away, the more of what you hear is the valley answering. */
export const reverbSend = (distance: number, base: number) => base * (0.35 + 0.65 * ramp(distance, 0, 160));

/** Equal-power pair [fading out, fading in]. */
export function crossfade(amount: number): [number, number] {
  const angle = (clamp01(amount) * Math.PI) / 2;
  return [Math.cos(angle), Math.sin(angle)];
}

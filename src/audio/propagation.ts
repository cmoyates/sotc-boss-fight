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

/** Lowpass cutoff (Hz) for air absorption: open nearby, about 5 kHz at 150 m, 1.4 kHz at half a kilometre. */
export function airCutoff(distance: number, occlusion = 0): number {
  const air = 19000 / (1 + (Math.max(0, distance) / 70) ** 1.32);
  return Math.max(160, air * (1 - 0.86 * clamp01(occlusion)));
}

/** The further away, the more of what you hear is the valley answering. */
export const reverbSend = (distance: number, base: number) => base * (0.35 + 0.65 * ramp(distance, 0, 160));

/** Equal-power pair [fading out, fading in]. */
export function crossfade(amount: number): [number, number] {
  const angle = (clamp01(amount) * Math.PI) / 2;
  return [Math.cos(angle), Math.sin(angle)];
}

interface Point { x: number; y: number; z: number }

/** 0..1: how much a body of `radius` around `centre` stands between two points. Zero when either end touches the body. */
export function bodyOcclusion(from: Point, to: Point, centre: Point, radius: number): number {
  const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
  const lengthSquared = dx * dx + dy * dy + dz * dz;
  if (lengthSquared < 1) return 0;
  const along = ((centre.x - from.x) * dx + (centre.y - from.y) * dy + (centre.z - from.z) * dz) / lengthSquared;
  if (along <= 0 || along >= 1) return 0;
  const length = Math.sqrt(lengthSquared);
  if (along * length < radius || (1 - along) * length < radius) return 0;
  const miss = Math.hypot(from.x + dx * along - centre.x, from.y + dy * along - centre.y, from.z + dz * along - centre.z);
  return ramp(miss, radius * 1.3, radius * 0.5);
}

/**
 * One wind for everything. The GLSL and TypeScript versions must stay identical.
 * Wind blows from the north-west and is scaled by `strength`, which follows the creature's breath and falls to 0 at the end.
 */
export const WIND_DIRECTION = { x: 0.64, z: 0.77 };

export const windState = {
  time: 0,
  /** Overall multiplier. 1 = normal afternoon. */
  strength: 1,
  /** Radial gust from a toll or a footstep: x, z, radius, amplitude. */
  gustX: 0, gustZ: 0, gustRadius: 0, gustAmplitude: 0,
};

/** Returns wind speed scale (~0..1.6) at a point. Multiply by WIND_DIRECTION for a vector; typical full speed ~9 m/s. */
export function windAt(x: number, z: number, time = windState.time): number {
  const along = x * WIND_DIRECTION.x + z * WIND_DIRECTION.z;
  const across = -x * WIND_DIRECTION.z + z * WIND_DIRECTION.x;
  const front = Math.sin(along * 0.045 - time * 0.62 + Math.sin(across * 0.021 + time * 0.11) * 1.7);
  const ripple = Math.sin(along * 0.19 - time * 1.9 + Math.sin(across * 0.13 - time * 0.23) * 1.3);
  const flutter = Math.sin(along * 0.71 + across * 0.53 - time * 4.3);
  const base = 0.5 + 0.34 * front + 0.13 * ripple + 0.05 * flutter;
  return Math.max(0.03, base) * windState.strength;
}

/** Acceleration-like radial push (unit direction times amplitude) from the current gust ring. */
export function gustAt(x: number, z: number, out: { x: number; z: number }): void {
  const dx = x - windState.gustX, dz = z - windState.gustZ;
  const distance = Math.hypot(dx, dz) + 1e-3;
  const ring = Math.exp(-(((distance - windState.gustRadius) / 14) ** 2)) * windState.gustAmplitude;
  out.x = (dx / distance) * ring;
  out.z = (dz / distance) * ring;
}

export const WIND_GLSL = /* glsl */ `
uniform float uWindTime; uniform float uWindStrength; uniform vec4 uGust; // xz, radius, amplitude
const vec2 WIND_DIR = vec2(0.64, 0.77);
float windAt(vec2 p) {
  float t = uWindTime;
  float along = dot(p, WIND_DIR);
  float across = dot(p, vec2(-WIND_DIR.y, WIND_DIR.x));
  float front = sin(along * 0.045 - t * 0.62 + sin(across * 0.021 + t * 0.11) * 1.7);
  float ripple = sin(along * 0.19 - t * 1.9 + sin(across * 0.13 - t * 0.23) * 1.3);
  float flutter = sin(along * 0.71 + across * 0.53 - t * 4.3);
  return max(0.03, 0.5 + 0.34 * front + 0.13 * ripple + 0.05 * flutter) * uWindStrength;
}
vec2 gustAt(vec2 p) {
  vec2 d = p - uGust.xy; float len = length(d) + 1e-3; float k = (len - uGust.z) / 14.0;
  return d / len * exp(-k * k) * uGust.w;
}
`;

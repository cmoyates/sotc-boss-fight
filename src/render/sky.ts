import {
  ClampToEdgeWrapping, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RedFormat, RepeatWrapping, RGBAFormat,
  UnsignedByteType, Vector3, WebGL3DRenderTarget, WebGLRenderer, WebGLRenderTarget,
} from 'three';
import { COMMON, HEADER, SKY_SAMPLE } from './glsl';
import { globals, MOON_DIRECTION, SUN_DIRECTION } from './globals';
import { Pass } from './fullscreen';

/** Tileable Perlin-Worley (R) and Worley octaves (G, B) for clouds and mist. */
const NOISE_3D = /* glsl */ `${HEADER}
in vec2 vUv; out vec4 outColor; uniform float uSlice;
vec3 hash33(vec3 p, float period) { p = mod(p, period); vec3 q = fract(p * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yxz + 33.33); return fract((q.xxy + q.yxx) * q.zyx); }
float worley(vec3 p, float period) { p *= period; vec3 i = floor(p), f = fract(p); float d = 1.0;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) { vec3 o = vec3(x, y, z); vec3 r = o + hash33(i + o, period) - f; d = min(d, dot(r, r)); }
  return 1.0 - sqrt(d); }
float gradient(vec3 p, float period) { p *= period; vec3 i = floor(p), f = fract(p), u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0); float r = 0.0;
  for (int x = 0; x < 2; x++) for (int y = 0; y < 2; y++) for (int z = 0; z < 2; z++) { vec3 o = vec3(x, y, z); vec3 w = mix(1.0 - u, u, o); r += w.x * w.y * w.z * dot(hash33(i + o, period) * 2.0 - 1.0, f - o); }
  return r; }
void main() {
  vec3 p = vec3(vUv, uSlice);
  float perlin = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { perlin += a * gradient(p + float(i) * 0.37, 4.0 * exp2(float(i))); a *= 0.5; }
  perlin = clamp(perlin * 1.1 + 0.5, 0.0, 1.0);
  float w1 = worley(p, 4.0) * 0.625 + worley(p, 8.0) * 0.25 + worley(p, 16.0) * 0.125;
  float w2 = worley(p, 8.0) * 0.625 + worley(p, 16.0) * 0.25 + worley(p, 32.0) * 0.125;
  outColor = vec4(clamp((perlin - (1.0 - w1) * 0.55) / 0.62, 0.0, 1.0), w1, w2, perlin);
}`;

const ATMOSPHERE = /* glsl */ `
const float EARTH = 6371.0e3, TOP = 6471.0e3;
vec2 raySphere(vec3 o, vec3 d, float r) { float b = dot(o, d), c = dot(o, o) - r * r, h = b * b - c; if (h < 0.0) return vec2(-1.0); h = sqrt(h); return vec2(-b - h, -b + h); }
vec3 densities(float h) { return vec3(exp(-h / 8000.0), exp(-h / 1300.0), max(0.0, 1.0 - abs(h - 25000.0) / 15000.0)); }
const vec3 RAYLEIGH = vec3(5.802e-6, 13.558e-6, 33.1e-6), OZONE = vec3(0.65e-6, 1.881e-6, 0.085e-6); const float MIE = 7.0e-6;
vec3 extinction(vec3 d) { return RAYLEIGH * d.x + MIE * 1.1 * d.y + OZONE * d.z; }
vec3 lightDepth(vec3 p, vec3 l) { float t = raySphere(p, l, TOP).y; vec3 s = vec3(0.0); for (int i = 0; i < 8; i++) s += densities(length(p + l * t * (float(i) + 0.5) / 8.0) - EARTH) * t / 8.0; return s; }
vec3 atmosphere(vec3 d, vec3 l) {
  vec3 o = vec3(0.0, EARTH + 60.0, 0.0); float t = raySphere(o, d, TOP).y; vec2 g = raySphere(o, d, EARTH); if (g.x > 0.0) t = min(t, g.x);
  float mu = dot(d, l); float pr = 3.0 / (16.0 * PI) * (1.0 + mu * mu); float gg = 0.78; float pm = 3.0 / (8.0 * PI) * (1.0 - gg * gg) * (1.0 + mu * mu) / ((2.0 + gg * gg) * pow(1.0 + gg * gg - 2.0 * gg * mu, 1.5));
  vec3 depth = vec3(0.0), single = vec3(0.0), multi = vec3(0.0); float previous = 0.0;
  for (int i = 0; i < 28; i++) { float next = t * pow((float(i) + 1.0) / 28.0, 1.8); float dt = next - previous; vec3 p = o + d * (previous + dt * 0.5); previous = next;
    vec3 rho = densities(max(length(p) - EARTH, 0.0)); depth += rho * dt; vec3 view = exp(-extinction(depth) ); vec3 sun = exp(-extinction(lightDepth(p, l)));
    single += view * sun * (RAYLEIGH * rho.x * pr + MIE * rho.y * pm) * dt; multi += view * (0.35 * sun + 0.1) * (RAYLEIGH * rho.x + MIE * rho.y) * dt / (4.0 * PI) * 1.4; }
  return (single + multi) * 21.0;
}
/** Painterly correction: less saturated zenith, teal opposite the sun, peach near it. */
vec3 gradeSky(vec3 c, vec3 d, vec3 l) {
  float toward = dot(normalize(d.xz + 1e-4), normalize(l.xz)) * 0.5 + 0.5, low = exp(-max(d.y, 0.0) * 5.0); float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(lum), c, 0.80); c *= mix(vec3(0.90, 1.02, 1.0), vec3(1.10, 0.98, 0.86), toward * low);
  return c * mix(1.0, 0.86, smoothstep(0.1, 0.9, d.y));
}
`;

const CLEAR_SKY = /* glsl */ `${HEADER}${COMMON}${SKY_SAMPLE}${ATMOSPHERE}
in vec2 vUv; out vec4 outColor; uniform vec3 uSkySun;
void main() { vec3 d = skyDirection(vUv); float below = saturate(-d.y * 6.0); d.y = max(d.y, 0.004); d = normalize(d);
  vec3 c = gradeSky(atmosphere(d, uSkySun), d, uSkySun); outColor = vec4(mix(c, c * vec3(0.55, 0.52, 0.45), below), 1.0); }`;

const SHADE_FIELD = /* glsl */ `
uniform sampler3D uNoise; uniform float uCloudTime; uniform float uCoverage;
const float SHADE_BASE = 1450.0, SHADE_TOP = 3300.0;
float coverageAt(vec2 p) {
  vec2 q = p - vec2(0.64, 0.77) * (uCloudTime - 80.0) * 14.0;
  float large = textureLod(uNoise, vec3(q / 34000.0, 0.31), 0.0).a, medium = textureLod(uNoise, vec3(q / 11000.0, 0.63), 0.0).r;
  return saturate((large * 0.95 + medium * 0.62 - (1.27 - uCoverage)) * 2.6);
}
float shadeDensity(vec3 p) {
  float h = (p.y - SHADE_BASE) / (SHADE_TOP - SHADE_BASE); if (h < 0.0 || h > 1.0) return 0.0;
  float cover = coverageAt(p.xz); if (cover < 0.01) return 0.0;
  float profile = smoothstep(0.0, 0.09, h) * smoothstep(1.0, 0.25, h / max(cover, 0.05) * 0.9);
  vec3 q = p - vec3(0.64, 0.0, 0.77) * (uCloudTime - 80.0) * 14.0; q.y += uCloudTime * 2.0;
  vec4 n = textureLod(uNoise, q / vec3(3600.0, 3000.0, 3600.0), 0.0);
  float shape = saturate((n.r * 0.75 + n.g * 0.45) * profile * (0.5 + cover) - (0.62 - 0.32 * cover)) * 2.4;
  return shape;
}
`;

/**
 * A few cumulus banks standing over the ranges. Where they may stand is fixed, so the sky keeps its composition and the
 * moon its open blue. The towers themselves drift through on the wind, rising on one side of a bank and thinning on the other.
 */
const CLOUD_FIELD = /* glsl */ `
uniform sampler3D uNoise; uniform float uCloudTime; uniform vec3 uMoonDirection;
const float CLOUD_BASE = 1500.0, CLOUD_TOP = 5200.0;
float bank(float azimuth, float centre, float width) { float a = abs(mod(azimuth - centre + 540.0, 360.0) - 180.0) / width; return max(exp(-a * a * a * a) - 0.35 * a * a, -1.0); }
/** Height of the cloud top above the base in metres, negative where the sky is open. */
float cloudCrown(vec2 p) {
  float away = length(p), azimuth = degrees(atan(p.x, -p.y));
  float room = max(max(bank(azimuth, -57.0, 25.0), bank(azimuth, 48.0, 22.0)), max(max(bank(azimuth, 114.0, 19.0) * 0.84, bank(azimuth, 172.0, 24.0) * 0.94), bank(azimuth, -128.0, 18.0) * 0.76));
  room -= 1.3 * smoothstep(10500.0, 7000.0, away) + 1.3 * smoothstep(17000.0, 25000.0, away);
  vec2 q = p - vec2(0.64, 0.77) * (uCloudTime - 80.0) * 14.0; float mass = textureLod(uNoise, vec3(q / 23000.0, 0.31), 0.0).a, tower = textureLod(uNoise, vec3(q / 9500.0, 0.63), 0.0).g, head = textureLod(uNoise, vec3(q / 4300.0, 0.17), 0.0).g;
  float swell = (mass - 0.5) * 1.7 + (tower - 0.52) * 1.9; float rise = room - 0.36 + swell * 0.58; // tops level off, so that a bank is broad before it is tall
  return (rise > 0.0 ? 3300.0 * (1.0 - exp(-rise * 1.5)) : rise * 2600.0) + (head - 0.5) * 1500.0 * smoothstep(-0.2, 0.7, room);
}
/** Signed field in metres, positive inside. */
float cloudField(vec3 p, float crown, bool detailed) {
  float h = p.y - CLOUD_BASE; vec3 q = p - vec3(0.64, 0.0, 0.77) * (uCloudTime - 80.0) * 14.0; q.y -= uCloudTime * 3.0;
  float billow = textureLod(uNoise, q / 3900.0, 0.0).g - 0.5, body = min(crown - h, 600.0) + billow * 900.0 * smoothstep(0.0, 500.0, h);
  if (detailed && body > -420.0) { float puff = textureLod(uNoise, q / 1350.0, 0.0).g - 0.5, curl = textureLod(uNoise, q / 620.0, 0.0).b - 0.5; body += (puff * 430.0 + curl * 210.0) * smoothstep(-60.0, 350.0, h); }
  // Bases are cut level where the air reaches its dew point.
  return min(body, (h + 40.0) * 2.2);
}
`;

/** The storm: one low sheet over the whole valley, heavy below and torn where the light gets in. */
const DECK_FIELD = /* glsl */ `
uniform float uDeck; uniform float uEyeHole;
const float DECK_BASE = 950.0, DECK_TOP = 2050.0;
float deckCover(vec2 p) {
  vec2 q = p - vec2(0.64, 0.77) * (uCloudTime - 80.0) * 20.0; float large = textureLod(uNoise, vec3(q / 15000.0, 0.21), 0.0).a, medium = textureLod(uNoise, vec3(q / 5600.0, 0.57), 0.0).a, small = textureLod(uNoise, vec3(q / 2300.0, 0.83), 0.0).g;
  return clamp((large * 0.80 + medium * 0.50 + small * 0.30 - (1.34 - uDeck * 1.02)) * 2.5, 0.0, 2.2); // beyond 1 the sheet only grows heavier and darker
}
float deckDensity(vec3 p, float cover, bool detailed) {
  if (cover <= 0.0) return 0.0; float h = (p.y - DECK_BASE) / (DECK_TOP - DECK_BASE); vec3 q = p - vec3(0.64, 0.0, 0.77) * (uCloudTime - 80.0) * 20.0; q.y -= uCloudTime * 4.0;
  float lump = textureLod(uNoise, q / vec3(2900.0, 2300.0, 2900.0), 0.0).g; // bellies hang at different heights
  float body = min(cover, 1.0) * smoothstep(0.50 * (1.0 - lump), 0.50 * (1.0 - lump) + 0.10, h) * smoothstep(1.0, 0.55, h); if (body <= 0.0) return 0.0;
  if (detailed) { float torn = textureLod(uNoise, q / 940.0, 0.0).g * 0.65 + textureLod(uNoise, q / 370.0, 0.0).b * 0.35; body -= (1.0 - torn) * 0.62 * (1.0 - 0.30 * min(cover, 1.0)); }
  return saturate(body * 1.7);
}
/** The sheet never quite covers the moon, and it draws back round the open eye. */
float eyeHole(vec3 d) { float away = degrees(acos(clamp(dot(d, uMoonDirection), -1.0, 1.0))); float ragged = (textureLod(uNoise, d * 2.1, 0.0).a - 0.5) * 9.0 + (textureLod(uNoise, d * 6.3, 0.0).g - 0.5) * 5.0; return 0.30 * smoothstep(15.0, 7.0, away + ragged * 0.5) + uEyeHole * 1.7 * smoothstep(8.5 + 10.0 * uEyeHole, 7.0 + 3.0 * uEyeHole, away + ragged); }
`;

const CLOUDS = /* glsl */ `${HEADER}${COMMON}${SKY_SAMPLE}${CLOUD_FIELD}${DECK_FIELD}
in vec2 vUv; out vec4 outColor; uniform vec3 uSkySun; uniform vec3 uSkySunColor;
float hg(float mu, float g) { return (1.0 - g * g) / (4.0 * PI * pow(1.0 + g * g - 2.0 * g * mu, 1.5)); }
/** Marches the storm sheet. Returns its light, already weighted, and what it lets through. */
vec4 stormDeck(vec3 d, vec3 above, vec3 horizon, vec3 sun, float dither) {
  if (uDeck < 0.01) return vec4(0.0, 0.0, 0.0, 1.0);
  const float R = 1200.0e3; float b = R * d.y, t0 = -b + sqrt(b * b + 2.0 * R * DECK_BASE), t1 = min(-b + sqrt(b * b + 2.0 * R * DECK_TOP), 34000.0); if (t0 > t1) return vec4(0.0, 0.0, 0.0, 1.0);
  float mu = dot(d, uSkySun), silver = hg(mu, 0.82) * 0.55 + hg(mu, 0.35) * 0.45, transmittance = 1.0, depthSum = 0.0, weight = 0.0; vec3 light = vec3(0.0); const int STEPS = 30; float dt = (t1 - t0) / float(STEPS), edge = eyeHole(d);
  for (int i = 0; i < STEPS && transmittance > 0.004; i++) {
    float t = t0 + (float(i) + dither) * dt; vec3 p = d * t; p.y += t * t / (2.0 * R); float cover = max(deckCover(p.xz) - edge, 0.0), density = deckDensity(p, cover, true); if (density <= 0.0) continue;
    float occlusion = 0.0, stride = 110.0; vec3 q = p; for (int j = 0; j < 4; j++) { q += uSkySun * stride; occlusion += deckDensity(q, max(deckCover(q.xz) - edge, 0.0), false) * stride; stride *= 1.9; }
    float h = saturate((p.y - DECK_BASE) / (DECK_TOP - DECK_BASE)), overhead = exp(-cover * (1.0 - h) * 3.0);
    vec3 source = sun * silver * (exp(-occlusion * 0.0075) + 0.05 * exp(-occlusion * 0.0010)) * 2.2 + above * (0.10 + 1.05 * overhead) + horizon * (0.13 - 0.05 * min(cover, 2.0)) * (1.0 - h);
    float s = exp(-density * 0.0075 * min(dt, 260.0)); light += transmittance * source * (1.0 - s); depthSum += transmittance * (1.0 - s) * t; weight += transmittance * (1.0 - s); transmittance *= s;
  }
  // Far off the sheet dissolves in its own rain, and a pale band is left over the edge of the world.
  float away = weight > 0.0 ? depthSum / weight : 0.0; float clearness = exp(-max(away - 4000.0, 0.0) / 13000.0); light = mix(horizon * vec3(0.80, 0.86, 0.94) * (1.0 - transmittance), light, clearness);
  return vec4(light, transmittance);
}
void main() {
  vec3 d = skyDirection(vUv); vec3 clear = textureLod(uSkyClear, vUv, 0.0).rgb;
  // The last strip of sun under the deck turns pearl grey in the downpour.
  float storm = smoothstep(0.50, 0.94, uDeck);
  clear = mix(clear, vec3(0.69, 0.77, 0.86) * luminance(clear), storm);
  if (d.y < 0.012) { outColor = vec4(clear, 1.0); return; }
  // Curved layer so clouds stack toward the horizon.
  const float R = 1200.0e3; float b = R * d.y; float t0 = -b + sqrt(b * b + 2.0 * R * CLOUD_BASE), t1 = -b + sqrt(b * b + 2.0 * R * CLOUD_TOP);
  float mu = dot(d, uSkySun), phase = mix(hg(mu, 0.8), hg(mu, -0.2), 0.45) + 0.055;
  vec3 sun = uSkySunColor * mix(vec3(1.0, 0.9, 0.78), vec3(0.60, 0.74, 0.96), storm) * 1.9, up = textureLod(uSkyClear, skyUv(vec3(0.0, 1.0, 0.0)), 5.0).rgb, side = textureLod(uSkyClear, skyUv(normalize(vec3(d.x, 0.12, d.z))), 5.0).rgb;
  float dither = hash12(gl_FragCoord.xy); vec3 skyline = textureLod(uSkyClear, skyUv(normalize(vec3(d.x, 0.05, d.z))), 4.0).rgb; vec4 deck = stormDeck(d, up, mix(vec3(0.71, 0.81, 0.94) * luminance(skyline), skyline, 0.45 * (1.0 - storm)), sun, dither);
  if (deck.a < 0.02) { outColor = vec4(deck.rgb + clear * deck.a, deck.a); return; }
  vec3 light = vec3(0.0); float transmittance = 1.0, depthSum = 0.0, weight = 0.0, end = min(t1, 27000.0), t = max(t0, 6500.0) + dither * 60.0;
  for (int i = 0; i < 120 && t < end && transmittance > 0.01; i++) {
    vec3 p = d * t; p.y += t * t / (2.0 * R); float inside = cloudField(p, cloudCrown(p.xz), true);
    // Long strides through open air, short ones once the surface is near.
    if (inside <= 0.0) { t += clamp((-inside - 260.0) * 0.45, 55.0, 1300.0); continue; }
    float dt = 65.0 + 25.0 * dither, density = smoothstep(0.0, 130.0, inside), occlusion = 0.0, ls = 60.0; vec3 q = p; for (int j = 0; j < 6; j++) { q += uSkySun * ls; occlusion += smoothstep(0.0, 160.0, cloudField(q, cloudCrown(q.xz), j < 3)) * ls; ls *= 1.8; }
    float h = saturate((p.y - CLOUD_BASE) / 2600.0), sigma = density * 0.017; float beer = exp(-occlusion * 0.0085) + 0.17 * exp(-occlusion * 0.0016), powder = 1.0 - 0.6 * exp(-inside * 0.012 - occlusion * 0.004);
    vec3 source = sun * beer * phase * powder * 2.5 + mix(side * 0.50, up * 1.10, smoothstep(0.0, 0.8, h)) * (0.40 + 0.60 * h) * 0.80;
    float stepT = exp(-sigma * dt); light += transmittance * source * (1.0 - stepT); depthSum += transmittance * (1.0 - stepT) * t; weight += transmittance * (1.0 - stepT); transmittance *= stepT; t += dt;
  }
  float distanceToCloud = weight > 0.0 ? depthSum / weight : 0.0; float haze = exp(-max(distanceToCloud - 6000.0, 0.0) / 30000.0) * smoothstep(0.012, 0.05, d.y);
  // High cirrus: long combed fibres inside a few broad veils, thinned round the moon.
  vec2 cp = d.xz / max(d.y, 0.06) * 2.2 - vec2(0.64, 0.77) * uCloudTime * 0.005; vec2 rotated = mat2(0.64, 0.77, -0.77, 0.64) * cp; rotated.y += 0.55 * fbm2(cp * 0.33 + 3.0);
  float veil = smoothstep(0.42, 0.90, fbm2(rotated * vec2(0.26, 0.95) + fbm2(cp * 0.7) * 0.9)), fibres = fbm2(rotated * vec2(0.8, 9.0) + 0.35 * fbm2(cp * 1.9)) * 0.65 + fbm2(rotated * vec2(2.1, 27.0)) * 0.35;
  float cirrus = veil * smoothstep(0.30, 0.72, fibres) * smoothstep(0.07, 0.38, d.y) * 0.38 * mix(0.15, 1.0, smoothstep(0.990, 0.955, dot(d, uMoonDirection)));
  vec3 base = mix(clear, clear + sun * (0.03 + 0.11 * pow(saturate(mu), 6.0)), cirrus);
  float opacity = (1.0 - transmittance) * haze * (1.0 - uEyeHole * smoothstep(0.978, 0.988, dot(d, uMoonDirection))); // no bank of cloud stands before the open eye either
  vec3 cloudColor = weight > 0.0 ? light / max(1.0 - transmittance, 1e-3) : vec3(0.0);
  outColor = vec4(mix(base, cloudColor, opacity) * deck.a + deck.rgb, (1.0 - opacity) * (1.0 - cirrus * 0.5) * deck.a);
}`;

const CLOUD_SHADOW = /* glsl */ `${HEADER}${COMMON}${SHADE_FIELD}
in vec2 vUv; out vec4 outColor; uniform float uDeck;
void main() { vec2 p = (vUv - 0.5) * 6000.0; float s = 0.0; for (int i = 0; i < 7; i++) { float h = 0.06 + float(i) * 0.12; vec3 q = vec3(p.x, mix(SHADE_BASE, SHADE_TOP, h), p.y); q.xz += uSunDirection.xz / uSunDirection.y * (q.y - 1700.0) * 0.35; s += shadeDensity(q); }
  // Under the storm: small holes, so that single beams walk through the valley.
  vec2 q = p - vec2(0.64, 0.77) * (uCloudTime - 80.0) * 14.0; float sheet = saturate((textureLod(uNoise, vec3(q / 3000.0, 0.21), 0.0).a * 0.80 + textureLod(uNoise, vec3(q / 1300.0, 0.57), 0.0).a * 0.55 + textureLod(uNoise, vec3(q / 520.0, 0.83), 0.0).g * 0.25 - (1.36 - uDeck * 1.16)) * 5.0);
  outColor = vec4(exp(-s * 1.15 - sheet * 5.0 * smoothstep(0.0, 0.2, uDeck))); }`;

/** Draws sky, sun and the moon behind everything. */
export const SKY_FRAGMENT = /* glsl */ `${HEADER}${COMMON}${SKY_SAMPLE}
in vec2 vUv; layout(location = 0) out vec4 outColor; layout(location = 1) out vec4 outNormalVelocity;
uniform vec3 uMoonDirection; uniform float uMoonOpen; uniform float uMoonStir; uniform vec3 uMoonGaze; uniform float uSkyMirror; uniform vec3 uSkySun; uniform vec3 uSkySunColor;
vec3 moonShading(vec2 q, float r, out float coverage) {
  // q in -1..1 on the disc. An almost ordinary pale day-moon with a seam across it.
  coverage = smoothstep(1.0, 0.985, r); vec3 n = vec3(q, sqrt(max(0.0, 1.0 - r * r)));
  float seamCurve = q.y + 0.10 * (1.0 - q.x * q.x) - 0.02; // the lid's lower edge sags like a sleeping eye
  float openness = uMoonOpen * 0.62 * sqrt(max(0.0, 1.0 - q.x * q.x)); float upper = seamCurve - openness * 0.95, lower = seamCurve + openness * 0.55;
  float lat = seamCurve; float folds = 0.0; for (int i = 1; i <= 5; i++) { float f = float(i) * 0.115 + 0.02 * float(i * i) * 0.5; folds += exp(-pow((lat - openness - f - 0.018 * sin(q.x * 9.0 + float(i) * 2.0)) * 46.0, 2.0)) * (0.55 / float(i)); }
  float maria = smoothstep(0.42, 0.75, fbm2(q * 2.3 + 11.0)), craters = 0.0;
  for (int i = 0; i < 9; i++) { vec2 c = (hash22(vec2(float(i), 4.7)) * 2.0 - 1.0) * 0.78; float rad = 0.035 + 0.075 * hash12(vec2(float(i), 1.3)); float k = length(q - c) / rad; craters += (smoothstep(1.25, 1.0, k) - smoothstep(1.0, 0.72, k) * 1.25) * 0.22; }
  float limb = 0.62 + 0.38 * n.z; float light = saturate(dot(n, normalize(vec3(-0.35, 0.25, 0.9)))) * limb;
  vec3 pale = vec3(0.93, 0.90, 0.84) * (1.0 - 0.20 * maria + craters * 0.35 - folds * (0.30 + 0.5 * uMoonStir)) * (0.55 + 0.62 * light);
  float seam = exp(-pow(seamCurve * mix(60.0, 34.0, uMoonStir), 2.0)) * smoothstep(1.0, 0.75, abs(q.x)) * (0.34 + 0.5 * uMoonStir); pale *= 1.0 - seam;
  // Awake it is a heavy thing: stone lids, dark in their folds, falling away into night at the rim.
  float weathered = fbm2(q * vec2(7.0, 19.0) + 3.0); pale *= mix(vec3(1.0), vec3(0.62, 0.66, 0.68) * (0.60 + 0.70 * weathered) * (1.0 - 0.55 * maria) * (1.0 + craters * 1.6) * (0.30 + 0.70 * smoothstep(0.0, 0.75, n.z)), uDread);
  float inside = smoothstep(0.012, -0.012, upper) * smoothstep(-0.012, 0.012, lower) * step(0.001, openness);
  if (inside > 0.0) {
    vec2 g = q - uMoonGaze.xy * 0.30; float ir = length(g); float angle = atan(g.y, g.x);
    vec3 sclera = vec3(0.66, 0.60, 0.55) * (0.75 + 0.25 * n.z) * (1.0 - 0.5 * smoothstep(0.35, 1.0, abs(q.x)));
    float veins = pow(1.0 - abs(valueNoise(vec2(angle * 9.0, ir * 5.0)) * 2.0 - 1.0), 9.0) * smoothstep(0.34, 0.9, ir); sclera = mix(sclera, vec3(0.42, 0.13, 0.09), veins * 0.55);
    float fibre = valueNoise(vec2(angle * 26.0, ir * 9.0)) * 0.6 + valueNoise(vec2(angle * 70.0, ir * 3.0)) * 0.4;
    vec3 iris = mix(vec3(0.55, 0.36, 0.12), vec3(0.09, 0.12, 0.13), smoothstep(0.12, 0.36, ir)) * (0.5 + 0.9 * fibre);
    iris = mix(iris, max(iris - 0.35 * luminance(iris), 0.0) * vec3(2.6, 1.75, 0.75), uDread * smoothstep(0.38, 0.14, ir)); // awake, it burns gold round the pupil
    vec3 eye = mix(iris, sclera * mix(1.0, 0.72 + 0.28 * n.z, uDread), smoothstep(0.345, 0.375, ir)); eye *= smoothstep(uMoonGaze.z, uMoonGaze.z + 0.03, ir); eye *= 0.55 + 0.45 * smoothstep(0.0, 0.16, min(-upper, lower) ); eye *= mix(1.0, (0.28 + 0.72 * smoothstep(0.0, 0.34, -upper)) * (0.45 + 0.55 * smoothstep(0.1, 0.8, n.z)), uDread);
    eye += vec3(0.9, 0.85, 0.75) * smoothstep(0.07, 0.0, length(g - vec2(-0.12, 0.13))) * 0.5; pale = mix(pale, eye, inside);
  }
  return pale;
}
void main() {
  vec4 far = uInverseViewProjection * vec4(vUv * 2.0 - 1.0, 1.0, 1.0); vec3 d = normalize(far.xyz / far.w - uCameraPosition); if (uSkyMirror > 0.5) d.y = abs(d.y);
  vec4 sky = sampleSky(d, 0.0); vec3 c = sky.rgb;
  float mu = dot(d, uMoonDirection), radius = 6.5 * PI / 180.0;
  if (mu > cos(radius * 1.6)) { vec3 right = normalize(cross(vec3(0, 1, 0), uMoonDirection)) * -1.0, up = cross(uMoonDirection, right) * 1.0; vec3 o = d / mu; vec2 q = vec2(dot(o, right), dot(o, up)) / tan(radius); q.y = abs(up.y) > 0.0 ? q.y * sign(up.y) : q.y; float r = length(q);
    float cover; vec3 m = moonShading(q, r, cover); float presence = mix(0.50, 1.0, uDread) * smoothstep(0.0, 0.10, d.y + 0.03);
    vec3 air = airColor(d, 2.0); c = mix(c, air * mix(0.78, 0.35, uDread) + m * mix(1.05, 1.65, uDread), cover * presence * mix(sky.a, 1.0, 0.72 * smoothstep(0.05, 0.7, uMoonOpen))); // cloud thins before what looks through it
    c += vec3(0.9, 0.86, 0.78) * exp(-max(r - 1.0, 0.0) * 5.5) * 0.05 * (1.0 - cover) * sky.a; }
  float s = dot(d, uSkySun); c += uSkySunColor * uSkyTint * (smoothstep(0.99994, 0.99997, s) * 60.0 + 0.10 * pow(saturate(s), 900.0) + 0.02 * pow(saturate(s), 60.0)) * sky.a * smoothstep(0.0, 0.5, sky.a);
  outColor = vec4(c, uSkyMirror); vec4 previous = uPreviousViewProjection * vec4(d * 9000.0 + uCameraPosition, 1.0), current = uViewProjection * vec4(d * 9000.0 + uCameraPosition, 1.0);
  outNormalVelocity = vec4(0.0, 0.0, (current.xy / current.w - previous.xy / previous.w) * 0.5);
}`;

/** Cosine-weighted light of the whole dome for every direction a surface can face. */
const IRRADIANCE = /* glsl */ `${HEADER}${COMMON}${SKY_SAMPLE}
in vec2 vUv; out vec4 outColor;
void main() {
  float a = (vUv.x - 0.5) * 2.0 * PI, e = vUv.y * PI; vec3 n = vec3(sin(e) * cos(a), cos(e), sin(e) * sin(a)), sum = vec3(0.0); const int AROUND = 24, UP = 8;
  for (int j = 0; j < UP; j++) { float s = (float(j) + 0.5) / float(UP), c = sqrt(1.0 - s * s); // equal steps in height are equal areas
    for (int i = 0; i < AROUND; i++) { float b = (float(i) + 0.5) / float(AROUND) * 2.0 * PI; vec3 d = vec3(c * cos(b), s, c * sin(b)); float w = dot(n, d); if (w > 0.0) sum += sampleSky(d, 7.0).rgb * w; } }
  outColor = vec4(sum * 2.0 / float(AROUND * UP), 0.5 - 0.5 * n.y); // over pi, so that it multiplies the albedo directly
}`;

const DOME_WIDTH = 6144, DOME_HEIGHT = 1024, STRIPS = 256;

export class Sky {
  readonly uniforms = {
    ...globals,
    uNoise: { value: null as unknown },
    uCloudTime: { value: 40 }, uCoverage: { value: 0.52 }, uDeck: { value: 0 }, uEyeHole: { value: 0 },
    uSkySun: { value: SUN_DIRECTION.clone() }, uSkySunColor: { value: new Vector3(8.6, 6.5, 4.25) },
    uMoonDirection: { value: MOON_DIRECTION }, uMoonOpen: { value: 0 }, uMoonStir: { value: 0 },
    uMoonGaze: { value: globals.uSunDirection.value.clone().set(0, 0, 0.13) }, uSkyMirror: { value: 0 },
  };
  readonly drawPass: Pass;
  private readonly noise: WebGL3DRenderTarget;
  private readonly clear: WebGLRenderTarget;
  private readonly domes: WebGLRenderTarget[];
  private readonly shadow: WebGLRenderTarget;
  private readonly clearPass: Pass;
  private readonly cloudPass: Pass;
  private readonly shadowPass: Pass;
  private readonly irradiance = new WebGLRenderTarget(48, 25, { depthBuffer: false, type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, generateMipmaps: false });
  private readonly irradiancePass: Pass;
  private strip = 0;
  private writing = 2;
  private blendStart = 0;
  /** Clouds stop when the wind stops. */
  cloudSpeed = 1;
  private domeTime = 40;

  constructor(private readonly renderer: WebGLRenderer) {
    const size = 96;
    this.noise = new WebGL3DRenderTarget(size, size, size, { depthBuffer: false, format: RGBAFormat, type: UnsignedByteType });
    const noiseTexture = this.noise.texture;
    noiseTexture.wrapS = noiseTexture.wrapT = noiseTexture.wrapR = RepeatWrapping;
    noiseTexture.minFilter = noiseTexture.magFilter = LinearFilter;
    noiseTexture.colorSpace = NoColorSpace;
    const noisePass = new Pass(NOISE_3D, { uSlice: { value: 0 } });
    for (let i = 0; i < size; i++) { noisePass.uniforms.uSlice!.value = (i + 0.5) / size; noisePass.render(renderer, this.noise as unknown as WebGLRenderTarget, i); }
    this.uniforms.uNoise.value = noiseTexture;

    const dome = (width: number, height: number) => {
      const target = new WebGLRenderTarget(width, height, { depthBuffer: false, type: HalfFloatType, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, generateMipmaps: true });
      target.texture.wrapS = RepeatWrapping; target.texture.wrapT = ClampToEdgeWrapping;
      return target;
    };
    this.clear = dome(1024, 512);
    this.domes = [dome(DOME_WIDTH, DOME_HEIGHT), dome(DOME_WIDTH, DOME_HEIGHT), dome(DOME_WIDTH, DOME_HEIGHT)];
    this.shadow = new WebGLRenderTarget(512, 512, { depthBuffer: false, format: RedFormat, type: UnsignedByteType, minFilter: LinearFilter, magFilter: LinearFilter });
    this.shadow.texture.wrapS = this.shadow.texture.wrapT = RepeatWrapping;
    this.clearPass = new Pass(CLEAR_SKY, this.uniforms as never);
    this.cloudPass = new Pass(CLOUDS, this.uniforms as never);
    this.shadowPass = new Pass(CLOUD_SHADOW, this.uniforms as never);
    this.drawPass = new Pass(SKY_FRAGMENT, this.uniforms as never);
    this.drawPass.material.depthTest = true;
    this.irradiancePass = new Pass(IRRADIANCE, this.uniforms as never); this.irradiance.texture.wrapS = RepeatWrapping;
    this.rebuild();
  }

  /** Render everything at once (load time, or after the sun changes). */
  rebuild(): void {
    // A texture must never be bound for sampling while it is the target, so the globals point elsewhere first.
    globals.uSkyClear.value = null; globals.uSkyA.value = null; globals.uSkyB.value = null;
    this.clearPass.render(this.renderer, this.clear);
    globals.uSkyClear.value = this.clear.texture;
    this.uniforms.uCloudTime.value = this.domeTime;
    for (const target of this.domes) {
      // A jump can interrupt a strip. Replace the whole image, including its lighting mips.
      target.scissorTest = false; target.texture.generateMipmaps = true;
      this.cloudPass.render(this.renderer, target);
    }
    globals.uSkyA.value = this.domes[0]!.texture; globals.uSkyB.value = this.domes[1]!.texture; globals.uSkyBlend.value = 1;
    this.shade();
    globals.uCloudShadow.value = this.shadow.texture;
    this.writing = 2; this.strip = 0;
  }

  /** Adds up the sky for the shade. Costs next to nothing, so it follows every change of cloud and tint. */
  gather(): void { globals.uIrradiance.value = null; this.irradiancePass.render(this.renderer, this.irradiance); globals.uIrradiance.value = this.irradiance.texture; }

  private shadeTime = 40;
  private shade(): void {
    const drawn = this.uniforms.uCloudTime.value; this.uniforms.uCloudTime.value = this.shadeTime = this.domeTime;
    this.shadowPass.render(this.renderer, this.shadow); this.uniforms.uCloudTime.value = drawn;
  }

  /** Amortised: one strip of the next dome per frame, then cross-fade to it over the time the following one takes. */
  update(dt: number): void {
    // Hold the cross-fade too. Resume drawing only when the opening eye changes the light.
    if (this.cloudSpeed === 0 && globals.uDread.value === 0) return;
    this.domeTime += dt * this.cloudSpeed;
    const target = this.domes[this.writing]!;
    if (this.strip === 0) this.uniforms.uCloudTime.value = this.domeTime;
    const height = DOME_HEIGHT / STRIPS;
    target.scissorTest = true;
    target.scissor.set(0, this.strip * height, DOME_WIDTH, height);
    target.texture.generateMipmaps = this.strip === STRIPS - 1;
    this.cloudPass.render(this.renderer, target);
    this.strip++;
    // The shadows on the ground are renewed more often than the clouds and slide with the wind in between.
    if (this.strip % 32 === 0) this.shade();
    const slid = (this.domeTime - this.shadeTime) * 14; globals.uCloudShadowMap.value.x = -0.64 * slid; globals.uCloudShadowMap.value.y = -0.77 * slid;
    globals.uSkyBlend.value = Math.min(1, this.strip / STRIPS + this.blendStart);
    if (this.strip === STRIPS) {
      // Finished: B becomes A, the new dome becomes B.
      const previousB = this.domes.findIndex((d) => d.texture === globals.uSkyB.value);
      const previousA = this.domes.findIndex((d) => d.texture === globals.uSkyA.value);
      globals.uSkyA.value = this.domes[previousB]!.texture;
      globals.uSkyB.value = target.texture;
      globals.uSkyBlend.value = 0;
      this.writing = previousA;
      this.strip = 0;
    }
  }
}

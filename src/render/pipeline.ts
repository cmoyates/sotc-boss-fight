import {
  Box3, DepthFormat, DepthTexture, FloatType, Frustum, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, Matrix4, NearestFilter, PerspectiveCamera, Plane, RGFormat, RGBAFormat, Scene,
  UnsignedByteType, Vector3, Vector4, WebGLRenderer, WebGLRenderTarget,
} from 'three';
import { COMMON, FULL_FRAGMENT, HEADER } from './glsl';
import { globals } from './globals';
import { Pass } from './fullscreen';
import type { MirrorWindow } from './mirrorWindow';
import { Shadows } from './shadows';
import { Sky } from './sky';

const RECONSTRUCT = /* glsl */ `
uniform sampler2D uDepth; uniform sampler2D uColor; uniform sampler2D uNormalVelocity;
vec3 worldFromDepth(vec2 uv, float depth) { vec4 p = uInverseViewProjection * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0); return p.xyz / p.w; }
`;

/** How many of the creature's bones shade the ambient light. */
export const BODY_COUNT = 16;

/** Horizon-based ambient occlusion in two radii: contact detail and architectural mass. */
const OCCLUSION = /* glsl */ `${HEADER}${COMMON}${RECONSTRUCT}
in vec2 vUv; out vec4 outColor; uniform vec2 uProjectionScale; uniform vec4 uBodyFrom[${BODY_COUNT}]; uniform vec4 uBodyTo[${BODY_COUNT}]; // xyz and radius, xyz and half length
/** The share of the sky that the creature's large bones leave open. Inside one of them, faces that look at its middle see none. */
float underBody(vec3 p, vec3 n) {
  float open = 1.0;
  for (int i = 0; i < ${BODY_COUNT}; i++) {
    vec3 a = uBodyFrom[i].xyz, along = uBodyTo[i].xyz - a; vec3 v = a + along * saturate(dot(p - a, along) / max(dot(along, along), 0.01)) - p; float r = uBodyFrom[i].w, d = max(length(v), 0.05);
    open *= 1.0 - 0.9 * saturate(dot(n, v) / d) * min(1.0, r / d) * min(1.0, (r + uBodyTo[i].w) / d);
  }
  return mix(0.16, 1.0, open);
}
// The cascades miss thin ledges and the final centimetres under a boot.
// Reject deep crossings so a foreground silhouette cannot shadow the valley.
float contactLight(vec3 origin, float eye, float jitter) {
  if (eye > 48.0) return 1.0;
  vec4 start = uViewProjection * vec4(origin, 1.0);
  vec4 stepClip = uViewProjection * vec4(uSunDirection * (0.23 + eye * 0.015), 0.0);
  float blocked = 0.0;
  for (int i = 0; i < 7; ++i) {
    float t = (float(i) + 0.5 + jitter) / 7.5;
    vec4 probe = start + stepClip * t;
    vec2 uv = probe.xy / probe.w * 0.5 + 0.5;
    if (probe.w <= 0.0 || any(greaterThan(abs(uv - 0.5), vec2(0.5)))) break;
    float depth = textureLod(uDepth, uv, 0.0).r;
    vec4 hit = uInverseViewProjection * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
    float gap = probe.w - 1.0 / hit.w;
    float bias = 0.005 + eye * 0.0016;
    float occluder = smoothstep(bias, bias * 2.0, gap) * (1.0 - smoothstep(0.065 + bias, 0.14 + bias, gap));
    blocked = max(blocked, occluder * (1.0 - t * t));
  }
  return 1.0 - 0.72 * blocked * (1.0 - smoothstep(24.0, 48.0, eye));
}
void main() {
  float depth = textureLod(uDepth, vUv, 0.0).r; if (depth >= 1.0) { outColor = vec4(1.0); return; }
  vec3 p = worldFromDepth(vUv, depth), n = octDecode(textureLod(uNormalVelocity, vUv, 0.0).rg); float eye = distance(p, uCameraPosition); p += n * eye * 0.0015;
  float dither = ditherNoise(gl_FragCoord.xy), dither2 = fract(dither * 7.13 + 0.37); float result = 1.0;
  for (int scale = 0; scale < 2; scale++) {
    float radius = scale == 0 ? 0.55 + eye * 0.004 : 3.2 + eye * 0.012; vec2 uvRadius = uProjectionScale * radius / eye; uvRadius *= min(1.0, 0.22 / uvRadius.y); float sum = 0.0;
    const int DIRECTIONS = 3; const int STEPS = 3;
    for (int i = 0; i < DIRECTIONS; i++) { float a = (float(i) + dither) * PI / float(DIRECTIONS); vec2 dir = vec2(cos(a), sin(a)) * uvRadius; float best0 = 0.0, best1 = 0.0;
      for (int j = 0; j < STEPS; j++) { float t = (float(j) + dither2) / float(STEPS); t = t * t + 0.02;
        vec2 u0 = vUv + dir * t, u1 = vUv - dir * t; vec3 d0 = worldFromDepth(u0, textureLod(uDepth, u0, 0.0).r) - p, d1 = worldFromDepth(u1, textureLod(uDepth, u1, 0.0).r) - p; float l0 = length(d0), l1 = length(d1);
        best0 = max(best0, dot(d0, n) / l0 * saturate(1.0 - l0 * l0 / (radius * radius * 2.2))); best1 = max(best1, dot(d1, n) / l1 * saturate(1.0 - l1 * l1 / (radius * radius * 2.2))); }
      sum += best0 + best1; }
    result *= 1.0 - saturate(sum / float(2 * DIRECTIONS) - 0.03) * (scale == 0 ? 0.95 : 0.85);
  }
  result *= underBody(p, n);
  outColor = vec4(result, contactLight(p, eye, dither), 0.0, 1.0);
}`;

const OCCLUSION_BLUR = /* glsl */ `${HEADER}${COMMON}${RECONSTRUCT}
in vec2 vUv; out vec4 outColor; uniform sampler2D uSource; uniform vec2 uDirection;
float eyeDepth(vec2 uv) { vec3 p = worldFromDepth(uv, textureLod(uDepth, uv, 0.0).r); return distance(p, uCameraPosition); }
void main() { float centre = eyeDepth(vUv), weight = 0.0; vec2 sum = vec2(0.0); for (int i = -3; i <= 3; i++) { vec2 uv = vUv + uDirection * float(i); float w = exp(-float(i * i) * 0.16) * exp(-abs(eyeDepth(uv) - centre) / (0.02 * centre + 0.02)); sum += textureLod(uSource, uv, 0.0).rg * w; weight += w; } outColor = vec4(sum / max(weight, 1e-4), 0.0, 1.0); }`;

/** Ray-marched haze lit through the shadow cascades: shafts between ribs, the creature's shadow hanging in the air. */
const VOLUME = /* glsl */ `${FULL_FRAGMENT}${RECONSTRUCT}
in vec2 vUv; out vec4 outColor; uniform sampler3D uNoise;
uniform sampler2D uHeightCore; uniform sampler2D uValleyRelief; uniform float uValleyScale;
float groundMist(vec3 p, float noise) {
  if (uValleyScale == 0.0 || p.y > 54.0) return 0.0;
  vec2 uv = p.xz * uValleyScale + 0.5;
  float margin = 1.0 - smoothstep(0.42, 0.5, max(abs(uv.x - 0.5), abs(uv.y - 0.5)));
  float bed = textureLod(uHeightCore, uv, 0.0).r;
  float hollow = textureLod(uValleyRelief, uv, 2.0).a;
  float above = max(0.0, p.y - max(0.0, bed));
  float layer = exp(-above * 0.32) * (1.0 - smoothstep(14.0, 48.0, p.y));
  float basin = smoothstep(0.0, 0.13, hollow) + 0.55 * (1.0 - smoothstep(0.0, 7.0, bed));
  return margin * layer * basin * smoothstep(0.23, 0.75, noise);
}
float henyey(float mu, float g) { return (1.0 - g * g) / (4.0 * PI * pow(1.0 + g * g - 2.0 * g * mu, 1.5)); }
void main() {
  float depth = textureLod(uDepth, vUv, 0.0).r; vec3 p = worldFromDepth(vUv, min(depth, 0.9999999)); vec3 ray = p - uCameraPosition; float total = depth >= 1.0 ? 700.0 : length(ray); vec3 d = normalize(ray); float reach = min(total, 640.0);
  float mu = dot(d, uSunDirection); vec3 sun = uSunColor * (henyey(mu, 0.76 - 0.16 * uDread) * 0.75 + henyey(mu, 0.15) * 0.45);
  // The glow stands around the open eye, not in front of it.
  if (depth >= 1.0) sun *= mix(1.0, 0.5, uDread * smoothstep(0.99297, 0.99523, mu)); vec3 ambient = airColor(normalize(vec3(d.x, 0.35, d.z)), 5.0) * 0.62;
  const int STEPS = 20; float dither = ditherNoise(gl_FragCoord.xy); vec3 light = vec3(0.0); float transmittance = 1.0, previous = 0.0;
  for (int i = 0; i < STEPS; i++) { float next = reach * pow((float(i) + 1.0) / float(STEPS), 1.9); float dt = next - previous; vec3 q = uCameraPosition + d * (previous + dt * dither); previous = next;
    float mist = textureLod(uNoise, vec3(q.xz * 0.006 - vec2(0.64, 0.77) * uRainMotion.y * 0.003, q.y * 0.018), 0.0).r; float lake = exp(-max(q.y, 0.0) * 0.16) * smoothstep(150.0, 60.0, length((q.xz - vec2(-25.0, -15.0)) * vec2(0.8, 1.0)));
    float sigma = fogDensity(q) * (0.55 + 0.9 * mist) + uFog.w * (lake * 0.0021 * smoothstep(0.35, 0.8, mist) + 0.0065 * groundMist(q, mist)); vec3 uvz; int c = selectCascade(q, uvz); float shadow = c < 0 ? 1.0 : cascadeTap(c, uvz); shadow *= cloudShadow(q);
    float s = exp(-sigma * dt); light += transmittance * (1.0 - s) * (sun * shadow + ambient); transmittance *= s; }
  outColor = vec4(light, transmittance);
}`;

const COMPOSITE = /* glsl */ `${FULL_FRAGMENT}${RECONSTRUCT}
in vec2 vUv; out vec4 outColor; uniform sampler2D uOcclusion; uniform sampler2D uVolume; uniform vec2 uHalfTexel; uniform sampler2D uStreaks;
/** Rain too far away to be drops: two cylinders of streaks round the camera, hidden by whatever stands before them. */
float rainCurtains(vec3 d, float eye) {
  float level = length(d.xz), sum = 0.0; if (level < 0.25) return 0.0; float azimuth = atan(d.z, d.x) / (2.0 * PI), lean = dot(vec2(-d.z, d.x) / level, vec2(0.64, 0.77)) * mix(0.32, 0.72, uRainMotion.w);
  for (int i = 0; i < 2; i++) { float radius = 10.0 * exp2(float(i) * 1.15), away = radius / level, tiles = floor(2.0 * PI * radius / (2.3 + 1.1 * float(i))), tall = 4.4 + 3.4 * float(i), height = d.y / level * radius + uCameraPosition.y;
    float seen = smoothstep(away * 0.92, away * 1.1, eye); if (seen <= 0.0) break; float swell = 0.62 + 0.38 * sin(azimuth * 6.2831853 * float(5 + 3 * i) + uRainMotion.y * (0.16 - 0.04 * float(i)) + height * 0.05);
    sum += texture(uStreaks, vec2(azimuth * tiles + float(i) * 0.37 + height * lean / (2.3 + 1.1 * float(i)), (height + uRainMotion.x * (1.0 + 0.12 * float(i))) / tall)).r * seen * swell * (1.0 - 0.18 * float(i)); }
  return sum * smoothstep(0.25, 0.6, level);
}
void main() {
  vec4 c = textureLod(uColor, vUv, 0.0); float dissolved = c.a > 1.5 ? 2.0 : 0.0; c.a -= dissolved; float depth = textureLod(uDepth, vUv, 0.0).r; vec3 p = worldFromDepth(vUv, min(depth, 0.9999999)); float eye = distance(p, uCameraPosition);
  // Depth-aware upsample of the half-resolution buffers.
  vec4 volume = vec4(0.0); vec2 occlusion = vec2(0.0); float weight = 0.0; for (int i = 0; i < 4; i++) { vec2 uv = vUv + (vec2(i & 1, i >> 1) - 0.5) * uHalfTexel; float d = textureLod(uDepth, uv, 0.0).r; float e = distance(worldFromDepth(uv, min(d, 0.9999999)), uCameraPosition); float w = 1.0 / (0.02 + abs(e - eye) / (eye + 0.1)); volume += textureLod(uVolume, uv, 0.0) * w; occlusion += textureLod(uOcclusion, uv, 0.0).rg * w; weight += w; }
  volume /= weight; occlusion /= weight; vec3 color = c.rgb;
  if (depth < 1.0) {
    // Scene alpha stores the indirect share. Preserve bounce and emission under contact shadows.
    vec3 tint = pow(vec3(occlusion.r), vec3(0.84, 0.93, 1.01));
    color *= mix(vec3(occlusion.g), tint, c.a);
    vec3 dir = (p - uCameraPosition) / eye; float beyond = max(eye - 640.0, 0.0); float far = beyond > 0.0 ? opticalDepth(uCameraPosition + dir * 640.0, p) * 0.6 : 0.0; vec3 extinction = exp(-uFog.x * airScatter() * eye - far); color = mix(hazeColor(dir), color, extinction); }
  color = color * volume.a + volume.rgb; float curtain = 0.0;
  if (uWeather.y > 0.01 && uRainMotion.z > 0.01) { vec3 d = normalize(p - uCameraPosition); curtain = saturate(rainCurtains(d, depth < 1.0 ? eye : 1e5) * 0.26 * uWeather.y * uRainMotion.z); color = mix(color, sampleSky(normalize(vec3(d.x, 0.4, d.z)), 6.5).rgb * 1.15 + uSunColor * 0.02 * pow(saturate(dot(d, uSunDirection)), 8.0), curtain); }
  outColor = vec4(color, 1.0 - saturate(curtain * 1.6) + dissolved * 32.0); // alpha: how much of this pixel may keep its history, and far more on what is being dissolved, so that dust drawn in front cannot wash the mark away
}`;

const TEMPORAL = /* glsl */ `${HEADER}${COMMON}${RECONSTRUCT}
in vec2 vUv; out vec4 outColor; uniform sampler2D uHistory; uniform float uReset; uniform vec2 uTexel;
vec3 toY(vec3 c) { return vec3(dot(c, vec3(0.25, 0.5, 0.25)), dot(c, vec3(0.5, 0.0, -0.5)), dot(c, vec3(-0.25, 0.5, -0.25))); }
vec3 fromY(vec3 c) { return vec3(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z); }
vec3 squash(vec3 c) { return c / (1.0 + luminance(c)); } vec3 expand(vec3 c) { return c / max(1.0 - luminance(c), 1e-3); }
vec3 historyBicubic(vec2 uv) { vec2 size = 1.0 / uTexel, position = uv * size, centre = floor(position - 0.5) + 0.5, f = position - centre, f2 = f * f, f3 = f2 * f;
  vec2 w0 = -0.5 * f3 + f2 - 0.5 * f, w1 = 1.5 * f3 - 2.5 * f2 + 1.0, w2 = -1.5 * f3 + 2.0 * f2 + 0.5 * f, w3 = 0.5 * f3 - 0.5 * f2, w12 = w1 + w2; vec2 t0 = (centre - 1.0) * uTexel, t3 = (centre + 2.0) * uTexel, t12 = (centre + w2 / w12) * uTexel;
  vec4 r = vec4(textureLod(uHistory, vec2(t12.x, t0.y), 0.0).rgb, 1.0) * (w12.x * w0.y) + vec4(textureLod(uHistory, vec2(t0.x, t12.y), 0.0).rgb, 1.0) * (w0.x * w12.y) + vec4(textureLod(uHistory, t12, 0.0).rgb, 1.0) * (w12.x * w12.y) + vec4(textureLod(uHistory, vec2(t3.x, t12.y), 0.0).rgb, 1.0) * (w3.x * w12.y) + vec4(textureLod(uHistory, vec2(t12.x, t3.y), 0.0).rgb, 1.0) * (w12.x * w3.y); return max(r.rgb / r.a, 0.0); }
void main() {
  // Use the velocity of the nearest surface so silhouettes stay crisp.
  vec2 best = vUv, behind = vUv; float nearest = 1.0, farthest = 0.0; for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) { vec2 uv = vUv + vec2(x, y) * uTexel; float d = textureLod(uDepth, uv, 0.0).r; if (d < nearest) { nearest = d; best = uv; } if (d > farthest) { farthest = d; behind = uv; } }
  vec3 m1 = vec3(0.0), m2 = vec3(0.0), centre = vec3(0.0), low = vec3(1e9), high = vec3(-1e9); float glass = 0.0, own = 0.0, cover = 1.0;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) { vec4 texel = textureLod(uColor, vUv + vec2(x, y) * uTexel, 0.0); float marked = texel.a > 1.5 ? 1.0 : 0.0; glass += marked; vec3 s = toY(squash(texel.rgb)); if (x == 0 && y == 0) { centre = s; own = marked; } m1 += s; m2 += s * s; low = min(low, s); high = max(high, s); }
  m1 /= 9.0; m2 = sqrt(max(m2 / 9.0 - m1 * m1, 0.0));
  if (glass > 0.5) {
    // Dissolving stone: what is left of it and what shows between are averaged apart, over enough of the dither to know how much there is of each, and then laid over one another.
    bool brushing = distance(worldFromDepth(vUv, nearest), uCameraPosition) < 0.8; // cloth against the lens lies in several dissolving layers: all of them are smoothed
    vec3 stone = vec3(0.0), beyond = vec3(0.0); float there = 0.0, total = 0.0;
    for (int x = -2; x <= 2; x++) for (int y = -2; y <= 2; y++) { vec4 texel = textureLod(uColor, vUv + vec2(x, y) * uTexel, 0.0); float w = float((3 - abs(x)) * (3 - abs(y))), marked = texel.a > 1.5 ? w : 0.0; vec3 s = toY(squash(texel.rgb)); stone += s * marked; beyond += s * (w - marked); there += marked; total += w; }
    cover = smoothstep(0.07, 0.93, there / total); beyond = own < 0.5 && cover < 0.01 ? centre : beyond / max(total - there, 0.5); stone = own > 0.5 && cover > 0.99 && !brushing ? centre : stone / max(there, 0.5);
    centre = m1 = mix(beyond, stone, cover); vec3 apart = abs(stone - beyond) * 0.25; m2 = max(m2 * 0.5, apart); low = min(low, centre - apart); high = max(high, centre + apart);
  }
  vec2 velocity = textureLod(uNormalVelocity, cover < 0.45 ? behind : best, 0.0).ba, previous = vUv - velocity;
  float speed = length(velocity / uTexel); float box = mix(1.35, 0.9, saturate(speed * 0.1)); vec3 lo = max(m1 - m2 * box, low), hi = min(m1 + m2 * box, high);
  if (uReset > 0.5 || any(lessThan(previous, vec2(0.0))) || any(greaterThan(previous, vec2(1.0)))) { outColor = vec4(expand(fromY(centre)), 1.0); return; }
  vec3 history = toY(squash(historyBicubic(previous))); vec3 middle = 0.5 * (lo + hi), extent = 0.5 * (hi - lo) + 1e-5, offset = history - middle; vec3 unit = abs(offset / extent); float outside = max(unit.x, max(unit.y, unit.z)); if (outside > 1.0) history = middle + offset / outside;
  // What crosses the picture faster than a frame has no history: it is shown as it is.
  float blend = max(mix(0.055, 0.16, saturate(speed * 0.05)), saturate(2.4 * (1.0 - textureLod(uColor, vUv, 0.0).a))); outColor = vec4(max(expand(fromY(mix(history, centre, blend))), 0.0), 1.0);
}`;

const BLOOM_DOWN = /* glsl */ `${HEADER}
in vec2 vUv; out vec4 outColor; uniform sampler2D uSource; uniform vec2 uTexel; uniform float uFirst;
vec3 tap(vec2 o) { vec3 c = textureLod(uSource, vUv + o * uTexel, 0.0).rgb; if (uFirst > 0.5) c /= 1.0 + dot(c, vec3(0.3)) * 0.12; return c; }
void main() { vec3 c = tap(vec2(0.0)) * 0.125; c += (tap(vec2(-2, -2)) + tap(vec2(2, -2)) + tap(vec2(-2, 2)) + tap(vec2(2, 2))) * 0.03125; c += (tap(vec2(0, -2)) + tap(vec2(0, 2)) + tap(vec2(-2, 0)) + tap(vec2(2, 0))) * 0.0625; c += (tap(vec2(-1, -1)) + tap(vec2(1, -1)) + tap(vec2(-1, 1)) + tap(vec2(1, 1))) * 0.125; outColor = vec4(c, 1.0); }`;
const BLOOM_UP = /* glsl */ `${HEADER}
in vec2 vUv; out vec4 outColor; uniform sampler2D uSource; uniform sampler2D uBase; uniform vec2 uTexel; uniform float uMix;
void main() { vec3 c = vec3(0.0); for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) c += textureLod(uSource, vUv + vec2(x, y) * uTexel, 0.0).rgb * float((2 - abs(x)) * (2 - abs(y))) / 16.0; outColor = vec4(mix(textureLod(uBase, vUv, 0.0).rgb, c, uMix), 1.0); }`;

const EXPOSURE = /* glsl */ `${HEADER}
in vec2 vUv; out vec4 outColor; uniform sampler2D uSource; uniform sampler2D uPrevious; uniform float uRate;
void main() { float sum = 0.0, weight = 0.0; for (int x = 0; x < 8; x++) for (int y = 0; y < 6; y++) { vec2 uv = (vec2(x, y) + 0.5) / vec2(8.0, 6.0); float w = exp(-dot(uv - vec2(0.5, 0.45), uv - vec2(0.5, 0.45)) * 3.0); sum += log2(max(dot(textureLod(uSource, uv, 0.0).rgb, vec3(0.2126, 0.7152, 0.0722)), 1e-3)) * w; weight += w; }
  float target = sum / weight, previous = textureLod(uPrevious, vec2(0.5), 0.0).r; outColor = vec4(uRate >= 1.0 ? target : mix(previous, target, uRate)); }`;

const FINAL = /* glsl */ `${HEADER}${COMMON}
in vec2 vUv; out vec4 outColor; uniform sampler2D uColor; uniform sampler2D uBloom; uniform sampler2D uExposure; uniform vec2 uTexel; uniform vec4 uGrade; uniform float uFade; uniform float uLids; uniform float uExposureBias; uniform float uGrain;
// AgX (after Troy Sobotka), polynomial fit.
vec3 agx(vec3 c) { const mat3 m = mat3(0.842479062253094, 0.0423282422610123, 0.0423756549057051, 0.0784335999999992, 0.878468636469772, 0.0784336, 0.0792237451477643, 0.0791661274605434, 0.879142973793104); c = m * c; c = clamp((log2(max(c, 1e-10)) + 12.47393) / 16.5, 0.0, 1.0); vec3 x2 = c * c, x4 = x2 * x2; return 15.5 * x4 * x2 - 40.14 * x4 * c + 31.96 * x4 - 6.868 * x2 * c + 0.4298 * x2 + 0.1191 * c - 0.00232; }
vec3 agxInverse(vec3 c) { const mat3 m = mat3(1.19687900512017, -0.0528968517574562, -0.0529716355144438, -0.0980208811401368, 1.15190312990417, -0.0980434501171241, -0.0990297440797205, -0.0989611768448433, 1.15107367264116); return m * c; }
void main() {
  vec3 c = textureLod(uColor, vUv, 0.0).rgb;
  // Contrast-adaptive sharpening counters temporal softness.
  vec3 a = textureLod(uColor, vUv + vec2(uTexel.x, 0), 0.0).rgb, b = textureLod(uColor, vUv - vec2(uTexel.x, 0), 0.0).rgb, d = textureLod(uColor, vUv + vec2(0, uTexel.y), 0.0).rgb, e = textureLod(uColor, vUv - vec2(0, uTexel.y), 0.0).rgb;
  vec3 low = min(c, min(min(a, b), min(d, e))), high = max(c, max(max(a, b), max(d, e))); vec3 amount = sqrt(clamp(min(low, 8.0 - high) / max(high, 1e-3), 0.0, 1.0)) * -0.13; c = max((c + (a + b + d + e) * amount) / (1.0 + 4.0 * amount), 0.0);
  c = mix(c, textureLod(uBloom, vUv, 0.0).rgb, 0.055);
  float average = textureLod(uExposure, vec2(0.5), 0.0).r; float exposure = exp2(clamp(-2.35 - average, -2.6, 1.4) * 0.55 + uExposureBias); c *= exposure;
  vec2 v = (vUv - 0.5) * vec2(1.05, 0.95); c *= 1.0 - 0.42 * smoothstep(0.12, 0.62, dot(v, v));
  // Select the reserved red in linear light, before the shoulder compresses the channels.
  float vermilion = smoothstep(1.75, 3.5, c.r / (max(c.g, c.b) + 0.01));
  c = agx(c);
  c = pow(max(c, 0.0), vec3(uGrade.y)) * 1.045;
  float l = luminance(c);
  c = mix(vec3(l), c, mix(uGrade.x, 1.29, vermilion));
  vec3 shadows = vec3(-0.003, -0.001, 0.009) * (1.0 - smoothstep(0.03, 0.52, l));
  vec3 highlights = mix(vec3(-0.012, 0.0, 0.012), vec3(0.030, 0.0, -0.052), uGrade.z);
  vec3 shift = highlights * smoothstep(0.35, 0.9, l) + vec3(-0.070, 0.008, 0.020) * uGrade.w;
  c += mix(shadows + c * shift, vec3(0.033, 0.018, -0.014) * (1.0 - uGrade.z), vermilion);
  c = clamp(agxInverse(max(c, 0.0)), 0.0, 1.0);
  c += (hash12(gl_FragCoord.xy + fract(uTime) * 431.0) - 0.5) * (0.022 * uGrain * (1.0 - 0.6 * l) + 0.004); 
  // Two lids over the picture: the upper one does most of the work, as it does in an eye.
  if (uLids > 0.0) { float open = 1.0 - uLids, across = (vUv.x - 0.5) * 2.0, almond = open * (1.0 - 0.52 * across * across), soft = 0.015 + 0.10 * open; c *= smoothstep(-soft, soft, 0.34 + 1.75 * almond - soft * 2.0 * uLids - vUv.y) * smoothstep(-soft, soft, vUv.y - 0.34 + 1.05 * almond - soft * 2.0 * uLids); }
  outColor = vec4(clamp(c, 0.0, 1.0) * uFade, 1.0);
}`;

const COPY = /* glsl */ `${HEADER}${COMMON}${RECONSTRUCT}
in vec2 vUv; out vec4 outColor; void main() { float depth = textureLod(uDepth, vUv, 0.0).r; outColor = vec4(textureLod(uColor, vUv, 0.0).rgb, distance(worldFromDepth(vUv, depth), uCameraPosition)); }`;

/** The picture so far at another size, so that a change of resolution is not seen as a flash of raw pixels. */
const CARRY = /* glsl */ `${HEADER}
uniform sampler2D uSource; in vec2 vUv; out vec4 outColor; void main() { outColor = textureLod(uSource, vUv, 0.0); }`;

const halton = (index: number, base: number) => { let f = 1, r = 0; for (let i = index; i > 0; i = Math.floor(i / base)) { f /= base; r += f * (i % base); } return r; };

export interface PipelineSettings { renderScale: number; volumetrics: boolean; occlusion: boolean; reflections: boolean; grain: number }

export class Pipeline {
  /** Opaque world. */
  readonly scene = new Scene();
  /** Drawn after a colour and depth copy: water. */
  readonly waterScene = new Scene();
  /** Blended after fog; shaders do their own depth test against uDepth. */
  readonly effectScene = new Scene();
  readonly shadows = new Shadows();
  readonly sky: Sky;
  readonly settings: PipelineSettings = { renderScale: 1, volumetrics: true, occlusion: true, reflections: true, grain: 1 };
  /** Saturation, contrast, warmth of the highlights, light from the eye. */
  readonly grade = new Vector4(1.17, 1.18, 1, 0);
  fade = 1; /** Lids closing over the picture, 0 open to 1 shut. */ lids = 0; exposureBias = 0.25;
  /** Extra uniforms for passes that read the frame so far. */
  readonly frameUniforms = {
    uDepth: { value: null as unknown }, uColor: { value: null as unknown }, uNormalVelocity: { value: null as unknown },
    uOpaque: { value: null as unknown }, uReflection: { value: null as unknown }, uReflectionMatrix: { value: new Matrix4() }, uReflectionWindow: { value: new Vector4(0, 0, 1, 1) }, uPixelScale: { value: 1 },
    /** Radians covered by one pixel in the middle of the picture. */
    uPixelAngle: { value: 0.001 },
  };
  /** Zero in standalone scenes without a terrain height field. */
  readonly uValleyScale = { value: 0 };
  readonly uValleyRelief = { value: null as unknown };
  /** Fine streaks for the far rain, supplied by the rain. */
  readonly uStreaks = { value: null as unknown };
  /** Runs when colour and depth of the opaque world and the water are known. */
  afterDepth: ((renderer: WebGLRenderer) => void) | null = null;
  private width = 0; private height = 0;
  private main!: WebGLRenderTarget; private composite!: WebGLRenderTarget; private opaque!: WebGLRenderTarget; private reflection!: WebGLRenderTarget;
  private occlusionA!: WebGLRenderTarget; private occlusionB!: WebGLRenderTarget; private volume!: WebGLRenderTarget;
  private history!: WebGLRenderTarget[]; private bloomDown!: WebGLRenderTarget[]; private bloomUp!: WebGLRenderTarget[];
  private readonly exposure: WebGLRenderTarget[];
  private readonly passes;
  /** The creature's large bones as capsules: from and radius, to and half length. */
  readonly bodyFrom = new Float32Array(BODY_COUNT * 4).fill(-1e4); readonly bodyTo = new Float32Array(BODY_COUNT * 4).fill(-1e4);
  private frame = 0; private reset = true;
  private readonly unjittered = new Matrix4(); private readonly jittered = new Matrix4();
  private readonly mirrorCamera = new PerspectiveCamera();
  private readonly drawSize = { width: 0, height: 0 };

  constructor(readonly renderer: WebGLRenderer) {
    renderer.autoClear = false; renderer.info.autoReset = false;
    this.sky = new Sky(renderer);
    const shared = { ...globals, ...this.frameUniforms };
    const pass = (code: string, extra: Record<string, { value: unknown }> = {}) => new Pass(code, { ...shared, ...extra } as never);
    this.passes = {
      occlusion: pass(OCCLUSION, { uBodyFrom: { value: this.bodyFrom }, uBodyTo: { value: this.bodyTo }, uProjectionScale: { value: [1, 1] } }),
      blur: pass(OCCLUSION_BLUR, { uSource: { value: null }, uDirection: { value: [0, 0] } }),
      volume: pass(VOLUME, { uNoise: this.sky.uniforms.uNoise, uValleyScale: this.uValleyScale, uValleyRelief: this.uValleyRelief }),
      composite: pass(COMPOSITE, { uOcclusion: { value: null }, uVolume: { value: null }, uHalfTexel: { value: [0, 0] }, uStreaks: this.uStreaks }),
      temporal: pass(TEMPORAL, { uHistory: { value: null }, uReset: { value: 1 }, uTexel: { value: [0, 0] } }),
      down: pass(BLOOM_DOWN, { uSource: { value: null }, uTexel: { value: [0, 0] }, uFirst: { value: 0 } }),
      up: pass(BLOOM_UP, { uSource: { value: null }, uBase: { value: null }, uTexel: { value: [0, 0] }, uMix: { value: 0.6 } }),
      exposure: pass(EXPOSURE, { uSource: { value: null }, uPrevious: { value: null }, uRate: { value: 0.02 } }),
      copy: pass(COPY), carry: pass(CARRY, { uSource: { value: null } }),
      final: pass(FINAL, { uBloom: { value: null }, uExposure: { value: null }, uTexel: { value: [0, 0] }, uGrade: { value: this.grade }, uFade: { value: 1 }, uLids: { value: 0 }, uExposureBias: { value: 0 }, uGrain: { value: 1 } }),
    };
    const tiny = () => new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false, minFilter: NearestFilter, magFilter: NearestFilter });
    this.exposure = [tiny(), tiny()];
    this.waterScene.matrixWorldAutoUpdate = true;
  }

  resize(width: number, height: number, pixelRatio: number): void {
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height);
    this.drawSize.width = Math.round(width * pixelRatio); this.drawSize.height = Math.round(height * pixelRatio);
    const w = Math.max(2, Math.round((width * pixelRatio * this.settings.renderScale) / 2) * 2), h = Math.max(2, Math.round((height * pixelRatio * this.settings.renderScale) / 2) * 2);
    if (w === this.width && h === this.height) return;
    const sameShape = this.history && !this.reset && Math.abs((w * this.height) / (h * this.width) - 1) < 0.01, before = this.history;
    this.width = w; this.height = h;
    for (const old of [this.main, this.composite, this.opaque, this.reflection, this.occlusionA, this.occlusionB, this.volume, ...(this.bloomDown ?? []), ...(this.bloomUp ?? [])]) old?.dispose();
    const colour = (tw: number, th: number, extra = {}) => new WebGLRenderTarget(tw, th, { type: HalfFloatType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false, ...extra });
    this.main = new WebGLRenderTarget(w, h, { count: 2, type: HalfFloatType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: true });
    this.main.textures[1]!.minFilter = this.main.textures[1]!.magFilter = NearestFilter;
    const depth = new DepthTexture(w, h, FloatType); depth.format = DepthFormat; depth.minFilter = depth.magFilter = NearestFilter; this.main.depthTexture = depth;
    this.composite = colour(w, h); this.opaque = colour(w / 2, h / 2);
    this.reflection = new WebGLRenderTarget(w / 2, h / 2, { count: 2, type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: true });
    this.reflection.textures[0]!.minFilter = LinearMipmapLinearFilter; this.reflection.textures[0]!.generateMipmaps = true;
    const small = { type: UnsignedByteType, format: RGFormat }; this.occlusionA = colour(w / 2, h / 2, small); this.occlusionB = colour(w / 2, h / 2, small);
    this.volume = colour(w / 2, h / 2); this.history = [colour(w, h), colour(w, h)];
    this.bloomDown = []; this.bloomUp = [];
    for (let i = 1; i <= 6; i++) { const bw = Math.max(2, w >> i), bh = Math.max(2, h >> i); this.bloomDown.push(colour(bw, bh)); if (i < 6) this.bloomUp.push(colour(bw, bh)); }
    if (sameShape) { const latest = (this.frame + 1) & 1; this.passes.carry.uniforms.uSource!.value = before![latest]!.texture; this.passes.carry.render(this.renderer, this.history[latest]!); } else this.reset = true;
    before?.forEach((old) => old.dispose());
    globals.uResolution.value.set(w, h);
    this.frameUniforms.uPixelScale.value = h / 900;
  }

  /** After teleports and cuts: drop history and refresh all cascades. */
  cut(): void { this.reset = true; this.shadows.invalidate(); }

  render(camera: PerspectiveCamera, dt: number): void {
    const r = this.renderer, p = this.passes, u = this.frameUniforms;
    r.info.reset();
    camera.updateMatrixWorld(); this.scene.updateMatrixWorld();
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    camera.clearViewOffset(); camera.updateProjectionMatrix();
    this.unjittered.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (this.reset) globals.uPreviousViewProjection.value.copy(this.unjittered);
    globals.uViewProjection.value.copy(this.unjittered);
    globals.uFrame.value = this.frame; globals.uCameraPosition.value.setFromMatrixPosition(camera.matrixWorld);

    this.sky.update(dt); this.sky.gather();
    this.shadows.render(r, camera);

    // Planar reflection for the lake.
    if (this.settings.reflections && this.reflectionSeen(camera)) this.renderReflection(camera);

    const jitterX = (halton((this.frame % 16) + 1, 2) - 0.5) * 2 / this.width, jitterY = (halton((this.frame % 16) + 1, 3) - 0.5) * 2 / this.height;
    camera.projectionMatrix.elements[8]! += jitterX; camera.projectionMatrix.elements[9]! += jitterY;
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    this.jittered.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    globals.uInverseViewProjection.value.copy(this.jittered).invert();

    r.setRenderTarget(this.main); r.clear(true, true, false);
    r.render(this.scene, camera);
    this.sky.uniforms.uSkyMirror.value = 0;
    this.sky.drawPass.render(r, this.main);

    u.uColor.value = this.main.textures[0]; u.uDepth.value = this.main.depthTexture; u.uNormalVelocity.value = this.main.textures[1];
    p.copy.render(r, this.opaque);
    u.uOpaque.value = this.opaque.texture; u.uReflection.value = this.reflection.textures[0];
    r.setRenderTarget(this.main); r.render(this.waterScene, camera);
    u.uPixelAngle.value = (2 * Math.tan((camera.fov * Math.PI) / 360)) / this.height; this.afterDepth?.(r);

    if (this.settings.occlusion) {
      const tangent = Math.tan((camera.fov * Math.PI) / 360);
      p.occlusion.uniforms.uProjectionScale!.value = [0.5 / (tangent * camera.aspect), 0.5 / tangent];
      p.occlusion.render(r, this.occlusionA);
      p.blur.uniforms.uSource!.value = this.occlusionA.texture; p.blur.uniforms.uDirection!.value = [2 / this.width, 0]; p.blur.render(r, this.occlusionB);
      p.blur.uniforms.uSource!.value = this.occlusionB.texture; p.blur.uniforms.uDirection!.value = [0, 2 / this.height]; p.blur.render(r, this.occlusionA);
    } else { r.setClearColor(0xffffff, 1); r.setRenderTarget(this.occlusionA); r.clear(); r.setClearColor(0, 0); }
    if (this.settings.volumetrics) p.volume.render(r, this.volume);
    else { r.setClearColor(0, 1); r.setRenderTarget(this.volume); r.clear(); r.setClearColor(0, 0); }
    p.composite.uniforms.uOcclusion!.value = this.occlusionA.texture; p.composite.uniforms.uVolume!.value = this.volume.texture; p.composite.uniforms.uHalfTexel!.value = [2 / this.width, 2 / this.height];
    p.composite.render(r, this.composite);
    if (this.effectScene.children.length) { r.setRenderTarget(this.composite); r.render(this.effectScene, camera); }

    const texel = [1 / this.width, 1 / this.height];
    const current = this.history[this.frame & 1]!, previous = this.history[(this.frame + 1) & 1]!;
    u.uColor.value = this.composite.texture;
    p.temporal.uniforms.uHistory!.value = previous.texture; p.temporal.uniforms.uReset!.value = this.reset ? 1 : 0; p.temporal.uniforms.uTexel!.value = texel;
    p.temporal.render(r, current);

    let source = current;
    this.bloomDown.forEach((target, i) => { p.down.uniforms.uSource!.value = source.texture; p.down.uniforms.uTexel!.value = [1 / source.width, 1 / source.height]; p.down.uniforms.uFirst!.value = i === 0 ? 1 : 0; p.down.render(r, target); source = target; });
    for (let i = this.bloomUp.length - 1; i >= 0; i--) { const target = this.bloomUp[i]!; p.up.uniforms.uSource!.value = source.texture; p.up.uniforms.uBase!.value = this.bloomDown[i]!.texture; p.up.uniforms.uTexel!.value = [1 / source.width, 1 / source.height]; p.up.render(r, target); source = target; }
    const exposureNow = this.exposure[this.frame & 1]!, exposureBefore = this.exposure[(this.frame + 1) & 1]!;
    p.exposure.uniforms.uSource!.value = this.bloomDown[4]!.texture; p.exposure.uniforms.uPrevious!.value = exposureBefore.texture; p.exposure.uniforms.uRate!.value = this.reset ? 1 : 1 - Math.exp(-dt * 1.1);
    p.exposure.render(r, exposureNow);

    u.uColor.value = current.texture;
    const final = p.final.uniforms;
    final.uBloom!.value = this.bloomUp[0]!.texture; final.uExposure!.value = exposureNow.texture; final.uTexel!.value = texel; final.uFade!.value = this.fade; final.uLids!.value = this.lids; final.uExposureBias!.value = this.exposureBias; final.uGrain!.value = this.settings.grain;
    p.final.render(r, null);

    globals.uPreviousViewProjection.value.copy(this.unjittered);
    camera.updateProjectionMatrix();
    this.reset = false; this.frame++;
  }

  /** Set by the world: hides things not worth reflecting. */
  beforeReflection: (() => void) | null = null;
  afterReflection: (() => void) | null = null;
  reflectionPlane = 0;
  /** Bounds of everything that mirrors. Without them the mirror image is always drawn. */
  reflectionBounds: Box3 | null = null;
  /** The part of the picture in which water can show. Without it the whole mirror image is drawn. */
  mirrorWindow: MirrorWindow | null = null;
  /** What the mirror camera sees, while the mirror image is drawn. */
  readonly mirrorFrustum = new Frustum(); readonly mirrorEye = new Vector3();
  private readonly viewFrustum = new Frustum();
  private reflectionSeen(camera: PerspectiveCamera): boolean {
    if (!this.reflectionBounds) return true;
    this.viewFrustum.setFromProjectionMatrix(this.unjittered, camera.coordinateSystem); return this.viewFrustum.intersectsBox(this.reflectionBounds);
  }

  private renderReflection(camera: PerspectiveCamera): void {
    const mirror = this.mirrorCamera, plane = this.reflectionPlane;
    mirror.matrixAutoUpdate = false; mirror.matrixWorldAutoUpdate = false;
    const flip = new Matrix4().makeScale(1, -1, 1).setPosition(0, 2 * plane, 0);
    mirror.matrixWorld.multiplyMatrices(flip, camera.matrixWorld);
    // Undo the handedness change by mirroring the camera's own x axis; the water shader flips u back through its matrix.
    mirror.matrixWorld.multiply(new Matrix4().makeScale(-1, 1, 1));
    mirror.matrixWorldInverse.copy(mirror.matrixWorld).invert();
    mirror.projectionMatrix.copy(camera.projectionMatrix);
    const clip = new Plane(new Vector3(0, 1, 0), -plane + 0.03).applyMatrix4(mirror.matrixWorldInverse);
    const c = new Vector4(clip.normal.x, clip.normal.y, clip.normal.z, clip.constant), e = mirror.projectionMatrix.elements;
    const q = new Vector4((Math.sign(c.x) + e[8]!) / e[0]!, (Math.sign(c.y) + e[9]!) / e[5]!, -1, (1 + e[10]!) / e[14]!);
    c.multiplyScalar(2 / c.dot(q)); e[2] = c.x; e[6] = c.y; e[10] = c.z + 1; e[14] = c.w;
    const eye = globals.uCameraPosition.value.clone(), viewProjection = globals.uViewProjection.value.clone();
    globals.uCameraPosition.value.setFromMatrixPosition(mirror.matrixWorld);
    const mirrorMatrix = new Matrix4().multiplyMatrices(mirror.projectionMatrix, mirror.matrixWorldInverse);
    const target = this.reflection, shown = this.frameUniforms.uReflectionWindow.value.set(0, 0, 1, 1);
    if (this.mirrorWindow && !this.mirrorWindow.fit(mirrorMatrix, eye, plane, shown)) { globals.uCameraPosition.value.copy(eye); return; }
    const left = Math.floor(shown.x * target.width), low = Math.floor(shown.y * target.height), wide = Math.ceil(shown.z * target.width) - left, high = Math.ceil(shown.w * target.height) - low;
    target.viewport.set(left, low, wide, high); target.scissor.copy(target.viewport); target.scissorTest = true;
    // The camera looks through the same window, so that what lies outside of it is left out before it is drawn.
    const crop = new Matrix4().makeScale(target.width / wide, target.height / high, 1).setPosition((target.width - 2 * left) / wide - 1, (target.height - 2 * low) / high - 1, 0);
    mirror.projectionMatrix.premultiply(crop); mirror.projectionMatrixInverse.copy(mirror.projectionMatrix).invert();
    this.frameUniforms.uReflectionMatrix.value.copy(mirrorMatrix);
    // The sky pass needs an ordinary projection, so its inverse uses the camera's.
    globals.uInverseViewProjection.value.multiplyMatrices(camera.projectionMatrix, mirror.matrixWorldInverse).premultiply(crop).invert();
    globals.uViewProjection.value.copy(mirrorMatrix); this.mirrorEye.copy(globals.uCameraPosition.value);
    this.mirrorFrustum.setFromProjectionMatrix(crop.multiplyMatrices(mirror.projectionMatrix, mirror.matrixWorldInverse), mirror.coordinateSystem);
    this.beforeReflection?.();
    this.renderer.setRenderTarget(this.reflection); this.renderer.clear(true, true, false);
    globals.uMirror.value = 1; this.sky.uniforms.uSkyMirror.value = 1; this.sky.drawPass.material.depthTest = false;
    this.sky.drawPass.render(this.renderer, this.reflection);
    this.sky.drawPass.material.depthTest = true; this.sky.uniforms.uSkyMirror.value = 0;
    this.renderer.render(this.scene, mirror); globals.uMirror.value = 0;
    this.afterReflection?.();
    globals.uCameraPosition.value.copy(eye); globals.uViewProjection.value.copy(viewProjection);
  }
  get size(): { width: number; height: number } { return { width: this.width, height: this.height }; }
}

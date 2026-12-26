import { ClampToEdgeWrapping, FloatType, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, RedFormat, RGBAFormat, WebGLRenderTarget, type Texture, type Vector3, type WebGLRenderer } from 'three';
import { Pass } from '../render/fullscreen';
import { COMMON, HEADER } from '../render/glsl';

/** The far grid has a height every 12 m. This many rows leave one every 6 m, which is what the distant gullies need. */
export const FAR_RELIEF_SIZE = 2049;

/**
 * Carves the ranges once at load: gullies that run down the slope and branch, then thick beds that step it.
 * Only the picture changes. Nothing collides out there, and the ground under the two distant vigils is left alone.
 */
const FAR_RELIEF = /* glsl */ `${HEADER}${COMMON}
in vec2 vUv; out vec4 outColor; uniform sampler2D uHeights; uniform float uTexels; uniform float uExtent;
float bicubic(vec2 uv) { vec2 p = uv * uTexels - 0.5, i = floor(p), f = p - i; vec4 wx, wy; vec2 f2 = f * f, f3 = f2 * f;
  vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0, w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0, w3 = f3 / 6.0, w2 = 1.0 - w0 - w1 - w3; vec2 g0 = w0 + w1, g1 = w2 + w3, h0 = (i - 0.5 + w1 / g0) / uTexels, h1 = (i + 1.5 + w3 / g1) / uTexels;
  return g0.y * (g0.x * textureLod(uHeights, vec2(h0.x, h0.y), 0.0).r + g1.x * textureLod(uHeights, vec2(h1.x, h0.y), 0.0).r) + g1.y * (g0.x * textureLod(uHeights, vec2(h0.x, h1.y), 0.0).r + g1.x * textureLod(uHeights, vec2(h1.x, h1.y), 0.0).r); }
/** Stripes that follow the fall line of the slope. Returns value and gradient. */
vec3 runnels(vec2 p, vec2 across) {
  vec2 i = floor(p), f = fract(p); vec3 sum = vec3(0.0); float weight = 0.0;
  for (int x = -1; x <= 2; x++) for (int y = -1; y <= 2; y++) { vec2 o = vec2(x, y); vec2 d = f - o - (hash22(i + o) - 0.5) * 0.8; float w = exp(-dot(d, d) * 2.2); float phase = dot(d, across) * 4.4 + hash12(i + o + 31.7) * 1.6; sum += w * vec3(cos(phase), -sin(phase) * 4.4 * across); weight += w; }
  return sum / weight; }
/** Upright joints part the rock into towers. x = how far this tower stands out of the face, -.5 to .5, y = nearness to the joint. */
vec2 towers(vec2 p) {
  vec2 i = floor(p), f = fract(p); float first = 9.0, second = 9.0, stands = 0.0;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) { vec2 o = vec2(x, y), d = o + 0.15 + 0.7 * hash22(i + o) - f; float away = dot(d, d); if (away < first) { second = first; first = away; stands = hash12(i + o + 7.7); } else second = min(second, away); }
  return vec2(stands - 0.5, 1.0 - smoothstep(0.0, 0.16, sqrt(second) - sqrt(first))); }
void main() {
  vec2 uv = (vUv * uTexels * 2.0 - 1.0) / uTexels; // unused rows are clamped
  vec2 grid = (gl_FragCoord.xy - 0.5) / float(${FAR_RELIEF_SIZE - 1}); vec2 xz = (grid * 2.0 - 1.0) * uExtent; uv = grid * ((uTexels - 1.0) / uTexels) + 0.5 / uTexels;
  float e = 1.0 / uTexels, spacing = 2.0 * uExtent / (uTexels - 1.0), h = bicubic(uv);
  vec2 slope = vec2(bicubic(uv + vec2(e, 0.0)) - bicubic(uv - vec2(e, 0.0)), bicubic(uv + vec2(0.0, e)) - bicubic(uv - vec2(0.0, e))) / (2.0 * spacing);
  float outside = smoothstep(400.0, 620.0, max(abs(xz.x), abs(xz.y))); outside *= smoothstep(60.0, 170.0, distance(xz, vec2(-312.0, -1608.0))) * smoothstep(60.0, 170.0, distance(xz, vec2(624.0, -1044.0)));
  float steep = smoothstep(0.10, 0.75, length(slope)) * outside;
  if (steep > 0.0) {
    float wave = 330.0, depth = 0.085; vec2 g = slope; vec2 bent = xz + 60.0 * (vec2(fbm2(xz / 420.0), fbm2(xz / 420.0 + 57.0)) - 0.5);
    for (int octave = 0; octave < 5; octave++) { vec2 across = vec2(-g.y, g.x) / max(length(g), 0.05); vec3 r = runnels(bent / wave + float(octave) * 17.3, across); float amount = wave * depth * steep; h += amount * (r.x - 0.15); g += amount * r.yz / wave * 1.4; wave *= 0.52; depth *= 1.04; }
    // Towers and curtains, large and small: they break the outline and cut across the beds.
    vec2 torn = xz + 34.0 * (vec2(fbm2(xz / 130.0 + 11.0), fbm2(xz / 130.0 + 83.0)) - 0.5), large = towers(torn / 170.0), small = towers(torn / 58.0 + 5.3); float upright = smoothstep(0.35, 1.0, length(g)) * outside;
    h += upright * (30.0 * large.x - 9.0 * large.y + 13.0 * small.x - 5.0 * small.y);
    // Resistant beds, thick enough to read across the valley.
    float bed = 31.0, v = (h + dot(xz, vec2(0.10, -0.06)) + 70.0 * (fbm2(xz / 900.0 + 3.0) - 0.5) + 9.0 * (valueNoise(xz / 47.0) - 0.5)) / bed, k = floor(v), t = v - k; float tread = 0.30 + 0.3 * hash12(vec2(k, 3.1));
    float stepped = t < tread ? 0.25 * t / tread : 0.25 + 0.75 * smoothstep(0.0, 1.0, (t - tread) / (1.0 - tread)); h += (stepped - t) * bed * 0.85 * smoothstep(0.35, 0.95, length(g)) * outside * (0.4 + 0.6 * hash12(vec2(k, 8.8)));
    h += 5.0 * (fbm2(xz / 21.0) - 0.5) * steep;
  }
  outColor = vec4(h);
}`;

/** rg = slope (rise over run along x and z), b = how far the ground lies below its surroundings nearby, a = the same over a wide radius. Positive is a hollow. */
const SLOPES = /* glsl */ `${HEADER}
in vec2 vUv; out vec4 outColor; uniform sampler2D uHeights; uniform float uTexels; uniform float uSpacing; uniform vec2 uRadii;
float at(vec2 texel) { return texture(uHeights, (gl_FragCoord.xy + texel) / uTexels).r; }
float ring(float radius) { float s = 0.0, r = radius / uSpacing; for (int i = 0; i < 12; i++) { float a = float(i) * 0.5236; s += at(vec2(cos(a), sin(a)) * r); s += at(vec2(cos(a + 0.26), sin(a + 0.26)) * r * 0.55); } return s / 24.0; }
void main() { float h = at(vec2(0.0)); outColor = vec4(vec2(at(vec2(1.0, 0.0)) - at(vec2(-1.0, 0.0)), at(vec2(0.0, 1.0)) - at(vec2(0.0, -1.0))) / (2.0 * uSpacing), (ring(uRadii.x) - h) / uRadii.x, (ring(uRadii.y) - h) / uRadii.y); }`;

/**
 * The height at which every spot of the far ranges comes into the light: the highest line that any ridge on the way to the sun
 * throws over it. The shadow maps end at 760 m; beyond, whatever lies below this height is in shadow.
 */
export const FAR_SHADE_SIZE = 1025;
const FAR_SHADE = /* glsl */ `${HEADER}
in vec2 vUv; out vec4 outColor; uniform sampler2D uHeights; uniform float uTexels; uniform float uExtent; uniform vec3 uTowardsLight;
void main() {
  vec2 xz = ((gl_FragCoord.xy - 0.5) / float(${FAR_SHADE_SIZE - 1}) * 2.0 - 1.0) * uExtent, way = normalize(uTowardsLight.xz); float fall = uTowardsLight.y / length(uTowardsLight.xz), shade = -1e3;
  for (int i = 2; i < 440; i++) {
    float t = 12.0 * float(i); vec2 p = xz + way * t; if (max(abs(p.x), abs(p.y)) > uExtent) break;
    shade = max(shade, textureLod(uHeights, (p / (2.0 * uExtent) + 0.5) * ((uTexels - 1.0) / uTexels) + 0.5 / uTexels, 0.0).r - t * fall);
  }
  outColor = vec4(shade);
}`;
export function farShade(renderer: WebGLRenderer, heights: Texture, extent: number, towardsLight: Vector3): Texture {
  const target = new WebGLRenderTarget(FAR_SHADE_SIZE, FAR_SHADE_SIZE, { type: HalfFloatType, format: RedFormat, depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter, wrapS: ClampToEdgeWrapping, wrapT: ClampToEdgeWrapping });
  new Pass(FAR_SHADE, { uHeights: { value: heights }, uTexels: { value: FAR_RELIEF_SIZE }, uExtent: { value: extent }, uTowardsLight: { value: towardsLight } }).render(renderer, target);
  return target.texture;
}

export function carveFarRelief(renderer: WebGLRenderer, heights: Texture, texels: number, extent: number): Texture {
  const target = new WebGLRenderTarget(FAR_RELIEF_SIZE, FAR_RELIEF_SIZE, { type: FloatType, format: RedFormat, depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter, wrapS: ClampToEdgeWrapping, wrapT: ClampToEdgeWrapping });
  new Pass(FAR_RELIEF, { uHeights: { value: heights }, uTexels: { value: texels }, uExtent: { value: extent } }).render(renderer, target);
  return target.texture;
}

export function slopeMap(renderer: WebGLRenderer, heights: Texture, texels: number, spacing: number, radii: [number, number]): Texture {
  const target = new WebGLRenderTarget(texels, texels, { type: HalfFloatType, format: RGBAFormat, depthBuffer: false, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, generateMipmaps: true, anisotropy: 4 });
  new Pass(SLOPES, { uHeights: { value: heights }, uTexels: { value: texels }, uSpacing: { value: spacing }, uRadii: { value: radii } }).render(renderer, target);
  return target.texture;
}

import { COMMON, HEADER } from '../glsl';
import { MOTION } from './motion';

export const BLOOM_DOWN = /* glsl */ `${HEADER}
in vec2 vUv; out vec4 outColor; uniform sampler2D uSource; uniform vec2 uTexel; uniform float uFirst;
// Five bilinear taps preserve a field of uniform light at every level.
vec3 tap(vec2 offset) {
  vec3 light = textureLod(uSource, vUv + offset * uTexel, 0.0).rgb;
  if (uFirst > 0.5) light /= 1.0 + 0.1 * max(dot(light, vec3(0.2126, 0.7152, 0.0722)) - 2.0, 0.0);
  return light;
}
void main() {
  vec3 corners = tap(vec2(-1, -1)) + tap(vec2(1, -1)) + tap(vec2(-1, 1)) + tap(vec2(1, 1));
  outColor = vec4(0.5 * tap(vec2(0)) + 0.125 * corners, 1.0);
}`;
export const BLOOM_UP = /* glsl */ `${HEADER}
in vec2 vUv; out vec4 outColor; uniform sampler2D uSource; uniform sampler2D uBase; uniform vec2 uTexel; uniform float uMix;
void main() {
  vec2 offset = 0.5 * uTexel;
  vec3 spread = textureLod(uSource, vUv + offset, 0.0).rgb + textureLod(uSource, vUv - offset, 0.0).rgb;
  offset.y = -offset.y;
  spread += textureLod(uSource, vUv + offset, 0.0).rgb + textureLod(uSource, vUv - offset, 0.0).rgb;
  outColor = vec4(mix(textureLod(uBase, vUv, 0.0).rgb, spread * 0.25, uMix), 1.0);
}`;

export const EXPOSURE = /* glsl */ `${HEADER}
out vec4 outColor; uniform sampler2D uSource; uniform sampler2D uPrevious; uniform float uRate;
void main() {
  float sum = 0.0, weight = 0.0;
  for (int x = 0; x < 8; x++) for (int y = 0; y < 6; y++) {
    vec2 uv = (vec2(x, y) + 0.5) / vec2(8.0, 6.0);
    vec2 offset = uv - vec2(0.5, 0.45);
    float w = exp(-dot(offset, offset) * 3.0);
    float light = dot(textureLod(uSource, uv, 0.0).rgb, vec3(0.2126, 0.7152, 0.0722));
    sum += log2(clamp(light, 0.025, 3.0)) * w;
    weight += w;
  }
  // Let the eye close faster than it opens. A passing ledge cannot lift the whole valley.
  float target = sum / weight;
  vec2 stored = texelFetch(uPrevious, ivec2(0), 0).rg;
  float previous = stored.x + stored.y;
  float change = clamp(target - previous, -1.0, 2.0);
  float adapted = uRate >= 1.0 ? target : previous + change * (1.0 - exp(-uRate * (change > 0.0 ? 1.65 : 0.62)));
  // Store the remainder too so adaptation survives small time steps in half precision.
  float coarse = floor(adapted * 64.0) / 64.0;
  outColor = vec4(coarse, adapted - coarse, 0.0, 1.0);
}`;

export const FINAL = /* glsl */ `${HEADER}${COMMON}
uniform sampler2D uColor;
${MOTION}
in vec2 vUv; out vec4 outColor; uniform sampler2D uBloom; uniform sampler2D uExposure; uniform vec2 uTexel; uniform vec4 uGrade; uniform float uFade; uniform float uLids; uniform float uExposureBias; uniform float uGrain;
// AgX (after Troy Sobotka), polynomial fit.
vec3 agx(vec3 c) { const mat3 m = mat3(0.842479062253094, 0.0423282422610123, 0.0423756549057051, 0.0784335999999992, 0.878468636469772, 0.0784336, 0.0792237451477643, 0.0791661274605434, 0.879142973793104); c = m * c; c = clamp((log2(max(c, 1e-10)) + 12.47393) / 16.5, 0.0, 1.0); vec3 x2 = c * c, x4 = x2 * x2; return 15.5 * x4 * x2 - 40.14 * x4 * c + 31.96 * x4 - 6.868 * x2 * c + 0.4298 * x2 + 0.1191 * c - 0.00232; }
vec3 agxInverse(vec3 c) { const mat3 m = mat3(1.19687900512017, -0.0528968517574562, -0.0529716355144438, -0.0980208811401368, 1.15190312990417, -0.0980434501171241, -0.0990297440797205, -0.0989611768448433, 1.15107367264116); return m * c; }
void main() {
  vec4 resolved = textureLod(uColor, vUv, 0.0);
  vec3 c = resolved.rgb;
  // Contrast-adaptive sharpening counters temporal softness.
  vec3 a = textureLod(uColor, vUv + vec2(uTexel.x, 0), 0.0).rgb, b = textureLod(uColor, vUv - vec2(uTexel.x, 0), 0.0).rgb, d = textureLod(uColor, vUv + vec2(0, uTexel.y), 0.0).rgb, e = textureLod(uColor, vUv - vec2(0, uTexel.y), 0.0).rgb;
  vec3 low = min(c, min(min(a, b), min(d, e))), high = max(c, max(max(a, b), max(d, e)));
  vec3 amount = sqrt(clamp(min(low, 8.0 - high) / max(high, 1e-3), 0.0, 1.0)) * -0.13;
  c = clamp((c + (a + b + d + e) * amount) / (1.0 + 4.0 * amount), low * 0.9, high * 1.1);
  c = mix(motion(vUv, c, max(0.0, -resolved.a)), textureLod(uBloom, vUv, 0.0).rgb, 0.046);
  vec2 meter = texelFetch(uExposure, ivec2(0), 0).rg;
  float average = meter.x + meter.y; float exposure = exp2(clamp(-2.28 - average, -2.6, 1.45) * 0.53 + uExposureBias); c *= exposure;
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
  c = max(agxInverse(max(c, 0.0)), 0.0);
  // Roll the brightest channel off gently, preserving the hue of lit cloth.
  float peak = max(c.r, max(c.g, c.b)), excess = max(peak - 0.9, 0.0);
  c *= 1.0 - (excess * excess) / ((excess + 0.1) * max(peak, 0.001));
  float phase = uGrain > 0.0 ? fract(uTime) * 431.0 : 0.0;
  c += (hash12(gl_FragCoord.xy + phase) - 0.5) * 0.022 * abs(uGrain) * (1.0 - 0.6 * l);
  c += (fract(52.982919 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
  // Two lids over the picture: the upper one does most of the work, as it does in an eye.
  if (uLids > 0.0) { float open = 1.0 - uLids, across = (vUv.x - 0.5) * 2.0, almond = open * (1.0 - 0.52 * across * across), soft = 0.015 + 0.10 * open; c *= smoothstep(-soft, soft, 0.34 + 1.75 * almond - soft * 2.0 * uLids - vUv.y) * smoothstep(-soft, soft, vUv.y - 0.34 + 1.05 * almond - soft * 2.0 * uLids); }
  outColor = vec4(clamp(c, 0.0, 1.0) * uFade, 1.0);
}`;

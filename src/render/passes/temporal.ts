import { COMMON, HEADER } from '../glsl';
import { RECONSTRUCT } from './reconstruct';

export const TEMPORAL = /* glsl */ `${HEADER}${COMMON}${RECONSTRUCT}
in vec2 vUv; out vec4 outColor; uniform sampler2D uHistory; uniform float uReset; uniform vec2 uTexel; uniform vec2 uJitter;
uniform vec3 uPlayerPosition; uniform float uHolding;
vec3 toY(vec3 c) { return vec3(dot(c, vec3(0.25, 0.5, 0.25)), dot(c, vec3(0.5, 0.0, -0.5)), dot(c, vec3(-0.25, 0.5, -0.25))); }
vec3 fromY(vec3 c) { return vec3(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z); }
vec3 squash(vec3 c) { return c / (1.0 + luminance(c)); } vec3 expand(vec3 c) { return c / max(1.0 - luminance(c), 1e-3); }
vec4 historyBicubic(vec2 uv) {
  vec2 size = vec2(textureSize(uHistory, 0)), position = uv * size, centre = floor(position - 0.5) + 0.5, f = position - centre, f2 = f * f, f3 = f2 * f;
  vec2 w0 = -0.5 * f3 + f2 - 0.5 * f, w1 = 1.5 * f3 - 2.5 * f2 + 1.0, w2 = -1.5 * f3 + 2.0 * f2 + 0.5 * f, w3 = 0.5 * f3 - 0.5 * f2, w12 = w1 + w2; vec2 t0 = (centre - 1.0) / size, t3 = (centre + 2.0) / size, t12 = (centre + w2 / w12) / size;
  vec4 mainTap = textureLod(uHistory, t12, 0.0);
  vec4 r = vec4(textureLod(uHistory, vec2(t12.x, t0.y), 0.0).rgb, 1.0) * (w12.x * w0.y) + vec4(textureLod(uHistory, vec2(t0.x, t12.y), 0.0).rgb, 1.0) * (w0.x * w12.y) + vec4(mainTap.rgb, 1.0) * (w12.x * w12.y) + vec4(textureLod(uHistory, vec2(t3.x, t12.y), 0.0).rgb, 1.0) * (w3.x * w12.y) + vec4(textureLod(uHistory, vec2(t12.x, t3.y), 0.0).rgb, 1.0) * (w12.x * w3.y); return vec4(max(r.rgb / r.a, 0.0), mainTap.a); }
void main() {
  // Each output pixel takes the closest jittered sample, even when the scene is smaller.
  vec2 samplePixel = clamp(floor((vUv - uJitter) * uResolution) + 0.5, vec2(0.5), uResolution - 0.5);
  vec2 sampleUv = samplePixel * uTexel;
  float depth = textureLod(uDepth, sampleUv, 0.0).r;
  vec2 best = sampleUv;
  float nearest = depth;
  for (int i = 0; i < 4; i++) {
    vec2 uv = sampleUv + vec2((i & 1) * 2 - 1, (i >> 1) * 2 - 1) * uTexel;
    float d = textureLod(uDepth, uv, 0.0).r;
    if (d < nearest) { nearest = d; best = uv; }
  }
  float reactive = 0.0; vec2 stoneVelocity = vec2(0.0), beyondVelocity = vec2(0.0);
  vec3 m1 = vec3(0.0), m2 = vec3(0.0), centre = vec3(0.0), low = vec3(1e9), high = vec3(-1e9); float glass = 0.0, own = 0.0, cover = 1.0;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) { vec4 texel = textureLod(uColor, sampleUv + vec2(x, y) * uTexel, 0.0); float marked = texel.a > 1.5 ? 1.0 : 0.0; glass += marked; vec3 s = toY(squash(texel.rgb)); if (x == 0 && y == 0) { centre = s; own = marked; reactive = saturate(2.4 * (1.0 - texel.a)); } m1 += s; m2 += s * s; low = min(low, s); high = max(high, s); }
  m1 /= 9.0; m2 = sqrt(max(m2 / 9.0 - m1 * m1, 0.0));
  if (glass > 0.5) {
    // Dissolving stone: what is left of it and what shows between are averaged apart, over enough of the dither to know how much there is of each, and then laid over one another.
    vec3 stone = vec3(0.0), beyond = vec3(0.0); float there = 0.0, total = 0.0; // so is how each of the two moves: a choice between them, pixel by pixel, would show as a chequerboard
    for (int x = -2; x <= 2; x++) for (int y = -2; y <= 2; y++) { vec4 texel = textureLod(uColor, sampleUv + vec2(x, y) * uTexel, 0.0); float w = float((3 - abs(x)) * (3 - abs(y))), marked = texel.a > 1.5 ? w : 0.0; vec3 s = toY(squash(texel.rgb)); stone += s * marked; beyond += s * (w - marked); there += marked; total += w; vec2 v = textureLod(uNormalVelocity, sampleUv + vec2(x, y) * uTexel, 0.0).ba; stoneVelocity += v * marked; beyondVelocity += v * (w - marked); }
    stoneVelocity /= max(there, 0.5); beyondVelocity = total - there > 0.5 ? beyondVelocity / (total - there) : stoneVelocity;
    cover = smoothstep(0.07, 0.93, there / total); beyond = own < 0.5 && cover < 0.01 ? centre : beyond / max(total - there, 0.5); stone /= max(there, 0.5); // never a single pixel of it: behind one dissolving layer there may be another
    centre = m1 = mix(beyond, stone, cover); // How much there is of each is only roughly known from one frame, least of all at half and half: the past may differ by that much, or it would be pulled back to a pattern of dots.
    m2 = m2 * 0.5 + abs(stone - beyond) * 2.0 * cover * (1.0 - cover); low = m1 - 2.0 * m2; high = m1 + 2.0 * m2;
  }
  vec2 velocity = glass > 0.5 ? mix(beyondVelocity, stoneVelocity, cover) : textureLod(uNormalVelocity, best, 0.0).ba, previous = vUv - velocity;
  float speed = length(velocity / uTexel); float box = mix(1.35, 0.9, saturate(speed * 0.1)); vec3 lo = max(m1 - m2 * box, low), hi = min(m1 + m2 * box, high);
  // Positive alpha stores inverse depth. Negative alpha protects glass, the Ringer and nearby handholds.
  vec3 relative = worldFromDepth(sampleUv, depth) - uPlayerPosition;
  relative.y -= clamp(relative.y, 0.0, 1.8);
  float protection = 1.0 - smoothstep(0.8 + 0.55 * uHolding, 1.65 + uHolding, length(relative));
  float inverseDepth = (1.0 - depth) * 16.0;
  float metadata = glass > 0.5 ? -1.0 : protection > 0.0 ? -protection : inverseDepth;
  if (uReset > 0.5 || any(lessThan(previous, vec2(0.0))) || any(greaterThan(previous, vec2(1.0)))) {
    outColor = vec4(expand(fromY(centre)), metadata);
    return;
  }
  vec4 prior = speed < 0.01 ? textureLod(uHistory, previous, 0.0) : historyBicubic(previous);
  vec3 history = toY(squash(prior.rgb));
  if (glass > 0.5) history = mix(toY(squash(textureLod(uHistory, vUv - beyondVelocity, 0.0).rgb)), toY(squash(textureLod(uHistory, vUv - stoneVelocity, 0.0).rgb)), cover);
  vec3 middle = 0.5 * (lo + hi), extent = 0.5 * (hi - lo) + 1e-5, offset = history - middle; vec3 unit = abs(offset / extent); float outside = max(unit.x, max(unit.y, unit.z)); if (outside > 1.0) history = middle + offset / outside;
  // Prefer samples close to the output centre. On a newly uncovered edge, let the new colour take over.
  vec2 error = samplePixel - (vUv - uJitter) * uResolution;
  float confidence = max(0.2, 1.0 - 1.6 * dot(error, error));
  float blend = mix(0.085, 0.24, saturate(speed * 0.05)) * confidence;
  if (metadata >= 0.0 && prior.a >= 0.0) {
    float mismatch = abs(prior.a - inverseDepth) / max(max(prior.a, inverseDepth), 0.000016);
    blend = max(blend, 0.46 * smoothstep(0.08, 0.65, mismatch) * smoothstep(0.4, 4.0, speed));
  }
  outColor = vec4(max(expand(fromY(mix(history, centre, max(reactive, blend)))), 0.0), metadata);
}`;

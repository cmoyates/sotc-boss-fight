import { COMMON, HEADER } from '../glsl';
import { RECONSTRUCT } from './reconstruct';

export const TEMPORAL = /* glsl */ `${HEADER}${COMMON}${RECONSTRUCT}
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
    vec3 stone = vec3(0.0), beyond = vec3(0.0); float there = 0.0, total = 0.0;
    for (int x = -2; x <= 2; x++) for (int y = -2; y <= 2; y++) { vec4 texel = textureLod(uColor, vUv + vec2(x, y) * uTexel, 0.0); float w = float((3 - abs(x)) * (3 - abs(y))), marked = texel.a > 1.5 ? w : 0.0; vec3 s = toY(squash(texel.rgb)); stone += s * marked; beyond += s * (w - marked); there += marked; total += w; }
    cover = smoothstep(0.07, 0.93, there / total); beyond = own < 0.5 && cover < 0.01 ? centre : beyond / max(total - there, 0.5); stone /= max(there, 0.5); // never a single pixel of it: behind one dissolving layer there may be another
    centre = m1 = mix(beyond, stone, cover); vec3 apart = abs(stone - beyond) * 0.25; m2 = max(m2 * 0.5, apart); low = min(low, centre - apart); high = max(high, centre + apart);
  }
  vec2 velocity = textureLod(uNormalVelocity, cover < 0.45 ? behind : best, 0.0).ba, previous = vUv - velocity;
  float speed = length(velocity / uTexel); float box = mix(1.35, 0.9, saturate(speed * 0.1)); vec3 lo = max(m1 - m2 * box, low), hi = min(m1 + m2 * box, high);
  if (uReset > 0.5 || any(lessThan(previous, vec2(0.0))) || any(greaterThan(previous, vec2(1.0)))) { outColor = vec4(expand(fromY(centre)), 1.0); return; }
  vec3 history = toY(squash(historyBicubic(previous))); vec3 middle = 0.5 * (lo + hi), extent = 0.5 * (hi - lo) + 1e-5, offset = history - middle; vec3 unit = abs(offset / extent); float outside = max(unit.x, max(unit.y, unit.z)); if (outside > 1.0) history = middle + offset / outside;
  // What crosses the picture faster than a frame has no history: it is shown as it is.
  float blend = max(mix(0.055, 0.16, saturate(speed * 0.05)), saturate(2.4 * (1.0 - textureLod(uColor, vUv, 0.0).a))); outColor = vec4(max(expand(fromY(mix(history, centre, blend))), 0.0), 1.0);
}`;

/** The picture so far at another size, so that a change of resolution is not seen as a flash of raw pixels. */
export const CARRY = /* glsl */ `${HEADER}
uniform sampler2D uSource; in vec2 vUv; out vec4 outColor; void main() { outColor = textureLod(uSource, vUv, 0.0); }`;

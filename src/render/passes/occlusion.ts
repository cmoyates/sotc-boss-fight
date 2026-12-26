import { COMMON, HEADER } from '../glsl';
import { RECONSTRUCT } from './reconstruct';

/** How many of the creature's bones shade the ambient light. */
export const BODY_COUNT = 16;

/** Horizon-based ambient occlusion in two radii: contact detail and architectural mass. */
export const OCCLUSION = /* glsl */ `${HEADER}${COMMON}${RECONSTRUCT}
in vec2 vUv; out vec4 outColor; uniform vec2 uProjectionScale; uniform vec4 uBodyFrom[${BODY_COUNT}]; uniform vec4 uBodyTo[${BODY_COUNT}]; // xyz and radius, xyz and half length
/** The share of the sky that the creature's large bones leave open. Inside one of them, faces that look at its middle see none. */
float underBody(vec3 p, vec3 n) {
  float open = 1.0;
  for (int i = 0; i < ${BODY_COUNT}; i++) {
    vec3 a = uBodyFrom[i].xyz, along = uBodyTo[i].xyz - a; vec3 v = a + along * saturate(dot(p - a, along) / max(dot(along, along), 0.01)) - p; float r = uBodyFrom[i].w, d = max(length(v), 0.05);
    open *= 1.0 - 0.9 * saturate(dot(n, v) / d) * min(1.0, r / d) * min(1.0, (r + uBodyTo[i].w) / d);
  }
  return mix(0.32, 1.0, open); // the body is a ruin full of holes: light finds its way in from stone to stone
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

export const OCCLUSION_BLUR = /* glsl */ `${HEADER}${COMMON}${RECONSTRUCT}
in vec2 vUv; out vec4 outColor; uniform sampler2D uSource; uniform vec2 uDirection;
float eyeDepth(vec2 uv) { vec3 p = worldFromDepth(uv, textureLod(uDepth, uv, 0.0).r); return distance(p, uCameraPosition); }
void main() { float centre = eyeDepth(vUv), weight = 0.0; vec2 sum = vec2(0.0); for (int i = -3; i <= 3; i++) { vec2 uv = vUv + uDirection * float(i); float w = exp(-float(i * i) * 0.16) * exp(-abs(eyeDepth(uv) - centre) / (0.02 * centre + 0.02)); sum += textureLod(uSource, uv, 0.0).rg * w; weight += w; } outColor = vec4(sum / max(weight, 1e-4), 0.0, 1.0); }`;

import { COMMON, HEADER } from '../glsl';
import { RECONSTRUCT } from './reconstruct';

/**
 * Half-resolution screen-space local reflections for wet stone, puddles, rubbed bronze and the rough lake shore.
 * Rough or dry surfaces exit after two texture reads so dry stone costs nothing.
 * Returns RGB hit radiance and alpha hit confidence (0 = fall back cleanly to environment reflection).
 */
export const MIRROR = /* glsl */ `${HEADER}${COMMON}${RECONSTRUCT}
in vec2 vUv; out vec4 outColor;
uniform sampler2D uOpaque; uniform vec2 uHalfTexel;
void main() {
  vec2 pixel = fullPixel(vUv); float depth = textureLod(uDepth, pixel, 0.0).r;
  if (depth >= 1.0) { outColor = vec4(0.0); return; }
  vec4 surf = textureLod(uSurface, pixel, 0.0);
  // Alpha >= 0.75 marks emissive pixels; alpha / 0.75 is surface roughness in 0..1.
  if (surf.a >= 0.75) { outColor = vec4(0.0); return; }
  float roughness = surf.a / 0.75;
  float maxWeight = max(surf.r, max(surf.g, surf.b));
  if (roughness > 0.58 || maxWeight < 0.015) { outColor = vec4(0.0); return; }
  // Skip dissolved foreground stone so it never reflects onto itself.
  if (textureLod(uColor, pixel, 0.0).a > 1.5) { outColor = vec4(0.0); return; }

  vec3 p = worldFromDepth(pixel, depth);
  vec3 toEye = uCameraPosition - p;
  float eye = length(toEye);
  if (eye > 95.0) { outColor = vec4(0.0); return; }
  vec3 view = toEye / max(eye, 1e-4);
  vec3 n = octDecode(textureLod(uNormalVelocity, pixel, 0.0).rg);
  vec3 refl = reflect(-view, n);

  // Fade rays that point back towards the camera before they cross behind the lens.
  float backFade = smoothstep(-0.62, -0.05, dot(refl, -view));
  if (backFade <= 0.0) { outColor = vec4(0.0); return; }

  float jitter = ditherNoise(gl_FragCoord.xy + vec2(17.3, 41.7));
  float maxDist = clamp(eye * 0.95, 7.0, 44.0);
  vec3 origin = p + n * (0.014 + eye * 0.0025) + refl * (0.012 + eye * 0.002);

  vec4 startClip = uJitteredViewProjection * vec4(origin, 1.0);
  vec4 endClip = uJitteredViewProjection * vec4(origin + refl * maxDist, 1.0);
  // Clip ray end against a safe near plane so perspective division never flips sign.
  if (endClip.w < 0.08) {
    float clipT = (startClip.w - 0.08) / max(startClip.w - endClip.w, 1e-4);
    endClip = mix(startClip, endClip, saturate(clipT));
    maxDist *= saturate(clipT);
  }
  vec4 deltaClip = endClip - startClip;

  const int STEPS = 14;
  bool hit = false;
  float tHit = 0.0, tPrev = 0.0;
  vec2 hitUv = vec2(0.0);

  for (int i = 0; i < STEPS; i++) {
    float u = (float(i) + 0.15 + 0.85 * jitter) / float(STEPS);
    // Quadratic-biased spacing gives cm-scale precision near feet/puddles and long reach for pillars/giant.
    float t = u * (0.28 + 0.72 * u);
    vec4 probe = startClip + deltaClip * t;
    vec2 uv = probe.xy / probe.w * 0.5 + 0.5;
    if (probe.w <= 0.05 || any(greaterThan(abs(uv - 0.5), vec2(0.5)))) break;
    float d = textureLod(uDepth, uv, 0.0).r;
    float rayZ = probe.w;
    float sceneZ = linearDepth(d);
    float diff = rayZ - sceneZ;
    float stepWorld = maxDist * (t - tPrev);
    float thick = max(0.07, stepWorld * 1.75) + rayZ * 0.028;
    if (d < 1.0 && diff > 0.0 && diff < thick) {
      if (textureLod(uColor, uv, 0.0).a <= 1.5) {
        // Binary refinement between tPrev and t for crisp reflections on puddles and wet stone.
        float lo = tPrev, hi = t;
        for (int b = 0; b < 3; b++) {
          float mid = 0.5 * (lo + hi);
          vec4 mp = startClip + deltaClip * mid;
          vec2 muv = mp.xy / mp.w * 0.5 + 0.5;
          float md = textureLod(uDepth, muv, 0.0).r;
          float mdiff = mp.w - linearDepth(md);
          if (md < 1.0 && mdiff > 0.0 && mdiff < thick) hi = mid; else lo = mid;
        }
        vec4 fp = startClip + deltaClip * hi;
        hitUv = fp.xy / fp.w * 0.5 + 0.5;
        float fd = textureLod(uDepth, hitUv, 0.0).r;
        float fdiff = fp.w - linearDepth(fd);
        if (fd < 1.0 && fdiff > -0.02 && fdiff < thick * 1.15 && textureLod(uColor, hitUv, 0.0).a <= 1.5) {
          hit = true;
          tHit = hi;
          break;
        }
      }
    }
    tPrev = t;
  }

  if (!hit) { outColor = vec4(0.0); return; }

  // Softly reject hits on back-facing geometry so thin foreground silhouettes do not smear onto surfaces behind them.
  vec3 hitN = octDecode(textureLod(uNormalVelocity, hitUv, 0.0).rg);
  float frontHit = smoothstep(0.65, 0.05, dot(hitN, refl));

  // Smooth fade at screen borders, march end, high roughness and far camera distance so nothing pops.
  vec2 border = smoothstep(vec2(0.0), vec2(0.08), hitUv) * smoothstep(vec2(1.0), vec2(0.92), hitUv);
  float edgeFade = border.x * border.y;
  float distFade = 1.0 - smoothstep(0.72, 1.0, tHit);
  float roughFade = 1.0 - smoothstep(0.38, 0.58, roughness);
  float eyeFade = 1.0 - smoothstep(55.0, 95.0, eye);
  float confidence = saturate(edgeFade * distFade * roughFade * eyeFade * backFade * frontHit);
  if (confidence <= 0.002) { outColor = vec4(0.0); return; }

  // Cone-traced roughness blur from the mipmapped half-res opaque buffer; crisp full-res color for mirror puddles.
  float hitDist = maxDist * tHit;
  float coneLod = clamp(log2(1.0 + roughness * roughness * hitDist * 26.0), 0.0, 4.5);
  vec3 sharp = textureLod(uColor, hitUv, 0.0).rgb;
  vec3 blurred = textureLod(uOpaque, hitUv, coneLod).rgb;
  vec3 radiance = mix(sharp, blurred, smoothstep(0.15, 0.85, coneLod));
  outColor = vec4(min(radiance, vec3(18.0)), confidence);
}`;

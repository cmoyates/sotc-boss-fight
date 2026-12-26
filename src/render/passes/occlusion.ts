import { COMMON, HEADER } from '../glsl';
import { RECONSTRUCT } from './reconstruct';

/** How many of the creature's bones shade the ambient light. */
export const BODY_COUNT = 16;

/**
 * Ground-truth ambient occlusion (GTAO) and screen-space contact shadows in one half-resolution pass.
 * Red holds ambient visibility (including the creature's bone capsules); green holds direct-light contact visibility.
 */
export const OCCLUSION = /* glsl */ `${HEADER}${COMMON}${RECONSTRUCT}
in vec2 vUv; out vec4 outColor;
uniform vec2 uProjectionScale; uniform float uContactEnabled;
uniform vec4 uBodyFrom[${BODY_COUNT}]; uniform vec4 uBodyTo[${BODY_COUNT}]; // xyz and radius, xyz and half length

const float HALF_PI = 1.57079632679;

/** The share of the sky that the creature's large bones leave open. Inside one of them, faces that look at its middle see none. */
float underBody(vec3 p, vec3 n) {
  float open = 1.0;
  for (int i = 0; i < ${BODY_COUNT}; i++) {
    vec3 a = uBodyFrom[i].xyz, along = uBodyTo[i].xyz - a;
    vec3 v = a + along * saturate(dot(p - a, along) / max(dot(along, along), 0.01)) - p;
    float r = uBodyFrom[i].w, d = max(length(v), 0.05);
    open *= 1.0 - 0.9 * saturate(dot(n, v) / d) * min(1.0, r / d) * min(1.0, (r + uBodyTo[i].w) / d);
  }
  return mix(0.32, 1.0, open); // the body is a ruin full of holes: light finds its way in from stone to stone
}

/** Closed-form cosine-weighted GTAO integral on one side of a slice. */
float gtaoArc(float h, float gamma, float cosG, float sinG) {
  return 0.25 * (-cos(2.0 * h - gamma) + cosG + 2.0 * h * sinG);
}

/**
 * Short depth ray towards the active key light (sun, or the open eye at the end).
 * Grounds boots, hands on stone, pebbles, grass roots and ribbons without haloing the Ringer or shadowing from dissolving stone.
 */
float contactLight(vec3 worldPos, vec3 worldNormal, float eye, float jitter) {
  if (uContactEnabled < 0.5 || eye > 52.0) return 1.0;
  // Fade smoothly under overcast storm cloud; return to full strength under the open eye.
  float keyClarity = mix(1.0 - smoothstep(0.35, 0.90, uWeather.x), 1.0, uDread);
  if (keyClarity < 0.01) return 1.0;
  float nl = dot(worldNormal, uSunDirection);
  if (nl < 0.02) return 1.0; // a face turned away from the light is lit through its own cloth or leaf, and nothing close by takes that away

  // Offset slightly along normal and key direction so flat grazing slopes never self-shadow while fingers, ribbons and roots ground crisply.
  vec3 origin = worldPos + worldNormal * (0.0016 + eye * 0.00075) + uSunDirection * (0.002 + eye * 0.00055);
  float rayLength = 0.25 + eye * 0.016;
  vec4 startClip = uJitteredViewProjection * vec4(origin, 1.0);
  vec4 stepClip = uJitteredViewProjection * vec4(uSunDirection * rayLength, 0.0);

  float bias = 0.0018 + eye * 0.00085;
  float thick = 0.050 + eye * 0.022;
  float blocked = 0.0;
  const int STEPS = 8;

  for (int i = 0; i < STEPS; i++) {
    float u = (float(i) + 0.08 + 0.92 * jitter) / float(STEPS);
    // Dense mm-to-cm taps near the surface catch fingers, ribbons, pebbles and grass roots; later taps ground boots and ledges.
    float t = u * (0.24 + 0.76 * u);
    vec4 probe = startClip + stepClip * t;
    vec2 uv = probe.xy / probe.w * 0.5 + 0.5;
    if (probe.w <= 0.05 || any(greaterThan(abs(uv - 0.5), vec2(0.5)))) break;
    float d = textureLod(uDepth, uv, 0.0).r;
    if (d >= 1.0) continue;
    float gap = probe.w - linearDepth(d);
    if (gap > bias && gap < thick) {
      // Never cast shadows from stone being dissolved in front of the camera.
      if (textureLod(uColor, uv, 0.0).a > 1.5) continue;
      float occluder = smoothstep(bias, bias * 2.1, gap) * (1.0 - smoothstep(thick * 0.52, thick, gap));
      blocked = max(blocked, occluder * (1.0 - t * t));
      if (blocked > 0.96) break;
    }
  }
  float fade = (1.0 - smoothstep(26.0, 52.0, eye)) * smoothstep(0.02, 0.22, nl) * keyClarity;
  return 1.0 - 0.86 * blocked * fade;
}

void main() {
  vec2 pixel = fullPixel(vUv); float depth = textureLod(uDepth, pixel, 0.0).r;
  if (depth >= 1.0) { outColor = vec4(1.0); return; }
  // Dissolved foreground stone receives neither AO nor contact shadows.
  if (textureLod(uColor, pixel, 0.0).a > 1.5) { outColor = vec4(1.0); return; }
  // Emissive surfaces (such as the Tenor's eyes) are never darkened.
  vec4 surf = textureLod(uSurface, pixel, 0.0);
  if (surf.a > 0.96) { outColor = vec4(1.0); return; }

  vec3 viewP = viewFromDepth(pixel, depth);
  float eye = length(viewP);
  vec3 worldN = octDecode(textureLod(uNormalVelocity, pixel, 0.0).rg);
  vec3 viewN = normalize(mat3(uViewMatrix) * worldN);
  vec3 viewV = -viewP / max(eye, 1e-4);
  // Ribbons, leaves and blades may turn their normal away from the lens. What one sees of them faces the lens all the same.
  viewN = normalize(viewN + viewV * max(0.0, 0.12 - dot(viewN, viewV)));

  // Spatio-temporal blue-noise-like jitter resolved by TAA.
  float dither = ditherNoise(gl_FragCoord.xy);
  float dither2 = fract(dither * 7.13 + 0.37);

  // Single-pass GTAO covering both cm-scale crevices and architectural mass via quadratic step spacing.
  float radius = 1.85 + eye * 0.011;
  vec2 uvRadius = uProjectionScale * radius / max(eye, 0.2);
  float maxUv = min(0.18, max(uvRadius.x, uvRadius.y));
  if (max(uvRadius.x, uvRadius.y) > 0.18) uvRadius *= 0.18 / max(uvRadius.x, uvRadius.y);
  // Keep steps outside the current half-res texel to prevent sub-pixel grass flicker.
  vec2 minTexel = 2.0 / uResolution;
  float invR2 = 1.0 / max(radius * radius, 0.04);

  float visibility = 0.0;
  const int SLICES = 2;
  const int STEPS = 3;

  for (int i = 0; i < SLICES; i++) {
    float phi = (float(i) + dither) * (PI / float(SLICES));
    vec2 dir2 = vec2(cos(phi), sin(phi));
    vec2 stepUv = dir2 * uvRadius;
    vec3 sliceVec = vec3(dir2, 0.0);
    vec3 planeN = normalize(cross(sliceVec, viewV));
    vec3 orthoDir = normalize(sliceVec - dot(sliceVec, viewV) * viewV);
    vec3 projN = viewN - planeN * dot(viewN, planeN);
    float projNLen = max(length(projN), 1e-4);
    float cosGamma = clamp(dot(projN, viewV) / projNLen, -1.0, 1.0);
    float gamma = sign(dot(projN, orthoDir)) * acos(cosGamma);
    float sinGamma = sin(gamma);

    float maxCos1 = -1.0, maxCos2 = -1.0;
    for (int j = 0; j < STEPS; j++) {
      float u = (float(j) + 0.12 + 0.88 * dither2) / float(STEPS);
      float t = u * u;
      vec2 offset = stepUv * t;
      // Avoid sampling the exact same texel on close geometry or thin grass blades.
      if (abs(offset.x) < minTexel.x && abs(offset.y) < minTexel.y) offset = dir2 * minTexel * 1.15;

      vec2 uv1 = pixel - offset;
      float d1 = textureLod(uDepth, uv1, 0.0).r;
      if (d1 < 1.0) {
        vec3 delta1 = viewFromDepth(uv1, d1) - viewP;
        float len2 = dot(delta1, delta1);
        float invLen = inversesqrt(max(len2, 1e-6));
        float cosH = dot(delta1, viewV) * invLen;
        // Distance falloff plus thickness attenuation prevents dark halos around the Ringer against far terrain.
        float distAtten = saturate(1.0 - len2 * invR2);
        float thickAtten = 1.0 - smoothstep(radius * 0.42, radius * 1.05, max(delta1.z, 0.0));
        cosH = mix(-1.0, cosH, distAtten * thickAtten);
        maxCos1 = max(maxCos1, cosH);
      }

      vec2 uv2 = pixel + offset;
      float d2 = textureLod(uDepth, uv2, 0.0).r;
      if (d2 < 1.0) {
        vec3 delta2 = viewFromDepth(uv2, d2) - viewP;
        float len2 = dot(delta2, delta2);
        float invLen = inversesqrt(max(len2, 1e-6));
        float cosH = dot(delta2, viewV) * invLen;
        float distAtten = saturate(1.0 - len2 * invR2);
        float thickAtten = 1.0 - smoothstep(radius * 0.42, radius * 1.05, max(delta2.z, 0.0));
        cosH = mix(-1.0, cosH, distAtten * thickAtten);
        maxCos2 = max(maxCos2, cosH);
      }
    }

    float h1 = clamp(-acos(clamp(maxCos1, -1.0, 1.0)), gamma - HALF_PI, gamma + HALF_PI);
    float h2 = clamp( acos(clamp(maxCos2, -1.0, 1.0)), gamma - HALF_PI, gamma + HALF_PI);
    float open = max(gtaoArc(gamma - HALF_PI, gamma, cosGamma, sinGamma) + gtaoArc(gamma + HALF_PI, gamma, cosGamma, sinGamma), 1e-4);
    visibility += saturate((gtaoArc(h1, gamma, cosGamma, sinGamma) + gtaoArc(h2, gamma, cosGamma, sinGamma)) / open);
  }

  float ao = saturate(visibility / float(SLICES));
  // Subtle bias to keep shallow micro-roughness clean while grounding crevices and corners.
  ao = saturate(pow(ao, 1.15));

  vec3 worldP = worldFromDepth(pixel, depth);
  ao *= underBody(worldP, worldN);
  float contact = contactLight(worldP, worldN, eye, fract(dither + 0.5));
  outColor = vec4(ao, contact, 0.0, 1.0);
}`;

/** Depth-aware separable blur using fast linear depth: smooth on GTAO, tight on contact shadows so fine grounding stays crisp. */
export const OCCLUSION_BLUR = /* glsl */ `${HEADER}${COMMON}${RECONSTRUCT}
in vec2 vUv; out vec4 outColor; uniform sampler2D uSource; uniform vec2 uDirection;
void main() {
  float centreDepth = textureLod(uDepth, fullPixel(vUv), 0.0).r;
  if (centreDepth >= 1.0) { outColor = vec4(1.0); return; }
  float centreZ = linearDepth(centreDepth);
  vec2 centreVal = textureLod(uSource, vUv, 0.0).rg;

  float aoSum = centreVal.r, aoW = 1.0;
  float contactSum = centreVal.g, contactW = 1.0;
  float invDepthTol = 1.0 / (0.016 * centreZ + 0.016);

  for (int i = -2; i <= 2; i++) {
    if (i == 0) continue;
    vec2 uv = vUv + uDirection * float(i);
    float d = textureLod(uDepth, fullPixel(uv), 0.0).r;
    if (d >= 1.0) continue;
    float depthW = exp(-abs(linearDepth(d) - centreZ) * invDepthTol);
    float w = exp(-float(i * i) * 0.28) * depthW;
    vec2 sampleVal = textureLod(uSource, uv, 0.0).rg;
    aoSum += sampleVal.r * w; aoW += w;
    // Contact shadows stay tight (only 1-texel neighbours) so fingers, grass roots, pebbles and ribbons never smear.
    if (abs(i) == 1) {
      float cw = 0.40 * depthW;
      contactSum += sampleVal.g * cw; contactW += cw;
    }
  }
  outColor = vec4(aoSum / aoW, contactSum / contactW, 0.0, 1.0);
}`;

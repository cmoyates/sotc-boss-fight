import { FULL_FRAGMENT } from '../glsl';
import { RECONSTRUCT } from './reconstruct';

/**
 * Ray-marched haze lit through the shadow cascades: shafts between ribs, the giant's shadow hanging in the air,
 * and layered valley/lake height fog. Pre-projects the ray into all four orthographic shadow cascades once per pixel.
 */
export const VOLUME = /* glsl */ `${FULL_FRAGMENT}${RECONSTRUCT}
in vec2 vUv; out vec4 outColor; uniform sampler3D uNoise;
uniform sampler2D uHeightCore; uniform sampler2D uValleyRelief; uniform float uValleyScale;

float groundMist(vec3 p, float noise) {
  if (uValleyScale == 0.0 || p.y > 46.0) return 0.0;
  vec2 uv = p.xz * uValleyScale + 0.5;
  float margin = 1.0 - smoothstep(0.42, 0.5, max(abs(uv.x - 0.5), abs(uv.y - 0.5)));
  if (margin <= 0.0) return 0.0;
  float bed = textureLod(uHeightCore, uv, 0.0).r;
  float above = max(0.0, p.y - max(0.0, bed));
  if (above > 12.0) return 0.0;
  float hollow = textureLod(uValleyRelief, uv, 2.0).a;
  float layer = exp(-above * 0.29) * (1.0 - smoothstep(14.0, 44.0, p.y));
  float basin = smoothstep(0.0, 0.12, hollow) + 0.58 * (1.0 - smoothstep(0.0, 8.0, bed));
  return margin * layer * basin * smoothstep(0.22, 0.74, noise);
}

float henyey(float mu, float g) {
  float g2 = g * g;
  return (1.0 - g2) / (4.0 * PI * pow(max(1.0 + g2 - 2.0 * g * clamp(mu, -1.0, 1.0), 1e-4), 1.5));
}

void main() {
  vec2 pixel = fullPixel(vUv); float depth = textureLod(uDepth, pixel, 0.0).r;
  vec3 p = worldFromDepth(pixel, min(depth, 0.9999999));
  vec3 ray = p - uCameraPosition;
  float rayLen = length(ray);
  float total = depth >= 1.0 ? 700.0 : rayLen;
  vec3 d = ray / max(rayLen, 1e-4);
  float reach = min(total, 640.0);

  float mu = dot(d, uSunDirection);
  float gForward = mix(0.77, 0.60, uDread);
  vec3 sun = uSunColor * (henyey(mu, gForward) * 0.75 + henyey(mu, 0.16) * 0.44);
  // The glow stands around the open eye, not in front of its disc.
  if (depth >= 1.0) sun *= mix(1.0, 0.45, uDread * smoothstep(0.99297, 0.99523, mu));
  // Match ambient in-scattering to the actual horizon band so valley mist agrees with golden light, storm and eye.
  float ambElev = mix(0.20, 0.35, saturate(d.y * 2.2 + 0.16));
  vec3 ambient = airColor(normalize(vec3(d.x, ambElev, d.z)), 4.5) * 0.62;

  bool hasClouds = uCloudShadowMap.w > 0.01;
  vec2 noiseDrift = vec2(0.64, 0.77) * uRainMotion.y * 0.003;
  float valleyWeight = 0.14 * (1.0 - 0.8 * max(uDread, uWeather.x)); // rain and the eye need the whole depth of the valley

  // Near surfaces need far fewer steps to integrate the thin air in front of them; distant valley and sky keep full resolution.
  int steps = reach < 35.0 ? 6 : (reach < 140.0 ? 10 : 16);
  float invSteps = 1.0 / float(steps);
  float dither = ditherNoise(gl_FragCoord.xy);
  vec3 light = vec3(0.0);
  float transmittance = 1.0, previous = 0.0;

  for (int i = 0; i < 16; i++) {
    if (i >= steps) break;
    float u = (float(i) + 1.0) * invSteps;
    // Quadratic spacing clusters samples near the camera and around the giant without pow() overhead.
    float next = reach * u * (0.14 + 0.86 * u);
    float dt = next - previous;
    float t = min(previous + dt * dither, reach * 0.992); // never step behind the solid hit surface
    previous = next;
    vec3 q = uCameraPosition + d * t;
    if (q.y > 220.0 && d.y > 0.05) break;

    float mist = textureLod(uNoise, vec3(q.xz * 0.006 - noiseDrift, q.y * 0.018), 0.0).r;
    // Layered basin mist: dense water vapour hugging the lake plus a softer 18 m valley stratum that lets the 65 m giant tower above it.
    float lakeDist = length((q.xz - vec2(-25.0, -15.0)) * vec2(0.8, 1.0));
    float lakeLow = exp(-max(q.y, 0.0) * 0.16) * smoothstep(160.0, 55.0, lakeDist);
    float valleyLayer = exp(-max(q.y, 0.0) * 0.058) * smoothstep(270.0, 95.0, lakeDist) * valleyWeight;
    float lake = (lakeLow + valleyLayer) * smoothstep(0.35, 0.80, mist);
    float sigma = fogDensity(q) * (0.55 + 0.88 * mist) + uFog.w * (lake * 0.00215 + 0.0065 * groundMist(q, mist));

    // Tiny +z bias prevents bright light shafts from leaking through solid stone limbs.
    vec3 uvz; int c = selectCascade(q, uvz);
    float shadow = c < 0 ? 1.0 : cascadeTap(c, vec3(uvz.xy, uvz.z + 0.00022));
    if (hasClouds && shadow > 0.02) shadow *= cloudShadow(q);

    float s = exp(-sigma * dt);
    light += transmittance * (1.0 - s) * (sun * shadow + ambient);
    transmittance *= s;
  }
  outColor = vec4(light, transmittance);
}`;

export const COMPOSITE = /* glsl */ `${FULL_FRAGMENT}${RECONSTRUCT}
in vec2 vUv; out vec4 outColor;
uniform sampler2D uOcclusion; uniform sampler2D uMirrorSsr; uniform sampler2D uVolume;
uniform vec2 uHalfTexel; uniform sampler2D uStreaks;

/** Multi-bounce ambient occlusion tint (Jimenez et al. 2016): stops occluded folds from turning flat grey. */
vec3 multiBounceAO(float ao, vec3 albedo) {
  vec3 a =  2.0404 * albedo - 0.3324;
  vec3 b = -4.7951 * albedo + 0.6417;
  vec3 c =  2.7552 * albedo + 0.6903;
  return max(vec3(ao), ((ao * a + b) * ao + c) * ao);
}

/** Rain too far away to be drops: two cylinders of streaks round the camera, hidden by whatever stands before them. */
float rainCurtains(vec3 d, float eye) {
  float level = length(d.xz), sum = 0.0; if (level < 0.25) return 0.0; float azimuth = atan(d.z, d.x) / (2.0 * PI), lean = dot(vec2(-d.z, d.x) / level, vec2(0.64, 0.77)) * mix(0.32, 0.72, uRainMotion.w);
  for (int i = 0; i < 2; i++) { float radius = 10.0 * exp2(float(i) * 1.15), away = radius / level, tiles = floor(2.0 * PI * radius / (2.3 + 1.1 * float(i))), tall = 4.4 + 3.4 * float(i), height = d.y / level * radius + uCameraPosition.y;
    float seen = smoothstep(away * 0.92, away * 1.1, eye); if (seen <= 0.0) break; float swell = 0.62 + 0.38 * sin(azimuth * 6.2831853 * float(5 + 3 * i) + uRainMotion.y * (0.16 - 0.04 * float(i)) + height * 0.05);
    sum += texture(uStreaks, vec2(azimuth * tiles + float(i) * 0.37 + height * lean / (2.3 + 1.1 * float(i)), (height + uRainMotion.x * (1.0 + 0.12 * float(i))) / tall)).r * seen * swell * (1.0 - 0.18 * float(i)); }
  return sum * smoothstep(0.25, 0.6, level);
}

void main() {
  vec4 c = textureLod(uColor, vUv, 0.0);
  float dissolved = c.a > 1.5 ? 2.0 : 0.0;
  c.a -= dissolved;
  float depth = textureLod(uDepth, vUv, 0.0).r;
  bool isSky = depth >= 1.0;
  float centreZ = isSky ? uDepthParams.y : linearDepth(depth);
  vec3 p = worldFromDepth(vUv, min(depth, 0.9999999));
  float eye = distance(p, uCameraPosition);
  vec3 dir = (p - uCameraPosition) / max(eye, 1e-4);

  vec4 surf = isSky ? vec4(0.0, 0.0, 0.0, 0.74) : textureLod(uSurface, vUv, 0.0);
  float emissiveShare = isSky ? 0.0 : saturate((surf.a - 0.75) * 4.0);
  bool wantSsr = !isSky && emissiveShare < 0.01 && dissolved < 0.5 && (surf.a / 0.75) < 0.58 && max(surf.r, max(surf.g, surf.b)) > 0.015;

  // Snapped bilateral upsample of the half-resolution buffers: exact half-res texel centres with symmetric depth rejection
  // so haze and AO never bleed across thin limbs, silhouettes or holes looking into the sky.
  vec2 halfCoord = vUv / uHalfTexel - 0.5;
  vec2 baseCell = floor(halfCoord);
  vec2 fracCell = saturate(halfCoord - baseCell);

  vec4 volume = vec4(0.0), ssr = vec4(0.0);
  vec2 occlusion = vec2(0.0);
  float wSum = 0.0, ssrWSum = 0.0;
  vec4 farthestVol = vec4(0.0, 0.0, 0.0, 1.0);
  float farthestZ = -1.0;

  for (int i = 0; i < 4; i++) {
    vec2 cellOff = vec2(float(i & 1), float(i >> 1));
    vec2 uv = clamp((baseCell + cellOff + 0.5) * uHalfTexel, uHalfTexel * 0.5, 1.0 - uHalfTexel * 0.5);
    float bilinear = (cellOff.x > 0.5 ? fracCell.x : 1.0 - fracCell.x) * (cellOff.y > 0.5 ? fracCell.y : 1.0 - fracCell.y);
    float d = textureLod(uDepth, fullPixel(uv), 0.0).r;
    bool tapSky = d >= 1.0;
    float z = tapSky ? uDepthParams.y : linearDepth(d);
    vec4 vTap = textureLod(uVolume, uv, 0.0);
    if (z > farthestZ) { farthestZ = z; farthestVol = vTap; }

    float depthW;
    if (isSky) {
      depthW = tapSky ? 1.0 : 0.0;
    } else if (tapSky) {
      depthW = 0.0;
    } else {
      float rel = abs(z - centreZ) / max(min(z, centreZ), 0.08);
      depthW = exp(-rel * 14.0);
    }
    float w = (bilinear + 0.02) * depthW;
    volume += vTap * w;
    if (!isSky) {
      occlusion += textureLod(uOcclusion, uv, 0.0).rg * w;
      if (wantSsr && depthW > 0.05) {
        vec4 tapSurf = textureLod(uSurface, fullPixel(uv), 0.0);
        float roughW = exp(-abs(tapSurf.a - surf.a) * 14.0);
        float sw = w * roughW;
        ssr += textureLod(uMirrorSsr, uv, 0.0) * sw;
        ssrWSum += sw;
      }
    }
    wSum += w;
  }

  if (wSum > 1e-4) {
    volume /= wSum;
    if (!isSky) occlusion /= wSum;
  } else {
    // Thin hole or 1-pixel silhouette missed by all four half-res taps: avoid foreground haze bleeding onto sky.
    volume = isSky ? (farthestZ > 400.0 ? farthestVol : vec4(0.0, 0.0, 0.0, 1.0)) : farthestVol;
    occlusion = vec2(1.0);
  }
  if (ssrWSum > 1e-4) ssr /= ssrWSum;

  vec3 color = c.rgb;
  if (!isSky) {
    // Local screen-space reflections replace the fallback environment reflection before occlusion, conserving energy.
    if (wantSsr && ssr.a > 0.002) {
      vec3 envWeight = surf.rgb;
      float roughness = surf.a / 0.75;
      vec3 n = octDecode(textureLod(uNormalVelocity, vUv, 0.0).rg);
      float even = 1.0 - roughness * roughness; vec3 refl = normalize(mix(n, reflect(dir, n), even * (sqrt(even) + 1.0 - even)));
      float dielectric = 1.0 - smoothstep(0.01, 0.05, max(envWeight.r, max(envWeight.g, envWeight.b)) - min(envWeight.r, min(envWeight.g, envWeight.b)));
      float glossHint = dielectric * smoothstep(0.45, 0.05, roughness);
      float behind = glossHint * (1.0 - smoothstep(0.05, 0.45, refl.y)) * 0.75;
      // The same reading of the surroundings as in shade(), so that what goes out is what went in.
      vec3 fallbackEnv = mix(environmentLight(refl, roughness), ambientLight(n) * 0.045, behind);
      vec3 replaced = min(fallbackEnv * envWeight, color * c.a);
      color += (ssr.rgb * envWeight - replaced) * ssr.a;
    }

    // Scene alpha holds the indirect share. Contact shadows darken direct light only; emissive is untouched.
    vec3 approxAlbedo = clamp(color / max(max(color.r, max(color.g, color.b)), 0.12) * 0.42, 0.04, 0.72);
    vec3 aoTint = multiBounceAO(occlusion.r, approxAlbedo);
    vec3 shadeMask = mix(vec3(occlusion.g), aoTint, c.a);
    color *= mix(shadeMask, vec3(1.0), emissiveShare);

    // Aerial perspective: Rayleigh wavelength separation plus far Mie depth beyond the volumetric march.
    float beyond = max(eye - 640.0, 0.0);
    float far = beyond > 0.0 ? opticalDepth(uCameraPosition + dir * 640.0, p) * 0.76 : 0.0;
    float ridgeBoost = smoothstep(320.0, 2600.0, eye);
    vec3 extinction = exp(-uFog.x * airScatter() * eye * (1.0 + 0.35 * ridgeBoost) - far);
    color = mix(hazeColor(dir), color, extinction);
  }

  color = color * volume.a + volume.rgb;
  float curtain = 0.0;
  if (uWeather.y > 0.01 && uRainMotion.z > 0.01) {
    curtain = saturate(rainCurtains(dir, !isSky ? eye : 1e5) * 0.26 * uWeather.y * uRainMotion.z);
    color = mix(color, sampleSky(normalize(vec3(dir.x, 0.4, dir.z)), 6.5).rgb * 1.15 + uSunColor * 0.02 * pow(saturate(dot(dir, uSunDirection)), 8.0), curtain);
  }
  outColor = vec4(color, 1.0 - saturate(curtain * 1.6) + dissolved * 32.0); // alpha: how much of this pixel may keep its history, and far more on what is being dissolved, so that dust drawn in front cannot wash the mark away
}`;

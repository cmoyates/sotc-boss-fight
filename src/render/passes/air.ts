import { FULL_FRAGMENT } from '../glsl';
import { RECONSTRUCT } from './reconstruct';

/** Ray-marched haze lit through the shadow cascades: shafts between ribs, the creature's shadow hanging in the air. */
export const VOLUME = /* glsl */ `${FULL_FRAGMENT}${RECONSTRUCT}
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

export const COMPOSITE = /* glsl */ `${FULL_FRAGMENT}${RECONSTRUCT}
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

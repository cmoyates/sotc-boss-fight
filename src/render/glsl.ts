import { WIND_GLSL } from '../core/wind';

/** Shared GLSL. Everything here is GLSL ES 3.00 and assumes the global uniforms from globals.ts. */

export const HEADER = /* glsl */ `
precision highp float; precision highp int; precision highp sampler2D; precision highp sampler3D; precision highp sampler2DShadow;
`;

export const COMMON = /* glsl */ `
#define PI 3.14159265359
#define saturate(x) clamp(x, 0.0, 1.0)
uniform float uTime; uniform float uFrame; uniform vec2 uResolution;
uniform vec3 uCameraPosition; uniform mat4 uViewProjection; uniform mat4 uPreviousViewProjection; uniform mat4 uInverseViewProjection;
uniform vec3 uSunDirection; uniform vec3 uSunColor; uniform float uDread; // the key light: the sun, or in the end the open eye
uniform vec4 uWeather; // cloud, rain, wet film, standing water
uniform vec4 uRainMotion; // metres fallen, metres drifted with the wind, 1 = falling .. 0 = hanging, squall
float hash12(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec2 hash22(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
vec3 hash32(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yxz + 33.33); return fract((q.xxy + q.yzz) * q.zyx); }
float valueNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), f.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), f.x), f.y);
}
float fbm2(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * valueNoise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.1; a *= 0.5; } return s / 0.9375; }
// Interleaved gradient noise, animated for TAA.
float ditherNoise(vec2 pixel) { return fract(52.9829189 * fract(dot(pixel + 5.588238 * mod(uFrame, 64.0), vec2(0.06711056, 0.00583715)))); }
float luminance(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec2 octEncode(vec3 n) { n /= abs(n.x) + abs(n.y) + abs(n.z); return n.z >= 0.0 ? n.xy : (1.0 - abs(n.yx)) * vec2(n.x >= 0.0 ? 1.0 : -1.0, n.y >= 0.0 ? 1.0 : -1.0); }
vec3 octDecode(vec2 e) { vec3 n = vec3(e, 1.0 - abs(e.x) - abs(e.y)); float t = max(-n.z, 0.0); n.x += n.x >= 0.0 ? -t : t; n.y += n.y >= 0.0 ? -t : t; return normalize(n); }
`;

/** Sky dome storage: longitude by square-root latitude, so the horizon gets most of the texels. Only a tenth of the rows lie below it. */
export const SKY_SAMPLE = /* glsl */ `
uniform sampler2D uSkyA; uniform sampler2D uSkyB; uniform float uSkyBlend; uniform sampler2D uSkyClear; uniform vec3 uSkyTint;
vec2 skyUv(vec3 d) { float e = asin(clamp(d.y, -1.0, 1.0)) / (0.5 * PI); return vec2(atan(d.z, d.x) / (2.0 * PI) + 0.5, 0.1 + (e < 0.0 ? -0.1 : 0.9) * sqrt(abs(e))); }
vec3 skyDirection(vec2 uv) { float v = (uv.y - 0.1) / (uv.y < 0.1 ? 0.1 : 0.9); float e = sign(v) * v * v * 0.5 * PI; float a = (uv.x - 0.5) * 2.0 * PI; return vec3(cos(e) * cos(a), sin(e), cos(e) * sin(a)); }
/** Sky with clouds; alpha is cloud transmittance. */
vec4 sampleSky(vec3 d, float lod) { vec2 uv = skyUv(d); return mix(textureLod(uSkyA, uv, lod), textureLod(uSkyB, uv, lod), uSkyBlend) * vec4(uSkyTint, 1.0); }
/** Cloudless atmosphere, used for haze. */
vec3 sampleClearSky(vec3 d, float lod) { return textureLod(uSkyClear, skyUv(d), lod).rgb * uSkyTint; }
/** What the air itself looks like in a direction: clear blue or gold, or under the storm the grey of what hangs over it. */
vec3 airColor(vec3 d, float lod) { vec3 clear = sampleClearSky(d, lod); return uWeather.x > 0.01 ? mix(clear, sampleSky(d, lod + 2.5).rgb, uWeather.x * 0.92) : clear; }
`;

export const SHADOWS = /* glsl */ `
uniform sampler2DShadow uShadowAtlas; uniform mat4 uShadowMatrix[4]; uniform vec4 uShadowTexel; uniform sampler2D uCloudShadow; uniform vec4 uCloudShadowMap; // offset xy, scale, strength
float cascadeTap(int cascade, vec3 uvz) {
  vec2 tile = vec2(float(cascade & 1), float(cascade >> 1)) * 0.5;
  return texture(uShadowAtlas, vec3(tile + clamp(uvz.xy, 0.0015, 0.9985) * 0.5, uvz.z));
}
int selectCascade(vec3 world, out vec3 uvz) {
  for (int i = 0; i < 4; i++) {
    vec4 p = uShadowMatrix[i] * vec4(world, 1.0);
    if (all(lessThan(abs(p.xy - 0.5), vec2(0.485))) && p.z < 1.0) { uvz = p.xyz; return i; }
  }
  return -1;
}
float cloudShadow(vec3 world) {
  vec2 p = world.xz + uSunDirection.xz / max(uSunDirection.y, 0.1) * (1700.0 - world.y);
  float d = textureLod(uCloudShadow, (p + uCloudShadowMap.xy) * uCloudShadowMap.z, 0.0).r;
  return mix(1.0, d, uCloudShadowMap.w);
}
float sunShadowHard(vec3 world) { vec3 uvz; int c = selectCascade(world, uvz); return c < 0 ? 1.0 : cascadeTap(c, uvz); }
float cascadePcf(int c, vec3 world, vec3 normal, float dither) {
  float texel = uShadowTexel[c];
  float slope = 1.0 - saturate(dot(normal, uSunDirection));
  vec3 uvz = (uShadowMatrix[c] * vec4(world + normal * texel * (0.9 + 2.2 * slope) + uSunDirection * texel * 0.6, 1.0)).xyz;
  float radius = (c == 0 ? 3.0 : c == 1 ? 2.2 : 1.8) / 2048.0;
  float sum = 0.0, angle = dither * 2.0 * PI; const int TAPS = 9;
  for (int i = 0; i < TAPS; i++) { float r = sqrt((float(i) + 0.5) / float(TAPS)); float a = angle + float(i) * 2.399963; sum += cascadeTap(c, vec3(uvz.xy + vec2(cos(a), sin(a)) * r * radius, uvz.z)); }
  return sum / float(TAPS);
}
float sunShadow(vec3 world, vec3 normal, float dither) {
  vec3 uvz; int c = selectCascade(world, uvz); if (c < 0) return 1.0;
  float s = cascadePcf(c, world, normal, dither);
  // Smoothly blend only in the outer border of each cascade so seams never show on stone or grass.
  float edge = max(abs(uvz.x - 0.5), abs(uvz.y - 0.5));
  if (c < 3 && edge > 0.425) {
    vec4 nextP = uShadowMatrix[c + 1] * vec4(world, 1.0);
    if (all(lessThan(abs(nextP.xy - 0.5), vec2(0.485))) && nextP.z < 1.0)
      s = mix(s, cascadePcf(c + 1, world, normal, dither), smoothstep(0.425, 0.485, edge));
  }
  return s;
}
`;

export const LIGHTING = /* glsl */ `
uniform vec3 uGroundBounce; uniform float uAmbientScale; uniform sampler2D uIrradiance; uniform float uMirror;
struct Surface {
  vec3 albedo; vec3 normal; float roughness; float metallic; float ao; float translucency; vec3 transmission; float sheen; vec3 emission; float wrap; float matte; // matte 1 = loose fibres, which never turn into a mirror at grazing angles
  float gloss; float hollow; float sunlit; // gloss 1 = a skin of water that mirrors the sky; hollow = how readily water stands here, about -1..1; sunlit = what the surface's own small relief lets through
};
Surface defaultSurface() { Surface s; s.albedo = vec3(0.5); s.normal = vec3(0, 1, 0); s.roughness = 0.9; s.metallic = 0.0; s.ao = 1.0; s.translucency = 0.0; s.transmission = vec3(0.0); s.sheen = 0.0; s.emission = vec3(0.0); s.wrap = 0.0; s.matte = 0.0; s.gloss = 0.0; s.hollow = 0.0; s.sunlit = 1.0; return s; }
vec3 ambientLight(vec3 n) {
  vec4 dome = textureLod(uIrradiance, vec2(atan(n.z, n.x) / (2.0 * PI) + 0.5, acos(clamp(n.y, -1.0, 1.0)) / PI), 0.0);
  vec3 sky = mix(dome.rgb, luminance(dome.rgb) * vec3(1.06, 1.0, 0.90), 0.25 - 0.15 * saturate(n.y)); // the lit walls of the valley answer the blue
  return (sky + uGroundBounce * dome.a) * uAmbientScale;
}
float ggxD(float nh, float a) { float a2 = a * a; float d = nh * nh * (a2 - 1.0) + 1.0; return a2 / (PI * d * d + 1e-6); }
float ggxV(float nl, float nv, float a) { float k = a * 0.5; return 0.25 / ((nl * (1.0 - k) + k) * (nv * (1.0 - k) + k) + 1e-5); }
/** Returns lit radiance; ambientRatio is the share screen-space AO may darken. */
vec3 shade(Surface s, vec3 world, vec3 view, float shadow, out float ambientRatio) {
  vec3 n = s.normal, l = uSunDirection, h = normalize(l + view);
  float nlRaw = dot(n, l), nl = saturate((nlRaw + s.wrap) / (1.0 + s.wrap)), nv = abs(dot(n, view)) + 1e-4, nh = saturate(dot(n, h)), vh = saturate(dot(view, h));
  // The open eye spans thirteen degrees. Its reflection is broad even on still water.
  float a = max(s.roughness * s.roughness, 0.03 + uDread * 0.115);
  // Relief finer than a pixel spreads the highlight instead of glittering.
  vec3 nx = dFdx(n), ny = dFdy(n); a = sqrt(a * a + min(0.5 * (dot(nx, nx) + dot(ny, ny)), 0.18));
  vec3 f0 = mix(vec3(0.04), s.albedo, s.metallic), diffuseColor = s.albedo * (1.0 - s.metallic);
  vec3 fresnel = f0 + (1.0 - f0) * pow(1.0 - vh, 5.0) * (1.0 - s.matte);
  vec3 sun = uSunColor * shadow * s.sunlit;
  float microShadow = saturate(nlRaw * 4.0 + s.ao * 2.0 - 0.6);
  vec3 specular = fresnel * ggxD(nh, a) * ggxV(max(nl, 1e-3), nv, a) * step(0.0, nlRaw);
  // The eye is a diffuse source. Keep the underlying ripples in its brightest reflection.
  specular /= 1.0 + 3.5 * uDread * s.gloss * specular;
  // Behind a closed cloud the sun has no disc left for wet things to mirror.
  specular *= 1.0 - mix(0.75, 0.95, s.gloss) * smoothstep(0.35, 0.90, uWeather.x) * (1.0 - uDread);
  vec3 direct = sun * nl * microShadow * (diffuseColor / PI * (1.0 - fresnel) + specular);
  if (s.translucency > 0.0) {
    float back = saturate(-nlRaw * 0.65 + 0.35) * (0.35 + 1.4 * pow(saturate(dot(-view, l)), 5.0));
    // The light of the eye does not feed anything: what glows green in the sun turns ashen in it. Cloth keeps its colour.
    float wan = saturate((uSunColor.g - uSunColor.r) / max(uSunColor.g, 0.001) * 6.0) * step(s.transmission.r, s.transmission.g * 1.6);
    vec3 through = mix(s.transmission, luminance(s.transmission) * vec3(0.60, 0.76, 0.73), 0.75 * wan);
    direct += sun * through * back * s.translucency / PI;
  }
  if (s.sheen > 0.0) direct += sun * diffuseColor * s.sheen * pow(1.0 - nv, 3.0) * (0.3 + 0.7 * saturate(nlRaw + 0.5)) * 0.6;
  vec3 bounced = max(vec3(0.0), vec3(1.0) - 0.54 * (1.0 - s.ao)) ; // cheap multi-bounce lift
  vec3 ambient = ambientLight(n) * s.ao * bounced * (diffuseColor + s.translucency * 0.25 * s.transmission);
  vec3 r = reflect(-view, n);
  vec3 environmentFresnel = f0 + (max(vec3(1.0 - s.roughness), f0) - f0) * pow(1.0 - nv, 5.0) * (1.0 - s.matte);
  // A puddle seen at a flat angle mirrors the slope and the stems behind it, not the sky above them.
  float behind = s.gloss * (1.0 - s.metallic) * (1.0 - smoothstep(0.05, 0.45, r.y)) * 0.88;
  vec3 mirrored = mix(sampleSky(normalize(vec3(r.x, abs(r.y) + 0.02, r.z)), 1.0 + 6.0 * s.roughness).rgb, ambientLight(n) * 0.045, behind);
  ambient += mirrored * environmentFresnel * s.ao * s.ao * mix(0.35, 1.0, max(s.metallic, s.gloss)) * saturate(1.0 + r.y);
  vec3 total = direct + ambient + s.emission;
  ambientRatio = saturate(luminance(ambient + s.emission) / max(luminance(total), 1e-4));
  return total;
}
`;

/** Aerial perspective for distant things, and for transparent things that miss the composite pass. */
export const FOG = /* glsl */ `
uniform vec4 uFog; // rayleigh-like density, mie density, height falloff, lake mist
float fogDensity(vec3 p) { return uFog.y * exp(-max(p.y, -2.0) * uFog.z) ; }
float opticalDepth(vec3 from, vec3 to) {
  float d = distance(from, to); float dy = (to.y - from.y) * uFog.z; float base = exp(-max(from.y, -2.0) * uFog.z);
  return uFog.y * base * d * (abs(dy) > 1e-3 ? (1.0 - exp(-dy)) / dy : 1.0);
}
vec3 hazeColor(vec3 direction) {
  vec3 flat_ = normalize(vec3(direction.x, max(direction.y, 0.0) * 0.55 + 0.04, direction.z));
  vec3 c = airColor(flat_, 3.0);
  float s = saturate(dot(direction, uSunDirection));
  // Hide the sun's forward-scatter glow behind an overcast storm deck, and broaden it around the 13-degree open eye.
  float discVis = mix(1.0 - 0.85 * smoothstep(0.45, 0.92, uWeather.x), 1.0, uDread);
  float tight = mix(40.0, 18.0, uDread);
  return c + uSunColor * discVis * (0.018 * pow(s, 6.0) + mix(0.030, 0.042, uDread) * pow(s, tight));
}
/** How strongly the air scatters each colour. Clear air favours blue; storm drops scatter evenly; eye light leans pale silver-teal. */
vec3 airScatter() {
  vec3 clear = vec3(0.48, 0.96, 1.85);
  vec3 storm = vec3(1.04, 1.09, 1.18);
  vec3 eye = vec3(0.76, 1.02, 1.24);
  return mix(mix(clear, storm, uWeather.x * uWeather.x), eye, uDread);
}
vec3 aerialPerspective(vec3 color, vec3 from, vec3 to) {
  float d = distance(from, to); vec3 dir = (to - from) / max(d, 1e-3);
  vec3 extinction = exp(-uFog.x * airScatter() * d - opticalDepth(from, to));
  return mix(hazeColor(dir), color, extinction);
}
/** Air between the lake and what it mirrors. Alpha says how far away that is, so that the water can blur it. */
vec4 mirroredAir(vec3 color, vec3 world) {
  vec3 surface = mix(uCameraPosition, world, saturate(uCameraPosition.y / min(uCameraPosition.y - world.y, -1e-3)));
  // The valley's walls shade half of this air, which the march through the fog knows and this formula does not.
  return vec4(mix(color, aerialPerspective(color, surface, world), 0.5), saturate(distance(surface, world) / 400.0));
}
`;

export const WIND = WIND_GLSL;
export const FULL_FRAGMENT = HEADER + COMMON + SKY_SAMPLE + SHADOWS + LIGHTING + FOG;
export const FULLSCREEN_VERTEX = /* glsl */ `#version 300 es
in vec3 position; out vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 1.0, 1.0); }`.replace('#version 300 es\n', '');

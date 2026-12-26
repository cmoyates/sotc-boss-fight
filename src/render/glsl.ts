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

/**
 * The small map that holds the light of the surroundings: eight tiles of 64 by 64, each the whole sphere on a square, up in the middle.
 * Tile 0 is the light on matt surfaces, tiles 1 to 6 what a surface of growing roughness mirrors. The outermost texels repeat what lies across the edge.
 */
export const ENVIRONMENT_ATLAS = /* glsl */ `
vec2 environmentUv(vec3 d, float tile) { return (octEncode(d.xzy) * 31.0 + 32.0 + 64.0 * vec2(mod(tile, 4.0), floor(tile * 0.25))) / vec2(256.0, 128.0); }
vec3 environmentDirection(vec2 pixel, float tile) {
  vec2 e = (pixel - 64.0 * vec2(mod(tile, 4.0), floor(tile * 0.25)) - 32.0) / 31.0;
  if (abs(e.x) > 1.0) e = vec2(sign(e.x) * 2.0 - e.x, -e.y); if (abs(e.y) > 1.0) e = vec2(-e.x, sign(e.y) * 2.0 - e.y);
  return octDecode(e).xzy;
}
float environmentRoughness(float level) { return 0.15 + 0.17 * level; }
`;

/**
 * One light model for everything. Sun or eye: GGX over a matt body. Surroundings: the split sum over the prefiltered sky and valley.
 * What a rough mirror loses between its own facets comes back in its colour, and the body gets only the light that its skin has not thrown back.
 */
export const LIGHTING = /* glsl */ `${ENVIRONMENT_ATLAS}
uniform sampler2D uIrradiance; uniform float uMirror;
struct Surface {
  vec3 albedo; vec3 normal; float roughness; float metallic; float ao; float translucency; vec3 transmission; float sheen; vec3 emission; float wrap; float matte; // matte 1 = loose fibres, which never turn into a mirror at grazing angles
  float gloss; float hollow; float sunlit; // gloss 1 = a skin of water that mirrors the sky; hollow = how readily water stands here, about -1..1; sunlit = what the surface's own small relief lets through
  vec3 geometric; // the face itself without its relief: relief cannot mirror what lies below the face
};
Surface defaultSurface() { Surface s; s.albedo = vec3(0.5); s.normal = vec3(0, 1, 0); s.roughness = 0.9; s.metallic = 0.0; s.ao = 1.0; s.translucency = 0.0; s.transmission = vec3(0.0); s.sheen = 0.0; s.emission = vec3(0.0); s.wrap = 0.0; s.matte = 0.0; s.gloss = 0.0; s.hollow = 0.0; s.sunlit = 1.0; s.geometric = vec3(0.0); return s; }
/** Light of the whole sky and the valley on a matt surface, by its direction. Multiplies the albedo directly. */
vec3 ambientLight(vec3 n) { return textureLod(uIrradiance, environmentUv(n, 0.0), 0.0).rgb; }
/** What a surface of this roughness mirrors from direction r. */
vec3 environmentLight(vec3 r, float roughness) {
  float level = clamp((roughness - 0.15) / 0.17, 0.0, 5.0), low = min(floor(level), 4.0);
  vec3 c = mix(textureLod(uIrradiance, environmentUv(r, low + 1.0), 0.0).rgb, textureLod(uIrradiance, environmentUv(r, low + 2.0), 0.0).rgb, level - low);
  // The map is too small for still water: there the sky itself is read.
  if (roughness < 0.20 && r.y > 0.0) c = mix(sampleSky(r, log2(1.0 + 2000.0 * roughness * roughness)).rgb, c, smoothstep(0.10, 0.20, roughness));
  return c;
}
/** Share of the mirrored light that a surface returns: x times its colour seen straight on, plus y (fit after Karis and Lazarov). */
vec2 environmentShare(float roughness, float nv) { vec4 r = roughness * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04); float a = min(r.x * r.x, exp2(-9.28 * nv)) * r.x + r.y; return vec2(-1.04, 1.04) * a + r.zw; }
float ggxD(float nh, float a) { float a2 = a * a; float d = nh * nh * (a2 - 1.0) + 1.0; return a2 / (PI * d * d + 1e-6); }
float ggxV(float nl, float nv, float a) { float k = a * 0.5; return 0.25 / ((nl * (1.0 - k) + k) * (nv * (1.0 - k) + k) + 1e-5); }
/**
 * Left behind by shade() for whoever replaces the mirrored sky by something nearer: the picture holds environmentMirrored * environmentWeight.
 * The weight is the split sum times the specular occlusion. The roughness includes relief finer than a pixel.
 */
vec3 environmentWeight = vec3(0.0), environmentMirrored = vec3(0.0); float environmentRough = 1.0;
/** Returns lit radiance; ambientRatio is the share screen-space AO may darken. */
vec3 shade(Surface s, vec3 world, vec3 view, float shadow, out float ambientRatio) {
  vec3 n = s.normal, l = uSunDirection, h = normalize(l + view);
  float nlRaw = dot(n, l), nl = saturate((nlRaw + s.wrap) / (1.0 + s.wrap)), nv = abs(dot(n, view)) + 1e-4, nh = saturate(dot(n, h)), vh = saturate(dot(view, h));
  // Relief finer than a pixel spreads the highlight instead of glittering.
  vec3 nx = dFdx(n), ny = dFdy(n); float spread = min(0.5 * (dot(nx, nx) + dot(ny, ny)), 0.18), facets = s.roughness * s.roughness; environmentRough = sqrt(sqrt(facets * facets + spread));
  // The open eye spans thirteen degrees. Its reflection is broad even on still water.
  float a = max(facets, 0.03 + uDread * 0.115); a = sqrt(a * a + spread);
  // Water and stone bend light almost alike, so nothing mirrors the sky from below the lake (its level is 0).
  float dry = 1.0 - smoothstep(-0.01, -0.06, world.y) * step(-3.0, world.y);
  vec3 f0 = mix(vec3(mix(0.04, 0.02, s.gloss) * mix(0.1, 1.0, dry)), s.albedo, s.metallic), diffuseColor = s.albedo * (1.0 - s.metallic); float f90 = (1.0 - s.matte) * dry;
  // Split sum. What bounces between the facets is not lost: it leaves in the colour of the metal, and only the rest goes into the body.
  vec2 share = environmentShare(environmentRough, nv); float missing = 1.0 - share.x - share.y; vec3 single = f0 * share.x + f90 * share.y, average = f0 + (1.0 - f0) * 0.047619, multiple = single * average * missing / (1.0 - missing * average);
  vec3 fresnel = f0 + (1.0 - f0) * pow(1.0 - vh, 5.0) * f90;
  vec3 sun = uSunColor * shadow * s.sunlit;
  float microShadow = saturate(nlRaw * 4.0 + s.ao * 2.0 - 0.6);
  vec3 specular = fresnel * ggxD(nh, a) * ggxV(max(nl, 1e-3), nv, a) * step(0.0, nlRaw) * (1.0 + f0 * missing / max(1.0 - missing, 0.1));
  // The eye is a diffuse source. Keep the underlying ripples in its brightest reflection.
  specular /= 1.0 + 3.5 * uDread * s.gloss * specular;
  // Behind a closed cloud the sun has no disc left for wet things to mirror.
  specular *= 1.0 - mix(0.75, 0.95, s.gloss) * smoothstep(0.35, 0.90, uWeather.x) * (1.0 - uDread);
  vec3 direct = sun * nl * microShadow * (diffuseColor / PI * (1.0 - fresnel) + specular);
  if (s.sheen > 0.0) direct += sun * diffuseColor * s.sheen * pow(1.0 - nv, 3.0) * (0.3 + 0.7 * saturate(nlRaw + 0.5)) * 0.6;
  float hidden = s.ao * (1.0 - 0.54 * (1.0 - s.ao)); // painted occlusion holds only the small relief; the hollows it stands for are darker
  vec3 matt = ambientLight(n), ambient = matt * hidden * (diffuseColor * (1.0 - single - multiple) + multiple);
  if (s.sheen > 0.0) ambient += matt * hidden * diffuseColor * s.sheen * pow(1.0 - nv, 3.0) * 0.6; // loose fibres catch the light of the sky as well
  if (s.translucency > 0.0) {
    float back = saturate(-nlRaw * 0.65 + 0.35) * (0.35 + 1.4 * pow(saturate(dot(-view, l)), 5.0));
    // The light of the eye does not feed anything: what glows green in the sun turns ashen in it. Cloth keeps its colour.
    float wan = saturate((uSunColor.g - uSunColor.r) / max(uSunColor.g, 0.001) * 6.0) * step(s.transmission.r, s.transmission.g * 1.6);
    vec3 through = mix(s.transmission, luminance(s.transmission) * vec3(0.60, 0.76, 0.73), 0.75 * wan);
    direct += sun * through * back * s.translucency / PI;
    ambient += ambientLight(-n) * hidden * s.translucency * 0.3 * s.transmission; // what stands behind it shines through as well
  }
  // Occlusion narrows what a mirror sees, and more so the flatter one looks along it (after Lagarde).
  // The lobe of a rough mirror leans towards the normal.
  float even = saturate(1.0 - environmentRough * environmentRough); vec3 r = normalize(mix(n, reflect(-view, n), even * (sqrt(even) + 1.0 - even))); float horizon = saturate(1.0 + 1.4 * dot(r, s.geometric)), seen = saturate(pow(nv + s.ao, exp2(-16.0 * environmentRough - 1.0)) - 1.0 + s.ao) * horizon * horizon;
  // A puddle seen at a flat angle mirrors the slope and the stems behind it, not the sky above them.
  float behind = s.gloss * (1.0 - s.metallic) * (1.0 - smoothstep(0.05, 0.45, r.y)) * 0.88;
  environmentMirrored = mix(environmentLight(r, environmentRough), matt * 0.045, behind); environmentWeight = single * seen;
  ambient += environmentMirrored * environmentWeight;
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
  float tight = mix(40.0, 32.0, uDread);
  return c + uSunColor * discVis * (0.018 * pow(s, 6.0) + 0.030 * pow(s, tight));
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

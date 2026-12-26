import { Box3, GLSL3, Mesh, NoBlending, PlaneGeometry, RawShaderMaterial, Vector3, type IUniform } from 'three';
import { FULL_FRAGMENT, HEADER, COMMON, WIND } from '../render/glsl';
import { RAIN_RINGS } from '../render/wetness';
import { globals } from '../render/globals';
import { LAKE_AREA } from './disturbance';

const RIPPLE_SAMPLE = /* glsl */ `
uniform sampler2D uRipple; const vec3 LAKE = vec3(${LAKE_AREA.x.toFixed(1)}, ${LAKE_AREA.z.toFixed(1)}, ${LAKE_AREA.half.toFixed(1)});
vec4 rippleAt(vec2 xz) { return textureLod(uRipple, (xz - LAKE.xy) / (2.0 * LAKE.z) + 0.5, 0.0); }
`;

const VERTEX = /* glsl */ `${HEADER}${COMMON}${RIPPLE_SAMPLE}
uniform mat4 projectionMatrix; uniform mat4 viewMatrix; in vec3 position; out vec3 vWorld; out vec4 vCurrent; out vec4 vPrevious;
void main() { vec3 p = vec3(position.x + LAKE.x, 0.0, position.y + LAKE.y); p.y = rippleAt(p.xz).r; vWorld = p; gl_Position = projectionMatrix * (viewMatrix * vec4(p, 1.0)); vCurrent = uViewProjection * vec4(p, 1.0); vPrevious = uPreviousViewProjection * vec4(p, 1.0); }`;

const FRAGMENT = /* glsl */ `${FULL_FRAGMENT}${WIND}${RIPPLE_SAMPLE}${RAIN_RINGS}
in vec3 vWorld; in vec4 vCurrent; in vec4 vPrevious; layout(location = 0) out vec4 outColor; layout(location = 1) out vec4 outNormalVelocity; layout(location = 2) out vec4 outSurface;
uniform sampler2D uOpaque; uniform sampler2D uReflection; uniform mat4 uReflectionMatrix; uniform vec4 uReflectionWindow; uniform sampler2D uDetail;
vec2 waveSlope(vec2 xz, float g) {
  // Capillary ripples ride the wind; calm patches stay mirror-flat.
  vec2 a = texture(uDetail, xz * 0.083 - WIND_DIR * (uRainMotion.x / 9.5) * 0.055).rg - 0.5, b = texture(uDetail, xz.yx * 0.171 - WIND_DIR.yx * (uRainMotion.x / 9.5) * 0.083 + 0.37).rg - 0.5, c = texture(uDetail, xz * 0.61 - WIND_DIR * (uRainMotion.x / 9.5) * 0.21).rg - 0.5;
  float calm = smoothstep(0.30, 0.85, g); return (a * 0.075 + b.yx * 0.055 + c * 0.045 * calm) * (0.16 + 1.15 * calm);
}
/** The bed behind this place in the picture, with its distance in alpha. Where something in front of the lake is mixed into the smooth reading, only what lies behind the surface counts; where nothing does, the water is taken to be deep. */
vec4 bedAt(vec2 screen, float eye) {
  vec2 size = vec2(textureSize(uOpaque, 0)), place = screen * size - 0.5, part = fract(place); ivec2 cell = ivec2(floor(place)), last = ivec2(size) - 1; vec4 sum = vec4(0.0); float weight = 0.0;
  for (int i = 0; i < 4; i++) {
    ivec2 offset = ivec2(i & 1, i >> 1); vec4 texel = texelFetch(uOpaque, clamp(cell + offset, ivec2(0), last), 0); if (texel.a < eye - 0.25) continue;
    vec2 near = mix(1.0 - part, part, vec2(offset)); float share = near.x * near.y + 0.001; sum += texel * share; weight += share;
  }
  return weight > 0.0 ? sum / weight : vec4(0.0, 0.0, 0.0, eye + 6.0);
}
void main() {
  vec3 view = uCameraPosition - vWorld; float eye = length(view); view /= eye; float g = windAt(vWorld.xz) * uRainMotion.z; vec2 slope = waveSlope(vWorld.xz, g) * mix(1.0, 0.35, smoothstep(40.0, 200.0, eye)); float e = 0.27;
  vec4 ripple = rippleAt(vWorld.xz); slope += vec2(rippleAt(vWorld.xz + vec2(e, 0)).r - rippleAt(vWorld.xz - vec2(e, 0)).r, rippleAt(vWorld.xz + vec2(0, e)).r - rippleAt(vWorld.xz - vec2(0, e)).r) / (2.0 * e) * 0.9;
  vec2 rings = vec2(0.0);
  if (uWeather.y > 0.01 && eye < 24.0) {
    rings = rainRings(vWorld.xz, uWeather.y) * (1.0 - smoothstep(8.0, 24.0, eye));
    slope += 0.13 * rings;
  }
  vec3 n = normalize(vec3(-slope.x, 1.0, -slope.y)); vec2 screen = gl_FragCoord.xy / uResolution;
  float behind = bedAt(screen, eye).a; float thickness = max(behind - eye, 0.0); vec2 bent = screen + n.xz * vec2(0.55, -0.55) * min(thickness, 1.0) * 0.35 / max(eye * 0.12, 1.0); vec4 under = bedAt(bent, eye); if (under.a < eye - 0.02) under = bedAt(screen, eye); thickness = max(under.a - eye, 0.0);
  float depth = thickness * max(view.y, 0.06);
  // Light goes down steeply and comes up along the bent ray, however flat the view is.
  float steep = sqrt(1.0 - (1.0 - view.y * view.y) / 1.77), path = depth / steep + depth; vec3 absorb = exp(-path * vec3(1.00, 0.62, 0.62)); float shadow = sunShadow(vWorld, vec3(0, 1, 0), ditherNoise(gl_FragCoord.xy)) * cloudShadow(vWorld);
  vec3 scatter = vec3(0.048, 0.057, 0.052) * (uSunColor * 0.16 * shadow + ambientLight(vec3(0, 1, 0)) * 0.9); vec3 body = mix(under.rgb, vec3(luminance(under.rgb)), 0.28 * smoothstep(0.1, 1.1, depth)) * absorb * 0.89 + scatter * (1.0 - absorb);
  vec4 mirrored = uReflectionMatrix * vec4(vWorld.x, 0.0, vWorld.z, 1.0); vec2 ruv = mirrored.xy / mirrored.w * 0.5 + 0.5, bank = ruv - vec2(0.0, 11.0 / uResolution.y); ruv += vec2(-slope.x, -slope.y) * vec2(0.42, 0.75) * mix(0.55, 0.22, saturate(eye / 90.0)); ruv = clamp(ruv, uReflectionWindow.xy + 0.002, uReflectionWindow.zw - 0.002);
  // The farther the mirrored thing stands behind the water, the more its image runs.
  float behindWater = textureLod(uReflection, ruv, 2.0).a * 400.0, blur = clamp(log2(1.0 + behindWater * (0.012 + 0.03 * g)), 0.0, 2.6); vec4 seen = textureLod(uReflection, ruv, blur);
  // The last metres before a distant shore mirror the wet beach edge-on, as one glaring row of pixels. There the bank above it is shown instead.
  float rim = smoothstep(45.0, 12.0, thickness) * smoothstep(30.0, 70.0, eye);
  if (rim > 0.0) { vec3 above = textureLod(uReflection, bank, 0.0).rgb; seen.rgb = mix(seen.rgb, min(seen.rgb, above), rim); }
  vec3 reflection = seen.rgb;
  float nv = saturate(dot(n, view)); float fresnel = 0.02 + 0.98 * pow(1.0 - nv, 5.0); fresnel = mix(fresnel, fresnel * 0.86, saturate(length(slope) * 3.0)); vec3 h = normalize(view + uSunDirection); 
  // The sun in the water, with the same facets as on every other surface (shade in glsl.ts). It is held back so that ripples stay visible in it, and goes out behind closed cloud.
  float nl = saturate(dot(n, uSunDirection)), facets = 0.055 + 0.05 * g, glint = ggxD(saturate(dot(n, h)), facets) * ggxV(max(nl, 1e-3), nv + 1e-3, facets) * nl * (0.02 + 0.98 * pow(1.0 - saturate(dot(view, h)), 5.0));
  vec3 specular = uSunColor * 0.09 * glint / (1.0 + (0.045 + 0.20 * uDread) * glint) * shadow * (1.0 - 0.95 * smoothstep(0.35, 0.90, uWeather.x) * (1.0 - uDread));
  // The last centimetres of water are only a film on the sand.
  float film = smoothstep(0.0, 0.035, depth); vec3 color = mix(body, reflection, fresnel * mix(0.35, 1.0, film)) + specular * film;
  // A narrow crescent on the sky-facing side remains legible against an even reflection.
  color += max(0.0, dot(rings, view.xz)) * vec3(0.035, 0.042, 0.049) * uSkyTint;
  // A ragged wash line moves a few centimetres inland. Foam breaks apart as the wake spreads.
  vec2 shoreUv = vWorld.xz * 0.43 - WIND_DIR * uRainMotion.y * 0.012;
  float wash = texture(uDetail, shoreUv).b;
  float lace = texture(uDetail, vWorld.xz * 0.68 + slope * 0.26).b * 0.58
             + texture(uDetail, vWorld.zx * 2.37 - slope * 0.23).b * 0.42;
  float edge = depth - 0.062 * wash - 0.022 * ripple.r;
  float shore = (1.0 - smoothstep(0.0, 0.042, abs(edge))) * smoothstep(0.32, 0.68, wash);
  // From afar the lace would run together into one white stroke along the whole shore.
  shore *= 1.0 - 0.94 * smoothstep(18.0, 70.0, eye);
  float froth = saturate(ripple.b * 1.2 + shore * 0.67);
  float gate = mix(0.73, 0.475, sqrt(froth));
  float foam = smoothstep(gate, gate + 0.095, lace) * froth * 0.46;
  color = mix(color, vec3(0.62, 0.62, 0.58) * (uSunColor * 0.20 * shadow + ambientLight(vec3(0, 1, 0)) * 0.85), foam);
  outColor = vec4(color, 1.0 - saturate(luminance(specular) / max(luminance(color), 1e-4))); outNormalVelocity = vec4(octEncode(n), (vCurrent.xy / vCurrent.w - vPrevious.xy / vPrevious.w) * 0.5);
  // Let local reflections fill only the rough lapping edge and choppy waves where the planar mirror fades or distorts.
  float shoreSsr = (1.0 - smoothstep(0.01, 0.12, depth)) * (1.0 - foam) * smoothstep(0.0, 0.012, depth);
  float chopSsr = smoothstep(0.11, 0.28, length(slope)) * (1.0 - foam) * (1.0 - smoothstep(16.0, 48.0, eye));
  float waterSsr = saturate(max(shoreSsr * 0.65, chopSsr * 0.35));
  float waterRough = clamp(0.05 + length(slope) * 1.4 + 0.04 * g, 0.05, 0.38);
  outSurface = vec4(vec3(fresnel * waterSsr * mix(0.35, 1.0, film)), waterSsr > 0.01 ? waterRough * 0.75 : 0.74);
}`;

export const LAKE_BOUNDS = new Box3(new Vector3(LAKE_AREA.x - LAKE_AREA.half, -0.3, LAKE_AREA.z - LAKE_AREA.half), new Vector3(LAKE_AREA.x + LAKE_AREA.half, 0.3, LAKE_AREA.z + LAKE_AREA.half));

export function createWater(frameUniforms: Record<string, IUniform>, uRipple: IUniform): Mesh {
  const geometry = new PlaneGeometry(LAKE_AREA.half * 2, LAKE_AREA.half * 2, 270, 270);
  const material = new RawShaderMaterial({
    glslVersion: GLSL3, name: 'water', vertexShader: VERTEX, fragmentShader: FRAGMENT, blending: NoBlending,
    uniforms: { ...(globals as unknown as Record<string, IUniform>), ...frameUniforms, uRipple },
    side: 2,
  });
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  return mesh;
}

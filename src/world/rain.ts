import {
  AddEquation, BufferAttribute, CustomBlending, DataTexture, FloatType, GLSL3, InstancedBufferAttribute, InstancedBufferGeometry, LinearFilter, LinearMipmapLinearFilter, Mesh,
  NearestFilter, OneFactor, OneMinusSrcAlphaFactor, RawShaderMaterial, RedFormat, RepeatWrapping, RGBAFormat, UnsignedByteType, WebGLRenderTarget, ZeroFactor,
  type IUniform, type WebGLRenderer,
} from 'three';
import { COMMON, FULL_FRAGMENT, HEADER, WIND } from '../render/glsl';
import { Pass } from '../render/fullscreen';
import { globals } from '../render/globals';

/** The alpha of the frame collects how much of a pixel is covered by things that move too fast for the temporal filter. */
export const FAST_BLENDING = {
  transparent: true, depthTest: false, depthWrite: false, blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor,
  blendSrcAlpha: ZeroFactor, blendDstAlpha: OneMinusSrcAlphaFactor,
} as const;

const DROPS = 7000;
const SPLASH_COLUMNS = 64, SPLASH_ROWS = 10;

const SCENE_DISTANCE = /* glsl */ `
uniform sampler2D uDepth;
float sceneDistance(vec2 screen) { float depth = textureLod(uDepth, screen, 0.0).r; vec4 p = uInverseViewProjection * vec4(screen * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0); return distance(p.xyz / p.w, uCameraPosition); }
`;

const DROP_VERTEX = /* glsl */ `${HEADER}${COMMON}${WIND}
uniform mat4 projectionMatrix; uniform mat4 viewMatrix; uniform float uPixelAngle; uniform float uShelter; uniform vec3 uPlayerPosition; in vec3 position; in vec2 aSeed;
out vec2 vQuad; out vec3 vWorld; flat out vec4 vDrop; flat out vec3 vCentre; // thinness, hanging 0..1, seed, distance
void main() {
  vec3 r = hash32(aSeed * 91.7), q = hash32(aSeed * 37.3 + 5.0); const vec3 SPAN = vec3(17.0, 13.0, 17.0); float falling = uRainMotion.z, pace = 0.85 + 0.3 * q.y;
  vec3 p = r * SPAN; p.y -= uRainMotion.x * pace; p.xz += WIND_DIR * uRainMotion.y * (0.9 + 0.2 * q.z); p = mod(p - uCameraPosition + SPAN * 0.5, SPAN) - SPAN * 0.5;
  vec3 centre = uCameraPosition + p, velocity = vec3(WIND_DIR.x, 0.0, WIND_DIR.y) * uWindStrength * falling * mix(3.5, 7.5, uRainMotion.w) + vec3(0.0, -9.5 * pace * falling - 0.02, 0.0);
  float eye = length(p), hanging = 1.0 - smoothstep(0.02, 0.35, falling), bead = 0.0062 + 0.0105 * q.x * q.x + 0.020 * pow(q.x, 9.0), // what hangs in the air has run together
     streak = length(velocity) * (0.012 + 0.005 * q.y);
  vec3 along = normalize(velocity), side = normalize(cross(p / max(eye, 0.01), along)), over = mix(along, normalize(cross(side, p)), hanging); // both streak and bead must face the lens
  float halfWidth = mix(0.0017 + 0.0010 * q.x, bead, hanging), halfLength = max(streak * 0.5, halfWidth), least = uPixelAngle * eye * mix(0.62, 1.7, hanging), width = max(halfWidth, least);
  // Keep the lens clear, and leave the air round the climber's body free: they have already walked through it.
  vec2 fromPlayer = centre.xz - uPlayerPosition.xz; bool touching = hanging > 0.0 && dot(fromPlayer, fromPlayer) < 0.12 && abs(centre.y - uPlayerPosition.y - 0.4) < 1.1;
  float fade = smoothstep(0.35, 1.1, eye) * (1.0 - smoothstep(6.5, 8.5, length(p.xz))) * (1.0 - smoothstep(5.0, 6.5, abs(p.y))) * mix(1.0, smoothstep(3.0, 9.0, eye), uShelter); if (touching || fade <= 0.0) width = halfLength = 0.0;
  float thinness = clamp(halfWidth / max(width, 1e-5), 0.0, 1.0); vDrop = vec4(mix(thinness, sqrt(thinness), hanging) * fade, // a bead far off is still a point of light
     hanging, q.z, eye); vQuad = position.xy; vCentre = centre; vWorld = centre + side * position.x * width + over * position.y * max(halfLength, width); gl_Position = projectionMatrix * (viewMatrix * vec4(vWorld, 1.0));
}`;

const DROP_FRAGMENT = /* glsl */ `${FULL_FRAGMENT}${SCENE_DISTANCE}
in vec2 vQuad; in vec3 vWorld; flat in vec4 vDrop; flat in vec3 vCentre; out vec4 outColor; uniform sampler2D uColor;
void main() {
  vec2 screen = gl_FragCoord.xy / uResolution; float eye = vDrop.w; if (sceneDistance(screen) < eye) discard;
  vec3 d = (vCentre - uCameraPosition) / eye; float mu = saturate(dot(d, uSunDirection)), shadow = sunShadowHard(vCentre) * cloudShadow(vCentre);
  // Falling: a smear of sky. A drop gathers light from everywhere, so it is as bright as the air above it.
  vec3 air = airColor(normalize(vec3(d.x, 0.45, d.z)), 4.0), glow = uSunColor * shadow * (0.012 + 0.22 * pow(mu, 9.0)); float across = 1.0 - vQuad.x * vQuad.x, ends = 1.0 - vQuad.y * vQuad.y;
  float alpha = across * ends * 0.36 * vDrop.x * mix(0.38, 1.0, smoothstep(0.9, 2.6, eye)); vec3 color = air * 1.22 + glow;
  if (vDrop.y > 0.0) { // Hanging: a lens that holds the valley upside down.
    float r2 = dot(vQuad, vQuad);
    vec4 centre = uViewProjection * vec4(vCentre, 1.0);
    vec2 middle = centre.xy / centre.w * 0.5 + 0.5;
    // The streak's local axes rotate as it stops. Keep refraction and the skylight in screen space.
    vec2 offset = (screen - middle) * uResolution;
    vec2 disc = offset * (sqrt(r2) / max(0.001, length(offset)));
    vec2 through = clamp(middle - disc * vec2(0.13, 0.22) * (0.5 + 0.8 * r2), 0.002, 0.998);
    vec3 scene = textureLod(uColor, through, 0.0).rgb;
    vec3 bead = scene * mix(1.12, 0.27, smoothstep(0.36, 0.84, r2));
    bead += air * (0.22 + 0.7 * max(0.0, -disc.y)) * smoothstep(0.40, 0.85, r2);
    vec2 lit = disc - vec2(-0.24, 0.43);
    bead += (air * 3.4 + glow * 5.0) * (1.0 - smoothstep(0.0, 0.20, dot(lit, lit)));
    float body = (1.0 - smoothstep(0.63, 1.0, r2)) * vDrop.x; color = mix(color, bead, vDrop.y); alpha = mix(alpha, body, vDrop.y); }
  if (alpha < 0.004) discard; outColor = vec4(color * alpha, alpha);
}`;

/**
 * Where drops strike. Each frame a few rows of this small map take new places from random points of the depth buffer, so
 * splashes stand on whatever is really there: ground, ruins, the creature's back, the lake.
 */
const STRIKE = /* glsl */ `${HEADER}${COMMON}
in vec2 vUv; out vec4 outColor; uniform sampler2D uDepth; uniform sampler2D uNormalVelocity; uniform float uSeed;
void main() {
  outColor = vec4(0.0); vec2 cell = floor(gl_FragCoord.xy); vec3 r = hash32(cell + uSeed * 17.31); vec2 uv = vec2(r.x, r.y * r.y * 0.35 + r.y * 0.65);
  float depth = textureLod(uDepth, uv, 0.0).r; if (depth >= 1.0) return; vec4 p = uInverseViewProjection * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0); p.xyz /= p.w; float eye = distance(p.xyz, uCameraPosition);
  vec3 n = octDecode(textureLod(uNormalVelocity, uv, 0.0).rg); if (n.y < 0.35 || eye > 26.0 || r.z > (0.10 + eye * 0.12) * (0.25 + 0.75 * uWeather.y)) return; outColor = vec4(p.xyz, 0.6 + 0.8 * fract(r.z * 91.7));
}`;

const SPLASH_VERTEX = /* glsl */ `${HEADER}${COMMON}
uniform mat4 projectionMatrix; uniform mat4 viewMatrix; uniform sampler2D uStrikes; uniform float uBeat; uniform float uPixelAngle; in vec3 position; out vec2 vQuad; flat out vec4 vSplash; flat out vec3 vCentre; // age, seed, fade, distance
void main() {
  int column = gl_InstanceID % ${SPLASH_COLUMNS}, row = gl_InstanceID / ${SPLASH_COLUMNS}; vec4 strike = texelFetch(uStrikes, ivec2(column, row), 0); float age = fract((uBeat - float(row)) / ${SPLASH_ROWS}.0), eye = distance(strike.xyz, uCameraPosition);
  float size = strike.w * mix(0.009, 0.032, sqrt(age)), least = uPixelAngle * eye * 1.3, fade = size / max(size, least); size = max(size, least); if (strike.w == 0.0) size = 0.0;
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]); vec3 p = strike.xyz + right * position.x * size + vec3(0.0, 1.0, 0.0) * (position.y * 0.5 + 0.5) * size * 1.5;
  vQuad = position.xy; vCentre = strike.xyz; vSplash = vec4(age, fract(strike.w * 57.3), fade * smoothstep(26.0, 16.0, eye), eye); gl_Position = projectionMatrix * (viewMatrix * vec4(p, 1.0));
}`;

const SPLASH_FRAGMENT = /* glsl */ `${FULL_FRAGMENT}${SCENE_DISTANCE}
in vec2 vQuad; flat in vec4 vSplash; flat in vec3 vCentre; out vec4 outColor;
void main() {
  vec2 screen = gl_FragCoord.xy / uResolution; if (sceneDistance(screen) < vSplash.w - 0.06) discard; float age = vSplash.x, seed = vSplash.y, light = 0.0;
  // One jet breaks into two unequal beads. Each lands at a different time.
  for (int i = 0; i < 2; i++) {
    float phase = fract(seed * 31.0 + float(i) * 0.61);
    float flight = age / (0.53 + 0.46 * phase);
    vec2 at = vec2((fract(seed * 13.0 + float(i) * 0.5) - 0.5) * 1.7 * flight, -0.94 + (2.2 + 4.8 * phase) * flight * (1.0 - flight));
    vec2 delta = (vQuad - at) * vec2(1.0, 0.48 + 0.5 * age);
    light += 1.0 - smoothstep(0.002, 0.034, dot(delta, delta));
  }
  light += 0.55 * smoothstep(0.35, 0.0, age) * smoothstep(0.45, 0.0, length(vec2(vQuad.x * 0.8, (vQuad.y + 0.9) * 1.6))); // the flash of the blow itself
  float alpha = saturate(light) * vSplash.z * 0.48 * (1.0 - age * age); if (alpha < 0.01) discard; vec3 d = normalize(vCentre - uCameraPosition);
  vec3 color = airColor(normalize(vec3(d.x, 0.5, d.z)), 4.0) * 1.2 + uSunColor * sunShadowHard(vCentre) * cloudShadow(vCentre) * (0.05 + 0.25 * pow(saturate(dot(d, uSunDirection)), 6.0)); outColor = vec4(color * alpha, alpha);
}`;

const quad = (): InstancedBufferGeometry => {
  const geometry = new InstancedBufferGeometry(); geometry.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3)); geometry.setIndex([0, 1, 2, 0, 2, 3]);
  return geometry;
};

/** Tileable fine streaks for the rain beyond the reach of single drops. */
function streakTexture(): DataTexture {
  const width = 256, height = 512, data = new Float32Array(width * height); let seed = 7; const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 420; i++) {
    const x = random() * width, y = random() * height, length = 26 + random() * 70, strength = 0.35 + 0.65 * random() ** 2, wide = 0.55 + random() * 0.4;
    for (let along = 0; along < length; along++) for (let dx = -2; dx <= 2; dx++) { const px = Math.floor(x) + dx, k = along / length, index = ((Math.floor(y) + along) % height) * width + ((px + width) % width); data[index] = Math.max(data[index]!, strength * Math.exp(-(((px + 0.5 - x) / wide) ** 2)) * Math.min(1, 4 * k * (1 - k) * 1.5)); }
  }
  const texture = new DataTexture(Uint8Array.from(data, (value) => value * 255), width, height, RedFormat, UnsignedByteType);
  texture.wrapS = texture.wrapT = RepeatWrapping; texture.magFilter = LinearFilter; texture.minFilter = LinearMipmapLinearFilter; texture.generateMipmaps = true; texture.needsUpdate = true;
  return texture;
}

/** Drops near the lens and the small crowns they throw up. Everything is computed on the GPU from how far the rain has fallen. */
export class Rain {
  readonly drops: Mesh<InstancedBufferGeometry>;
  readonly splashes: Mesh<InstancedBufferGeometry>;
  /** 1 = something overhead keeps the rain off the camera. */
  readonly uShelter: IUniform<number> = { value: 0 };
  readonly uStreaks = { value: streakTexture() };
  private readonly strikes = new WebGLRenderTarget(SPLASH_COLUMNS, SPLASH_ROWS, { type: FloatType, format: RGBAFormat, minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: false });
  private readonly strikePass: Pass;
  private readonly uBeat = { value: 0 };
  private struck = 0;

  constructor(frameUniforms: Record<string, IUniform>) {
    const shared = { ...(globals as unknown as Record<string, IUniform>), ...frameUniforms }, seeds = new Float32Array(DROPS * 2);
    for (let i = 0; i < DROPS; i++) { seeds[i * 2] = (i * 0.754877) % 1; seeds[i * 2 + 1] = (i * 0.569841) % 1; }
    const drops = quad(); drops.setAttribute('aSeed', new InstancedBufferAttribute(seeds, 2));
    this.drops = new Mesh(drops, new RawShaderMaterial({ glslVersion: GLSL3, name: 'rain', vertexShader: DROP_VERTEX, fragmentShader: DROP_FRAGMENT, uniforms: { ...shared, uShelter: this.uShelter }, ...FAST_BLENDING }));
    const splashes = quad(); splashes.instanceCount = SPLASH_COLUMNS * SPLASH_ROWS;
    this.splashes = new Mesh(splashes, new RawShaderMaterial({ glslVersion: GLSL3, name: 'splashes', vertexShader: SPLASH_VERTEX, fragmentShader: SPLASH_FRAGMENT, uniforms: { ...shared, uStrikes: { value: this.strikes.texture }, uBeat: this.uBeat }, ...FAST_BLENDING }));
    this.drops.frustumCulled = this.splashes.frustumCulled = false; this.drops.renderOrder = 13; this.splashes.renderOrder = 12;
    this.strikePass = new Pass(STRIKE, { ...shared, uSeed: { value: 0 } });
    this.strikes.scissorTest = true;
  }

  /** Once the depth of this frame is known. The beat is counted in metres fallen, so it stops with the rain. */
  update(renderer: WebGLRenderer): void {
    const rain = globals.uWeather.value.y, falling = globals.uRainMotion.value.z; this.drops.visible = this.splashes.visible = rain > 0.01; if (!this.drops.visible) return;
    this.drops.geometry.instanceCount = Math.round(DROPS * Math.min(1, Math.max(rain * 1.05, 1 - falling))); // slower and slower, and ever more of it stays in the air
    const beat = (globals.uRainMotion.value.x / 9.5) * 56; this.uBeat.value = beat; const last = Math.floor(beat);
    if (falling <= 0 && this.struck > 0) return;
    for (let row = Math.max(this.struck + 1, last - SPLASH_ROWS + 1); row <= last; row++) { this.strikes.scissor.set(0, row % SPLASH_ROWS, SPLASH_COLUMNS, 1); this.strikePass.uniforms.uSeed!.value = row % 4096; this.strikePass.render(renderer, this.strikes); }
    this.struck = last;
  }
}

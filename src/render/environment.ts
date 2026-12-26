import { HalfFloatType, LinearFilter, LinearMipmapLinearFilter, WebGLRenderTarget, type IUniform, type WebGLRenderer } from 'three';
import { Pass } from './fullscreen';
import { globals } from './globals';
import { COMMON, ENVIRONMENT_ATLAS, HEADER, SKY_SAMPLE } from './glsl';

/**
 * The surroundings as light. The game draws its own sky, so that sky is the live panorama: every few frames it is laid, together
 * with the ground below it, on one small square map, and from that map come the light on matt surfaces (tile 0) and what rougher
 * and rougher surfaces mirror (tiles 1 to 6), all in the one texture that the materials read (uIrradiance).
 */

/** What lies in a direction: sky above, the valley below. Alpha is the share of the ground. */
export const VALLEY_SOURCE = /* glsl */ `${SKY_SAMPLE}
uniform vec3 uGroundBounce; const float GROUND_SEEN = 0.62; // uGroundBounce also stands for what light gains between lit things near by; a mirror sees only the ground itself
vec4 surroundings(vec3 d, float lod) {
  vec3 sky = sampleSky(normalize(vec3(d.x, max(d.y, 0.012), d.z)), lod).rgb; if (d.y > 0.02) return vec4(sky, 0.0);
  // The lake is a fifth of the valley and mirrors the sky, more so at a flat angle. Ground far away stands behind as much air as the horizon does.
  // Under a low light the ground shows its lit side when one looks away from the light, and its shadows when one looks towards it.
  float down = saturate(-d.y), towards = dot(normalize(d.xz + 1e-5), normalize(uSunDirection.xz)) * (1.0 - down * down), sided = max(1.0 - smoothstep(0.15, 0.95, uWeather.x), uDread); vec3 water = sampleSky(vec3(d.x, down, d.z), 6.0).rgb, land = mix(uGroundBounce * GROUND_SEEN * (1.0 - 0.45 * towards * sided), water, 0.2 * (0.02 + 0.98 * pow(1.0 - down, 5.0)));
  land = mix(land, airColor(normalize(vec3(d.x, 0.03, d.z)), 4.0) * 0.8, 0.8 * exp(-down * 16.0));
  float ground = smoothstep(0.02, -0.02, d.y); return vec4(mix(sky, land, ground), ground);
}`;

const BASE_SIZE = 256;
const base = (source: string) => /* glsl */ `${HEADER}${COMMON}${source}
in vec2 vUv; out vec4 outColor;
void main() { outColor = min(surroundings(octDecode(vUv * 2.0 - 1.0).xzy, 3.5), vec4(200.0)); }`;

/** Cosine-weighted light for every direction that a surface can face, over pi, so that it multiplies the albedo directly. */
const DIFFUSE = /* glsl */ `${HEADER}${COMMON}${ENVIRONMENT_ATLAS}
out vec4 outColor; uniform sampler2D uSurroundings; uniform float uAmbientScale; uniform vec3 uGroundBounce; uniform float uGroundGain;
void main() {
  vec3 n = environmentDirection(gl_FragCoord.xy, 0.0), sky = vec3(0.0), ground = vec3(0.0); const int AROUND = 24, UP = 16;
  for (int j = 0; j < UP; j++) { float h = (float(j) + 0.5) / float(UP) * 2.0 - 1.0, c = sqrt(1.0 - h * h); // equal steps in height are equal areas
    for (int i = 0; i < AROUND; i++) { float b = (float(i) + 0.5) / float(AROUND) * 2.0 * PI; vec3 d = vec3(c * cos(b), h, c * sin(b)); float w = dot(n, d); if (w <= 0.0) continue;
      vec4 e = textureLod(uSurroundings, octEncode(d.xzy) * 0.5 + 0.5, 3.5); sky += e.rgb * (1.0 - e.a) * w; ground += (e.rgb + uGroundBounce * uGroundGain) * e.a * w; } }
  sky = mix(sky, luminance(sky) * vec3(1.06, 1.0, 0.90), 0.25 - 0.15 * saturate(n.y)); // the lit walls of the valley answer the blue
  outColor = vec4((sky + ground) * 4.0 / float(AROUND * UP) * uAmbientScale, 1.0);
}`;

/** The surroundings gathered over the lobe of a rough mirror (GGX, seen straight on). Every sample reads a mip as large as its share of the lobe, so that few are enough. */
const MIRRORED = /* glsl */ `${HEADER}${COMMON}${ENVIRONMENT_ATLAS}
out vec4 outColor; uniform sampler2D uSurroundings; uniform float uAmbientScale; uniform float uLevel;
void main() {
  vec3 n = environmentDirection(gl_FragCoord.xy, uLevel + 1.0), side = normalize(cross(abs(n.y) < 0.9 ? vec3(0, 1, 0) : vec3(1, 0, 0), n)), up = cross(n, side), sum = vec3(0.0); float weight = 0.0;
  float rough = environmentRoughness(uLevel), a = rough * rough, a2 = a * a; const int SAMPLES = 64; const float TEXEL = 4.0 * PI / float(${BASE_SIZE * BASE_SIZE});
  for (int i = 0; i < SAMPLES; i++) {
    float u = (float(i) + 0.5) / float(SAMPLES), turn = float(i) * 2.399963, c = sqrt((1.0 - u) / (1.0 + (a2 - 1.0) * u)), s = sqrt(1.0 - c * c);
    vec3 h = side * (s * cos(turn)) + up * (s * sin(turn)) + n * c, l = 2.0 * c * h - n; float nl = dot(n, l); if (nl <= 0.0) continue;
    float d = c * c * (a2 - 1.0) + 1.0, density = a2 / (PI * d * d) * 0.25, lod = max(0.0, 0.5 * log2(1.0 / (float(SAMPLES) * density) / TEXEL) + 0.5);
    sum += textureLod(uSurroundings, octEncode(l.xzy) * 0.5 + 0.5, lod).rgb * nl; weight += nl;
  }
  // A clear mirror has to agree with the sky one sees. A dull one answers to the whole lit valley, as matt surfaces do.
  outColor = vec4(sum / max(weight, 1e-4) * mix(1.0, uAmbientScale, uLevel / 5.0), 1.0);
}`;

export const MIRROR_LEVELS = 6;

export class EnvironmentLight {
  readonly atlas = new WebGLRenderTarget(256, 128, { depthBuffer: false, type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, generateMipmaps: false });
  private readonly surroundings = new WebGLRenderTarget(BASE_SIZE, BASE_SIZE, { depthBuffer: false, type: HalfFloatType, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, generateMipmaps: true });
  private readonly basePass: Pass; private readonly diffusePass: Pass; private readonly mirroredPass: Pass;
  private step = 0; private complete = false;

  /** `source` replaces the valley by another panorama, for tests. */
  constructor(private readonly renderer: WebGLRenderer, source = VALLEY_SOURCE, uniforms: Record<string, IUniform> = {}) {
    const shared = { ...globals, uSurroundings: { value: null }, uLevel: { value: 0 }, uGroundGain: { value: 1 - 0.62 }, ...uniforms } as unknown as Record<string, IUniform>;
    this.basePass = new Pass(base(source), shared); this.diffusePass = new Pass(DIFFUSE, shared); this.mirroredPass = new Pass(MIRRORED, shared);
    this.atlas.scissorTest = true;
  }

  /** The next `update` does all of the work at once: after a jump in time or place. */
  refresh(): void { this.complete = false; }

  /** One tile a frame, so all of it is new after seven. */
  update(): void {
    globals.uIrradiance.value = null; // never bound for reading while it is written
    if (this.complete) { this.draw(this.step); this.step = (this.step + 1) % (MIRROR_LEVELS + 1); } else { for (let tile = 0; tile <= MIRROR_LEVELS; tile++) this.draw(tile); this.complete = true; this.step = 0; }
    globals.uIrradiance.value = this.atlas.texture;
  }

  private draw(tile: number): void {
    const { renderer, atlas, surroundings } = this, pass = tile === 0 ? this.diffusePass : this.mirroredPass;
    if (tile === 0) this.basePass.render(renderer, surroundings);
    atlas.scissor.set((tile % 4) * 64, Math.floor(tile / 4) * 64, 64, 64); atlas.viewport.copy(atlas.scissor);
    pass.uniforms.uSurroundings!.value = surroundings.texture; pass.uniforms.uLevel!.value = tile - 1;
    pass.render(renderer, atlas); pass.uniforms.uSurroundings!.value = null;
  }
}

/**
 * Development only: a wall of spheres that checks the image-based light. Upper row: what the game does. Lower row: the same
 * surface with its reflection and its shade added up by brute force over the panorama, a few hundred directions a frame.
 *
 *   light.html?panorama=/art/sources/hdris/bloem_field_sunrise/bloem_field_sunrise_1k.hdr   a photographed sky (bun tools/polyhaven.ts fetches it)
 *   light.html?panorama=white                                                               a white furnace: metals must vanish in it
 *   light.html?weather=golden|storm|eye                                                      the game's own sky
 *   &set=probes (chrome, metals, white, black gloss) or &set=materials (limestone, bronze, root, moss, cliff)
 */
import { ClampToEdgeWrapping, DataTexture, FloatType, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, NearestFilter, RepeatWrapping, RGBAFormat, Vector3, WebGLRenderer, WebGLRenderTarget, type Texture } from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { createDetailTexture } from '../../render/detail';
import { EnvironmentLight, VALLEY_SOURCE } from '../../render/environment';
import { Pass } from '../../render/fullscreen';
import { globals } from '../../render/globals';
import { COMMON, FULL_FRAGMENT, HEADER, SKY_SAMPLE } from '../../render/glsl';
import { DETAIL, SCULPT_SURFACE } from '../../render/materials';
import { Scans, SCANS } from '../../render/scans';
import { Sky } from '../../render/sky';

const query = new URLSearchParams(location.search), panorama = query.get('panorama'), weather = query.get('weather') ?? 'golden', materials = query.get('set') === 'materials';
const COLUMNS = materials ? 5 : 8, WIDTH = 1600, HEIGHT = Math.round((WIDTH / COLUMNS) * 2);

/** A photographed sky. Its sun is cut to a level that a mirror can show: in the game the sun is a light of its own and not part of the panorama. */
const PHOTOGRAPH = panorama === 'white' ? 'vec4 surroundings(vec3 d, float lod) { return vec4(1.0, 1.0, 1.0, 0.0); }' : /* glsl */ `
uniform sampler2D uPanorama; uniform float uPanoramaScale;
vec4 surroundings(vec3 d, float lod) { return vec4(min(textureLod(uPanorama, vec2(atan(d.z, d.x) / (2.0 * PI) + 0.5, asin(clamp(d.y, -1.0, 1.0)) / PI + 0.5), 0.0).rgb * uPanoramaScale, vec3(12.0)), 0.0); }`;

/** Column by column: what the sphere is made of. */
const PROBES = /* glsl */ `
void surfaceOf(inout Surface s, int column, vec3 world, vec3 view) {
  s.normal = s.geometric = vLocalNormal;
  if (column < 5) { s.albedo = vec3(0.95, 0.93, 0.90); s.metallic = 1.0; s.roughness = float[5](0.05, 0.25, 0.45, 0.70, 1.0)[column]; }
  else if (column == 5) { s.albedo = vec3(0.80); s.roughness = 1.0; } else if (column == 6) { s.albedo = vec3(0.02); s.roughness = 0.12; } else { s.albedo = vec3(0.30, 0.05, 0.03); s.roughness = 0.45; }
}`;
const MATERIALS = /* glsl */ `${DETAIL}${SCANS}${SCULPT_SURFACE.replaceAll('distance(uCameraPosition, world)', '6.0')}
void surfaceOf(inout Surface s, int column, vec3 world, vec3 view) {
  vSurface = vec4(1.0, 0.5, column == 3 ? 0.9 : 0.1, float[5](1.0, 8.0, 9.0, 1.0, 12.0)[column] / 255.0); vLocal = vLocalNormal * 1.6 + float(column) * 7.0;
  s.normal = s.geometric = vLocalNormal; surface(s, world, view); s.ao = 1.0;
}`;

const SPHERES = /* glsl */ `${FULL_FRAGMENT}${panorama ? PHOTOGRAPH : VALLEY_SOURCE.replace(SKY_SAMPLE, '')}
in vec2 vUv; out vec4 outColor; uniform float uSample;
vec3 vLocal, vLocalNormal; vec4 vSurface; mat3 vRotation = mat3(1.0);
${materials ? MATERIALS : PROBES}
float radicalInverse(uint b) { b = (b << 16u) | (b >> 16u); b = ((b & 0x55555555u) << 1u) | ((b & 0xAAAAAAAAu) >> 1u); b = ((b & 0x33333333u) << 2u) | ((b & 0xCCCCCCCCu) >> 2u); b = ((b & 0x0F0F0F0Fu) << 4u) | ((b & 0xF0F0F0F0u) >> 4u); b = ((b & 0x00FF00FFu) << 8u) | ((b & 0xFF00FF00u) >> 8u); return float(b) * 2.3283064365386963e-10; }
/** Smith with height correlation. The energy that a single bounce loses is given back as the game does, or the furnace would not be white. */
vec3 bruteForce(Surface s, vec3 view) {
  vec3 n = s.normal, side = normalize(cross(abs(n.y) < 0.9 ? vec3(0, 1, 0) : vec3(1, 0, 0), n)), up = cross(n, side), f0 = mix(vec3(0.04), s.albedo, s.metallic), mirrored = vec3(0.0), matt = vec3(0.0); float returned = 0.0, nv = saturate(dot(n, view)) + 1e-4, a = max(s.roughness * s.roughness, 0.002), a2 = a * a; const int COUNT = 256; float spin = hash12(gl_FragCoord.xy) * 6.283;
  for (int i = 0; i < COUNT; i++) {
    uint k = uint(i) + uint(uSample) * uint(COUNT); float u = fract((float(k % 65536u) + 0.5) / 65536.0 * 257.0 + float(i) / float(COUNT)), turn = radicalInverse(k) * 2.0 * PI + spin;
    float c = sqrt((1.0 - u) / (1.0 + (a2 - 1.0) * u)), q = sqrt(max(1.0 - c * c, 0.0)); vec3 h = side * (q * cos(turn)) + up * (q * sin(turn)) + n * c, l = reflect(-view, h); float nl = dot(n, l), vh = saturate(dot(view, h));
    if (nl > 0.0) { float visible = 2.0 * nl * nv / (nl * sqrt(a2 + (1.0 - a2) * nv * nv) + nv * sqrt(a2 + (1.0 - a2) * nl * nl)); visible *= vh / max(nv * c, 1e-4); returned += visible; mirrored += surroundings(l, 0.0).rgb * (f0 + (1.0 - f0) * pow(1.0 - vh, 5.0) * (1.0 - s.matte)) * visible; }
    float m = sqrt(u), t = sqrt(1.0 - u); matt += surroundings(side * (m * cos(turn)) + up * (m * sin(turn)) + n * t, 0.0).rgb;
  }
  mirrored /= float(COUNT); matt /= float(COUNT); returned = min(returned / float(COUNT), 1.0);
  vec2 share = environmentShare(s.roughness, nv); share *= returned / (share.x + share.y); float missing = 1.0 - returned; vec3 single = f0 * share.x + (1.0 - s.matte) * share.y, average = f0 + (1.0 - f0) / 21.0, multiple = single * average * missing / (1.0 - missing * average);
  return mirrored + matt * (multiple + s.albedo * (1.0 - s.metallic) * (1.0 - single - multiple));
}
void main() {
  vec2 cell = vec2(vUv.x * float(${COLUMNS}), vUv.y * 2.0), p = (fract(cell) * 2.0 - 1.0) / 0.92; bool game = cell.y > 1.0; float r2 = dot(p, p);
  // An orthographic lens that looks north, a little down.
  vec3 view = normalize(vec3(0.0, 0.25, 1.0)), right = vec3(1.0, 0.0, 0.0), top = cross(view, right); if (r2 > 1.0) { outColor = vec4(vec3(0.0), 0.0); return; }
  vLocalNormal = right * p.x + top * p.y + view * sqrt(1.0 - r2); Surface s = defaultSurface(); surfaceOf(s, int(cell.x), vLocalNormal * 1.6, view);
  float ratio; vec3 c = game ? shade(s, vLocalNormal + vec3(0.0, 9.0, 0.0), view, 0.0, ratio) : bruteForce(s, view); outColor = vec4(c, 1.0);
}`;
const ADD = /* glsl */ `${HEADER} in vec2 vUv; out vec4 outColor; uniform sampler2D uNew; uniform sampler2D uOld; uniform float uShare; void main() { outColor = mix(textureLod(uOld, vUv, 0.0), textureLod(uNew, vUv, 0.0), uShare); }`;
const SHOW = /* glsl */ `${HEADER} in vec2 vUv; out vec4 outColor; uniform sampler2D uNew; void main() { vec3 c = textureLod(uNew, vUv, 0.0).rgb * 0.9; outColor = vec4(pow(c / (1.0 + c), vec3(1.0 / 2.2)), 1.0); }`;

const renderer = new WebGLRenderer({ antialias: false }); renderer.setSize(WIDTH, HEIGHT); document.body.append(renderer.domElement); renderer.autoClear = false;
createDetailTexture(renderer);
const sky = new Sky(renderer), settings: Record<string, { value: unknown }> = {}; let environment = sky.environment;
globals.uFrame.value = 0; globals.uCameraPosition.value.set(0, 1.5, 6); globals.uSunColor.value.set(0, 0, 0);

if (panorama) {
  const texture = panorama === 'white' ? new DataTexture(new Float32Array(4).fill(1), 1, 1, RGBAFormat, FloatType) : await new HDRLoader().setDataType(FloatType).loadAsync(panorama); texture.minFilter = texture.magFilter = LinearFilter; texture.wrapS = RepeatWrapping; texture.wrapT = ClampToEdgeWrapping; texture.needsUpdate = true;
  settings.uPanorama = { value: texture }; settings.uPanoramaScale = { value: 1 };
  // The same picture as a dome, because still water reads the dome itself.
  const dome = new WebGLRenderTarget(2048, 1024, { depthBuffer: false, type: HalfFloatType, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, generateMipmaps: true, wrapS: RepeatWrapping });
  new Pass(/* glsl */ `${HEADER}${COMMON}${SKY_SAMPLE}${PHOTOGRAPH} in vec2 vUv; out vec4 outColor; void main() { outColor = surroundings(skyDirection(vUv), 0.0); }`, { ...settings } as never).render(renderer, dome);
  globals.uSkyA.value = globals.uSkyB.value = dome.texture; environment = new EnvironmentLight(renderer, PHOTOGRAPH, settings as never);
} else {
  const { uniforms } = sky;
  if (weather !== 'golden') { uniforms.uDeck.value = 0.94; globals.uWeather.value.x = 0.94; (uniforms.uSkySunColor.value as Vector3).set(7.6, 6.6, 5.4); globals.uGroundBounce.value.set(0.14, 0.12, 0.09); }
  if (weather === 'eye') uniforms.uEyeHole.value = 1;
  sky.rebuild();
}
if (materials) await new Scans(renderer).load(true);
environment.refresh(); environment.update();

const colour = () => new WebGLRenderTarget(WIDTH, HEIGHT, { depthBuffer: false, type: FloatType, minFilter: NearestFilter, magFilter: NearestFilter });
const fresh = colour(), sums = [colour(), colour()], spheres = new Pass(SPHERES, { ...globals, ...settings, uStoneTint: { value: [1, 1, 1] }, uSculptScale: { value: 1 }, uWetLine: { value: -100 }, uSample: { value: 0 } } as never);
const add = new Pass(ADD, { uNew: { value: null }, uOld: { value: null }, uShare: { value: 1 } }), show = new Pass(SHOW, { uNew: { value: null } }); let count = 0;
const frame = () => {
  spheres.uniforms.uSample!.value = count; spheres.render(renderer, fresh); const from = sums[count & 1]!, to = sums[(count + 1) & 1]!;
  add.uniforms.uNew!.value = fresh.texture; add.uniforms.uOld!.value = from.texture; add.uniforms.uShare!.value = 1 / ++count; add.render(renderer, to); show.uniforms.uNew!.value = to.texture as Texture; show.render(renderer, null);
};
/** For each sphere: brightness of the game's over the brute force one, and the mean difference between them in percent of that brightness. */
const compare = () => {
  const data = new Float32Array(WIDTH * HEIGHT * 4); renderer.readRenderTargetPixels(sums[count & 1]!, 0, 0, WIDTH, HEIGHT, data); const wide = WIDTH / COLUMNS, half = HEIGHT / 2;
  return Array.from({ length: COLUMNS }, (_, column) => {
    let game = 0, truth = 0, apart = 0;
    for (let y = 0; y < half; y++) for (let x = 0; x < wide; x++) { const low = (y * WIDTH + x + column * wide) * 4, high = low + half * WIDTH * 4; if (data[low + 3]! < 0.5 || data[high + 3]! < 0.5) continue; for (let k = 0; k < 3; k++) { game += data[high + k]!; truth += data[low + k]!; apart += Math.abs(data[high + k]! - data[low + k]!); } }
    return `${(game / truth).toFixed(3)} ±${((100 * apart) / truth).toFixed(1)}%`;
  });
};
Object.assign(window, { __toll: { ready: Promise.resolve(), frame, compare } });
if (!query.has('capture')) renderer.setAnimationLoop(() => { if (count < 200) frame(); });

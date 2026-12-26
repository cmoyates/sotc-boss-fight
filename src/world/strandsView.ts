import { BufferAttribute, DataTexture, DoubleSide, DynamicDrawUsage, FloatType, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, Object3D, RGBAFormat, Sphere, Vector3, type IUniform } from 'three';
import { FIBRES, textiles } from './ringer/figure';
import { PALETTE } from '../player/materials';
import { CUTAWAY } from '../render/cutaway';
import { createMaterial, trackMotion } from '../render/materials';
import { NEAR_LAYER, type Shadows } from '../render/shadows';
import { DEFORM_PASS } from './movingInstances';
import { MAX_NODES, StrandType, type StrandKind, type Strands } from './strands/strands';
import { Random } from './wildlife/random';

/** Texture row of one strand: MAX_NODES positions, then as many directions across its width. */
const COLUMNS = MAX_NODES * 2;

/**
 * One simulated chain carries several drawn strips: a knot of ribbons, a root with its rootlets, a whole beard of moss.
 * aStrip: texture row, last node, length in metres, share of the chain it follows. aShape: offset across, offset out, width, seed.
 */
const STRIP = /* glsl */ `${DEFORM_PASS}
uniform highp sampler2D uStrands; uniform highp sampler2D uStrandsBefore;
vec3 texelOf(int column) { ivec2 at = ivec2(column, int(aStrip.x)); return deformPass == 0 ? texelFetch(uStrands, at, 0).xyz : texelFetch(uStrandsBefore, at, 0).xyz; }
/** Outward from the stone. Kept in the unused fourth channel of the first three width directions. */
vec3 stoneNormal() { int row = int(aStrip.x); return deformPass == 0 ? vec3(texelFetch(uStrands, ivec2(${MAX_NODES}, row), 0).w, texelFetch(uStrands, ivec2(${MAX_NODES + 1}, row), 0).w, texelFetch(uStrands, ivec2(${MAX_NODES + 2}, row), 0).w) : vec3(texelFetch(uStrandsBefore, ivec2(${MAX_NODES}, row), 0).w, texelFetch(uStrandsBefore, ivec2(${MAX_NODES + 1}, row), 0).w, texelFetch(uStrandsBefore, ivec2(${MAX_NODES + 2}, row), 0).w); }
/** The first hand's breadth is inside the stone, so that nothing ever starts in mid-air; after that the strips lie in front of each other. */
vec3 rooted(float metres, float outward) { return stoneNormal() * (outward - 0.16 * (1.0 - smoothstep(0.0, 0.17, metres))); }
/** Smooth curve through the nodes, with its direction and a width direction that does not spin. */
void follow(float t, out vec3 centre, out vec3 tangent, out vec3 across) {
  float last = aStrip.y, at = clamp(t, 0.0, 1.0) * last; int i = int(min(floor(at), last - 1.0)), end = int(last); float f = at - float(i);
  vec3 b = texelOf(i), c = texelOf(i + 1), a = i > 0 ? texelOf(i - 1) : b * 2.0 - c, d = i + 2 <= end ? texelOf(i + 2) : c * 2.0 - b;
  centre = b + 0.5 * f * (c - a + f * (2.0 * a - 5.0 * b + 4.0 * c - d + f * (3.0 * (b - c) + d - a)));
  tangent = normalize(0.5 * (c - a + f * (2.0 * (2.0 * a - 5.0 * b + 4.0 * c - d) + 3.0 * f * (3.0 * (b - c) + d - a))));
  across = mix(texelOf(${MAX_NODES} + i), texelOf(${MAX_NODES} + i + 1), f); across = normalize(across - tangent * dot(across, tangent));
}
/** Thin things far away keep the width of a pixel instead of breaking up into dots. */
float visibleWidth(float width, vec3 at) { return max(width, distance(at, uCameraPosition) * 0.00115); }
float airOn(vec3 at) { return clamp(abs(windAt(at.xz)) + length(gustAt(at.xz)), 0.0, 1.6); }
`;
const VERTEX = 'in vec4 aStrip; in vec4 aShape;';

const RIBBON_DEFORM = /* glsl */ `${STRIP}
/** How far the cloth stands off its own flat: pleats run down from the knot and die out, then only slow sags and pulls are left. */
float drape(float v, float metres, float width, float seed) {
  float loose = smoothstep(0.0, 0.35, metres), pleat = 0.17 * exp(-metres * 2.2) + 0.022 + 0.02 * sin(metres * 1.9 + seed * 17.0), curl = 0.11 * sin(metres * 1.15 + seed * 29.0) * loose;
  float sag = valueNoise(vec2(metres * 3.1 + v * 0.8, seed * 61.0)) + 0.5 * valueNoise(vec2(metres * 6.3 - v * 1.7, seed * 23.0));
  return width * (pleat * sin(v * 5.2 + seed * 6.28 + metres * 0.7) + curl * (v * v - 0.33)) + 0.045 * loose * (sag - 0.75);
}
void deform(inout vec3 p, inout vec3 n, float windTime) {
  float t = position.y, v = position.x, seed = aShape.w, metres = t * aStrip.z; vec3 centre, tangent, across; follow(t * aStrip.w, centre, tangent, across);
  float air = airOn(centre), loose = smoothstep(0.0, 0.35, metres), turn = (seed - 0.5) * 1.9 * loose * t + (hash12(vec2(seed * 91.0, 3.0)) - 0.5) * 0.8 + 0.40 * air * t * sin(windTime * (0.9 + seed * 0.7) - metres * 1.6 + seed * 40.0);
  vec3 out_ = cross(across, tangent); float cs = cos(turn), sn = sin(turn); vec3 wide = across * cs + out_ * sn, face = out_ * cs - across * sn;
  float width = visibleWidth(aShape.z, centre), spread = width * mix(0.42, 1.0, smoothstep(0.03, 0.24, metres)), knot = exp(-pow((metres - 0.05) / 0.035, 2.0));
  float height = drape(v, metres, width, seed), slopeAcross = (drape(v + 0.1, metres, width, seed) - height) / (0.05 * spread), slopeAlong = (drape(v, metres + 0.03, width, seed) - height) / 0.03;
  vec3 sway = (wide * 0.5 + face) * (0.07 * air * t * t * sin(windTime * (1.3 + seed) + seed * 61.0 - metres * 1.7));
  p = centre + across * aShape.x * (0.25 + 0.75 * loose) + rooted(metres, aShape.y) + wide * v * spread * 0.5 * (1.0 + 0.5 * knot) + face * (height + knot * 0.03 * (1.0 - v * v)) + sway; n = normalize(face - (wide * slopeAcross + tangent * slopeAlong) * (1.0 - 0.5 * knot));
  if (deformPass++ == 0) { vUv = vec2(v * aShape.z * 0.5, metres); vLocal = vec3(aShape.z * 0.5, aStrip.z, seed); vSurface = vec4(mix(0.50, 1.0, smoothstep(0.0, 0.45, metres)) * saturate(0.88 + 2.2 * height / width), knot, 0.0, 0.0); }
}`;
/** Frayed edges, a torn hem that ends in knotted threads, a few holes. Shared with the shadow pass, which has no library. */
const RIBBON_CUT = /* glsl */ `
float threadHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float threadNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(threadHash(i), threadHash(i + vec2(1, 0)), f.x), mix(threadHash(i + vec2(0, 1)), threadHash(i + vec2(1, 1)), f.x), f.y); }
bool worn(vec2 at, vec3 cloth, float detail) {
  float seed = cloth.z * 173.0, edge = cloth.x - abs(at.x), side = at.x > 0.0 ? 11.0 : 3.0, fromEnd = cloth.y - at.y;
  if (edge < cloth.x * (0.10 * smoothstep(0.55, 0.95, threadNoise(vec2(at.y * 5.0, seed + side))) + 0.07 * threadNoise(vec2(at.y * 46.0, seed + side))) + 0.0035 * detail * threadNoise(vec2(at.y * 240.0, seed + side))) return true;
  // Where the weft has gone, the warp is left hanging in twisted strings of uneven length.
  float hem = 0.10 + 0.13 * threadNoise(vec2(at.x * 15.0, seed)) + 0.02 * threadNoise(vec2(at.x * 90.0, seed)), strings = at.x * 95.0 + 0.35 * sin(at.y * 40.0 + floor(at.x * 95.0) * 2.0), string = floor(strings);
  if (fromEnd < hem && (abs(fract(strings) - 0.5) > 0.27 || hem - fromEnd > 0.03 + 0.10 * threadHash(vec2(string, seed)))) return true;
  float tear = threadNoise(vec2(at.x * 21.0 + seed, at.y * 2.3 + seed)); return tear > 0.955 && at.y > 0.5;
}`;
const RIBBON_SURFACE = /* glsl */ `${RIBBON_CUT}${FIBRES}
uniform vec3 uRibbon; uniform vec3 uRibbonGroove;
vec3 bumped(vec3 n, vec3 world, float height) {
  vec3 alongX = dFdx(world), alongY = dFdy(world), a = cross(alongY, n), b = cross(n, alongX); float area = dot(alongX, a);
  return normalize(abs(area) * n - sign(area) * (dFdx(height) * a + dFdy(height) * b));
}
// Shallow folds run along the warp, with occasional crosswise puckering.
float creases(vec2 at, float seed) {
  float wander = valueNoise(vec2(at.y*2.2, seed*71.0));
  float warp = sin(at.x*79.0 + wander*3.1 + seed*11.0);
  float pull = sin(at.y*26.0 + at.x*13.0 + wander*4.0);
  return .0021*warp + .0013*pull;
}
void surface(inout Surface s, vec3 world, vec3 view) {
  vec4 yarn = fibres(vUv * 4.6, 1.0);
  vec2 threads = vUv * vec2(390.0, 360.0); float fine = 1.0 - smoothstep(0.30, 0.9, max(fwidth(threads.x), fwidth(threads.y))), away = distance(world, uCameraPosition), near = 1.0 - smoothstep(9.0, 30.0, away); if (worn(vUv, vLocal, fine)) discard;
  float seed = vLocal.z, edge = vLocal.x - abs(vUv.x), remain = vLocal.y - vUv.y; vec2 cell = fract(threads), over = sin(cell * PI); float checker = mod(floor(threads.x) + floor(threads.y), 2.0), weft = mix(over.x * (0.5 + 0.5 * over.y), over.y * (0.5 + 0.5 * over.x), checker);
  vec4 age = texture(uDetail, vUv * vec2(1.1, 0.42) + seed * 7.3), slub = texture(uDetail, vUv * vec2(13.0, 1.9) + seed), stain = texture(uDetail, vUv * vec2(0.6, 0.23) + seed * 13.7); float crease = creases(vUv, seed);
  // The Ringer's own vermilion and its darker groove colour, only older: hand-woven bands, uneven thread, dark where rain and hands have been.
  float beat = vUv.y + 0.012 * (valueNoise(vec2(vUv.x * 14.0, vUv.y * 3.0 + seed * 9.0)) - 0.5), period = 0.46 + 0.5 * fract(seed * 7.0), from = abs(fract(beat / period + seed) - 0.5) * period, band = smoothstep(0.034, 0.029, from) + smoothstep(0.007, 0.004, abs(from - 0.052)) + 0.8 * smoothstep(0.005, 0.003, abs(from - 0.074));
  vec3 cloth = mix(uRibbon, uRibbonGroove, saturate(band) * 0.72 + 0.20 * (1.0 - age.b)) * vec3(0.66, 0.42, 0.38) * (0.50 + 0.40 * age.b) * mix(1.0, 0.66 + 0.46 * weft, fine) * mix(1.0, 0.74 + 0.52 * slub.b, near);
  cloth = mix(cloth, cloth * vec3(0.60, 0.50, 0.46), smoothstep(0.48, 0.72, age.a) * 0.7); cloth = mix(cloth, mix(cloth, vec3(0.30, 0.115, 0.070), 0.5), smoothstep(0.52, 0.74, stain.a) * 0.6);
  cloth *= mix(1.0, 0.45, smoothstep(0.70, 0.05, remain) * (0.4 + 0.6 * age.b)); cloth *= mix(0.66, 1.0, smoothstep(0.0, 0.012, edge)); cloth *= .97 + 14.0*crease + 1.7*yarn.b;
  // A row of lozenges in thread that was once gold and has mostly gone.
  float lozenge = abs(fract(vUv.y / period + seed + 0.5) - 0.5) * period + abs(vUv.x), motif = smoothstep(0.0085, 0.0060, abs(lozenge - vLocal.x * 0.50)) + smoothstep(0.016, 0.013, lozenge); float gold = saturate(motif) * smoothstep(0.44, 0.58, 0.5 * slub.b + 0.5 * stain.b + 0.22 * (valueNoise(vUv * 130.0) - 0.5)) * near * smoothstep(0.25, 0.6, vUv.y) * step(0.055, vLocal.x);
  s.albedo = mix(cloth, vec3(0.30, 0.165, 0.055), gold * 0.8); s.roughness = 0.97; s.matte = 0.92; s.sheen = 0.58; s.wrap = 0.06; s.ao = vSurface.r * (.92 + 16.0 * crease);
  s.translucency = 0.24 * (1.0 - 0.8 * vSurface.g) * (1.0 - 0.6 * saturate(band)); s.transmission = vec3(0.62, 0.062, 0.016) * (0.45 + 0.6 * age.b) * mix(1.0, 0.6 + 0.6 * weft, fine);
  vec3 folded = bumped(s.normal, world, crease * near);
  s.normal = normalize(threadFrame(folded, world, vUv) * vec3(.95 * yarn.rg * near, 1.0));
}`;

const ROOT_DEFORM = /* glsl */ `${STRIP}
void deform(inout vec3 p, inout vec3 n, float windTime) {
  float t = position.y, angle = position.x * 6.28318, seed = aShape.w, metres = t * aStrip.z; vec3 centre, tangent, across; follow(t * aStrip.w, centre, tangent, across); vec3 out_ = cross(across, tangent);
  float knuckle = 0.80 + 0.34 * valueNoise(vec2(metres * 2.6, seed * 53.0)) + 0.22 * valueNoise(vec2(metres * 7.0, seed * 31.0)), lobe = 1.0 + 0.16 * sin(angle * 3.0 + metres * 1.3 + seed * 20.0) + 0.09 * sin(angle * 5.0 - metres * 2.1), flare = 1.0 + 1.1 * exp(-metres * 3.2);
  float radius = 0.5 * visibleWidth(aShape.z * mix(1.0, 0.16, pow(t, 0.8)), centre) * knuckle * lobe * flare; vec3 around = across * cos(angle) + out_ * sin(angle);
  // Rootlets wind round the main root and wander off it lower down; none of them hangs perfectly straight.
  float wind_ = seed * 6.28 + metres * (1.5 + seed), stray = length(aShape.xy) * (0.6 + 1.6 * t); vec3 gnarl = across * (valueNoise(vec2(metres * 1.1, seed * 77.0)) - 0.5) + out_ * (valueNoise(vec2(metres * 1.3 + 9.0, seed * 41.0)) - 0.5);
  p = centre + (across * cos(wind_) + out_ * sin(wind_)) * stray + gnarl * 0.22 * smoothstep(0.0, 0.6, metres) + rooted(metres, 0.0) + around * radius; n = around;
  if (deformPass++ == 0) { vUv = vec2(position.x, metres); vLocal = vec3(radius, aStrip.z, seed); vSurface = vec4(mix(0.45, 1.0, smoothstep(0.0, 0.4, metres)), sin(angle * 3.0 + metres * 1.3 + seed * 20.0), t, 0.0); }
}`;
const ROOT_SURFACE = /* glsl */ `
void surface(inout Surface s, vec3 world, vec3 view) {
  float seed = vLocal.z, turns = max(1.0, floor(vLocal.x * 45.0)); vec4 bark = texture(uDetail, vec2(vUv.x * turns * 0.5, vUv.y * 0.55) + seed * 5.0), fibre = texture(uDetail, vec2(vUv.x * turns * 2.0, vUv.y * 0.9) + seed * 3.0), broad = texture(uDetail, vec2(vUv.x * 0.5, vUv.y * 0.16) + seed);
  float ridge = smoothstep(0.30, 0.70, bark.b * 0.6 + fibre.b * 0.4); s.albedo = mix(vec3(0.052, 0.038, 0.028), vec3(0.215, 0.160, 0.108), ridge * (0.65 + 0.35 * broad.b)); s.albedo = mix(s.albedo, vec3(0.30, 0.275, 0.215), smoothstep(0.62, 0.80, broad.a + 0.2 * ridge) * 0.55); // dry, silvered bark
  float moss = smoothstep(0.50, 0.68, broad.b * 0.55 + bark.a * 0.35 + 0.22 * s.normal.y + 0.16 * (1.0 - vSurface.b)); s.albedo = mix(s.albedo, mix(vec3(0.062, 0.082, 0.020), vec3(0.205, 0.195, 0.060), fibre.b), moss * 0.8);
  s.roughness = 0.90; s.ao = vSurface.r * (0.55 + 0.45 * ridge) * (0.82 + 0.18 * vSurface.g); s.sheen = moss; s.wrap = 0.2 * moss; s.normal = normalize(s.normal + (bark.rgr - 0.5) * 0.8 + (fibre.rgr - 0.5) * 0.5);
}`;

const MOSS_DEFORM = /* glsl */ `${STRIP}
void deform(inout vec3 p, inout vec3 n, float windTime) {
  float t = position.y, v = position.x, seed = aShape.w, metres = t * aStrip.z; vec3 centre, tangent, across; follow(t * aStrip.w, centre, tangent, across); vec3 out_ = cross(across, tangent); float air = airOn(centre);
  float angle = seed * 6.28; vec3 wide = across * cos(angle) + out_ * sin(angle), face = out_ * cos(angle) - across * sin(angle), eye = uCameraPosition - centre; if (dot(face, eye) < 0.0) face = -face;
  // A curtain at the top that gathers into wisps lower down.
  float gather = mix(1.0, 0.30, smoothstep(0.1, 1.0, t)), wander = 0.06 * sin(metres * 6.0 + seed * 40.0) + 0.05 * air * t * sin(windTime * (2.3 + seed * 1.5) - metres * 3.0 + seed * 50.0), width = visibleWidth(aShape.z, centre) * (0.55 + 0.45 * sin(PI * min(1.0, t * 1.3 + 0.2))) * (1.0 - 0.75 * t * t);
  p = centre + across * (aShape.x * gather + wander) + rooted(metres, aShape.y) + out_ * wander * 0.6 + wide * v * width * 0.5; n = normalize(face + wide * v * 0.7 + vec3(0.0, 0.25, 0.0));
  if (deformPass++ == 0) { vUv = vec2(v, metres); vLocal = vec3(aShape.z, aStrip.z, seed); vSurface = vec4(mix(0.42, 1.0, smoothstep(0.0, 0.5, t)), t, 0.0, 0.0); }
}`;
const MOSS_CUT = /* glsl */ `
float wispWave(float y, float seed, float k) { float loose = smoothstep(0.0, 0.25, y); return loose * (0.42 * sin(y * (4.0 + fract(k * 0.618 + seed) * 7.0) + seed * 90.0 + k * 2.1) + 0.13 * sin(y * (19.0 + k * 3.0) + seed * 37.0 + k * 4.0)); }
/** Coverage of seven wandering threads, each a thin stem with finer side hairs drooping off it. */
float wisps(vec2 at, vec3 strip) {
  float cover = 0.0, t = at.y / strip.y, seed0 = strip.z;
  for (int i = 0; i < 7; i++) {
    float k = float(i), line = (k - 3.0) * 0.27 + wispWave(at.y, strip.z + k * 0.17, k), reach = 0.30 + 0.70 * fract(strip.z * 47.0 + k * 0.37), thick = (0.030 + 0.035 * fract(seed0 * 19.0 + k * 0.73)) * (1.0 - smoothstep(reach * 0.5, reach, t)); if (t > reach) continue;
    float beside = abs(at.x - line), hairs = step(beside, (0.12 + 0.20 * fract(floor(at.y * 52.0) * 0.618 + k * 0.37)) * (1.0 - 0.7 * t / reach)) * step(abs(fract(at.y * 52.0 - beside * 5.0) - 0.5), 0.13); cover = max(cover, max(step(beside, thick), hairs));
  }
  return cover;
}`;
const MOSS_SURFACE = /* glsl */ `${MOSS_CUT}
void surface(inout Surface s, vec3 world, vec3 view) {
  if (wisps(vUv, vLocal) < 0.5) discard;
  float seed = vLocal.z, t = vSurface.g; vec4 fine = texture(uDetail, vec2(vUv.x * 0.35, vUv.y * 2.2) + seed * 9.0); vec3 lichen = mix(vec3(0.235, 0.245, 0.150), vec3(0.330, 0.325, 0.225), fine.b), green = mix(vec3(0.085, 0.105, 0.030), vec3(0.205, 0.200, 0.070), fine.b);
  s.albedo = mix(green, lichen, smoothstep(0.10, 0.75, t + 0.5 * (fract(seed * 13.0) - 0.4))) * (0.72 + 0.4 * fine.a) * (0.62 + 0.62 * fract(seed * 29.0)); s.ao = vSurface.r; s.roughness = 0.95; s.translucency = 0.9; s.transmission = s.albedo * vec3(1.05, 1.0, 0.62); s.wrap = 0.35; s.sheen = 0.5; s.matte = 0.8;
}`;

/** x -1..1 (or 0..1 round a tube), y 0..1 from root to tip, rows packed towards the root where the shape changes most. */
function stripGeometry(rows: number, columns: number, round: boolean, capacity: number): InstancedBufferGeometry {
  const positions: number[] = [], indices: number[] = [];
  for (let j = 0; j <= rows; j++) for (let k = 0; k <= columns; k++) positions.push(round ? k / columns : (k / columns) * 2 - 1, (j / rows) ** 1.35, 0);
  for (let j = 0; j < rows; j++) for (let k = 0; k < columns; k++) { const a = j * (columns + 1) + k, b = a + columns + 1; indices.push(a, b, a + 1, a + 1, b, b + 1); }
  const geometry = new InstancedBufferGeometry(); geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3)); geometry.setAttribute('normal', new BufferAttribute(new Float32Array(positions.length), 3)); geometry.setIndex(indices);
  for (const name of ['aStrip', 'aShape']) geometry.setAttribute(name, new InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(DynamicDrawUsage));
  geometry.boundingSphere = new Sphere(new Vector3(), 1e6); geometry.instanceCount = 0;
  return geometry;
}

interface Look { deform: string; surface: string; cutout?: string; round: boolean; near: [rows: number, columns: number]; far: [rows: number, columns: number]; nearReach: number; farReach: number; uniforms?: Record<string, IUniform> }
const LOOKS: Record<StrandKind, Look> = {
  ribbon: { deform: RIBBON_DEFORM, surface: RIBBON_SURFACE, cutout: `${RIBBON_CUT}\nvoid cutout() { if (worn(vUv, vLocal, 0.0)) discard; }`, round: false, near: [36, 8], far: [16, 4], nearReach: 15, farReach: Infinity, uniforms: { ...textiles, uRibbon: { value: PALETTE.ribbonTip }, uRibbonGroove: { value: PALETTE.vermilionGroove } } },
  rope: { deform: ROOT_DEFORM, surface: ROOT_SURFACE, round: true, near: [28, 8], far: [12, 4], nearReach: 15, farReach: Infinity },
  moss: { deform: MOSS_DEFORM, surface: MOSS_SURFACE, cutout: `${MOSS_CUT}\nvoid cutout() { if (wisps(vUv, vLocal) < 0.5) discard; }`, round: false, near: [12, 2], far: [5, 1], nearReach: 16, farReach: 170 },
};
interface Tier { mesh: Mesh<InstancedBufferGeometry>; shadow: Mesh }
interface Batch { look: Look; near: Tier; far: Tier; strips: Float32Array; first: Int32Array }

/** The strips one strand is dressed with, eight numbers each. */
function dress(strands: Strands, s: number, random: Random, out: number[]): void {
  const length = strands.length[s]!, width = strands.width[s]!, last = strands.nodeCount[s]! - 1, type = strands.type[s]!;
  const strip = (share: number, across: number, outward: number, wide: number) => out.push(s, last, length * share, share, across, outward, wide, random.next());
  if (type === StrandType.ribbon) { // several people tied theirs in the same place
    const count = random.integer(2, 5);
    for (let i = 0; i < count; i++) strip(i === 0 ? 1 : random.range(0.35, 0.95), i === 0 ? 0 : random.range(-1.1, 1.1) * width, 0.02 + i * 0.022, width * (i === 0 ? 1.15 : random.range(0.6, 1.1)));
  } else if (type === StrandType.rope) {
    strip(1, 0, 0, width * 1.5);
    for (let i = random.integer(2, 4); i > 0; i--) { const angle = random.range(0, 6.28); strip(random.range(0.3, 0.9), Math.cos(angle) * width * 0.8, Math.sin(angle) * width * 0.8, width * random.range(0.25, 0.6)); }
  } else for (let i = Math.round(14 + width * 40); i > 0; i--) strip(random.range(0.5, 1), random.range(-0.75, 0.75) * width * 1.2, random.range(0.0, 0.10), random.range(0.07, 0.13));
}

const normal = new Vector3();

/** Cloth, roots and moss on the creature and the gate. Each kind is drawn in a detailed and a coarse tier. */
export class StrandsView {
  readonly object = new Object3D();
  private readonly batches: Batch[] = [];
  private readonly textures: [DataTexture, DataTexture];
  private readonly uStrands: IUniform<DataTexture>; private readonly uStrandsBefore: IUniform<DataTexture>;
  /** 0 = detailed, 1 = coarse, 2 = not drawn. */
  private readonly tier: Uint8Array;
  private readonly hidden: Uint8Array;
  private frame = 0;

  constructor(private readonly strands: Strands, shadows: Shadows) {
    const texture = () => new DataTexture(new Float32Array(COLUMNS * strands.count * 4), COLUMNS, strands.count, RGBAFormat, FloatType);
    this.textures = [texture(), texture()]; this.uStrands = { value: this.textures[0] }; this.uStrandsBefore = { value: this.textures[1] };
    this.tier = new Uint8Array(strands.count).fill(255); this.hidden = new Uint8Array(strands.count);
    const random = new Random(97);
    for (const [kind, look] of Object.entries(LOOKS) as [StrandKind, Look][]) {
      const strips: number[] = [], first = new Int32Array(strands.count + 1);
      for (let s = 0; s < strands.count; s++) { first[s] = strips.length / 8; if (strands.type[s] === StrandType[kind]) dress(strands, s, random, strips); } first[strands.count] = strips.length / 8;
      const material = createMaterial({ name: kind, side: look.round ? undefined : DoubleSide, vertexPars: VERTEX, deform: look.deform, surface: CUTAWAY + look.surface.replace(/void surface\([^)]*\) \{/, (head) => `${head} if (cutAway(world, 1.0, 1.5)) discard;`), cutout: look.cutout, uniforms: { uStrands: this.uStrands, uStrandsBefore: this.uStrandsBefore, ...look.uniforms } });
      const tier = ([rows, columns]: [number, number]): Tier => {
        const mesh = new Mesh(stripGeometry(rows, columns, look.round, strips.length / 8), material.color); mesh.frustumCulled = false; mesh.renderOrder = 1; trackMotion(mesh); this.object.add(mesh);
        const shadow = shadows.addCaster(mesh, mesh.geometry, material.shadow, NEAR_LAYER); shadow.frustumCulled = false; return { mesh, shadow };
      };
      this.batches.push({ look, near: tier(look.near), far: tier(look.far), strips: new Float32Array(strips), first });
    }
    this.write(1); this.textures[1].image.data!.set(this.textures[0].image.data as Float32Array); this.textures[1].needsUpdate = true;
  }

  /** A strand whose stone has fallen away is no longer drawn. */
  hide(strand: number): void { this.hidden[strand] = 1; }

  render(alpha: number, eye: Vector3): void {
    // The texture drawn last frame becomes the past; the older one is written again.
    this.textures.reverse(); this.uStrands.value = this.textures[0]; this.uStrandsBefore.value = this.textures[1];
    this.write(alpha);
    if (this.frame++ % 6 === 0) this.sort(eye);
  }

  private write(alpha: number): void {
    const { strands, tier } = this, out = this.textures[0].image.data as Float32Array, now = strands.positions, before = strands.previousPositions, { localNormal, attachFrameId, frames, nodeCount, seed, length } = strands;
    for (let s = 0; s < strands.count; s++) {
      if (tier[s] === 2) continue;
      const from = s * MAX_NODES * 4, to = s * COLUMNS * 4, nodes = nodeCount[s]!, id = attachFrameId[s]!;
      for (let k = 0; k < nodes * 4; k++) { const past = before[from + k]!; out[to + k] = past + (now[from + k]! - past) * alpha; }
      normal.fromArray(localNormal, s * 3); if (id >= 0) normal.transformDirection(frames[id]!.matrix);
      const { x: nx, y: ny, z: nz } = normal, rootX = out[to]!, rootY = out[to + 1]!, rootZ = out[to + 2]!;
      // The simulation knows the ground but not the wall a strand is fixed to: what the wind has pressed into it is drawn lying on it.
      const wall = Math.min(1, (0.6 - ny) * 4);
      if (wall > 0) for (let i = 1; i < nodes; i++) {
        const k = to + i * 4, along = i * length[s]! / (nodes - 1); if (along > 5) break;
        const inside = 0.05 + Math.min(0.05, along * 0.05) - ((out[k]! - rootX) * nx + (out[k + 1]! - rootY) * ny + (out[k + 2]! - rootZ) * nz);
        if (inside > 0) { const push = inside * wall * (1 - along / 5); out[k]! += nx * push; out[k + 1]! += ny * push; out[k + 2]! += nz * push; }
      }
      // Width starts level along the surface it hangs from and is carried down the chain without twisting.
      let sideX = nz, sideY = 0, sideZ = -nx, size = Math.sqrt(sideX * sideX + sideZ * sideZ);
      if (size < 0.22) { sideX = Math.cos(seed[s]! * 6.28); sideZ = Math.sin(seed[s]! * 6.28); size = 1; } sideX /= size; sideZ /= size;
      for (let i = 0, q = to + MAX_NODES * 4; i < nodes; i++, q += 4) {
        const a = to + Math.max(0, i - 1) * 4, b = to + Math.min(nodes - 1, i + 1) * 4, x = out[b]! - out[a]!, y = out[b + 1]! - out[a + 1]!, z = out[b + 2]! - out[a + 2]!, along = (sideX * x + sideY * y + sideZ * z) / (x * x + y * y + z * z + 1e-9);
        const acrossX = sideX - x * along, acrossY = sideY - y * along, acrossZ = sideZ - z * along; size = Math.sqrt(acrossX * acrossX + acrossY * acrossY + acrossZ * acrossZ);
        if (size > 0.05) { sideX = acrossX / size; sideY = acrossY / size; sideZ = acrossZ / size; }
        out[q] = sideX; out[q + 1] = sideY; out[q + 2] = sideZ;
      }
      const at = to + MAX_NODES * 4 + 3; out[at] = nx; out[at + 4] = ny; out[at + 8] = nz;
    }
    this.textures[0].needsUpdate = true;
  }

  /** Distributes the strips over the tiers by distance. Attributes are only written when a strand changes tier. */
  private sort(eye: Vector3): void {
    const { strands, tier } = this, positions = strands.positions; let nearest = Infinity;
    for (const { look, near, far, strips, first } of this.batches) {
      let changed = false;
      for (let s = 0; s < strands.count; s++) {
        if (first[s] === first[s + 1]) continue;
        const o = (s * MAX_NODES + 3) * 4, distance = Math.hypot(positions[o]! - eye.x, positions[o + 1]! - eye.y, positions[o + 2]! - eye.z), slack = tier[s] === 0 ? 1.12 : 1, next = this.hidden[s] || distance > look.farReach ? 2 : distance < look.nearReach * slack ? 0 : 1;
        nearest = Math.min(nearest, distance); if (next !== tier[s]) { tier[s] = next; changed = true; }
      }
      if (!changed) continue;
      [near, far].forEach(({ mesh: { geometry } }, level) => {
        const strip = geometry.attributes.aStrip as InstancedBufferAttribute, shape = geometry.attributes.aShape as InstancedBufferAttribute; let count = 0;
        for (let s = 0; s < strands.count; s++) if (tier[s] === level) for (let i = first[s]!; i < first[s + 1]!; i++, count++) for (let k = 0; k < 4; k++) { strip.array[count * 4 + k] = strips[i * 8 + k]!; shape.array[count * 4 + k] = strips[i * 8 + 4 + k]!; }
        geometry.instanceCount = count; strip.needsUpdate = shape.needsUpdate = true;
      });
    }
    for (const { near, far } of this.batches) for (const { mesh, shadow } of [near, far]) { mesh.visible = mesh.geometry.instanceCount > 0; shadow.visible = mesh.visible && nearest < 90; }
  }
}

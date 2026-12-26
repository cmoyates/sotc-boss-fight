import { FrontSide, GLSL3, Matrix4, NoBlending, RawShaderMaterial, type IUniform, type Mesh, type Side } from 'three';
import { globals } from './globals';
import { SCANS } from './scans';
import { COMMON, FULL_FRAGMENT, HEADER, WIND } from './glsl';
import { wetness } from './wetness';

export interface MaterialOptions {
  name: string;
  /** GLSL defining: void deform(inout vec3 p, inout vec3 n, float windTime) in local space. */
  deform?: string;
  /** GLSL defining: void surface(inout Surface s, vec3 world, vec3 view). May `discard`. */
  surface: string;
  /** Extra declarations shared by both stages. */
  shared?: string;
  uniforms?: Record<string, IUniform>;
  defines?: Record<string, string | number>;
  instanced?: boolean;
  skinned?: boolean;
  /** Geometry has the sculpt `surface` attribute (AO, cavity, moss, material). */
  sculpted?: boolean;
  vertexColors?: boolean;
  hasUv?: boolean;
  /** Geometry deformed on the CPU supplies last frame's positions in `previousPosition` for motion vectors. */
  previousPosition?: boolean;
  /** Moving instances: last frame's matrices come in `previousInstance`, and local space is measured in metres. */
  movingInstances?: boolean;
  /** Extra vertex-stage declarations, e.g. instanced attributes. */
  vertexPars?: string;
  side?: Side;
  /** Hard ground or stone: rain stands in its hollows and runs down its sides. Everything else only gets wet. */
  streams?: 'local' | 'world';
  /** Alpha-tested materials need their surface code in the shadow pass; provides void cutout(). */
  cutout?: string;
}

export interface GameMaterial { color: RawShaderMaterial; shadow: RawShaderMaterial }

const vertexShader = (o: MaterialOptions, shadow: boolean) => /* glsl */ `${HEADER}${COMMON}${WIND}
uniform mat4 projectionMatrix; uniform mat4 viewMatrix; uniform mat4 modelMatrix; uniform mat4 uPreviousModel; uniform float uPreviousWindTime;
in vec3 position; in vec3 normal;
${o.sculpted ? 'in vec4 surface;' : ''}
${o.vertexColors ? 'in vec3 color;' : ''}
${o.hasUv ? 'in vec2 uv;' : ''}
${o.previousPosition ? 'in vec3 previousPosition;' : ''}
${o.instanced ? 'in mat4 instanceMatrix;' : ''}
${o.movingInstances ? 'in mat4 previousInstance;' : ''}
${o.skinned ? `in vec4 skinIndex; in vec4 skinWeight; uniform mat4 bindMatrix; uniform mat4 bindMatrixInverse; uniform highp sampler2D boneTexture; uniform highp sampler2D uPreviousBones;
mat4 boneMatrix(highp sampler2D t, float i) { int size = textureSize(t, 0).x; int j = int(i) * 4; int x = j % size, y = j / size; return mat4(texelFetch(t, ivec2(x, y), 0), texelFetch(t, ivec2(x + 1, y), 0), texelFetch(t, ivec2(x + 2, y), 0), texelFetch(t, ivec2(x + 3, y), 0)); }
mat4 skinMatrix(highp sampler2D t) { return bindMatrixInverse * (skinWeight.x * boneMatrix(t, skinIndex.x) + skinWeight.y * boneMatrix(t, skinIndex.y) + skinWeight.z * boneMatrix(t, skinIndex.z) + skinWeight.w * boneMatrix(t, skinIndex.w)) * bindMatrix; }` : ''}
out vec3 vWorld; out vec3 vNormal; out vec3 vLocal; out vec3 vLocalNormal; out vec4 vSurface; out vec3 vColor; out vec2 vUv; out vec4 vCurrent; out vec4 vPrevious; flat out float vInstance; flat out mat3 vRotation;
${o.vertexPars ?? ''}
${o.shared ?? ''}
${o.deform ?? 'void deform(inout vec3 p, inout vec3 n, float windTime) {}'}
void main() {
  vec3 p = position, n = normal; vLocal = position; vLocalNormal = normal;
  vSurface = ${o.sculpted ? 'surface' : 'vec4(1.0, 0.5, 0.0, 0.0)'}; vColor = ${o.vertexColors ? 'color' : 'vec3(1.0)'}; vUv = ${o.hasUv ? 'uv' : 'vec2(0.0)'};
  vInstance = float(gl_InstanceID);
  vec3 previous = ${o.previousPosition ? 'previousPosition' : 'p'}, pn = n;
  ${o.skinned ? 'mat4 skin = skinMatrix(boneTexture); p = (skin * vec4(p, 1.0)).xyz; n = mat3(skin) * n; previous = (skinMatrix(uPreviousBones) * vec4(previous, 1.0)).xyz;' : ''}
  deform(p, n, uWindTime);
  mat4 model = modelMatrix, previousModel = uPreviousModel;
  ${o.instanced ? 'model = modelMatrix * instanceMatrix; previousModel = uPreviousModel * ' + (o.movingInstances ? 'previousInstance' : 'instanceMatrix') + ';' : ''}
  ${o.movingInstances ? 'vLocal *= vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));' : ''}
  vec4 world = model * vec4(p, 1.0); vWorld = world.xyz; vRotation = mat3(model);
  ${o.instanced ? '// Instances may be stretched, so normals need the inverse transpose.\n  for (int i = 0; i < 3; i++) vRotation[i] /= max(1e-9, dot(vRotation[i], vRotation[i]));' : ''}
  vNormal = vRotation * n;
  gl_Position = projectionMatrix * (viewMatrix * world);
  ${shadow ? '' : `deform(previous, pn, uPreviousWindTime);
  vCurrent = uViewProjection * world; vPrevious = uPreviousViewProjection * (previousModel * vec4(previous, 1.0));`}
}`;

const fragmentShader = (o: MaterialOptions) => /* glsl */ `${FULL_FRAGMENT}${WIND}${DETAIL}${SCANS}
in vec3 vWorld; in vec3 vNormal; in vec3 vLocal; in vec3 vLocalNormal; in vec4 vSurface; in vec3 vColor; in vec2 vUv; in vec4 vCurrent; in vec4 vPrevious; flat in float vInstance; flat in mat3 vRotation;
layout(location = 0) out vec4 outColor; layout(location = 1) out vec4 outNormalVelocity; layout(location = 2) out vec4 outSurface; float dissolved = 0.0;
${o.shared ?? ''}
${o.surface}
${wetness(o.streams !== undefined)}
void main() {
  Surface s = defaultSurface(); s.normal = normalize(vNormal); ${o.side !== undefined && o.side !== FrontSide ? 'if (!gl_FrontFacing) s.normal = -s.normal;' : ''}
  vec3 geometric = s.normal; vec3 view = normalize(uCameraPosition - vWorld);
  surface(s, vWorld, view);
  soak(s, vWorld, ${o.streams === 'world' ? 's.normal' : 'geometric'}, ${o.streams === 'local' ? 'vLocal, normalize(vLocalNormal)' : 'vWorld, s.normal'});
  float shadow = sunShadow(vWorld, geometric, ditherNoise(gl_FragCoord.xy)) * cloudShadow(vWorld);
  float ambientRatio; vec3 c = shade(s, vWorld, view, shadow, ambientRatio);
  outColor = uMirror > 0.5 ? mirroredAir(min(c, vec3(60.0)), vWorld) : vec4(min(c, vec3(60.0)), ambientRatio + (dissolved > 0.03 ? 2.0 : 0.0)); // alpha: indirect share, and 2 more on what is being dissolved
  outNormalVelocity = vec4(octEncode(s.normal), (vCurrent.xy / vCurrent.w - vPrevious.xy / vPrevious.w) * 0.5);
  // Environment-specular weight matching shade() (ready to swap for the weight exported from shade()).
  vec3 rEnv = reflect(-view, s.normal); float nvEnv = abs(dot(s.normal, view)) + 1e-4; vec3 f0Env = mix(vec3(0.04), s.albedo, s.metallic);
  vec3 envWeight = (f0Env + (max(vec3(1.0 - s.roughness), f0Env) - f0Env) * pow(1.0 - nvEnv, 5.0) * (1.0 - s.matte)) * s.ao * s.ao * mix(0.35, 1.0, max(s.metallic, s.gloss)) * saturate(1.0 + rEnv.y);
  float emissiveShare = saturate(luminance(s.emission) / max(luminance(c), 1e-4));
  outSurface = vec4(saturate(envWeight), emissiveShare > 0.02 ? 0.75 + 0.25 * emissiveShare : saturate(s.roughness) * 0.75);
}`;

const shadowFragment = (o: MaterialOptions) => /* glsl */ `${HEADER}
in vec3 vWorld; in vec2 vUv; in vec3 vLocal; out vec4 outColor;
${o.cutout ?? 'void cutout() {}'}
void main() { cutout(); outColor = vec4(1.0); }`;

/** Triplanar detail and the shared weathered-stone model. */
export const DETAIL = /* glsl */ `
uniform sampler2D uDetail; // rg = normal, b = height, a = blotches
vec3 triplanarWeights(vec3 n) { vec3 w = pow(abs(n), vec3(5.0)); return w / (w.x + w.y + w.z); }
vec4 triplanar(vec3 p, vec3 w) { return texture(uDetail, p.zy) * w.x + texture(uDetail, p.xz) * w.y + texture(uDetail, p.xy) * w.z; }
/** Perturbs a local-space normal; returns blended (height, blotch) in the last argument. */
vec3 triplanarNormal(vec3 p, vec3 n, vec3 w, float strength, out vec2 heightBlotch) {
  vec4 x = texture(uDetail, p.zy), y = texture(uDetail, p.xz), z = texture(uDetail, p.xy); heightBlotch = x.ba * w.x + y.ba * w.y + z.ba * w.z;
  vec2 nx = (x.rg * 2.0 - 1.0) * strength, ny = (y.rg * 2.0 - 1.0) * strength, nz = (z.rg * 2.0 - 1.0) * strength;
  return normalize(n + vec3(0.0, nx.y, nx.x) * w.x + vec3(ny.x, 0.0, ny.y) * w.y + vec3(nz.x, nz.y, 0.0) * w.z);
}
`;

/**
 * Weathered material for everything sculpted: limestone, verdigris bronze, root, wood, rock, with moss painted over.
 * Works in local space so detail sticks to moving parts.
 */
export const SCULPT_SURFACE = /* glsl */ `
uniform vec3 uStoneTint; uniform float uSculptScale; uniform float uWetLine;
void surface(inout Surface s, vec3 world, vec3 view) {
  vec3 p = vLocal * uSculptScale, ln = normalize(vLocalNormal); vec3 w = triplanarWeights(ln);
  float distanceToEye = distance(uCameraPosition, world); float near = saturate(1.0 - distanceToEye / 30.0), mid = saturate(1.0 - distanceToEye / 160.0);
  float ao = vSurface.r, cavity = vSurface.g, moss = vSurface.b; int id = int(vSurface.a * 255.0 + 0.5);
  vec2 large, fine, micro; vec3 n = ln;
  n = triplanarNormal(p * 0.11, n, w, 0.55, large); vec3 n2 = triplanarNormal(p * 0.53 + 3.7, n, w, 0.75 * mix(0.35, 1.0, mid), fine); vec3 n3 = near > 0.0 ? triplanarNormal(p * 2.9 + 1.3, n2, w, 0.7 * near, micro) : n2; if (near <= 0.0) micro = vec2(0.5);
  vec4 broad = triplanar(p * 0.021 + 0.37, w); vec3 px = dFdx(p), py = dFdy(p), tilt = vec3(0.0); float open = 1.0, relief = 0.5;
  float edge = saturate((cavity - 0.56) * 3.2), crevice = saturate((0.46 - cavity) * 3.0); s.metallic = 0.0;
  if (id == 8) { // bronze: rubbed brown metal on edges, thick chalky verdigris in hollows, flaking where the two meet
    Scan flakes = scanAround(SCAN_RUSTY_METAL_04, 1.0, p, px, py, w, 2.3); relief = flakes.height; tilt = flakes.tilt * 0.35; open = mix(1.0, flakes.open, 0.6);
    // Large quiet fields of verdigris first; flakes and grain only roughen their borders. Below ledges it has run down.
    float run = texture(uDetail, vec2(dot(p.xz, vec2(0.61, 0.47)) * 0.9, p.y * 0.065)).a * (1.0 - abs(ln.y));
    float patina = smoothstep(0.30, 0.70, broad.a * 0.45 + large.y * 0.32 + 0.35 * (0.5 - cavity) + 0.16 * run + 0.14 * ln.y + 0.22 + 0.20 * (fine.y - 0.5) + 0.22 * (relief - 0.5) - edge * 0.55);
    float rubbed = edge * smoothstep(0.35, 0.65, fine.x + 0.2);
    vec3 metal = mix(mix(vec3(0.17, 0.115, 0.075), vec3(0.24, 0.16, 0.095), large.x), vec3(0.44, 0.29, 0.155), rubbed), verdigris = mix(vec3(0.17, 0.33, 0.28), vec3(0.33, 0.47, 0.40), fine.x) * (0.85 + 0.3 * micro.x) * (1.0 - 0.30 * run);
    s.albedo = mix(metal, verdigris, patina) * mix(vec3(1.0), mix(vec3(luminance(flakes.tint)), flakes.tint, 0.5), 0.5) * (0.55 + 0.45 * ao); s.metallic = (1.0 - patina) * mix(0.72, 1.0, rubbed); s.roughness = mix(mix(0.55, 0.38, rubbed), 0.90, patina) + 0.10 * (micro.x - 0.5) + 0.20 * (flakes.roughness - 0.5) * (1.0 - patina); s.normal = normalize(mix(mix(n, n2, 0.35), ln, 0.35) + tilt); // hammered: broad soft dents, no wrinkles
  } else if (id == 9) {
    Scan bark = scanAround(SCAN_BARK_WILLOW, 1.0, p, px, py, w, 1.6); relief = bark.height; tilt = bark.tilt * 1.2; open = bark.open;
    s.albedo = mix(vec3(0.075, 0.056, 0.042), vec3(0.19, 0.145, 0.10), fine.x * 0.7 + edge * 0.6) * bark.tint; s.roughness = 0.82; s.normal = normalize(n2 + tilt);
  } else if (id == 10) { float grain = texture(uDetail, vec2(p.x + p.z, p.y * 0.12) * 1.7).b; s.albedo = mix(vec3(0.115, 0.085, 0.06), vec3(0.30, 0.245, 0.185), grain * 0.75 + edge * 0.3); s.roughness = 0.86; s.normal = n3;
  } else {
    // Stone is scanned at two sizes: veined, scratched rock that reads from across the valley, and what a hand would feel.
    // Up close it is pitted and cracked in some places and rubbed smooth in others.
    Scan veined = scanAround(SCAN_MARBLE_CLIFF_05, 1.0, p, px, py, w, 8.5); float pitted = smoothstep(0.40, 0.60, broad.a * 0.55 + large.y * 0.45 + (veined.height - 0.5) * 0.25), close = smoothstep(150.0, 90.0, distanceToEye);
    Scan rough = scanAround(SCAN_ROCK_PITTED_MOSSY, close * pitted, p + 0.7, px, py, w, 1.9), worn = scanAround(SCAN_WORN_ROCK_NATURAL_01, close * (1.0 - pitted), p, px, py, w, 2.6);
    vec3 tint = mix(vec3(1.0), veined.tint, 0.85) * rough.tint * worn.tint; tint = mix(vec3(luminance(tint)), tint, 0.45); relief = 0.5 + (veined.height - 0.5) * 0.4 + (rough.height - 0.5) + (worn.height - 0.5); tilt = veined.tilt * 0.5 + rough.tilt * 0.6 + worn.tilt * 0.6; open = veined.open * rough.open * worn.open;
    // What the fingers find: pores and crystals, only within reach of the lens.
    float touching = smoothstep(7.5, 3.0, distanceToEye); if (touching > 0.0) { Scan pores = scanAround(SCAN_ROCK_PITTED_MOSSY, touching, p * 1.03 + 0.37, px, py, w, 0.46); tint *= mix(1.0, luminance(pores.tint), 0.7); relief += (pores.height - 0.5) * 0.35; tilt += pores.tilt * 0.55; open *= mix(1.0, pores.open, 0.7); }
    // Limestone: warm cream to cold grey, rain streaks, soot in the recesses, bleached edges.
    vec3 stone = mix(vec3(0.55, 0.485, 0.385), vec3(0.415, 0.405, 0.38), smoothstep(0.30, 0.72, broad.a)); stone *= uStoneTint;
    float streak = smoothstep(0.42, 0.86, texture(uDetail, vec2(dot(p.xz, vec2(0.23, 0.19)), p.y * 0.012)).a) * (1.0 - abs(ln.y));
    stone = mix(stone, stone * vec3(0.52, 0.50, 0.47), streak * 0.62); stone *= 0.80 + 0.40 * fine.x; stone *= tint;
    stone = mix(stone, vec3(0.105, 0.092, 0.075), saturate(crevice * 0.85 + (1.0 - ao) * 0.55 - 0.08 + (0.5 - relief) * crevice)); stone = mix(stone, vec3(0.70, 0.645, 0.54) * uStoneTint * mix(vec3(1.0), tint, 0.5), edge * 0.55 * smoothstep(0.25, 0.6, relief));
    // Lichen grows in crusts whose outline comes from a scan of the real thing.
    float lichenArea = smoothstep(0.50, 0.70, fine.y + 0.22 * (broad.b - 0.5) + 0.10 * ln.y) * (1.0 - crevice);
    if (lichenArea > 0.01) { Scan crust = scanAround(SCAN_MOSSY_ROCK, close, p + 1.9, px, py, w, 3.4); float grown = lichenArea * mix(0.5, smoothstep(0.02, 0.30, crust.tint.g - 0.5 * (crust.tint.r + crust.tint.b)), uScanAmount[SCAN_MOSSY_ROCK] * close);
      stone = mix(stone, mix(vec3(0.47, 0.49, 0.40), vec3(0.50, 0.37, 0.13), smoothstep(0.58, 0.68, large.y)) * (0.4 + 0.6 * luminance(crust.tint)), grown * 0.7); }
    s.albedo = stone; s.roughness = 0.90 - 0.10 * edge + 0.16 * (rough.roughness + worn.roughness - 1.0); s.normal = normalize(mix(n3, n, 0.7 * uScanAmount[SCAN_MARBLE_CLIFF_05]) + tilt);
    if (id == 11) { // stone that has not seen the light until now
      s.albedo = mix(vec3(0.62, 0.43, 0.25), vec3(0.76, 0.60, 0.40), fine.x) * (0.62 + 0.38 * ao) * mix(vec3(1.0), tint, 0.7); s.albedo = mix(s.albedo, vec3(0.30, 0.19, 0.105), crevice * 0.6); s.roughness = 0.94;
    } else if (id == 12) { // blocks fallen from the cliffs keep the cliffs' beds and colours (rock in terrain.ts)
      Scan beds = scanAround(SCAN_MARBLE_CLIFF_03, 1.0, p + 5.0, px, py, w, 11.0); float bed = texture(uDetail, vec2(p.y * 0.083, 0.27)).a; vec3 bedTint = beds.tint * mix(vec3(1.0), tint, 0.7); bedTint = max(mix(vec3(luminance(bedTint)), bedTint, 0.5), 0.22);
      s.albedo = mix(vec3(0.275, 0.262, 0.240), vec3(0.420, 0.368, 0.290), smoothstep(0.25, 0.72, bed * 0.55 + broad.a * 0.45)) * (0.72 + 0.56 * beds.height) * bedTint * (1.0 - 0.35 * streak) * mix(1.0, 0.45, crevice) * (1.0 + 0.30 * edge); s.normal = normalize(s.normal + beds.tilt * 0.8); open *= beds.open; s.roughness = 0.93;
    } else if (id == 3) s.albedo = mix(vec3(0.21, 0.205, 0.195) * tint, stone * 0.72, 0.42);
  }
  // Moss creeps in from its painted mask through the height detail, so its border is never a smooth gradient.
  float cover = smoothstep(0.42, 0.62, moss + (fine.x - 0.5) * 0.55 + (large.x - 0.5) * 0.35 + crevice * 0.18 + (0.5 - relief) * 0.45);
  if (cover > 0.0) {
    float mossClose = smoothstep(45.0, 25.0, distanceToEye); Scan mat = scanAround(SCAN_MOSS_MAT, mossClose, p, px, py, w, 0.85), mounds = scanAround(SCAN_MOSS_MAT, smoothstep(140.0, 80.0, distanceToEye), p + 0.4, px, py, w, 4.7);
    float grown = uScanAmount[SCAN_MOSS_MAT]; vec3 mossTint = mix(vec3(luminance(mat.tint)), mat.tint, 0.35) * mix(1.0, luminance(mounds.tint), 0.5);
    cover = mix(cover, smoothstep(0.25, 0.55, cover + (mat.height - 0.5) * 0.7 * (1.0 - cover)), grown * mossClose);
    vec3 mossColor = mix(vec3(0.045, 0.066, 0.017), vec3(0.096, 0.112, 0.036), saturate(fine.y * 0.9 + 0.35 * broad.a - 0.15)) * mix(0.55 + 0.9 * micro.x, 1.0, grown) * mossTint;
    vec3 swell = (n3 - ln) * mix(1.7, 0.8, grown) + mat.tilt * 0.9 + mounds.tilt * 0.45;
    s.albedo = mix(s.albedo, mossColor, cover); s.normal = normalize(mix(s.normal, normalize(ln + swell), cover)); s.roughness = mix(s.roughness, 1.0, cover); s.metallic *= 1.0 - cover; s.sheen = cover * 0.6; s.matte = max(s.matte, 0.9 * cover); s.wrap = 0.35 * cover; open = mix(open, mat.open * mix(1.0, mounds.open, 0.5), cover);
  }
  float wet = smoothstep(uWetLine + 1.1, uWetLine + 0.1, world.y + (fine.x - 0.5) * 0.7); s.albedo *= mix(1.0, 0.45, wet); s.roughness = mix(s.roughness, 0.32, wet * 0.8);
  s.ao = max(ao, 0.17) * (0.72 + 0.28 * smoothstep(0.1, 0.6, fine.x + 0.25)) * open;
  s.normal = normalize(vRotation * s.normal);
}
`;

export function createMaterial(options: MaterialOptions): GameMaterial {
  const uniforms: Record<string, IUniform> = {
    ...(globals as unknown as Record<string, IUniform>),
    uPreviousModel: { value: new Matrix4() },
    uPreviousWindTime,
    ...(options.uniforms ?? {}),
  };
  if (options.skinned) uniforms.uPreviousBones = { value: null };
  const base = { glslVersion: GLSL3, uniforms, defines: options.defines ?? {}, side: options.side ?? FrontSide, blending: NoBlending };
  const color = new RawShaderMaterial({ ...base, name: options.name, vertexShader: vertexShader(options, false), fragmentShader: fragmentShader(options) });
  const shadow = new RawShaderMaterial({ ...base, name: `${options.name}-shadow`, vertexShader: vertexShader(options, true), fragmentShader: shadowFragment(options) });
  return { color, shadow };
}

export const uPreviousWindTime: IUniform<number> = { value: 0 };

export function createSculptMaterial(options: { name: string; instanced?: boolean; movingInstances?: boolean; stoneTint?: [number, number, number]; scale?: number }): GameMaterial {
  return createMaterial({
    name: options.name, instanced: options.instanced, movingInstances: options.movingInstances, sculpted: true, streams: 'local',
    surface: SCULPT_SURFACE,
    uniforms: {
      uStoneTint: { value: options.stoneTint ?? [1, 1, 1] }, uSculptScale: { value: options.scale ?? 1 },
      uWetLine: { value: 0 },
    },
  });
}

/** Uploads per-object matrices. Attach to every non-instanced mesh that uses a createMaterial material. */
export function trackMotion(mesh: Mesh): void {
  const previous = new Matrix4().copy(mesh.matrixWorld);
  mesh.userData.previousMatrix = previous;
  mesh.onBeforeRender = (_renderer, _scene, _camera, _geometry, material) => {
    const uniforms = (material as RawShaderMaterial).uniforms;
    if (!uniforms?.uPreviousModel) return;
    (uniforms.uPreviousModel.value as Matrix4).copy(previous);
    (material as RawShaderMaterial).uniformsNeedUpdate = true;
  };
}
/** Call once per rendered frame after drawing. */
export function rememberMotion(mesh: Mesh): void { (mesh.userData.previousMatrix as Matrix4).copy(mesh.matrixWorld); }

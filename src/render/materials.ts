import { FrontSide, GLSL3, Matrix4, NoBlending, RawShaderMaterial, type IUniform, type Mesh, type Side } from 'three';
import { globals } from './globals';
import { COMMON, FULL_FRAGMENT, HEADER, WIND } from './glsl';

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

const fragmentShader = (o: MaterialOptions) => /* glsl */ `${FULL_FRAGMENT}${WIND}${DETAIL}
in vec3 vWorld; in vec3 vNormal; in vec3 vLocal; in vec3 vLocalNormal; in vec4 vSurface; in vec3 vColor; in vec2 vUv; in vec4 vCurrent; in vec4 vPrevious; flat in float vInstance; flat in mat3 vRotation;
layout(location = 0) out vec4 outColor; layout(location = 1) out vec4 outNormalVelocity;
${o.shared ?? ''}
${o.surface}
void main() {
  Surface s = defaultSurface(); s.normal = normalize(vNormal); ${o.side !== undefined && o.side !== FrontSide ? 'if (!gl_FrontFacing) s.normal = -s.normal;' : ''}
  vec3 geometric = s.normal; vec3 view = normalize(uCameraPosition - vWorld);
  surface(s, vWorld, view);
  float shadow = sunShadow(vWorld, geometric, ditherNoise(gl_FragCoord.xy)) * cloudShadow(vWorld);
  float ambientRatio; vec3 c = shade(s, vWorld, view, shadow, ambientRatio);
  outColor = vec4(min(c, vec3(60.0)), ambientRatio);
  outNormalVelocity = vec4(octEncode(s.normal), (vCurrent.xy / vCurrent.w - vPrevious.xy / vPrevious.w) * 0.5);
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
  vec4 broad = triplanar(p * 0.021 + 0.37, w);
  float edge = saturate((cavity - 0.56) * 3.2), crevice = saturate((0.46 - cavity) * 3.0);
  // Limestone: warm cream to cold grey, rain streaks, soot in the recesses, bleached edges.
  vec3 stone = mix(vec3(0.55, 0.485, 0.385), vec3(0.415, 0.405, 0.38), smoothstep(0.30, 0.72, broad.a)); stone *= uStoneTint;
  float streak = smoothstep(0.42, 0.86, texture(uDetail, vec2(dot(p.xz, vec2(0.23, 0.19)), p.y * 0.012)).a) * (1.0 - abs(ln.y)) ;
  stone = mix(stone, stone * vec3(0.52, 0.50, 0.47), streak * 0.62); stone *= 0.80 + 0.40 * fine.x; stone *= 0.90 + 0.22 * micro.x;
  stone = mix(stone, vec3(0.105, 0.092, 0.075), saturate(crevice * 0.85 + (1.0 - ao) * 0.55 - 0.08)); stone = mix(stone, vec3(0.70, 0.645, 0.54) * uStoneTint, edge * 0.55);
  float lichenMask = smoothstep(0.60, 0.74, fine.y + 0.22 * (broad.b - 0.5) + 0.10 * ln.y) * (1.0 - crevice); vec3 lichen = mix(vec3(0.47, 0.49, 0.40), vec3(0.50, 0.37, 0.13), smoothstep(0.58, 0.68, large.y));
  stone = mix(stone, lichen, lichenMask * 0.55);
  s.albedo = stone; s.roughness = 0.90 - 0.10 * edge; s.normal = n3;
  if (id == 8) { // bronze: rubbed brown metal on edges, thick chalky verdigris in hollows
    float patina = saturate(smoothstep(0.25, 0.62, fine.y * 0.55 + broad.a * 0.55 + crevice * 0.45) - edge * 0.85);
    vec3 metal = mix(vec3(0.42, 0.27, 0.14), vec3(0.26, 0.17, 0.10), large.x); vec3 verdigris = mix(vec3(0.17, 0.33, 0.28), vec3(0.33, 0.47, 0.40), fine.x) * (0.75 + 0.5 * micro.x);
    s.albedo = mix(metal, verdigris, patina) * (0.55 + 0.45 * ao); s.metallic = 1.0 - patina; s.roughness = mix(0.36, 0.86, patina) + 0.10 * (micro.x - 0.5); s.normal = normalize(mix(n2, ln, 0.35));
  } else if (id == 9) { s.albedo = mix(vec3(0.075, 0.056, 0.042), vec3(0.19, 0.145, 0.10), fine.x * 0.7 + edge * 0.6); s.roughness = 0.82;
  } else if (id == 10) { float grain = texture(uDetail, vec2(p.x + p.z, p.y * 0.12) * 1.7).b; s.albedo = mix(vec3(0.115, 0.085, 0.06), vec3(0.30, 0.245, 0.185), grain * 0.75 + edge * 0.3); s.roughness = 0.86;
  } else if (id == 11) { // stone that has not seen the light until now
    s.albedo = mix(vec3(0.62, 0.43, 0.25), vec3(0.76, 0.60, 0.40), fine.x) * (0.62 + 0.38 * ao) * (0.88 + 0.24 * micro.x); s.albedo = mix(s.albedo, vec3(0.30, 0.19, 0.105), crevice * 0.6); s.roughness = 0.94;
  } else if (id == 3) { s.albedo = mix(vec3(0.21, 0.205, 0.195), stone * 0.72, 0.42); }
  // Moss creeps in from its painted mask through the height detail, so its border is never a smooth gradient.
  float cover = smoothstep(0.42, 0.62, moss + (fine.x - 0.5) * 0.55 + (large.x - 0.5) * 0.35 + crevice * 0.18);
  if (cover > 0.0) { vec3 mossColor = mix(vec3(0.062, 0.082, 0.020), vec3(0.205, 0.195, 0.060), saturate(fine.y * 0.9 + 0.35 * broad.a - 0.15)) * (0.55 + 0.9 * micro.x);
    s.albedo = mix(s.albedo, mossColor, cover); s.normal = normalize(mix(s.normal, normalize(ln + (n3 - ln) * 1.7), cover)); s.roughness = mix(s.roughness, 1.0, cover); s.metallic *= 1.0 - cover; s.sheen = cover * 1.1; s.wrap = 0.35 * cover; }
  float wet = smoothstep(uWetLine + 1.1, uWetLine + 0.1, world.y + (fine.x - 0.5) * 0.7); s.albedo *= mix(1.0, 0.45, wet); s.roughness = mix(s.roughness, 0.32, wet * 0.8);
  s.ao = ao * (0.72 + 0.28 * smoothstep(0.1, 0.6, fine.x + 0.25));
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
    name: options.name, instanced: options.instanced, movingInstances: options.movingInstances, sculpted: true,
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

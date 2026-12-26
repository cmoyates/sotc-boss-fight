import { DataTexture, FloatType, InstancedBufferAttribute, Matrix4, Mesh, Object3D, Quaternion, RGBAFormat, Vector3, type InstancedBufferGeometry } from 'three';
import { createMaterial, trackMotion } from '../render/materials';
import { NEAR_LAYER, type Shadows } from '../render/shadows';
import { HARE_BONES, hareGeometry } from './hareMesh';
import { DEFORM_PASS } from './movingInstances';
import { HARE_POSE_SIZE, HarePose, HARES, type Critters } from './wildlife/critters';

/** Layers of fur drawn over the skin when a hare is close. */
const SHELLS = 14;
const BONES = HARE_BONES.length;

/** aHare: which hare, height in the coat 0..1, how far it has gone to ground. Rows of uBones: this frame per hare, then last frame per hare. */
const DEFORM = /* glsl */ `${DEFORM_PASS}
uniform highp sampler2D uBones;
mat4 boneAt(float joint, int row) { int x = int(joint) * 3; return transpose(mat4(texelFetch(uBones, ivec2(x, row), 0), texelFetch(uBones, ivec2(x + 1, row), 0), texelFetch(uBones, ivec2(x + 2, row), 0), vec4(0.0, 0.0, 0.0, 1.0))); }
void deform(inout vec3 p, inout vec3 n, float windTime) {
  int row = int(aHare.x) + ${HARES} * deformPass; if (deformPass++ == 0) vSurface = vec4(1.0, aHare.y, 0.0, aHare.z);
  // The coat is longest on the flanks, thin on the face, ears and feet, and lies towards the tail.
  float coat = 0.013 * smoothstep(0.03, 0.16, p.y) * (1.0 - 0.72 * smoothstep(0.20, 0.26, p.z)) * (p.y > 0.43 ? 0.35 : 1.0); if (deformPass == 1) vSurface.z = coat / 0.013; p += normalize(n * (1.0 - 0.45 * aHare.y) + vec3(0.0, -0.18, -0.75) * aHare.y) * coat * aHare.y;
  mat4 skin = boneAt(aJoints.x, row) * aWeights.x + boneAt(aJoints.y, row) * aWeights.y + boneAt(aJoints.z, row) * aWeights.z + boneAt(aJoints.w, row) * aWeights.w; p = (skin * vec4(p, 1.0)).xyz; n = normalize(mat3(skin) * n);
}`;
const SURFACE = /* glsl */ `
/** Height of the hair growing at a place in the rest pose, 0..1, and how far from its middle this is. */
vec2 hairAt(vec3 p, vec3 n) {
  vec3 a = abs(n); vec2 at = a.x > a.y && a.x > a.z ? p.zy : a.y > a.z ? p.zx : p.xy; at *= vec2(300.0, 460.0); at.x += 0.5 * floor(mod(at.y, 2.0)); vec2 cell = floor(at);
  return vec2(0.35 + 0.65 * hash12(cell), length(fract(at) - 0.5));
}
void surface(inout Surface s, vec3 world, vec3 view) {
  vec3 p = vLocal, ln = normalize(vLocalNormal), w = triplanarWeights(ln); float depth = vSurface.y, thick = vSurface.z; if (vSurface.w > ditherNoise(gl_FragCoord.xy)) discard;
  vec2 hair = hairAt(p, ln); if (depth > 0.0 && (thick < 0.12 || hair.x < depth || hair.y > 0.62 - 0.40 * depth)) discard;
  float mottled = triplanar(p * 2.3, w).a, tick = hash12(floor(vec2(p.z * 95.0, (p.y + p.x) * 130.0))), belly = smoothstep(0.235, 0.185, p.y - 0.10 * abs(ln.x)) * smoothstep(-0.25, 0.12, 0.35 - ln.y) * smoothstep(0.10, 0.16, p.y), backbone = smoothstep(0.24, 0.33, p.y);
  // Sandy underfur shows between tawny hairs with black tips; russet on nape and legs, cream below.
  vec3 coat = mix(vec3(0.31, 0.215, 0.120), vec3(0.42, 0.310, 0.185), 0.6 * mottled + 0.4 * hair.x); coat = mix(coat, vec3(0.070, 0.050, 0.036), step(0.62, tick) * smoothstep(0.35, 0.9, max(depth, 0.5 * (1.0 - thick))) * (0.25 + 0.55 * backbone));
  coat = mix(coat, vec3(0.36, 0.215, 0.110), max(smoothstep(0.22, 0.10, p.y), smoothstep(0.32, 0.36, p.y) * smoothstep(0.24, 0.18, p.z) * step(0.10, p.z)) * 0.6); coat = mix(coat, vec3(0.66, 0.60, 0.49), belly);
  if (p.y > 0.425) { coat = mix(coat, vec3(0.36, 0.255, 0.185), smoothstep(0.3, 0.8, ln.z) * 0.8); coat = mix(coat, vec3(0.030, 0.026, 0.023), smoothstep(0.518, 0.535, p.y)); s.translucency = 0.30 * smoothstep(0.43, 0.46, p.y); s.transmission = vec3(0.34, 0.155, 0.085); }
  if (p.z < -0.215 && p.y > 0.28) coat = mix(vec3(0.74, 0.70, 0.62), vec3(0.04), smoothstep(0.3, 0.7, ln.y + 0.4 * ln.z));
  float root = mix(1.0, mix(0.52, 1.10, depth), thick); s.albedo = coat * root * (0.86 + 0.24 * hash12(floor(p.zy * 700.0))); s.ao = mix(1.0, mix(0.66, 1.0, depth), thick); s.roughness = 0.94; s.matte = 0.8; s.sheen = 0.35; s.wrap = 0.35;
  // Eyes sit high on the side of the head and see almost all the way round.
  float eye = length((vec3(abs(p.x), p.yz) - vec3(0.0315, 0.398, 0.272)) * vec3(0.8, 1.1, 0.9));
  if (eye < 0.0105) { if (depth > 0.25) discard; s.albedo = mix(vec3(0.010, 0.008, 0.007), vec3(0.19, 0.095, 0.022), smoothstep(0.0045, 0.0065, eye) * smoothstep(0.0100, 0.0080, eye)); s.roughness = 0.10; s.matte = 0.0; s.ao = 1.0; s.sheen = 0.0; }
  else if (eye < 0.017) s.albedo = mix(s.albedo, vec3(0.42, 0.33, 0.22), 0.5);
  if (p.z > 0.337 && p.y > 0.362) { s.albedo = vec3(0.075, 0.045, 0.038); s.roughness = 0.5; }
}`;

const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), tilt = new Quaternion(), turn = new Quaternion(), local = new Matrix4(), unit = new Vector3(1, 1, 1), place = new Vector3(), joint = new Vector3();
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const HEADS = HARE_BONES.map((bone) => new Vector3(...bone.head));
/** Bones by name without the side: both legs of a pair move together, as they do in a bound. */
const GROUPS = new Map<string, number[]>();
HARE_BONES.forEach(({ name }, i) => { const group = name.replace(/[LR]$/, ''); GROUPS.set(group, [...(GROUPS.get(group) ?? []), i]); });

/** The two hares, posed from `harePose`. */
export class HareView {
  readonly object = new Object3D();
  private readonly mesh: Mesh<InstancedBufferGeometry>;
  private readonly shadow: Mesh;
  private readonly layers = new InstancedBufferAttribute(new Float32Array(HARES * (SHELLS + 1) * 3), 3);
  private readonly data = new Float32Array(BONES * 3 * HARES * 2 * 4);
  private readonly bones = new DataTexture(this.data, BONES * 3, HARES * 2, RGBAFormat, FloatType);
  private readonly world = HARE_BONES.map(() => new Matrix4());
  private readonly pitch = new Float32Array(BONES);
  private readonly pose = new Float32Array(HARE_POSE_SIZE);
  private readonly drawn = new Uint8Array(HARES);

  constructor(private readonly critters: Critters, shadows: Shadows) {
    const geometry = hareGeometry(); geometry.setAttribute('aHare', this.layers); geometry.instanceCount = 0;
    const material = createMaterial({ name: 'hares', vertexPars: 'in vec4 aJoints; in vec4 aWeights; in vec3 aHare;', deform: DEFORM, surface: SURFACE, uniforms: { uBones: { value: this.bones } } });
    this.mesh = new Mesh(geometry, material.color); this.mesh.frustumCulled = false; this.mesh.renderOrder = 1; trackMotion(this.mesh); this.object.add(this.mesh);
    this.shadow = shadows.addCaster(this.mesh, geometry, material.shadow, NEAR_LAYER); this.shadow.frustumCulled = false;
  }

  render(alpha: number, eye: Vector3): void {
    const { critters: c, data, layers, pose } = this, half = data.length / 2, row = BONES * 12; data.copyWithin(half, 0, half);
    let instances = 0;
    for (let hare = 0; hare < HARES; hare++) {
      const o = hare * 3, k = hare * HARE_POSE_SIZE, hidden = c.hareHidden[hare]!;
      place.set(lerp(c.harePrevious[o]!, c.harePosition[o]!, alpha), lerp(c.harePrevious[o + 1]!, c.harePosition[o + 1]!, alpha), lerp(c.harePrevious[o + 2]!, c.harePosition[o + 2]!, alpha));
      const away = place.distanceTo(eye); if (away > 170 || hidden > 0.98) { this.drawn[hare] = 0; continue; }
      for (let i = 0; i < HARE_POSE_SIZE; i++) pose[i] = lerp(c.harePreviousPose[k + i]!, c.harePose[k + i]!, alpha);
      this.solve(c.hareYaw[hare]!); this.write(hare);
      if (!this.drawn[hare]) { data.copyWithin(half + hare * row, hare * row, (hare + 1) * row); this.drawn[hare] = 1; }
      const shells = away < 9 ? SHELLS : away < 26 ? 6 : 0;
      for (let shell = 0; shell <= shells; shell++) layers.setXYZ(instances++, hare, shells ? shell / shells : 0.5 * (away > 26 ? 1 : 0), hidden);
    }
    this.mesh.geometry.instanceCount = instances; this.mesh.visible = this.shadow.visible = instances > 0; layers.needsUpdate = true; this.bones.needsUpdate = true;
  }

  private bend(group: string, angle: number): void { for (const i of GROUPS.get(group)!) this.pitch[i] = angle; }

  /** Turns the few numbers of the gait into joint angles. A positive angle lowers the nose, or swings a leg backwards. */
  private solve(yaw: number): void {
    const { pose, world } = this, P = HarePose, flex = pose[P.spineFlex]!, gather = Math.max(0, -flex), stretch = Math.max(0, flex), upright = pose[P.upright]!, crouch = pose[P.crouch]!, headPitch = pose[P.headPitch]!, headYaw = pose[P.headYaw]!;
    const graze = Math.max(0, -headPitch - 0.15), running = Math.min(1, pose[P.stride]! / 1.6), foreAir = (1 - pose[P.foreContact]!) * running, hindAir = (1 - pose[P.hindContact]!) * running;
    const pelvis = -pose[P.bodyPitch]! - pose[P.slope]! - 1.02 * upright - 0.1 * crouch - 0.62 * gather + 0.1 * stretch;
    const spine = 0.62 * gather - 0.12 * stretch - 0.12 * upright + 0.1 * crouch + 0.22 * graze, ribs = 0.52 * gather - 0.14 * stretch + 0.16 * upright + 0.22 * graze, chest = pelvis + spine + ribs;
    const neck = 0.62 * upright - chest * 0.45 * (1 - upright) + 0.3 * running + 1.35 * graze + 0.35 * crouch;
    this.bend('pelvis', pelvis); this.bend('spine', spine); this.bend('chest', ribs); this.bend('neck', neck); this.bend('head', -(chest + neck) * 0.85 - headPitch * 0.75 + 0.1 * crouch);
    this.bend('ear', -1.75 * (1 - pose[P.ears]!) - 0.35 * running); this.bend('tail', -0.5 * running);
    // Legs hang from a body that pitches, but their swing is given against the ground, so the body's own pitch is taken out.
    const elbow = foreAir * (0.55 + 0.9 * gather) + 1.15 * crouch, tuck = hindAir * (0.25 + 0.75 * gather) + 0.62 * crouch + 0.6 * upright, reach = running * stretch;
    this.bend('foreUpper', -pose[P.foreLeg]! * 1.05 - chest * (1 - 0.35 * upright) + elbow * 0.55 + 0.35 * upright); this.bend('foreLower', -elbow + 0.55 * upright);
    this.bend('thigh', -pose[P.hindLeg]! * 0.95 - pelvis - 0.75 * tuck + 0.35 * reach); this.bend('shank', 1.05 * tuck - 0.55 * reach); this.bend('hindFoot', -0.32 * tuck + 0.75 * reach + 0.2 * pose[P.hindLeg]! * running);
    HARE_BONES.forEach(({ name, parent }, i) => {
      tilt.setFromAxisAngle(X, this.pitch[i]!); if (name === 'neck' || name === 'head') tilt.premultiply(turn.setFromAxisAngle(Y, headYaw * (name === 'neck' ? 0.4 : 0.6)));
      if (parent < 0) { joint.copy(HEADS[i]!); joint.y += pose[P.lift]! - 0.115 * upright - 0.105 * crouch; world[i]!.makeRotationY(yaw).setPosition(place).multiply(local.compose(joint, tilt, unit)); }
      else world[i]!.multiplyMatrices(world[parent]!, local.compose(joint.subVectors(HEADS[i]!, HEADS[parent]!), tilt, unit));
    });
  }

  /** Rest to world, three rows of an affine matrix per bone. */
  private write(hare: number): void {
    for (let i = 0; i < BONES; i++) {
      const { x, y, z } = HEADS[i]!, e = local.makeTranslation(-x, -y, -z).premultiply(this.world[i]!).elements, o = (hare * BONES + i) * 12;
      for (let row = 0; row < 3; row++) for (let column = 0; column < 4; column++) this.data[o + row * 4 + column] = e[column * 4 + row]!;
    }
  }
}

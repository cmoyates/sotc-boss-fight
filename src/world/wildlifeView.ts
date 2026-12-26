import { DoubleSide, Mesh, Object3D, type Vector3 } from 'three';
import { createMaterial, trackMotion } from '../render/materials';
import { CLOSE_LAYER, type Shadows } from '../render/shadows';
import { HareView } from './hareView';
import { DEFORM_PASS, MovingInstances } from './movingInstances';
import { BirdMode, type Birds } from './wildlife/birds';
import { DRAGONFLIES, FISH, INSECTS, InsectKind, type Critters } from './wildlife/critters';
import { birdGeometry, fishGeometry, insectGeometry, WING_ROOT } from './wildlifeMeshes';

const POSE = /* glsl */ `${DEFORM_PASS}
vec3 turned(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
void pitchDown(inout vec3 v, float a) { float c = cos(a), s = sin(a); v.yz = vec2(c * v.y - s * v.z, s * v.y + c * v.z); }
void yawLeft(inout vec3 v, float a) { float c = cos(a), s = sin(a); v.xz = vec2(c * v.x + s * v.z, c * v.z - s * v.x); }
void rollLeft(inout vec3 v, float a) { float c = cos(a), s = sin(a); v.xy = vec2(c * v.x - s * v.y, s * v.x + c * v.y); }
`;

// ------------------------------------------------------------------ birds

/**
 * The wing is one sheet with two shapes: spread, bent at shoulder and wrist by the stroke, and folded, wrapped round the
 * flank with the leading edge low and the hand crossing over the tail. Half-folded is the way between them, which is what a
 * gull's wing in a dive looks like.
 */
const BIRD_DEFORM = /* glsl */ `
void poseBird(vec4 body, vec4 facing, vec4 beat, vec4 head, inout vec3 p, inout vec3 n) {
  float fold = body.w, phase = beat.x, power = beat.y, trait = beat.w, legs = beat.z, perched = legs * (1.0 - smoothstep(0.25, 0.6, fold)), slouch = 0.36 * perched * (0.75 + 0.5 * trait);
  float away = distance(body.xyz, uCameraPosition), size = (0.98 + 0.16 * trait) * (1.0 + 0.7 * smoothstep(110.0, 420.0, away));
  if (aPart.x == 1.0) {
    float s = aPart.y, c = aPart.z, side = aPart.w, stroke = cos(phase), late = cos(phase - 0.85), falling = sin(phase);
    float arm = 0.11 + 0.62 * power * stroke, hand = -0.07 + 0.30 * power * stroke + 0.74 * power * late, flex = power * max(0.0, -falling), twist = 0.42 * power * falling * s;
    float along = abs(p.x) - ${WING_ROOT}, inner = min(along, 0.28), outer = max(along - 0.28, 0.0) * (1.0 - 0.24 * flex), bent = mix(arm, hand, smoothstep(0.30, 0.52, s));
    vec3 spread = vec3(side * (${WING_ROOT} + cos(arm) * inner + cos(hand) * outer), p.y + sin(arm) * inner + sin(hand) * outer + (c - 0.3) * 0.17 * sin(twist), p.z - 0.11 * flex * smoothstep(0.35, 1.0, s));
    vec3 spreadNormal = side * cross(vec3(side * cos(bent), sin(bent), 0.0), vec3(0.0, sin(twist) + 0.18 * (c - 0.35), -cos(twist)));
    float back = pow(s, 0.85), z = mix(0.088, -0.345, back), girth = max(0.016, sqrt(max(0.0, 1.0 - pow((z - 0.01) / 0.235, 2.0)))* 0.076), angle = mix(mix(2.0, 1.05, back), mix(0.42, -0.25, back), c);
    vec3 folded = vec3(side * sin(angle) * (girth + 0.004 + 0.004 * side * back), mix(0.002, 0.016, back) + cos(angle) * (girth + 0.004) + 0.003 * side * back, z), foldedNormal = normalize(vec3(side * sin(angle), cos(angle), -0.25 * back));
    float open = smoothstep(0.0, 1.0, fold); p = mix(folded, spread, open); n = normalize(mix(foldedNormal, spreadNormal, open));
    pitchDown(p, -slouch); pitchDown(n, -slouch);
  } else if (aPart.x == 3.0) {
    p = mix(vec3(p.x, -0.035, -0.05), p, max(legs, 0.02)); p.z += 0.09 * legs * (1.0 - perched) * aPart.y;
  } else {
    if (aPart.x == 2.0) { p.x *= mix(0.62, 1.75, saturate(legs * (1.0 - perched) + 0.25 * power)); p.y -= 0.03 * perched * aPart.z; }
    float neck = aPart.x == 0.0 ? smoothstep(0.078, 0.165, p.z) : 0.0; const vec3 pivot = vec3(0.0, 0.018, 0.095);
    pitchDown(p, -slouch); pitchDown(n, -slouch);
    if (neck > 0.0) { vec3 at = pivot; pitchDown(at, -slouch); vec3 q = p - at; q += neck * perched * vec3(0.0, 0.030, -0.030); float nod = neck * (slouch - head.y), look = neck * head.x; pitchDown(q, nod); pitchDown(n, nod); yawLeft(q, look); yawLeft(n, look); p = at + q; }
  }
  p = body.xyz + turned(facing, p * size + vec3(0.0, 0.17 * (size - 1.0) * perched, 0.0)); n = turned(facing, n);
}
void deform(inout vec3 p, inout vec3 n, float windTime) {
  if (deformPass++ == 0) { vUv = aPart.yz; vSurface = vec4(1.0, aPart.x, aBeat.w, aBody.w); poseBird(aBody, aFacing, aBeat, aHead, p, n); } else poseBird(aBodyBefore, aFacingBefore, aBeatBefore, aHeadBefore, p, n);
}`;
const BIRD_SURFACE = /* glsl */ `
void surface(inout Surface s, vec3 world, vec3 view) {
  float part = vSurface.y, trait = vSurface.z, away = distance(world, uCameraPosition), near = 1.0 - smoothstep(6.0, 22.0, away); vec3 p = vLocal;
  vec3 white = mix(vec3(0.60, 0.575, 0.525), vec3(0.68, 0.67, 0.645), trait), ash = mix(vec3(0.33, 0.335, 0.345), vec3(0.43, 0.43, 0.425), trait);
  s.roughness = 0.90; s.matte = 0.6; s.wrap = 0.16; s.sheen = 0.12; s.albedo = white; s.translucency = 0.12; s.transmission = vec3(0.7, 0.58, 0.4);
  float barb = texture(uDetail, vec2(p.x + p.y, p.z * 0.35) * 9.0).b - 0.5;
  if (part == 1.0) {
    float span = vUv.x, chord = vUv.y, top = gl_FrontFacing ? 1.0 : 0.0; // flight feathers behind, rows of coverts in front
    float feather = fract(span * 25.0 + chord * 1.6), row = fract(chord * 7.0 + 0.5 * floor(mod(span * 31.0, 2.0))), quill = chord > 0.42 ? smoothstep(0.0, 0.16, feather) : smoothstep(0.0, 0.25, row);
    float notch = 1.0 - 0.085 * abs(feather - 0.5) * 2.0 * smoothstep(0.1, 0.5, span) - (span > 0.62 ? 0.12 * abs(feather - 0.5) * 2.0 : 0.0); if (chord > notch) discard;
    s.albedo = mix(white, ash, top * smoothstep(0.02, 0.25, chord)); s.albedo = mix(s.albedo, vec3(0.055, 0.052, 0.055), smoothstep(0.80, 0.90, span + 0.10 * (chord - 0.5)) * (0.55 + 0.45 * top));
    s.albedo *= mix(1.0, 0.66 + 0.34 * quill, near); s.translucency = 0.75 * smoothstep(0.25, 0.6, chord) * vSurface.w; s.ao = mix(0.92, 1.0, vSurface.w);
  } else if (part == 2.0) { float feather = fract(vUv.x * 6.0); if (vUv.y > 1.0 - 0.09 * abs(feather - 0.5) * 2.0) discard; s.albedo *= mix(1.0, 0.72 + 0.28 * smoothstep(0.0, 0.2, feather), near); s.translucency = 0.6; }
  else if (part == 3.0) s.albedo = vec3(0.20, 0.13, 0.075);
  else {
    s.ao = 0.72 + 0.28 * smoothstep(-0.07, 0.03, p.y);
    float bill = smoothstep(0.226, 0.232, p.z), eye = abs(p.x) > 0.010 ? length(p.yz - vec2(0.064, 0.199)) : 1.0;
    s.albedo = mix(s.albedo, mix(vec3(0.36, 0.215, 0.07), vec3(0.05, 0.045, 0.04), smoothstep(0.285, 0.30, p.z)), bill); s.roughness = mix(s.roughness, 0.45, bill);
    s.albedo = mix(s.albedo, vec3(0.10, 0.095, 0.09), 0.55 * smoothstep(0.017, 0.007, eye));
    // Small overlapping feathers, finer towards the head, and a grey mantle over the back.
    float scale = mix(62.0, 105.0, smoothstep(0.05, 0.17, p.z)), rank = p.z * scale + barb, about = atan(p.x, p.y - 0.01) * 5.5 + 0.5 * floor(mod(rank, 2.0)); vec2 scallop = vec2(fract(about) - 0.5, fract(rank)); float lap = smoothstep(0.30, 0.0, scallop.y - 1.3 * scallop.x * scallop.x);
    s.albedo = mix(s.albedo, ash, (1.0 - bill) * smoothstep(0.02, 0.055, p.y) * smoothstep(0.10, 0.03, p.z)); s.albedo *= 1.0 - 0.20 * lap * near * (1.0 - smoothstep(0.10, 0.165, p.z)); s.normal = normalize(s.normal + vec3(0.0, 0.0, 0.22 * (scallop.y - 0.5)) * near * (1.0 - smoothstep(0.10, 0.165, p.z))); s.translucency *= 1.0 - bill; if (eye < 0.0074) { s.translucency = 0.0; s.albedo = vec3(0.012); s.roughness = 0.12; s.matte = 0.0; }
  }
  s.albedo *= 1.0 + 0.30 * barb * near;
}`;

// ------------------------------------------------------------------ insects

const INSECT_DEFORM = /* glsl */ `
void poseInsect(vec4 body, vec4 turn, vec4 kind, inout vec3 p, inout vec3 n) {
  // kind.x: 0 grasshopper, 1 moth, 2 dragonfly. Proportions in metres, a little larger than life so that they can be seen at all.
  bool dragonfly = kind.x > 1.5, moth = kind.x > 0.5 && !dragonfly; vec3 form = dragonfly ? vec3(0.0032, 0.0036, 0.074) : moth ? vec3(0.0030, 0.0034, 0.020) : vec3(0.0042, 0.0056, 0.042);
  if (aPart.x == 0.0) { p *= form; if (dragonfly && p.z < 0.012) p.xy *= 0.55; n = normalize(n / form); }
  else {
    float hind = aPart.x - 1.0, s = aPart.y, side = aPart.w, beat = turn.w + hind * (dragonfly ? 2.2 : 0.3); vec2 wing = dragonfly ? vec2(0.048, 0.0125) : moth ? mix(vec2(0.026, 0.021), vec2(0.019, 0.020), hind) : vec2(0.030, 0.012 + 0.008 * hind);
    float swing = dragonfly ? 0.45 * sin(beat) : moth ? 0.25 + 1.0 * sin(beat) : kind.z * (0.35 + 0.85 * sin(beat)), rest = dragonfly || moth ? 0.0 : 1.0 - kind.z, sweep = mix(dragonfly ? 0.10 - 0.25 * hind : moth ? 0.25 - 0.75 * hind : 0.1 - 0.5 * hind, -1.45, rest);
    vec3 q = vec3(s * wing.x, 0.0, p.z * wing.y * sin(PI * clamp(s * 0.72 + 0.16, 0.0, 1.0))); n = vec3(0.0, 1.0, 0.0);
    float cs = cos(sweep), sn = sin(sweep); q.xz = vec2(cs * q.x - sn * q.z, sn * q.x + cs * q.z); rollLeft(q, swing); rollLeft(n, swing); q.x *= side; n.x *= side; p = q + vec3(side * form.x * 0.6, form.y * 0.8, 0.10 * form.z - hind * (dragonfly ? 0.009 : 0.004));
  }
  p *= body.w; rollLeft(p, -turn.z); rollLeft(n, -turn.z); pitchDown(p, turn.y); pitchDown(n, turn.y); yawLeft(p, turn.x); yawLeft(n, turn.x); p += body.xyz;
}
void deform(inout vec3 p, inout vec3 n, float windTime) {
  if (deformPass++ == 0) { vUv = aPart.yz; vSurface = vec4(1.0, aPart.x, aKind.x, aKind.z); vColor = vec3(aKind.y); poseInsect(aBody, aTurn, aKind, p, n); } else poseInsect(aBodyBefore, aTurnBefore, aKindBefore, p, n);
}`;
const INSECT_SURFACE = /* glsl */ `
void surface(inout Surface s, vec3 world, vec3 view) {
  bool wing = vSurface.y > 0.5, dragonfly = vSurface.z > 1.5, moth = vSurface.z > 0.5 && !dragonfly; float seed = vColor.r;
  if (wing) {
    // Wings that beat faster than the eye are a smear: most of their pixels are missing in any one frame.
    float veins = smoothstep(0.42, 0.5, abs(fract(vUv.x * 7.0) - 0.5)) + smoothstep(0.40, 0.5, abs(fract(vUv.y * 4.0) - 0.5)), cover = moth ? 1.0 : dragonfly ? 0.30 + 0.45 * veins + 0.5 * step(0.9, vUv.x) : mix(0.9, 0.42, vSurface.w);
    if (ditherNoise(gl_FragCoord.xy) > cover) discard;
    s.albedo = moth ? mix(vec3(0.62, 0.54, 0.40), vec3(0.34, 0.27, 0.18), 0.6 * fract(vUv.x * 3.0 + seed)) : dragonfly ? vec3(0.42, 0.40, 0.33) : mix(vec3(0.30, 0.24, 0.10), vec3(0.20, 0.27, 0.32), step(0.6, seed)); s.translucency = 0.9; s.transmission = s.albedo * 1.2; s.roughness = dragonfly ? 0.2 : 0.8;
  } else {
    float band = smoothstep(0.35, 0.5, abs(fract(vUv.x * 9.0) - 0.5)); s.albedo = moth ? vec3(0.36, 0.29, 0.20) : dragonfly ? mix(mix(vec3(0.05, 0.16, 0.20), vec3(0.17, 0.19, 0.05), step(0.5, seed)), vec3(0.02), band * 0.8) : mix(vec3(0.20, 0.19, 0.055), vec3(0.24, 0.165, 0.08), seed) * (1.0 - 0.45 * band); s.roughness = moth ? 0.95 : 0.38; s.wrap = 0.2;
  }
}`;

// ------------------------------------------------------------------ fish

const FISH_DEFORM = /* glsl */ `
void poseFish(vec4 body, vec4 swim, inout vec3 p, inout vec3 n) {
  float along = 0.5 - p.z, tail = along * along, speed = swim.w, wave = sin(swim.y - along * 4.2) * (0.030 + 0.055 * min(speed, 1.6)) * tail, slope = cos(swim.y - along * 4.2) * -4.2 * (0.030 + 0.055 * min(speed, 1.6)) * tail;
  float bend = swim.z * 0.32; p.x += wave + bend * (along - 0.42) * (along - 0.42) * 1.6; n.z += n.x * (slope + 3.2 * bend * (along - 0.42)); n = normalize(n);
  p *= body.w; yawLeft(p, swim.x); yawLeft(n, swim.x); p += body.xyz;
}
void deform(inout vec3 p, inout vec3 n, float windTime) {
  if (deformPass++ == 0) { vUv = aPart.yz; vSurface = vec4(1.0, aPart.x, aBody.w, 0.0); poseFish(aBody, aSwim, p, n); } else poseFish(aBodyBefore, aSwimBefore, p, n);
}`;
const FISH_SURFACE = /* glsl */ `
void surface(inout Surface s, vec3 world, vec3 view) {
  vec3 p = vLocal; float back = smoothstep(-0.03, 0.05, p.y), blotch = texture(uDetail, p.zy * vec2(1.6, 2.2) + vSurface.z * 31.0).a, spot = smoothstep(0.60, 0.70, texture(uDetail, p.zy * vec2(4.5, 5.0) + vSurface.z * 17.0).b);
  s.albedo = mix(vec3(0.27, 0.25, 0.17), mix(vec3(0.045, 0.048, 0.026), vec3(0.095, 0.088, 0.044), blotch), back); s.albedo = mix(s.albedo, vec3(0.025, 0.024, 0.018), spot * (0.35 + 0.5 * back)); s.roughness = 0.42;
  if (vSurface.y > 0.5) { s.albedo = vec3(0.10, 0.085, 0.045) * (0.7 + 0.5 * step(0.4, fract(vUv.x * 9.0))); s.translucency = 0.6; s.transmission = vec3(0.3, 0.22, 0.09); if (vUv.y > 0.9 + 0.1 * fract(vUv.x * 5.0)) discard; }
  if (length(vec2(p.z - 0.415, p.y - 0.018)) < 0.0145) { s.albedo = vec3(0.01); s.roughness = 0.15; }
}`;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerpAngle = (a: number, b: number, t: number) => { const d = b - a; return a + (d - Math.PI * 2 * Math.round(d / (Math.PI * 2))) * t; };

/** Draws everything alive that is not a character: birds, insects, dragonflies, fish and the two hares. Four draws. */
export class WildlifeView {
  readonly object = new Object3D();
  private readonly birdMesh: Mesh; private readonly birdShadow: Mesh; private readonly insectMesh: Mesh; private readonly fishMesh: Mesh;
  private readonly birdInstances: MovingInstances; private readonly insectInstances: MovingInstances; private readonly fishInstances: MovingInstances;
  readonly hares: HareView;
  // What the simulation does not remember itself: the pose one fixed step ago.
  private readonly birdPose: Float32Array; private readonly birdPoseBefore: Float32Array;
  private readonly insectWingBefore = new Float32Array(INSECTS);
  private readonly dragonflyBefore = new Float32Array(DRAGONFLIES * 3); private readonly fishBefore = new Float32Array(FISH * 3);
  private readonly values = new Float32Array(16);

  constructor(private readonly birds: Birds, private readonly critters: Critters, shadows: Shadows) {
    this.birdPose = new Float32Array(birds.count * 6); this.birdPoseBefore = new Float32Array(birds.count * 6);
    const make = (name: string, geometry: ReturnType<typeof birdGeometry>, attributes: string[], capacity: number, deform: string, surface: string) => {
      const instances = new MovingInstances(geometry, attributes, capacity);
      const material = createMaterial({ name, side: DoubleSide, vertexPars: `in vec4 aPart; ${attributes.map((attribute) => `in vec4 ${attribute}; in vec4 ${attribute}Before;`).join(' ')}\n${POSE}`, deform, surface });
      const mesh = new Mesh(geometry, material.color); mesh.frustumCulled = false; mesh.renderOrder = 1; trackMotion(mesh); this.object.add(mesh);
      return { instances, mesh, material };
    };
    const bird = make('birds', birdGeometry(), ['aBody', 'aFacing', 'aBeat', 'aHead'], birds.count, BIRD_DEFORM, BIRD_SURFACE); this.birdInstances = bird.instances; this.birdMesh = bird.mesh;
    this.birdShadow = shadows.addCaster(bird.mesh, bird.mesh.geometry, bird.material.shadow, CLOSE_LAYER); this.birdShadow.frustumCulled = false;
    const insect = make('insects', insectGeometry(), ['aBody', 'aTurn', 'aKind'], INSECTS + DRAGONFLIES, INSECT_DEFORM, INSECT_SURFACE); this.insectInstances = insect.instances; this.insectMesh = insect.mesh;
    const fish = make('fish', fishGeometry(), ['aBody', 'aSwim'], FISH, FISH_DEFORM, FISH_SURFACE); this.fishInstances = fish.instances; this.fishMesh = fish.mesh;
    this.hares = new HareView(critters, shadows); this.object.add(this.hares.object);
    this.readBirds(this.birdPose); this.birdPoseBefore.set(this.birdPose);
  }

  private readBirds(out: Float32Array): void {
    const { count, flapPhase, flapAmount, wingFold, legs, headPose } = this.birds;
    for (let i = 0, o = 0; i < count; i++, o += 6) { out[o] = flapPhase[i]!; out[o + 1] = flapAmount[i]!; out[o + 2] = wingFold[i]!; out[o + 3] = legs[i]!; out[o + 4] = headPose[i * 2]!; out[o + 5] = headPose[i * 2 + 1]!; }
  }

  /** Call right before the simulations take a fixed step. */
  remember(): void {
    const { critters } = this;
    this.birdPoseBefore.set(this.birdPose); this.insectWingBefore.set(critters.insectWing);
    for (let i = 0; i < DRAGONFLIES; i++) { const o = i * 3; this.dragonflyBefore[o] = critters.dragonflyYaw[i]!; this.dragonflyBefore[o + 1] = critters.dragonflyTilt[i * 2]!; this.dragonflyBefore[o + 2] = critters.dragonflyTilt[i * 2 + 1]!; }
    for (let i = 0; i < FISH; i++) { const o = i * 3; this.fishBefore[o] = critters.fishYaw[i]!; this.fishBefore[o + 1] = critters.fishTail[i]!; this.fishBefore[o + 2] = critters.fishBend[i]!; }
  }
  /** Call right after it. */
  observe(): void { this.readBirds(this.birdPose); }

  render(alpha: number, eye: Vector3): void {
    this.renderBirds(alpha, eye); this.renderInsects(alpha, eye); this.renderFish(alpha, eye); this.hares.render(alpha, eye);
  }

  private renderBirds(alpha: number, eye: Vector3): void {
    const { birds, birdPose: pose, birdPoseBefore: before, values: v, birdInstances: instances } = this, { position: p, previousPosition: q, orientation: r, previousOrientation: s, mode } = birds;
    let nearest = Infinity; instances.begin();
    for (let i = 0; i < birds.count; i++) {
      if (mode[i] === BirdMode.gone) continue;
      const o = i * 3, f = i * 4, k = i * 6;
      for (let axis = 0; axis < 3; axis++) v[axis] = lerp(q[o + axis]!, p[o + axis]!, alpha);
      nearest = Math.min(nearest, Math.hypot(v[0]! - eye.x, v[1]! - eye.y, v[2]! - eye.z));
      const sign = r[f]! * s[f]! + r[f + 1]! * s[f + 1]! + r[f + 2]! * s[f + 2]! + r[f + 3]! * s[f + 3]! < 0 ? -1 : 1; let length = 0;
      for (let axis = 0; axis < 4; axis++) { v[4 + axis] = lerp(s[f + axis]! * sign, r[f + axis]!, alpha); length += v[4 + axis]! ** 2; }
      length = 1 / Math.sqrt(length); for (let axis = 4; axis < 8; axis++) v[axis]! *= length;
      v[3] = lerp(before[k + 2]!, pose[k + 2]!, alpha); v[8] = lerpAngle(before[k]!, pose[k]!, alpha); v[9] = lerp(before[k + 1]!, pose[k + 1]!, alpha); v[10] = lerp(before[k + 3]!, pose[k + 3]!, alpha); v[11] = (i * 0.618034) % 1;
      v[12] = lerp(before[k + 4]!, pose[k + 4]!, alpha); v[13] = lerp(before[k + 5]!, pose[k + 5]!, alpha); v[14] = v[15] = 0;
      instances.put(i, v);
    }
    instances.end(); this.birdMesh.visible = instances.count > 0; this.birdShadow.visible = nearest < 90;
  }

  private renderInsects(alpha: number, eye: Vector3): void {
    const { critters: c, values: v, insectInstances: instances } = this; instances.begin();
    const place = (now: Float32Array, before: Float32Array, i: number) => { for (let axis = 0; axis < 3; axis++) v[axis] = lerp(before[i * 3 + axis]!, now[i * 3 + axis]!, alpha); return Math.hypot(v[0]! - eye.x, v[1]! - eye.y, v[2]! - eye.z); };
    for (let i = 0; i < INSECTS; i++) {
      if (!c.insectActive[i] || place(c.insectPosition, c.insectPrevious, i) > 40) continue;
      const o = i * 3, vx = c.insectVelocity[o]!, vy = c.insectVelocity[o + 1]!, vz = c.insectVelocity[o + 2]!, flat = Math.hypot(vx, vz), flying = flat + Math.abs(vy) > 0.01 ? 1 : 0, seed = (i * 0.618034) % 1;
      v[3] = c.insectScale[i]! * (1.1 + 0.4 * seed); v[4] = flat > 0.01 ? Math.atan2(vx, vz) : seed * 6.28; v[5] = flying ? -Math.atan2(vy, flat + 0.6) * 0.7 : 0; v[6] = 0; v[7] = lerpAngle(this.insectWingBefore[i]!, c.insectWing[i]!, alpha);
      v[8] = c.insectKind[i] === InsectKind.moth ? 1 : 0; v[9] = seed; v[10] = flying; v[11] = 0; instances.put(i, v);
    }
    for (let i = 0; i < c.dragonflyCount; i++) {
      if (place(c.dragonflyPosition, c.dragonflyPrevious, i) > 45) continue;
      const o = i * 3, b = this.dragonflyBefore; v[3] = 1.35; v[4] = lerpAngle(b[o]!, c.dragonflyYaw[i]!, alpha); v[5] = lerp(b[o + 1]!, c.dragonflyTilt[i * 2]!, alpha); v[6] = lerp(b[o + 2]!, c.dragonflyTilt[i * 2 + 1]!, alpha); v[7] = (c.time * 190 + i) % (Math.PI * 2);
      v[8] = 2; v[9] = (i * 0.618034) % 1; v[10] = 1; v[11] = 0; instances.put(INSECTS + i, v);
    }
    instances.end(); this.insectMesh.visible = instances.count > 0;
  }

  private renderFish(alpha: number, eye: Vector3): void {
    const { critters: c, values: v, fishInstances: instances, fishBefore: b } = this; instances.begin();
    for (let i = 0; i < c.fishCount; i++) {
      const o = i * 3; for (let axis = 0; axis < 3; axis++) v[axis] = lerp(c.fishPrevious[o + axis]!, c.fishPosition[o + axis]!, alpha);
      if (Math.hypot(v[0]! - eye.x, v[1]! - eye.y, v[2]! - eye.z) > 70) continue;
      v[3] = c.fishLength[i]! * 1.25; v[4] = lerpAngle(b[o]!, c.fishYaw[i]!, alpha); v[5] = lerpAngle(b[o + 1]!, c.fishTail[i]!, alpha); v[6] = lerp(b[o + 2]!, c.fishBend[i]!, alpha); v[7] = c.fishSpeed[i]!; instances.put(i, v);
    }
    instances.end(); this.fishMesh.visible = instances.count > 0;
  }
}

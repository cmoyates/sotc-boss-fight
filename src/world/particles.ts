import {
  AddEquation, BufferAttribute, CustomBlending, DynamicDrawUsage, GLSL3, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, OneFactor,
  OneMinusSrcAlphaFactor, Object3D, RawShaderMaterial, Vector3, type IUniform,
} from 'three';
import { WIND_DIRECTION, windAt } from '../core/wind';
import { COMMON, FULL_FRAGMENT, HEADER, WIND } from '../render/glsl';
import { globals } from '../render/globals';

const quad = () => {
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  return geometry;
};
const blending = { transparent: true, depthTest: false, depthWrite: false, blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor };

export type PuffKind = 'dust' | 'spray' | 'chip' | 'grass' | 'jet';
const KIND: Record<PuffKind, number> = { dust: 0, spray: 1, chip: 2, grass: 3, jet: 4 };
const CAPACITY = 2600;

const PUFF_VERTEX = /* glsl */ `${HEADER}${COMMON}
uniform mat4 projectionMatrix; uniform mat4 viewMatrix; in vec3 position; in vec4 aCentre; in vec4 aLook; in vec3 aMotion; // xyz, size / life 0..1, seed, kind, opacity
out vec2 vQuad; out vec3 vWorld; flat out vec4 vLook; flat out vec3 vCentre; flat out float vSize; flat out float vLength;
void main() { float spin = aLook.y * 6.28 + (aLook.y - 0.5) * aLook.x * (aLook.z > 1.5 ? 26.0 : 2.4); mat2 r = mat2(cos(spin), sin(spin), -sin(spin), cos(spin)); vec2 q = r * position.xy; if (aLook.z > 1.5) q.x *= 0.45 + 0.55 * abs(sin(aLook.x * 31.0 + aLook.y * 9.0));
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]); vLength = aCentre.w; vec3 across = right * q.x + up * q.y;
  // Thrown water lies along its own flight and is drawn out by its speed.
  if (aLook.z > 3.5) { vec2 flight = vec2(dot(aMotion, right), dot(aMotion, up)); float speed = length(flight); flight = speed > 0.01 ? flight / speed : vec2(0.0, 1.0); vLength = aCentre.w * (1.1 + 0.16 * speed); across = (right * flight.y - up * flight.x) * position.x * 0.55 + (right * flight.x + up * flight.y) * position.y * (vLength / aCentre.w); }
  vWorld = aCentre.xyz + across * aCentre.w; vQuad = position.xy; vLook = aLook; vCentre = aCentre.xyz; vSize = aCentre.w; gl_Position = projectionMatrix * (viewMatrix * vec4(vWorld, 1.0)); }`;

const PUFF_FRAGMENT = /* glsl */ `${FULL_FRAGMENT}
in vec2 vQuad; in vec3 vWorld; flat in vec4 vLook; flat in vec3 vCentre; flat in float vSize; flat in float vLength; out vec4 outColor; uniform sampler2D uDepth; uniform sampler2D uDetail; uniform vec3 uPlayerPosition;
void main() {
  vec2 screen = gl_FragCoord.xy / uResolution; float depth = textureLod(uDepth, screen, 0.0).r; vec4 p = uInverseViewProjection * vec4(screen * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0); float scene = distance(p.xyz / p.w, uCameraPosition), eye = distance(vWorld, uCameraPosition); int kind = int(vLook.z + 0.5);
  float r = length(vQuad); float alpha; vec3 albedo; vec3 n; float softness = kind < 2 ? vSize * 0.55 : kind == 4 ? vSize * 0.4 : 0.02; float soft = saturate((scene - eye) / softness); if (soft <= 0.0) discard; float close = kind == 0 ? smoothstep(0.3 + vSize * 0.5, 2.5 + vSize * 2.6, eye) : kind == 1 ? smoothstep(0.4 + vSize * 0.5, 3.5 + vSize * 2.0, eye) : kind == 4 ? smoothstep(vSize, 1.0 + vSize * 4.0, eye) : 1.0;
  if (kind < 2) { vec2 uv = vQuad * 0.16 + vec2(vLook.y * 7.1, vLook.y * 3.3) + vLook.x * 0.05; float noise = texture(uDetail, uv).a * 0.62 + texture(uDetail, uv * 2.7 + 0.3).b * 0.38; float body = 1.0 - smoothstep(0.15, 1.0, r + (0.5 - noise) * 0.9);
    // Dust and spray fray as they age: their thin places open first, until only wisps are left.
    { float billow = saturate((noise - 0.5) * 2.6 + 0.62 - 0.55 * r), torn = vLook.x * vLook.x * 0.6; body = mix(body, smoothstep(torn, torn + 0.5, billow) * (1.0 - smoothstep(0.55, 1.0, r)), kind == 0 ? 1.0 : smoothstep(0.15, 0.45, vSize)); }
    alpha = body * smoothstep(0.0, 0.10, vLook.x) * pow(1.0 - vLook.x, kind == 0 ? 0.8 : 1.35) * vLook.w; albedo = kind == 0 ? vec3(0.40, 0.335, 0.235) : vec3(0.78, 0.82, 0.82); vec3 right = normalize(cross(vec3(0, 1, 0), uCameraPosition - vCentre)); vec3 facing = normalize(uCameraPosition - vWorld); n = normalize(right * vQuad.x + vec3(0, 1, 0) * vQuad.y + facing * (0.6 + noise) + (kind == 0 ? (noise - 0.5) * 2.4 * uSunDirection : vec3(0))); if (kind == 1) alpha = mix(smoothstep(0.25, 0.9, alpha * 1.6 * (0.6 + noise)) * 0.7, alpha, smoothstep(0.15, 0.45, vSize)); }
  else if (kind == 4) { // A jet: broad and torn where it left the lake, a few threads and drops at its tip. The threads run along the flight.
    float along = vQuad.y * 0.5 + 0.5, spread = mix(0.95, 0.30, along * along), edge = abs(vQuad.x) / spread; vec2 w = vec2(vQuad.x * vSize * 0.55, vQuad.y * vLength), seed = vec2(vLook.y * 7.3, vLook.y * 3.9);
    float threads = texture(uDetail, vec2(w.x * 0.62, w.y * 0.10) + seed).b * 0.55 + texture(uDetail, vec2(w.x * 1.7, w.y * 0.34) + seed.yx).b * 0.45, drops = texture(uDetail, w * vec2(2.3, 1.3) + seed).b;
    float cover = (1.0 - smoothstep(0.25, 1.0, edge)) * smoothstep(0.0, 0.22, along) * smoothstep(1.0, 0.55, along), gate = mix(0.30, 0.66, vLook.x) + 0.30 * (1.0 - cover);
    float water = smoothstep(gate, gate + 0.26, mix(threads, drops, 0.25 + 0.45 * vLook.x)), streak = (1.0 - smoothstep(0.2, 1.0, edge)) * smoothstep(0.0, 0.4, along) * smoothstep(1.0, 0.8, along);
    float body = mix(streak, water * cover, smoothstep(0.12, 0.3, vSize)); alpha = body * smoothstep(0.0, 0.06, vLook.x) * smoothstep(1.0, 0.6, vLook.x) * vLook.w; albedo = vec3(0.70, 0.78, 0.80) * (0.55 + 0.55 * water);
    vec3 facing = normalize(uCameraPosition - vWorld); n = normalize(normalize(cross(vec3(0, 1, 0), facing)) * vQuad.x * 1.4 + facing * 0.6 + vec3(0, 0.3, 0) + (threads - 0.5) * 2.0 * uSunDirection); }

  else if (kind == 2) { // A splinter of stone: a small convex body cut out by a handful of planes, which roll past as it tumbles.
    float turned = vLook.x * (6.0 + 9.0 * vLook.y), height = 0.42, spin = vLook.y * 6.28 + (vLook.y - 0.5) * vLook.x * 26.0; vec2 slope = vec2(0.12 * sin(turned), 0.12 * cos(turned * 1.3)); height -= dot(vQuad, slope);
    for (int i = 0; i < 7; i++) { float own = fract(sin(float(i) * 12.99 + vLook.y * 78.2) * 437.6), angle = (float(i) + 0.75 * own) * 0.8976, steep = 0.7 + 1.5 * fract(own * 17.3); vec2 side = vec2(cos(angle), sin(angle)); float plane = steep * (0.52 + 0.30 * fract(own * 7.7) + 0.12 * sin(turned + float(i) * 2.1) - dot(vQuad, side)); if (plane < height) { height = plane; slope = side * steep; } }
    alpha = smoothstep(0.0, fwidth(height) * 1.5 + 0.01, height) * vLook.w * smoothstep(1.0, 0.85, vLook.x);
    vec3 facing = normalize(uCameraPosition - vCentre), right = normalize(cross(vec3(0, 1, 0), facing)), up = cross(facing, right); mat2 r2 = mat2(cos(spin), sin(spin), -sin(spin), cos(spin)); slope = r2 * slope; n = normalize(right * slope.x + up * slope.y + facing * 0.75);
    float grain = texture(uDetail, vQuad * vSize * 1.4 + vLook.y * 5.1).b; albedo = mix(vec3(0.27, 0.235, 0.18), vec3(0.44, 0.40, 0.32), grain) * (0.75 + 0.5 * fract(vLook.y * 91.7)); }
  else { vec2 q = vQuad; if (kind == 3) { q.x *= 4.5; } float k = max(abs(q.x), abs(q.y)) + 0.25 * sin(vLook.y * 40.0 + atan(q.y, q.x) * 3.0); alpha = step(k, 0.8) * vLook.w * smoothstep(1.0, 0.85, vLook.x); albedo = vec3(0.33, 0.29, 0.12); n = normalize(vec3(0.2, 0.8, 0.3)); }
  // Saturated ground throws a low veil of grey spray instead of dry ochre dust.
  if (kind == 0) {
    float soaked = uWeather.z * smoothstep(0.02, 0.55, uWeather.y);
    alpha *= 1.0 - 0.76 * soaked;
    albedo = mix(albedo, vec3(0.51, 0.54, 0.56), soaked);
  }
  // A cloud between the lens and the Ringer thins out around them: a figure in the dust, not a wall of it.
  if (kind != 2 && kind != 3) {
    vec3 sight = uPlayerPosition + vec3(0.0, 0.95, 0.0) - uCameraPosition, from = vWorld - uCameraPosition; float reach = max(length(sight), 0.01); sight /= reach;
    float along = dot(from, sight), beside = length(from - sight * along) * reach / max(along, 0.3);
    alpha *= 1.0 - 0.84 * (1.0 - smoothstep(0.5, 2.6, beside)) * (1.0 - smoothstep(reach - 1.6, reach - 0.3, along)) * smoothstep(0.0, 0.5, along);
  }
  alpha *= soft * close; if (alpha < 0.004) discard;
  float shadow = sunShadowHard(vWorld) * cloudShadow(vWorld); vec3 d = normalize(vWorld - uCameraPosition); float mu = dot(d, uSunDirection); float phase = 0.55 + 1.5 * pow(saturate(mu * 0.5 + 0.5), 7.0);
  vec3 light = uSunColor * shadow * (0.30 + 0.70 * saturate(dot(n, uSunDirection) * 0.6 + 0.4)) * phase / PI + ambientLight(n); if (kind == 2) light = uSunColor * shadow * saturate(dot(n, uSunDirection)) / PI + ambientLight(n) * 0.7; vec3 c = aerialPerspective(albedo * light, uCameraPosition, vWorld); outColor = vec4(c * alpha, alpha);
}`;

/** Dust, spray, stone chips and torn grass. A small CPU pool: motion follows the shared wind. */
export class Particles {
  readonly mesh: Mesh<InstancedBufferGeometry>;
  private readonly position = new Float32Array(CAPACITY * 3);
  private readonly velocity = new Float32Array(CAPACITY * 3);
  private readonly shape = new Float32Array(CAPACITY * 4); // size, growth, age, lifetime
  private readonly motion = new InstancedBufferAttribute(new Float32Array(CAPACITY * 3), 3);
  private readonly look = new Float32Array(CAPACITY * 3); // seed, kind, opacity
  private readonly order: number[] = [];
  private readonly depths = new Float32Array(CAPACITY);
  private count = 0;
  private seed = 1;
  constructor(frameUniforms: Record<string, IUniform>, private readonly ground: (x: number, z: number) => number) {
    const geometry = quad();
    geometry.setAttribute('aCentre', new InstancedBufferAttribute(new Float32Array(CAPACITY * 4), 4).setUsage(DynamicDrawUsage));
    geometry.setAttribute('aLook', new InstancedBufferAttribute(new Float32Array(CAPACITY * 4), 4).setUsage(DynamicDrawUsage));
    geometry.setAttribute('aMotion', this.motion.setUsage(DynamicDrawUsage));
    this.mesh = new Mesh(geometry, new RawShaderMaterial({ glslVersion: GLSL3, name: 'puffs', vertexShader: PUFF_VERTEX, fragmentShader: PUFF_FRAGMENT, uniforms: { ...(globals as unknown as Record<string, IUniform>), ...frameUniforms }, ...blending }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 10;
  }
  private random(): number { this.seed = (this.seed * 1664525 + 1013904223) >>> 0; return this.seed / 4294967296; }

  emit(kind: PuffKind, x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, growth: number, life: number, opacity: number): void {
    if (globals.uRainMotion.value.z === 0) return;
    const i = this.count < CAPACITY ? this.count++ : Math.floor(this.random() * CAPACITY);
    this.position.set([x, y, z], i * 3); this.velocity.set([vx, vy, vz], i * 3); this.shape.set([size, growth, 0, life], i * 4); this.look.set([this.random(), KIND[kind], opacity], i * 3);
  }

  /** The skirt of dust that rolls out from under something enormous. */
  impactRing(centre: Vector3, halfWidth: number, halfLength: number, headingX: number, headingZ: number, power: number, wet: boolean): void {
    const count = Math.round(70 * Math.min(1.6, power));
    for (let i = 0; i < count; i++) {
      const angle = ((i + this.random()) / count) * Math.PI * 2, c = Math.cos(angle), s = Math.sin(angle);
      const localX = c * halfWidth, localZ = s * halfLength, x = centre.x + localX * headingZ + localZ * headingX, z = centre.z - localX * headingX + localZ * headingZ;
      const ox = (x - centre.x), oz = (z - centre.z), length = Math.hypot(ox, oz) + 1e-3, speed = (5 + 9 * this.random()) * power;
      const y = Math.max(this.ground(x, z), wet ? 0 : -99) + 0.3;
      if (wet) {
        // Three waves of water: a wall that is pushed aside, tall jets out of its rim, and drops that outrun both. A thin mist hangs behind them.
        const outX = ox / length, outZ = oz / length, jets = i % 2 === 0 ? 3 : 2;
        for (let jet = 0; jet < jets; jet++) {
          const tall = jet === 0, share = this.random(), rise = (tall ? 8 + 8 * share * share : 3.5 + 5 * share) * power, push = speed * (tall ? 0.38 : 0.75), sideways = (this.random() - 0.5) * 3.2;
          this.emit('jet', x + (this.random() - 0.5) * 0.8, y, z + (this.random() - 0.5) * 0.8, outX * push - outZ * sideways, rise, outZ * push + outX * sideways, 0.42 + 0.5 * this.random(), tall ? 0.75 : 1.1, 0.9 + rise * 0.09 + this.random() * 0.3, 0.8);
        }
        for (let drop = 0; drop < 5; drop++) this.emit('jet', x, y, z, outX * speed * (0.4 + 0.9 * this.random()) + (this.random() - 0.5) * 4, (6 + 12 * this.random()) * power, outZ * speed * (0.4 + 0.9 * this.random()) + (this.random() - 0.5) * 4, 0.04 + 0.06 * this.random(), 0, 1.3 + this.random() * 0.9, 0.95);
        if (i % 3 === 0) this.emit('spray', x, y + 0.6, z, outX * speed * 0.45, (1.5 + 3.5 * this.random()) * power, outZ * speed * 0.45, 1.0 + 0.8 * this.random(), 2.4, 1.8 + 1.2 * this.random(), 0.26);
      } else {
        const large = i % 3 === 0;
        this.emit('dust', x, y, z, (ox / length) * speed, (large ? 1.2 + 2.6 * this.random() : 0.4 + 1.8 * this.random()) * power, (oz / length) * speed, large ? 1.3 + 1.2 * this.random() : 0.5 + 0.7 * this.random(), large ? 2.0 + 1.2 * this.random() : 1.1 + 0.9 * this.random(), large ? 4 + 3 * this.random() : 2.4 + 2.2 * this.random(), large ? 0.62 : 0.85);
        if (i % 2 === 0) this.emit(i % 4 ? 'chip' : 'grass', x, y, z, (ox / length) * speed * 0.6, (3 + 8 * this.random()) * power, (oz / length) * speed * 0.6, 0.05 + 0.13 * this.random(), 0, 1.4 + this.random() * 1.2, 1);
      }
    }
  }
  /** Small kick-up from the player. */
  scuff(position: Vector3, velocity: Vector3, strength: number, kind: 'dust' | 'grass' | 'spray'): void {
    const count = Math.ceil(strength * (kind === 'grass' ? 3 : 4));
    for (let i = 0; i < count; i++) {
      const a = this.random() * 6.283, s = 0.5 + this.random() * 1.2;
      if (kind === 'dust') this.emit('dust', position.x + Math.cos(a) * 0.15, position.y + 0.08, position.z + Math.sin(a) * 0.15, velocity.x * 0.18 + Math.cos(a) * s, 0.4 + this.random() * 0.6, velocity.z * 0.18 + Math.sin(a) * s, 0.12 + 0.12 * this.random(), 0.75, 0.7 + this.random() * 0.6, 0.26 * Math.min(1.4, strength));
      else if (kind === 'spray') this.emit('spray', position.x, Math.max(0.02, position.y), position.z, velocity.x * 0.25 + Math.cos(a) * s * 1.3, 1.6 + this.random() * 2.4 * strength, velocity.z * 0.25 + Math.sin(a) * s * 1.3, 0.05 + 0.09 * this.random(), 0.35, 0.45 + this.random() * 0.35, 0.9);
      else this.emit('grass', position.x, position.y + 0.2, position.z, velocity.x * 0.3 + Math.cos(a) * s, 1.2 + this.random() * 1.8, velocity.z * 0.3 + Math.sin(a) * s, 0.05, 0, 1.1 + this.random(), 1);
    }
  }

  update(dt: number, eye: Vector3): void {
    for (let i = 0; i < this.count; i++) {
      const s = i * 4, p = i * 3; this.shape[s + 2]! += dt;
      if (this.shape[s + 2]! >= this.shape[s + 3]!) {
        const last = --this.count;
        if (i !== last) { this.position.copyWithin(p, last * 3, last * 3 + 3); this.velocity.copyWithin(p, last * 3, last * 3 + 3); this.shape.copyWithin(s, last * 4, last * 4 + 4); this.look.copyWithin(p, last * 3, last * 3 + 3); i--; }
        continue;
      }
      const kind = this.look[p + 1]!, x = this.position[p]!, z = this.position[p + 2]!, wind = windAt(x, z) * (kind === 0 ? 5.5 : kind === 3 ? 7 : 2), drag = Math.exp(-dt * (kind === 0 ? 1.5 : kind === 3 ? 1.9 : kind === 1 ? 0.7 : 0.15));
      this.velocity[p] = (this.velocity[p]! - WIND_DIRECTION.x * wind) * drag + WIND_DIRECTION.x * wind; this.velocity[p + 2] = (this.velocity[p + 2]! - WIND_DIRECTION.z * wind) * drag + WIND_DIRECTION.z * wind;
      this.velocity[p + 1] = this.velocity[p + 1]! * drag - dt * (kind === 0 ? 0.25 : kind === 3 ? 4 : 9.81);
      for (let axis = 0; axis < 3; axis++) this.position[p + axis]! += this.velocity[p + axis]! * dt;
      const floor = this.ground(this.position[p]!, this.position[p + 2]!) + (kind === 0 ? this.shape[s]! * 0.25 : 0.02);
      if (this.position[p + 1]! < floor) { this.position[p + 1] = floor; this.velocity[p + 1] = Math.abs(this.velocity[p + 1]!) * 0.25; if (kind > 0) { this.velocity[p]! *= 0.5; this.velocity[p + 2]! *= 0.5; } }
      this.shape[s]! += this.shape[s + 1]! * dt * Math.exp(-this.shape[s + 2]! * 0.55);
      this.depths[i] = (this.position[p]! - eye.x) ** 2 + (this.position[p + 1]! - eye.y) ** 2 + (this.position[p + 2]! - eye.z) ** 2;
    }
    this.order.length = this.count; for (let i = 0; i < this.count; i++) this.order[i] = i;
    this.order.sort((a, b) => this.depths[b]! - this.depths[a]!);
    const centre = this.mesh.geometry.attributes.aCentre as InstancedBufferAttribute, look = this.mesh.geometry.attributes.aLook as InstancedBufferAttribute, c = centre.array as Float32Array, l = look.array as Float32Array;
    const motion = this.motion.array as Float32Array;
    this.order.forEach((i, k) => {
      motion[k * 3] = this.velocity[i * 3]!; motion[k * 3 + 1] = this.velocity[i * 3 + 1]!; motion[k * 3 + 2] = this.velocity[i * 3 + 2]!;
      c[k * 4] = this.position[i * 3]!; c[k * 4 + 1] = this.position[i * 3 + 1]!; c[k * 4 + 2] = this.position[i * 3 + 2]!; c[k * 4 + 3] = this.shape[i * 4]!;
      l[k * 4] = this.shape[i * 4 + 2]! / this.shape[i * 4 + 3]!; l[k * 4 + 1] = this.look[i * 3]!; l[k * 4 + 2] = this.look[i * 3 + 1]!; l[k * 4 + 3] = this.look[i * 3 + 2]!;
    });
    this.mesh.geometry.instanceCount = this.count; this.mesh.visible = this.count > 0;
    for (const attribute of [centre, look, this.motion]) { attribute.clearUpdateRanges(); attribute.addUpdateRange(0, this.count * attribute.itemSize); attribute.needsUpdate = true; }
  }
}

const MOTE_VERTEX = /* glsl */ `${HEADER}${COMMON}${WIND}
uniform mat4 projectionMatrix; uniform mat4 viewMatrix; uniform float uDrift; in vec3 position; in vec2 aSeed; out vec2 vQuad; out vec3 vWorld; flat out vec2 vKind;
void main() { vec3 r = hash32(aSeed * 91.7), q = hash32(aSeed * 37.3 + 5.0); float span = q.x < 0.75 ? 18.0 : 52.0; vec3 p = r * span; p.xz += WIND_DIR * uDrift * (2.4 + 2.6 * q.y); p.y += sin(uDrift * (0.5 + q.z) + r.x * 20.0) * 0.7 - uDrift * 0.12; p.x += sin(uDrift * 0.7 + r.y * 30.0) * 0.8; p = mod(p - uCameraPosition + span * 0.5, span) - span * 0.5; vKind = vec2(q.x, q.y); float size = q.x < 0.75 ? 0.0052 + 0.006 * q.y : 0.016 + 0.018 * q.y; float eye = length(p); size *= smoothstep(0.3, 1.2, eye) * smoothstep(span * 0.5, span * 0.36, eye); size = max(size, 0.0) ;
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]); float a = uDrift * (1.0 + 3.0 * q.y) + r.z * 6.28; mat2 m = mat2(cos(a), sin(a), -sin(a), cos(a)); vec2 v = m * (position.xy * vec2(1.0, q.x < 0.75 ? 1.0 : 0.32 + 0.6 * abs(sin(a * 1.7)))); vWorld = uCameraPosition + p + (right * v.x + up * v.y) * size; vQuad = position.xy; gl_Position = projectionMatrix * (viewMatrix * vec4(vWorld, 1.0)); }`;
const MOTE_FRAGMENT = /* glsl */ `${FULL_FRAGMENT}
in vec2 vQuad; in vec3 vWorld; flat in vec2 vKind; out vec4 outColor; uniform sampler2D uDepth;
void main() { vec2 screen = gl_FragCoord.xy / uResolution; float depth = textureLod(uDepth, screen, 0.0).r; vec4 p = uInverseViewProjection * vec4(screen * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0); if (distance(p.xyz / p.w, uCameraPosition) < distance(vWorld, uCameraPosition)) discard; float r = length(vQuad); float a = smoothstep(1.0, 0.2, r) * (vKind.x < 0.75 ? 0.75 : 0.9); if (a < 0.01) discard; float mu = saturate(dot(normalize(vWorld - uCameraPosition), uSunDirection)); float shadow = sunShadowHard(vWorld) * cloudShadow(vWorld); a *= 1.0 - 0.85 * uWeather.y; vec3 albedo = vKind.x < 0.75 ? vec3(0.8, 0.74, 0.58) : vec3(0.60, 0.50, 0.28); vec3 c = albedo * (uSunColor * shadow * (0.10 + 1.5 * pow(mu, 5.0)) + ambientLight(vec3(0, 1, 0)) * 0.5); outColor = vec4(c * a, a); }`;

/** Pollen and seeds drifting everywhere on the wind; brightest when backlit. */
export function createMotes(frameUniforms: Record<string, IUniform>): { mesh: Object3D; uDrift: IUniform<number> } {
  const geometry = quad(), count = 1500, seeds = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) { seeds[i * 2] = (i * 0.754877) % 1; seeds[i * 2 + 1] = (i * 0.569841) % 1; }
  geometry.setAttribute('aSeed', new InstancedBufferAttribute(seeds, 2)); geometry.instanceCount = count;
  const uDrift = { value: 0 };
  const mesh = new Mesh(geometry, new RawShaderMaterial({ glslVersion: GLSL3, name: 'motes', vertexShader: MOTE_VERTEX, fragmentShader: MOTE_FRAGMENT, uniforms: { ...(globals as unknown as Record<string, IUniform>), ...frameUniforms, uDrift }, ...blending }));
  mesh.frustumCulled = false; mesh.renderOrder = 11;
  return { mesh, uDrift };
}

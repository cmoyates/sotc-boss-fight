import { HalfFloatType, LinearFilter, RGBAFormat, Vector4, WebGLRenderTarget, type WebGLRenderer } from 'three';
import { COMMON, HEADER } from '../render/glsl';
import { globals } from '../render/globals';
import { Pass } from '../render/fullscreen';
import { TERRAIN_GLSL } from './terrain';

const MAX_STAMPS = 16;

/** rg = push direction, b = flattened amount, a = freshness of the print (bruised, darker). */
const TRAMPLE = /* glsl */ `${HEADER}${COMMON}
in vec2 vUv; out vec4 outColor; uniform sampler2D uPrevious; uniform vec2 uShift; uniform vec3 uArea; uniform float uRecovery; uniform float uDelta; uniform int uCount; uniform vec4 uStampA[${MAX_STAMPS}]; uniform vec4 uStampB[${MAX_STAMPS}]; uniform float uClear;
void main() {
  vec2 uv = vUv + uShift; vec4 v = (uClear > 0.5 || any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) ? vec4(0.0) : textureLod(uPrevious, uv, 0.0);
  v.rg *= exp(-uDelta * uRecovery * 1.6); v.b *= exp(-uDelta * uRecovery); v.a *= exp(-uDelta * uRecovery * 0.4); vec2 world = uArea.xy + (vUv - 0.5) * 2.0 * uArea.z;
  for (int i = 0; i < uCount; i++) { vec4 a = uStampA[i], b = uStampB[i]; // a: xz, half length, half width; b: heading xz, strength, radial push
    vec2 d = world - a.xy; vec2 local = vec2(dot(d, vec2(b.y, -b.x)), dot(d, b.xy)); vec2 q = abs(local) - (a.wz - min(a.w, a.z)); float distance_ = length(max(q, 0.0)) - min(a.w, a.z) + min(max(q.x, q.y), 0.0);
    float inside = smoothstep(0.15 * a.w, -0.15 * a.w, distance_), around = smoothstep(a.w * 1.5, 0.0, max(distance_, 0.0)) * (1.0 - inside); vec2 outward = normalize(d + 1e-4);
    v.b = max(v.b, inside * b.z); v.a = max(v.a, inside * b.z); v.rg = mix(v.rg, mix(b.xy * 0.5, outward, 0.6) , inside * b.z * 0.8); v.rg += outward * around * b.w; }
  v.rg = clamp(v.rg, -1.0, 1.0); outColor = v;
}`;

/** Shallow-water ripples: r = height, g = previous height. */
const RIPPLE = /* glsl */ `${HEADER}${COMMON}${TERRAIN_GLSL}
in vec2 vUv; out vec4 outColor; uniform sampler2D uPrevious; uniform vec3 uArea; uniform int uCount; uniform vec4 uStampA[${MAX_STAMPS}]; uniform float uTexel;
float bed(vec2 uv) { return terrainHeight(uArea.xy + (uv - 0.5) * 2.0 * uArea.z); } bool dry(vec2 uv) { return bed(uv) > -0.02; }
void main() {
  vec4 c = textureLod(uPrevious, vUv, 0.0); float depth = -bed(vUv); if (depth < 0.02) { outColor = vec4(0.0); return; } float sum = 0.0; vec2 offsets[4] = vec2[4](vec2(1, 0), vec2(-1, 0), vec2(0, 1), vec2(0, -1));
  for (int i = 0; i < 4; i++) { vec2 uv = vUv + offsets[i] * uTexel; sum += dry(uv) ? c.r : textureLod(uPrevious, uv, 0.0).r; }
  float next = (2.0 * c.r - c.g) + 0.085 * (sum - 4.0 * c.r); // Waves run out of water at the shore: they lose their energy there instead of piling up.
  float shallow = 1.0 - smoothstep(0.05, 1.1, depth); next = mix(next, c.r, 0.004 + 0.09 * shallow) * mix(0.9955, 0.955, shallow); vec2 world = uArea.xy + (vUv - 0.5) * 2.0 * uArea.z; float foam = c.b * 0.988;
  for (int i = 0; i < uCount; i++) { vec4 s = uStampA[i]; float d = length(world - s.xy) / s.z; float k = exp(-d * d * 2.5); next += s.w * (exp(-pow((d - 0.9) * 3.2, 2.0)) * 0.75 - k * 0.8); foam = max(foam, smoothstep(1.5, 0.7, d) * min(1.0, abs(s.w) * 2.6)); }
  foam = max(foam, smoothstep(0.10, 0.34, abs(next - c.r) * 6.0)); float highest = min(1.3, 0.12 + depth * 0.7); outColor = vec4(clamp(next, -highest, highest), c.r, min(foam, 1.0), 1.0);
}`;

const blank = (): Vector4[] => Array.from({ length: MAX_STAMPS }, () => new Vector4());

class PingPong {
  readonly targets: WebGLRenderTarget[];
  index = 0;
  constructor(size: number) {
    this.targets = [0, 1].map(() => new WebGLRenderTarget(size, size, { type: HalfFloatType, format: RGBAFormat, depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter }));
  }
  get read(): WebGLRenderTarget { return this.targets[this.index]!; }
  get write(): WebGLRenderTarget { return this.targets[1 - this.index]!; }
  swap(): void { this.index = 1 - this.index; }
}

export const LAKE_AREA = { x: -25, z: -15, half: 136 };

/** Everything that leaves a mark: grass pressed flat by feet, and waves on the lake. */
export class Disturbance {
  private readonly near = new PingPong(1024);
  private readonly far = new PingPong(1024);
  private readonly ripple = new PingPong(1024);
  private readonly tramplePass: Pass;
  private readonly ripplePass: Pass;
  private readonly a = blank(); private readonly b = blank(); private count = 0;
  private readonly farA = blank(); private readonly farB = blank(); private farCount = 0;
  private readonly waves = blank(); private waveCount = 0;
  private wakeX = 0; private wakeZ = 0; private wading = false;
  private centreX = 0; private centreZ = 0; private rippleClock = 0; private farClock = 0; private started = false;
  /** The first toll wakes the lake before the falling rain resumes. */
  ringing = false;
  readonly uRipple = { value: null as unknown };

  constructor(private readonly renderer: WebGLRenderer, terrainUniforms: Record<string, { value: unknown }>) {
    const area = globals.uTrampleArea.value;
    this.tramplePass = new Pass(TRAMPLE, { ...globals, uPrevious: { value: null }, uShift: { value: [0, 0] }, uArea: { value: [0, 0, area.z] }, uRecovery: { value: 0.05 }, uDelta: { value: 0 }, uCount: { value: 0 }, uStampA: { value: this.a }, uStampB: { value: this.b }, uClear: { value: 0 } } as never);
    this.ripplePass = new Pass(RIPPLE, { ...globals, ...terrainUniforms, uPrevious: { value: null }, uArea: { value: [LAKE_AREA.x, LAKE_AREA.z, LAKE_AREA.half] }, uCount: { value: 0 }, uStampA: { value: this.waves }, uTexel: { value: 1 / 1024 } } as never);
  }

  /** Oriented print. heading is unit; radialPush bends grass outward around it. */
  press(x: number, z: number, halfLength: number, halfWidth: number, headingX: number, headingZ: number, strength: number, radialPush = 0, large = false): void {
    if (this.count < MAX_STAMPS) { this.a[this.count]!.set(x, z, halfLength, halfWidth); this.b[this.count++]!.set(headingX, headingZ, strength, radialPush); }
    if (large && this.farCount < MAX_STAMPS) { this.farA[this.farCount]!.set(x, z, halfLength, halfWidth); this.farB[this.farCount++]!.set(headingX, headingZ, strength, radialPush); }
  }
  splash(x: number, z: number, radius: number, strength: number): void { if (this.waveCount < MAX_STAMPS) this.waves[this.waveCount++]!.set(x, z, radius, strength); }

  private stamp(buffer: PingPong, a: Vector4[], b: Vector4[], count: number, area: [number, number, number], shift: [number, number], recovery: number, dt: number): void {
    const u = this.tramplePass.uniforms;
    u.uPrevious!.value = buffer.read.texture; u.uStampA!.value = a; u.uStampB!.value = b; u.uCount!.value = count; u.uArea!.value = area; u.uShift!.value = shift; u.uRecovery!.value = recovery; u.uDelta!.value = dt; u.uClear!.value = this.started ? 0 : 1;
    this.tramplePass.render(this.renderer, buffer.write);
    buffer.swap();
  }

  // Distance, not frame count, sets the train of waves between individual footfalls.
  private wake(dt: number): void {
    const { x, y, z } = globals.uPlayerPosition.value;
    if (y > -0.035 || y < -1.7 || Math.abs(x - LAKE_AREA.x) > LAKE_AREA.half || Math.abs(z - LAKE_AREA.z) > LAKE_AREA.half) {
      this.wading = false;
      return;
    }
    const dx = x - this.wakeX, dz = z - this.wakeZ, distance = Math.hypot(dx, dz);
    if (!this.wading || distance > 0.4 + dt * 14) {
      this.wading = true; this.wakeX = x; this.wakeZ = z;
      return;
    }
    const stride = 0.32, strength = 0.028 * Math.min(1, -y * 3);
    for (let along = stride; along <= distance; along += stride) {
      this.wakeX += dx * stride / distance; this.wakeZ += dz * stride / distance;
      this.splash(this.wakeX, this.wakeZ, 0.59, strength);
    }
  }

  update(dt: number, cameraX: number, cameraZ: number): void {
    const half = globals.uTrampleArea.value.z, texel = (2 * half) / 1024;
    const x = Math.round(cameraX / texel) * texel, z = Math.round(cameraZ / texel) * texel;
    // Unbind before writing: these textures are also globals read by grass and terrain.
    this.stamp(this.near, this.a, this.b, this.count, [x, z, half], [(x - this.centreX) / (2 * half), (z - this.centreZ) / (2 * half)], 0.045, dt);
    this.count = 0; this.centreX = x; this.centreZ = z; globals.uTrampleArea.value.x = x; globals.uTrampleArea.value.y = z;
    globals.uTrampleNear.value = this.near.read.texture;
    this.farClock += dt;
    if (this.farCount || this.farClock > 0.5 || !this.started) {
      this.stamp(this.far, this.farA, this.farB, this.farCount, [0, 0, globals.uTrampleArea.value.w], [0, 0], 0.006, this.farClock);
      this.farCount = 0; this.farClock = 0; globals.uTrampleFar.value = this.far.read.texture;
    }
    const flow = this.ringing ? 1 : globals.uRainMotion.value.z;
    if (flow > 0) this.wake(dt);
    else { this.wading = false; this.waveCount = 0; }
    this.rippleClock = Math.min(this.rippleClock + dt * flow, 0.05);
    while (this.rippleClock >= 1 / 60) {
      this.rippleClock -= 1 / 60;
      this.ripplePass.uniforms.uPrevious!.value = this.ripple.read.texture; this.ripplePass.uniforms.uCount!.value = this.waveCount;
      this.ripplePass.render(this.renderer, this.ripple.write); this.ripple.swap(); this.waveCount = 0;
    }
    this.uRipple.value = this.ripple.read.texture;
    this.started = true;
  }
}

export const TRAMPLE_GLSL = /* glsl */ `
uniform sampler2D uTrampleNear; uniform sampler2D uTrampleFar; uniform vec4 uTrampleArea;
vec4 trampleAt(vec2 xz) { vec2 uv = (xz - uTrampleArea.xy) / (2.0 * uTrampleArea.z) + 0.5; vec4 far = textureLod(uTrampleFar, xz / (2.0 * uTrampleArea.w) + 0.5, 0.0); if (any(lessThan(uv, vec2(0.004))) || any(greaterThan(uv, vec2(0.996)))) return far; vec4 near = textureLod(uTrampleNear, uv, 0.0); return vec4(near.rg + far.rg * (1.0 - near.b), max(near.ba, far.ba)); }
`;

import { HalfFloatType, NearestFilter, RGFormat, WebGLRenderTarget, type Texture, type WebGLRenderer } from 'three';
import { Pass } from '../fullscreen';
import { HEADER } from '../glsl';

/** A 180 degree shutter at 24 fps. Wait for two good poses after a cut or a hitch. */
export class Shutter {
  private frames = 0;

  advance(seconds: number, strength: number, reset: boolean): number {
    if (reset || !(seconds >= 1 / 360 && seconds < 0.08)) {
      this.frames = 0;
      return 0;
    }
    if (++this.frames < 2) return 0;
    return strength / (48 * seconds);
  }
}

export const TILE_SIZE = 16;

/** Reduce twice by four, then take the longest vector within one tile in each direction. */
function maximum(first: boolean, neighbour: boolean): string {
  return `${HEADER}
uniform sampler2D uSource;
uniform vec2 uScale;
out vec2 outVelocity;
void main() {
  ivec2 origin = ivec2(gl_FragCoord.xy) * ${neighbour ? 1 : 4};
  ivec2 last = textureSize(uSource, 0) - 1;
  vec2 best = vec2(0.0);
  for (int y = 0; y < ${neighbour ? 3 : 4}; y++) for (int x = 0; x < ${neighbour ? 3 : 4}; x++) {
    ivec2 pixel = clamp(origin + ivec2(x, y) ${neighbour ? '- 1' : ''}, ivec2(0), last);
    vec2 velocity = texelFetch(uSource, pixel, 0).${first ? 'ba * uScale' : 'rg'};
    if (dot(velocity, velocity) > dot(best, best)) best = velocity;
  }
  outVelocity = best;
}`;
}
export const TILE_FIRST = maximum(true, false);
export const TILE_LAST = maximum(false, false);
export const NEIGHBOUR = maximum(false, true);

export class Motion {
  private readonly shutter = new Shutter();
  private readonly scale = { value: [0, 0] };
  private readonly first = new Pass(TILE_FIRST, { uSource: { value: null }, uScale: this.scale });
  private readonly last = new Pass(TILE_LAST, { uSource: { value: null } });
  private readonly neighbour = new Pass(NEIGHBOUR, { uSource: { value: null } });
  private quarter!: WebGLRenderTarget;
  private tiles!: WebGLRenderTarget;
  private neighbours!: WebGLRenderTarget;
  readonly uniforms = { uShutter: { value: 0 }, uNeighbour: { value: null as Texture | null } };

  resize(width: number, height: number): void {
    this.quarter?.dispose(); this.tiles?.dispose(); this.neighbours?.dispose();
    const target = (size: number) => new WebGLRenderTarget(Math.ceil(width / size), Math.ceil(height / size), {
      type: HalfFloatType, format: RGFormat, minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: false,
    });
    this.quarter = target(4); this.tiles = target(TILE_SIZE); this.neighbours = target(TILE_SIZE);
    this.last.uniforms.uSource!.value = this.quarter.texture;
    this.neighbour.uniforms.uSource!.value = this.tiles.texture;
    this.uniforms.uNeighbour.value = this.neighbours.texture;
  }

  render(renderer: WebGLRenderer, scene: WebGLRenderTarget, dt: number, strength: number, reset: boolean): void {
    const shutter = this.shutter.advance(dt, strength, reset);
    this.uniforms.uShutter.value = shutter;
    if (!shutter) return;
    this.scale.value[0] = 0.5 * shutter * scene.width;
    this.scale.value[1] = 0.5 * shutter * scene.height;
    this.first.uniforms.uSource!.value = scene.textures[1];
    this.first.render(renderer, this.quarter);
    this.last.render(renderer, this.tiles);
    this.neighbour.render(renderer, this.neighbours);
  }
}

/** Shutter radii in internal pixels. Only moving tiles pay for reconstruction. */
export const MOTION = /* glsl */ `
uniform sampler2D uNeighbour;
uniform sampler2D uNormalVelocity;
uniform sampler2D uDepth;
uniform vec3 uPlayerPosition;
uniform float uHolding;
uniform float uShutter;

vec3 motion(vec2 uv, vec3 sharp) {
  if (uShutter <= 0.0) return sharp;
  vec2 pixel = uv * uResolution;
  vec2 neighbour = texelFetch(uNeighbour, ivec2(pixel) / ${TILE_SIZE}, 0).rg;
  float longest = length(neighbour);
  if (longest < 0.9) return sharp;

  float depth = textureLod(uDepth, uv, 0.0).r;
  vec4 world = uInverseViewProjection * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
  vec3 relative = world.xyz / world.w - uPlayerPosition;
  relative.y -= clamp(relative.y, 0.0, 1.8);
  float free = smoothstep(0.8 + 0.55 * uHolding, 1.65 + uHolding, length(relative));
  if (free <= 0.0) return sharp;

  vec2 scale = 0.5 * uShutter * uResolution;
  vec2 own = textureLod(uNormalVelocity, uv, 0.0).ba * scale;
  float speed = length(own);
  // Follow the local surface unless a faster object can cross it.
  vec2 sweep = speed > longest * 0.55 ? own : neighbour;
  float radius = min(length(sweep), min(float(${TILE_SIZE}), uResolution.y * 0.012));
  if (radius < 0.9) return sharp;
  vec2 direction = normalize(sweep);
  float phase = fract(52.982919 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
  float tolerance = max((1.0 - depth) * 0.06, 1e-6);
  vec3 sum = sharp;
  float weight = 1.0;
  for (int i = 0; i < 8; i++) {
    float offset = (float(i) - 3.5 + phase * 0.85) * radius * 0.25;
    vec2 tap = uv + direction * offset / uResolution;
    float delta = (depth - textureLod(uDepth, tap, 0.0).r) / tolerance;
    vec2 velocity = textureLod(uNormalVelocity, tap, 0.0).ba * scale;
    // A nearer surface must travel far enough to cover us. Never gather from behind an edge.
    float reach = abs(dot(direction, velocity));
    float coverage = saturate(reach + 0.5 - abs(offset));
    float w = coverage * smoothstep(-1.0, 0.0, delta);
    float stationary = (1.0 - w) * saturate(abs(offset) + 0.5 - speed);
    sum += textureLod(uColor, tap, 0.0).rgb * w + sharp * stationary;
    weight += w + stationary;
  }
  return mix(sharp, sum / weight, free * smoothstep(0.9, 2.2, radius));
}
`;

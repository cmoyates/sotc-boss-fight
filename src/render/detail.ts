import { LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, UnsignedByteType, WebGLRenderTarget, type WebGLRenderer } from 'three';
import { HEADER } from './glsl';
import { globals } from './globals';
import { Pass } from './fullscreen';

/** Tileable stone/earth detail, synthesised once on the GPU: rg = normal, b = height, a = blotches. */
const DETAIL_FRAGMENT = /* glsl */ `${HEADER}
in vec2 vUv; out vec4 outColor;
vec2 hash(vec2 p, float period) { p = mod(p, period); vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
float noise(vec2 uv, float period) { vec2 p = uv * period, i = floor(p), f = fract(p), u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0); float a = hash(i, period).x, b = hash(i + vec2(1, 0), period).x, c = hash(i + vec2(0, 1), period).x, d = hash(i + 1.0, period).x; return mix(mix(a, b, u.x), mix(c, d, u.x), u.y); }
float fbm(vec2 uv, float period, int octaves) { float s = 0.0, a = 0.5, t = 0.0; for (int i = 0; i < octaves; i++) { s += a * noise(uv + float(i) * 0.137, period); t += a; a *= 0.52; period *= 2.0; } return s / t; }
vec3 cells(vec2 uv, float period) { vec2 p = uv * period, i = floor(p), f = fract(p); float f1 = 9.0, f2 = 9.0, id = 0.0; for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) { vec2 o = vec2(x, y); vec2 h = hash(i + o, period); float d = length(o + 0.1 + 0.8 * h - f); if (d < f1) { f2 = f1; f1 = d; id = h.x; } else f2 = min(f2, d); } return vec3(f1, f2 - f1, id); }
float height(vec2 uv) {
  vec2 warp = vec2(fbm(uv + 0.31, 6.0, 4), fbm(uv + 0.73, 6.0, 4)) - 0.5; float broad = fbm(uv + warp * 0.05, 5.0, 7);
  vec3 plates = cells(uv + warp * 0.09, 7.0); float cracks = smoothstep(0.0, 0.055, plates.y); vec3 small = cells(uv + warp * 0.05, 26.0); float hairline = smoothstep(0.0, 0.05, small.y);
  vec3 pits = cells(uv, 58.0); float pitting = smoothstep(0.12, 0.36, pits.x + 0.30 * step(0.42, pits.z)); float grain = fbm(uv, 96.0, 3);
  return broad * 0.60 + plates.z * 0.055 + cracks * 0.085 + hairline * 0.028 * step(0.45, small.z) + pitting * 0.055 + grain * 0.13;
}
void main() {
  float e = 1.0 / 1024.0; float h = height(vUv), hx = height(vUv + vec2(e, 0)) - height(vUv - vec2(e, 0)), hy = height(vUv + vec2(0, e)) - height(vUv - vec2(0, e)); vec3 n = normalize(vec3(-hx * 26.0, -hy * 26.0, 1.0));
  float blotch = fbm(vUv + 0.5, 4.0, 6) * 0.75 + fbm(vUv + 0.21, 17.0, 4) * 0.25; outColor = vec4(n.xy * 0.5 + 0.5, clamp((h - 0.30) * 1.9, 0.0, 1.0), clamp((blotch - 0.5) * 1.7 + 0.5, 0.0, 1.0));
}`;

export function createDetailTexture(renderer: WebGLRenderer): void {
  const target = new WebGLRenderTarget(1024, 1024, { type: UnsignedByteType, depthBuffer: false, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, anisotropy: 8 });
  target.texture.wrapS = target.texture.wrapT = RepeatWrapping;
  new Pass(DETAIL_FRAGMENT, {}).render(renderer, target);
  globals.uDetail.value = target.texture;
}

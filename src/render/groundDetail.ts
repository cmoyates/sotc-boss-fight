import { LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, UnsignedByteType, WebGLRenderTarget, type Texture, type WebGLRenderer } from 'three';
import { Pass } from './fullscreen';
import { HEADER } from './glsl';

const TILE_NOISE = /* glsl */ `
vec2 hash(vec2 p, vec2 period) { p = mod(p, period); vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
float noise(vec2 uv, vec2 period) { vec2 p = uv * period, i = floor(p), f = fract(p), u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0); float a = hash(i, period).x, b = hash(i + vec2(1, 0), period).x, c = hash(i + vec2(0, 1), period).x, d = hash(i + 1.0, period).x; return mix(mix(a, b, u.x), mix(c, d, u.x), u.y); }
float fbm(vec2 uv, vec2 period, int octaves) { float s = 0.0, a = 0.5, t = 0.0; for (int i = 0; i < octaves; i++) { s += a * noise(uv + float(i) * 0.137, period); t += a; a *= 0.52; period *= 2.0; } return s / t; }
/** Nearest site distance, distance to the border, random value of the cell. */
vec3 cells(vec2 uv, vec2 period) { vec2 p = uv * period, i = floor(p), f = fract(p); float f1 = 9.0, f2 = 9.0, id = 0.0; for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) { vec2 o = vec2(x, y); vec2 h = hash(i + o, period); float d = length(o + 0.1 + 0.8 * h - f); if (d < f1) { f2 = f1; f1 = d; id = h.x; } else f2 = min(f2, d); } return vec3(f1, f2 - f1, id); }
`;

/**
 * One tile of bedded, jointed limestone seen face on: u runs along the bed, v up through the beds, and v = 0 is a parting,
 * so a repeat can slide sideways there without a seam. rg = normal, b = height, a = how open the spot is (0 in a cavity).
 */
const CLIFF = /* glsl */ `${HEADER}${TILE_NOISE}
in vec2 vUv; out vec4 outColor; const float BEDS = 10.0;
float boundary(float k) { return (k + (mod(k, BEDS) == 0.0 ? 0.0 : 0.86 * (hash(vec2(k, 5.0), vec2(BEDS, 64.0)).x - 0.5))) / BEDS; }
float height(vec2 uv) {
  vec2 bend = vec2(fbm(uv + 0.2, vec2(5.0), 4), fbm(uv + 0.6, vec2(5.0), 4)) - 0.5; float edgeFade = smoothstep(0.0, 0.05, uv.y) * smoothstep(1.0, 0.95, uv.y); vec2 q = uv + vec2(0.030, 0.050 * edgeFade) * bend + vec2(0.006, 0.004 * edgeFade) * (vec2(noise(uv, vec2(64.0)), noise(uv + 0.5, vec2(64.0))) - 0.5);
  float k = floor(q.y * BEDS); if (q.y < boundary(k)) k -= 1.0; else if (q.y >= boundary(k + 1.0)) k += 1.0; float low = boundary(k), high = boundary(k + 1.0), thick = high - low, t = (q.y - low) / thick; float bed = mod(k, BEDS);
  vec2 r = hash(vec2(bed, 17.0), vec2(BEDS, 64.0)), r2 = hash(vec2(bed, 29.0), vec2(BEDS, 64.0));
  // Vertical joints cut each bed into blocks. Some blocks have fallen out.
  float count = 2.0 + floor(r.y * r.y * 7.5); float s = q.x * count + r2.x, j = floor(s); float a = j + 0.6 * (hash(vec2(mod(j, count), bed), vec2(count, 64.0)).x - 0.5), b = j + 1.0 + 0.6 * (hash(vec2(mod(j + 1.0, count), bed), vec2(count, 64.0)).x - 0.5); if (s < a) { j -= 1.0; b = a; a = j + 0.6 * (hash(vec2(mod(j, count), bed), vec2(count, 64.0)).x - 0.5); } else if (s >= b) { j += 1.0; a = b; b = j + 1.0 + 0.6 * (hash(vec2(mod(j + 1.0, count), bed), vec2(count, 64.0)).x - 0.5); }
  vec2 block = hash(vec2(mod(j, count), bed + 11.0), vec2(count, 64.0)); float side = min(s - a, b - s) / count, end = min(t, 1.0 - t) * thick;
  float grooves = smoothstep(0.0, 0.006 + 0.008 * block.y, side), parting = smoothstep(0.0, 0.010, end), rounded = smoothstep(0.0, 0.035, min(side, end));
  float gone = step(0.86, block.x), resist = r.x; float h = 0.42 * resist + 0.24 * block.y - 0.42 * gone + 0.10 * rounded + 0.05 * t * (1.0 - 2.0 * gone); h *= mix(0.55, 1.0, grooves) * mix(0.45, 1.0, parting);
  h = mix(h, 0.42 * resist + 0.22 + 0.10 * rounded * parting, 0.75 * smoothstep(0.50, 0.68, fbm(uv + 0.45, vec2(3.0), 3)));
  // Thin laminae, spalled flakes and a pitted skin.
  float lamina = noise(vec2(q.x * 0.5, q.y), vec2(4.0, 90.0)); h += 0.075 * (lamina - 0.5) * (0.4 + r2.y); vec3 flake = cells(q + bend * 0.02, vec2(13.0, 21.0)); h += 0.10 * (flake.z - 0.5) * (0.35 + 0.65 * r2.x) - 0.05 * smoothstep(0.06, 0.0, flake.y);
  vec3 pits = cells(uv, vec2(46.0)); h -= 0.05 * smoothstep(0.34, 0.10, pits.x) * step(0.5, pits.z); return h + 0.15 * (fbm(uv, vec2(9.0), 6) - 0.5) + 0.07 * (fbm(uv, vec2(120.0), 3) - 0.5);
}
void main() {
  float e = 1.0 / 1024.0, h = height(vUv); vec2 gradient = vec2(height(vUv + vec2(e, 0)) - height(vUv - vec2(e, 0)), height(vUv + vec2(0, e)) - height(vUv - vec2(0, e))) / (2.0 * e) * 0.055; gradient = gradient / (1.0 + 0.32 * length(gradient)); vec3 n = normalize(vec3(-gradient, 1.0));
  float around = 0.0, wide = 0.0; for (int i = 0; i < 8; i++) { float a = float(i) * 0.7854 + 0.3; vec2 d = vec2(cos(a), sin(a)); around += height(vUv + d * 0.010); wide += height(vUv + d * 0.032); }
  outColor = vec4(n.xy * 0.5 + 0.5, clamp(h * 1.15 + 0.12, 0.0, 1.0), clamp(0.62 + (h - around / 8.0) * 1.6 + (h - wide / 8.0) * 1.3, 0.0, 1.0));
}`;

/**
 * Dry trodden earth. Soil: rg = normal, b = height, a = openness. Parts: r = pebble, g = straw, b = crack, a = a tone per pebble or straw.
 */
const SOIL = /* glsl */ `${HEADER}${TILE_NOISE}
in vec2 vUv; layout(location = 0) out vec4 outColor; layout(location = 1) out vec4 outParts;
/** Stones of one size: x = dome height, y = tone. */
vec2 stones(vec2 uv, float period, float share, float size) { vec2 p = uv * period, i = floor(p), f = fract(p), best = vec2(0.0);
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) { vec2 o = vec2(x, y), h = hash(i + o + 3.0, vec2(period)), g = hash(i + o + 41.0, vec2(period)); if (g.x > share) continue; vec2 d = f - o - 0.2 - 0.6 * h; float a = h.x * 19.0; d = mat2(cos(a), sin(a), -sin(a), cos(a)) * d; d.x *= 1.0 + 0.7 * g.y; float radius = size * (0.45 + 0.75 * h.y); vec2 e = d / radius; float r = 0.0; for (int k = 0; k < 6; k++) { float turn = (float(k) + 0.8 * hash(i + o + float(k) * 9.0, vec2(period)).x) * 1.0472; r = max(r, dot(e, vec2(cos(turn), sin(turn))) * (1.0 + 0.45 * hash(i + o + float(k) * 5.0, vec2(period)).y)); } r += 0.10 * (noise(uv + h.x, vec2(period * 6.0)) - 0.5); if (r < 1.0) { float dome = min((1.0 - r) * 1.9, 0.62 + dot(e, h - 0.5) * 0.7) * radius; if (dome > best.x) best = vec2(dome, 0.15 + 0.85 * fract(g.x * 91.7)); } }
  return best / vec2(period, 1.0); }
vec2 straw(vec2 uv, float period, float share) { vec2 p = uv * period, i = floor(p), f = fract(p), best = vec2(0.0);
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) { vec2 o = vec2(x, y), h = hash(i + o + 7.0, vec2(period)), g = hash(i + o + 77.0, vec2(period)); if (g.x > share) continue; vec2 d = f - o - h; float a = g.y * 6.28 + 0.5 * d.x; vec2 l = vec2(dot(d, vec2(cos(a), sin(a))), dot(d, vec2(-sin(a), cos(a)))); l.y += l.x * l.x * (h.x - 0.5) * 0.45; float m = smoothstep(0.032, 0.012, abs(l.y)) * smoothstep(0.62, 0.5, abs(l.x)); if (m > best.x) best = vec2(m, h.y); }
  return best; }
vec4 parts; 
float height(vec2 uv) {
  vec2 bend = vec2(fbm(uv + 0.2, vec2(6.0), 4), fbm(uv + 0.6, vec2(6.0), 4)) - 0.5; vec3 plate = cells(uv + bend * 0.045, vec2(9.0)), small = cells(uv + bend * 0.03, vec2(21.0)); float dry = smoothstep(0.46, 0.66, fbm(uv + 0.77, vec2(3.0), 3));
  float crack = smoothstep(0.075, 0.012, plate.y) * dry, hairline = smoothstep(0.07, 0.015, small.y) * dry * 0.55 * step(0.35, small.z); float curl = smoothstep(0.35, 0.05, plate.y) * dry * 0.0016;
  float h = 0.020 * fbm(uv, vec2(5.0), 7) + 0.0045 * fbm(uv, vec2(60.0), 4) + curl - 0.0085 * crack - 0.004 * hairline; vec2 gravel = stones(uv, 9.0, 0.30, 0.34), pebble = stones(uv + 0.31, 23.0, 0.40, 0.36), grit = stones(uv + 0.67, 70.0, 0.50, 0.36), best = gravel; if (pebble.x > best.x) best = pebble; if (grit.x > best.x) best = grit;
  float sunk = best.x > 0.0 ? max(best.x - 0.0018, 0.0) : 0.0; vec2 stalk = straw(uv, 11.0, 0.34), stalk2 = straw(uv + 0.43, 19.0, 0.36); if (stalk2.x > stalk.x) stalk = stalk2; float isStone = smoothstep(0.0, 0.0008, sunk); h += sunk * 0.85 + 0.0009 * stalk.x;
  parts = vec4(isStone * (1.0 - stalk.x), stalk.x, max(crack, hairline) * (1.0 - isStone), mix(best.y, stalk.y, stalk.x)); return h; }
void main() {
  float e = 1.0 / 1024.0; float right = height(vUv + vec2(e, 0)), left = height(vUv - vec2(e, 0)), up = height(vUv + vec2(0, e)), down = height(vUv - vec2(0, e)), around = 0.0; for (int i = 0; i < 8; i++) { float a = float(i) * 0.7854 + 0.3; vec2 d = vec2(cos(a), sin(a)); around += height(vUv + d * 0.006) + height(vUv + d * 0.016); }
  float h = height(vUv); vec2 gradient = vec2(right - left, up - down) / (2.0 * e) * 1.15; gradient /= 1.0 + 0.35 * length(gradient); vec3 n = normalize(vec3(-gradient, 1.0)); outColor = vec4(n.xy * 0.5 + 0.5, clamp(h * 22.0, 0.0, 1.0), clamp(0.66 + (h - around / 16.0) * 70.0, 0.0, 1.0)); outParts = parts;
}`;

export interface GroundDetail { cliff: Texture; soil: Texture; soilParts: Texture }

/** Synthesised once at load, like the stone detail. */
export function createGroundDetail(renderer: WebGLRenderer): GroundDetail {
  const tile = (count: number) => {
    const target = new WebGLRenderTarget(1024, 1024, { count, type: UnsignedByteType, depthBuffer: false, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, anisotropy: 4 });
    for (const texture of target.textures) texture.wrapS = texture.wrapT = RepeatWrapping;
    return target;
  };
  const cliff = tile(1), soil = tile(2);
  new Pass(CLIFF, {}).render(renderer, cliff);
  new Pass(SOIL, {}).render(renderer, soil);
  return { cliff: cliff.texture, soil: soil.textures[0]!, soilParts: soil.textures[1]! };
}

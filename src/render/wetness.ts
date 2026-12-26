/** Rings that drops leave on standing water. Shared by puddles and the lake. Needs COMMON. */
export const RAIN_RINGS = /* glsl */ `
/** Slope of the surface. Each cell holds one drop with its own beat; the beat is counted in metres fallen, so it stops when the rain does. */
vec2 rainRings(vec2 xz, float amount) {
  vec2 slope = vec2(0.0); float beat = uRainMotion.x * 0.16;
  for (int layer = 0; layer < 2; layer++) { float size = 0.21 + 0.14 * float(layer); vec2 q = xz / size + float(layer) * 7.3, cell = floor(q); vec3 h = hash32(cell + float(layer) * 31.0); float t = beat * (0.8 + 0.4 * h.z) + h.z * 17.0, age = fract(t); vec2 place = hash22(cell + floor(t) * 3.7);
    if (h.x > amount * 1.15) continue; vec2 d = fract(q) - mix(vec2(0.36), vec2(0.64), place); float r = length(d), front = r - age * 0.36; slope += d / max(r, 0.02) * sin(front * 62.0) * exp(-front * front * 260.0) * (1.0 - age) * (1.0 - age) * smoothstep(0.0, 0.08, age); }
  return slope;
}
`;

const STANDING_AND_RUNNING = /* glsl */ `
  // Level places fill, lowest first. A place that dries goes light at its high spots first.
  float grain = texture(uDetail, p.xz * 0.23).b, broad = texture(uDetail, p.xz * 0.031 + 0.2).a;
  if (eye < 62.0 && geometric.y > 0.86) { float basin = s.hollow + (broad - 0.5) * 1.5 + (grain - 0.5) * 0.35, level = 0.72 - 0.60 * uWeather.w; pool = smoothstep(level, level + 0.09, basin) * smoothstep(0.86, 0.96, geometric.y) * smoothstep(0.0, 0.10, uWeather.w) * (1.0 - smoothstep(16.0, 62.0, eye)) * (1.0 - saturate(s.sheen)); }
  film = saturate(film * 1.5 - (1.0 - film) * grain * 1.2);
  if (geometric.y < 0.80 && geometric.y > -0.3 && eye < 45.0) { // threads of water find their way down
    float across = abs(n.x) > abs(n.z) ? p.z : p.x, metres = uRainMotion.x * 0.055, reach = 1.0 - smoothstep(25.0, 45.0, eye); vec4 a = texture(uDetail, vec2(across * 0.83, p.y * 0.055 + metres * 0.055)), b = texture(uDetail, vec2(across * 1.9 + 0.3, p.y * 0.13 + metres * 0.17));
    run = smoothstep(0.50, 0.74, a.b * 0.62 + b.b * 0.38) * reach * smoothstep(0.80, 0.60, geometric.y) * smoothstep(0.05, 0.4, uWeather.y); bend = (a.rg + b.rg - 1.0) * run; }
`;
const POOL = /* glsl */ `
  if (pool * wet > 0.01) { float w = pool * wet; vec2 rings = eye < 26.0 && uWeather.y > 0.01 ? rainRings(world.xz, uWeather.y) * (1.0 - smoothstep(16.0, 26.0, eye)) : vec2(0.0), breeze = (texture(uDetail, world.xz * 0.41 - vec2(0.64, 0.77) * uRainMotion.y * 0.05).rg - 0.5) * 0.08 * uRainMotion.z;
    s.albedo *= mix(1.0, 0.42, w); s.normal = normalize(mix(s.normal, normalize(vec3(-rings.x * 0.22 - breeze.x, 1.0, -rings.y * 0.22 - breeze.y)), w)); s.roughness = mix(s.roughness, 0.03 + 0.045 * uWeather.y, w); s.ao = mix(s.ao, 1.0, 0.75 * w); s.gloss = max(s.gloss, 0.85 * w); s.matte *= 1.0 - w; s.metallic *= 1.0 - w; s.translucency *= 1.0 - w; s.sheen *= 1.0 - w; }
`;

/**
 * Rain on a finished surface. One function for the whole world, called once after every surface has decided what it is made of:
 * water darkens what is porous, smooths what is rough, stands where it is level and runs where it is steep.
 */
export const wetness = (streams: boolean) => /* glsl */ `${streams ? RAIN_RINGS : ''}
/** p and n: the place on the surface in the space its details live in. geometric: the world normal without detail. */
void soak(inout Surface s, vec3 world, vec3 geometric, vec3 p, vec3 n) {
  float film = uWeather.z; if (film < 0.005) return;
  float eye = distance(world, uCameraPosition), exposed = smoothstep(-0.45, 0.30, geometric.y) * smoothstep(0.05, 0.45, s.ao), pool = 0.0, run = 0.0; vec2 bend = vec2(0.0);
  ${streams ? STANDING_AND_RUNNING : ''}
  float wet = film * exposed, porous = saturate(s.roughness * 1.5 - 0.35) * (1.0 - s.metallic), leaf = step(0.5, s.translucency);
  vec3 soaked = s.albedo * mix(vec3(1.0), vec3(0.47, 0.49, 0.52), porous); soaked = max(mix(vec3(luminance(soaked)), soaked, 1.22), 0.0); s.albedo = mix(s.albedo, mix(soaked, s.albedo * 0.80, leaf), wet);
  s.roughness = mix(s.roughness, max(0.25, s.roughness * mix(0.67, 0.92, saturate(s.sheen + leaf))), wet); s.gloss = max(s.gloss, wet * 0.25 * (1.0 - saturate(leaf + s.sheen))); s.matte = max(s.matte, wet * porous * 0.55); s.sheen *= 1.0 - 0.5 * wet * (1.0 - leaf);
  if (run * wet > 0.01) { float w = run * wet; s.albedo *= 1.0 - 0.30 * w; s.roughness = mix(s.roughness, 0.22, w); s.gloss = max(s.gloss, 0.48 * w); s.normal = normalize(mix(s.normal, geometric, 0.45 * w) + vec3(bend.x, 0.0, bend.y) * 0.5); }
  ${streams ? POOL : ''}
}
`;

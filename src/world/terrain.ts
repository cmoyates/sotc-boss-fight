import {
  BufferAttribute, BufferGeometry, ClampToEdgeWrapping, DataTexture, FloatType, LinearFilter, LinearMipmapLinearFilter,
  Mesh, Object3D, RedFormat, RGBAFormat, Sphere, UnsignedByteType, Vector3, type PerspectiveCamera, type Texture, type WebGLRenderer,
} from 'three';
import { createMaterial, trackMotion, type GameMaterial } from '../render/materials';
import { globals, MOON_DIRECTION, SUN_DIRECTION } from '../render/globals';
import { FAR_LAYER } from '../render/shadows';
import { createGroundDetail } from '../render/groundDetail';
import { carveFarRelief, FAR_RELIEF_SIZE, FAR_SHADE_SIZE, farShade, slopeMap } from './terrainRelief';

export interface TerrainFields {
  /** Square grids, rows north to south. */
  coreHeights: Float32Array; coreSize: number; coreExtent: number;
  farHeights: Float32Array; farSize: number; farExtent: number;
  splat: Uint8Array;
}

/** GLSL shared by terrain, grass and particles. */
export const TERRAIN_GLSL = /* glsl */ `
uniform sampler2D uHeightCore; uniform sampler2D uHeightFar; uniform sampler2D uSplat; uniform sampler2D uNormalCore; uniform sampler2D uNormalFar; uniform vec4 uTerrainSize; // core extent, core texels, far extent, far texels
vec2 terrainUv(vec2 xz, float extent, float texels) { return (xz / (2.0 * extent) + 0.5) * ((texels - 1.0) / texels) + 0.5 / texels; }
bool insideCore(vec2 xz) { return max(abs(xz.x), abs(xz.y)) < uTerrainSize.x - 0.5; }
float terrainHeight(vec2 xz) { return insideCore(xz) ? textureLod(uHeightCore, terrainUv(xz, uTerrainSize.x, uTerrainSize.y), 0.0).r : textureLod(uHeightFar, terrainUv(xz, uTerrainSize.z, uTerrainSize.w), 0.0).r; }
/** Slope in rg, hollowness near and wide in ba. The far map is 12 times coarser than the core. */
vec4 terrainLie(vec2 xz, float lod) { return insideCore(xz) ? textureLod(uNormalCore, terrainUv(xz, uTerrainSize.x, uTerrainSize.y), lod) : textureLod(uNormalFar, terrainUv(xz, uTerrainSize.z, uTerrainSize.w), max(0.0, lod - 3.0)); }
vec4 terrainSplat(vec2 xz) { return insideCore(xz) ? texture(uSplat, terrainUv(xz, uTerrainSize.x, uTerrainSize.y)) : vec4(0.3, 0.0, 0.0, 0.0); }
/** Colour of the meadow as a mass. Blades and distant ground must agree. */
vec3 meadowColor(vec2 xz, float height) {
  float broad = fbm2(xz * 0.011), medium = fbm2(xz * 0.047 + 31.0), fine = valueNoise(xz * 0.32);
  vec3 straw = vec3(0.262, 0.216, 0.132), silver = vec3(0.205, 0.216, 0.158), green = vec3(0.088, 0.122, 0.046), russet = vec3(0.235, 0.135, 0.062);
  vec3 c = mix(silver, straw, smoothstep(0.32, 0.66, broad + 0.22 * (medium - 0.5))); c = mix(c, green, smoothstep(0.54, 0.78, medium + 0.18 * (1.0 - broad)) * 0.72); c = mix(c, russet, smoothstep(0.66, 0.84, fine * 0.45 + broad * 0.62) * 0.38);
  return c * (0.86 + 0.28 * fine);
}
`;

const SURFACE = /* glsl */ `
uniform sampler2D uCliff;
struct Beds { vec3 tilt; float height; float open; float share; };
/** Adds one size of bedded limestone, projected level onto the two upright planes so that beds run on round every corner. */
void addBeds(inout Beds beds, vec3 p, vec3 px, vec3 py, vec2 w, float tile, float strength, float share) {
  if (share < 0.01) return; vec3 q = p / tile; float slide = floor(q.y) * 0.37; vec4 a = vec4(0.5), b = vec4(0.5);
  if (w.x > 0.03) a = textureGrad(uCliff, vec2(q.z + slide, q.y), px.zy / tile, py.zy / tile); if (w.y > 0.03) b = textureGrad(uCliff, vec2(q.x - slide + 0.5, q.y), px.xy / tile, py.xy / tile);
  vec2 ga = a.rg * 2.0 - 1.0, gb = b.rg * 2.0 - 1.0; ga /= sqrt(max(1.0 - dot(ga, ga), 0.12)); gb /= sqrt(max(1.0 - dot(gb, gb), 0.12));
  beds.tilt += (vec3(0.0, ga.y, ga.x) * w.x + vec3(gb.x, gb.y, 0.0) * w.y) * strength * share; beds.height += dot(vec2(a.b, b.b), w) * share; beds.open += dot(vec2(a.a, b.a), w) * share; beds.share += share;
}
/** Upright joints part a face into towers. xy = the way this one is turned, z = nearness to the joint. */
vec3 towers(vec2 p) {
  vec2 i = floor(p), f = fract(p), turned = vec2(0.0); float first = 9.0, second = 9.0;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) { vec2 o = vec2(x, y), d = o + 0.15 + 0.7 * hash22(i + o) - f; float away = dot(d, d); if (away < first) { second = first; first = away; turned = hash22(i + o + 7.7) - 0.5; } else second = min(second, away); }
  return vec3(turned, 1.0 - smoothstep(0.0, 0.10, sqrt(second) - sqrt(first)));
}
void surface(inout Surface s, vec3 world, vec3 view) {
  vec2 xz = world.xz; float distanceToEye = distance(uCameraPosition, world); bool core = insideCore(xz); vec3 px = dFdx(world), py = dFdy(world);
  vec4 lie = terrainLie(xz, clamp(log2(distanceToEye / 140.0), 0.0, 5.0)); vec3 n = normalize(vec3(-lie.x, 1.0, -lie.y)); s.geometric = n; vec4 splat = terrainSplat(xz); float grade = length(lie.xy), hollow = lie.b + 1.3 * lie.a;
  float near = saturate(1.0 - distanceToEye / 45.0); vec4 broad = texture(uDetail, xz * 0.0061), medium = texture(uDetail, xz * 0.043), fine = texture(uDetail, xz * 0.37), folded = texture(uDetail, xz * 0.00071 + 0.37);
  float remote = smoothstep(260.0, 1500.0, distanceToEye);

  // Where the soil has gone: steep ground, ribs and spurs lose it, hollows and gullies keep it.
  float bare = core ? splat.g * 0.9 + 0.35 * smoothstep(0.5, 1.0, grade) * splat.g : smoothstep(0.30, 1.05, grade - hollow * 1.9 + (medium.a - 0.5) * 0.35); bool rocky = bare > 0.02;

  // Limestone. Beds of five sizes, each shown at the distances where its blocks can be made out.
  vec3 rp = world; rp.y += dot(xz, vec2(0.10, -0.06)) + (broad.a - 0.5) * 9.0 + remote * (folded.a - 0.5) * 150.0; vec2 upright = pow(abs(n.xz) + 1e-3, vec2(6.0)); upright /= upright.x + upright.y;
  Beds beds = Beds(vec3(0.0), 0.0, 0.0, 0.0); float scanned = uScanAmount[SCAN_MARBLE_CLIFF_04], bedHeight = 0.5, open = 0.6, steep = smoothstep(0.35, 0.95, grade); float rockRough = 0.88; vec3 rn = n, rock = vec3(0.3); vec4 grain = vec4(0.5);
  if (rocky) {
  addBeds(beds, rp, px, py, upright, 410.0, 0.65, smoothstep(300.0, 900.0, distanceToEye) * mix(1.2, 0.45, scanned)); addBeds(beds, rp, px, py, upright, 103.0, 0.75, (1.0 - 0.45 * smoothstep(1200.0, 3500.0, distanceToEye)) * (0.40 + 0.60 * smoothstep(12.0, 70.0, distanceToEye)) * mix(1.0, 0.4, scanned));
  float broken = 0.45 + 0.75 * smoothstep(0.36, 0.62, broad.b * 0.6 + medium.a * 0.4); // some faces are shattered, others stand massive
  addBeds(beds, rp + 3.1, px, py, upright, 27.0, 0.85 * broken, (1.0 - smoothstep(420.0, 1000.0, distanceToEye)) * (1.0 - 0.65 * scanned)); addBeds(beds, rp + 1.7, px, py, upright, 6.3, 0.80 * broken, (1.0 - smoothstep(50.0, 130.0, distanceToEye)) * (1.0 - scanned)); addBeds(beds, rp + 0.9, px, py, upright, 1.45, 0.45, 0.7 * broken * (1.0 - smoothstep(9.0, 26.0, distanceToEye)) * (1.0 - scanned));
  float standing = smoothstep(0.55, 1.25, grade); // seen from the side, beds and joints would be drawn out long on a gentle slope: there the scans, which are also laid from above, take over
  bedHeight = mix(0.5, beds.height / beds.share, mix(0.3, 1.0, standing)); open = mix(0.62, beds.open / beds.share, mix(0.15, 1.0, standing)); rn = n + beds.tilt * mix(0.1, 1.0, standing);
  vec2 skin = fine.rg * 2.0 - 1.0; if (near > 0.0) grain = textureGrad(uDetail, (upright.x > 0.5 ? rp.zy : rp.xy) * 0.9, (upright.x > 0.5 ? px.zy : px.xy) * 0.9, (upright.x > 0.5 ? py.zy : py.xy) * 0.9); rn += vec3(skin.x, 0.0, skin.y) * (1.0 - steep) * 0.6 + (upright.x > 0.5 ? vec3(0.0, grain.g - 0.5, grain.r - 0.5) : vec3(grain.r - 0.5, grain.g - 0.5, 0.0)) * near * steep * 1.1; rn = normalize(rn);
  // Scanned rock at four sizes: split towers and curtains, blocks and joints, veins, and what a hand would feel.
  vec3 sides = pow(abs(n), vec3(4.0)); sides /= sides.x + sides.y + sides.z; vec3 leaning = world + vec3(0.06 * world.y, dot(xz, vec2(0.10, -0.06)) + (broad.a - 0.5) * 2.0, -0.06 * world.y);
  Scan range = scanAround(SCAN_MARBLE_CLIFF_03, smoothstep(140.0, 420.0, distanceToEye) * mix(0.3, 1.0, standing), leaning + 90.0, px, py, sides, 230.0), tower = scanAround(SCAN_MARBLE_CLIFF_04, (1.0 - smoothstep(900.0, 2400.0, distanceToEye)) * standing, leaning, px, py, sides, 61.0), block = scanAround(SCAN_MARBLE_CLIFF_03, (1.0 - smoothstep(260.0, 520.0, distanceToEye)) * broken * mix(0.5, 1.0, standing), leaning + 5.0, px, py, sides, 17.0);
  // Where it lies flat, limestone weathers to a pavement: worn blocks with deep joints between them.
  Scan pavement = scanFlat(SCAN_MUD_CRACKED_DRY_03, (0.55 + 0.4 * broad.b) * (1.0 - standing) * (1.0 - smoothstep(150.0, 420.0, distanceToEye)), xz + 0.9 * (medium.ab - 0.5), px.xz, py.xz, 8.3), slab = scanFlat(SCAN_WORN_ROCK_NATURAL_01, (1.0 - standing) * (1.0 - smoothstep(200.0, 500.0, distanceToEye)), xz.yx + 3.0, px.zx, py.zx, 13.0);
  Scan vein = scanAround(SCAN_MARBLE_CLIFF_05, 1.0 - smoothstep(70.0, 150.0, distanceToEye), rp, px, py, sides, 5.3), skinned = scanAround(SCAN_WORN_ROCK_NATURAL_01, 1.0 - smoothstep(18.0, 40.0, distanceToEye), rp, px, py, sides, 2.1);
  vec3 rockTint = mix(vec3(1.0), range.tint, 0.6) * tower.tint * mix(vec3(1.0), vec3(luminance(pavement.tint)), 0.8) * slab.tint * mix(vec3(1.0), block.tint, 0.8) * vein.tint * skinned.tint; rockTint = max(mix(vec3(luminance(rockTint)), rockTint, 0.5), 0.22); rn = normalize(rn + range.tilt * 1.0 + tower.tilt * 0.9 + block.tilt * 0.9 + vein.tilt * 0.7 + skinned.tilt * 0.7 + pavement.tilt * 1.5 + slab.tilt * 1.1);
  bedHeight = clamp(bedHeight + (range.height - 0.5) * 0.4 + (tower.height - 0.5) * 0.35 + (block.height - 0.5) * 0.5 + (vein.height - 0.5) * 0.2 + (pavement.height - 0.5) * 0.7 + (slab.height - 0.5) * 0.4, 0.0, 1.0); open *= mix(1.0, pavement.open * pavement.open * slab.open * range.open * tower.open * block.open * vein.open, 0.8);
  rockRough = clamp(tower.roughness + block.roughness + vein.roughness + skinned.roughness + pavement.roughness + slab.roughness - 5.0 * 0.85, 0.66, 0.95);
  float bedTone = textureGrad(uDetail, vec2(rp.y * 0.013, 0.27 + 0.0011 * (rp.x + rp.z)), vec2(px.y * 0.013, 0.0), vec2(py.y * 0.013, 0.0)).a; rock = mix(vec3(0.275, 0.262, 0.240), vec3(0.420, 0.368, 0.290), smoothstep(0.25, 0.72, bedTone * 0.55 + broad.a * 0.45)); rock *= 0.62 + 0.72 * bedHeight;
  if (steep > 0.0) {
    vec2 bent = xz + world.y * vec2(0.11, -0.08) + 7.0 * (broad.ab - 0.5) + 2.0 * (medium.ab - 0.5); vec3 large = towers(bent / 38.0), small = towers(bent / 11.0 + 4.7); float fewer = 1.0 - smoothstep(300.0, 700.0, distanceToEye), upClose = smoothstep(8.0, 40.0, distanceToEye);
    float whole = 1.0 - smoothstep(700.0, 1900.0, distanceToEye); // from further off a joint is thinner than a line can be drawn, and a net of them looks like crumpled paper
    rn = normalize(rn + steep * upClose * (vec3(large.x, 0.0, large.y) * mix(0.35, 0.95, whole) + vec3(small.x, 0.0, small.y) * 0.6 * fewer)); open *= 1.0 - steep * upClose * max(0.6 * large.z * whole, 0.45 * small.z * fewer); rock *= 1.0 + 0.16 * steep * upClose;
  }
  // Rain draws dark curtains down the faces; what it cannot reach stays pale and warm. On a slope that one could walk they would only be smears.
  float hung = steep * standing, strike = upright.x > 0.5 ? xz.y : xz.x; vec2 across = upright.x > 0.5 ? vec2(px.z, py.z) : vec2(px.x, py.x); float curtain = textureGrad(uDetail, vec2(strike * 0.034 + 0.2 * bedTone, rp.y * 0.0042), vec2(across.x * 0.034, px.y * 0.0042), vec2(across.y * 0.034, py.y * 0.0042)).a * 0.6 + textureGrad(uDetail, vec2(strike * 0.17, rp.y * 0.011 + 0.4), vec2(across.x * 0.17, px.y * 0.011), vec2(across.y * 0.17, py.y * 0.011)).a * 0.4; rock = mix(rock, rock * vec3(0.50, 0.49, 0.48), smoothstep(0.46, 0.66, curtain) * hung * 0.75);
  rock = mix(rock, vec3(0.36, 0.265, 0.155), smoothstep(0.58, 0.74, 1.0 - curtain) * hung * 0.30); rock *= mix(mix(0.46, 0.62, remote), 1.0, smoothstep(0.16, 0.55, open)); rock = mix(rock, vec3(0.52, 0.475, 0.39), smoothstep(0.66, 0.88, open) * 0.45); rock *= mix(0.72 + 0.56 * mix(fine.b, grain.b, steep), 1.0, scanned) * rockTint;
  }

  // The stone breaks through at its high spots first.
  float ragged = bare + (bedHeight - 0.5) * 0.42 + (medium.b - 0.5) * 0.38 + (fine.b - 0.5) * 0.18 * near; float presence = smoothstep(0.02, 0.10, bare), rockAmount = smoothstep(0.42, 0.60, ragged) * presence, screeAmount = smoothstep(0.10, 0.42, ragged) * (1.0 - rockAmount) * presence;
  // Ledges catch dust, and grass takes hold in it.
  float high = smoothstep(430.0, 820.0, world.y + 260.0 * (broad.b - 0.5)); float ledge = smoothstep(0.66, 0.86, rn.y) * smoothstep(0.38, 0.62, medium.a + 0.6 * hollow) * steep * (1.0 - high);

  // Ground under grass: what the meadow looks like when single blades are too small to see.
  float moisture = saturate(0.5 + 2.2 * hollow); float cover = core ? splat.r : saturate(0.62 + 1.1 * hollow - 0.30 * grade) * (1.0 - high); vec3 meadow = vec3(0.0); if (rockAmount < 1.0 || ledge > 0.0) meadow = meadowColor(xz, cover); if (!core || remote > 0.0) meadow = mix(meadow, meadow * mix(vec3(1.12, 1.03, 0.92), vec3(0.62, 0.78, 0.60), moisture), core ? remote : 0.85);
  float grassFar = smoothstep(18.0, 95.0, distanceToEye), coverMask = smoothstep(0.03, 0.22, cover + (medium.b - 0.5) * 0.10 + (fine.b - 0.5) * 0.10 * near); float gust = windAt(xz), sheen = (gust - 0.45) * cover; // travels across distant grass exactly as it bends the near blades
  vec3 grassMass = meadow * (0.72 + 0.32 * sheen + 0.12 * (fine.b - 0.5)) * mix(0.50, 0.94, grassFar);

  // Bare earth: dust over darker soil, cracked where water stood, trodden smooth along the ways people took.
  float trodden = smoothstep(0.46, 0.66, folded.b * 0.2 + broad.b * 0.4 + medium.a * 0.4 + 0.25 * smoothstep(0.02, 0.3, splat.b)); vec3 soil = mix(vec3(0.215, 0.176, 0.128), vec3(0.335, 0.286, 0.212), smoothstep(0.25, 0.75, medium.a * 0.6 + broad.a * 0.4 + 0.25 * trodden - 0.1)); vec3 soilTilt = vec3(0.0); float soilOpen = 1.0, soilRough = 0.88;
  float soilShare = (1.0 - rockAmount) * (1.0 - smoothstep(60.0, 110.0, distanceToEye)), earthScanned = uScanAmount[SCAN_DRY_GROUND_ROCKS]; vec3 stones = vec3(1.0);
  // Every stone has a shadow of its own, as far as one can be made out.
  float litNear = 1.0 - smoothstep(9.0, 20.0, distanceToEye), rise = uSunDirection.y / max(length(uSunDirection.xz), 0.05), pixel = max(length(px), length(py)); vec2 towards = normalize(uSunDirection.xz + 1e-5); float sunlit = 1.0;
  if (soilShare > 0.01 && earthScanned > 0.0) { // stony earth, cracked where water stood and only on the level, gravel where it slides or is trodden
    float parched = smoothstep(0.50, 0.66, broad.a * 0.35 + medium.b * 0.65) * smoothstep(0.45, 0.15, grade) * (1.0 - trodden), gravel = saturate(smoothstep(0.45, 0.62, medium.a * 0.6 + medium.b * 0.4) * 0.6 + screeAmount * 1.4 + trodden * 0.4);
    vec2 turned = mat2(0.80, 0.60, -0.60, 0.80) * xz, tx = mat2(0.80, 0.60, -0.60, 0.80) * px.xz, ty = mat2(0.80, 0.60, -0.60, 0.80) * py.xz;
    Scan earth = scanFlat(SCAN_DRY_GROUND_ROCKS, 1.0, xz, px.xz, py.xz, 3.7), chips = scanFlat(SCAN_ROCKY_TRAIL, 1.0, turned, tx, ty, 2.9), mud = blankScan(); if (parched > 0.01) mud = scanFlat(SCAN_MUD_CRACKED_DRY_03, 1.0, turned, tx, ty, 3.1);
    float chipShare = smoothstep(0.35, 0.65, gravel + (chips.height - earth.height) * 0.6), mudShare = smoothstep(0.3, 0.7, parched + (0.5 - earth.height) * 0.5) * step(0.01, parched);
    vec3 t = mix(mix(earth.tint, mud.tint, mudShare), chips.tint, chipShare), tilt = mix(mix(earth.tilt, mud.tilt, mudShare), chips.tilt, chipShare); float gap = mix(mix(earth.open, mud.open, mudShare), chips.open, chipShare); soilRough = mix(0.88, mix(mix(earth.roughness, mud.roughness, mudShare), chips.roughness, chipShare) + 0.05, soilShare * earthScanned);
    soil = mix(soil, vec3(0.205, 0.188, 0.160), chipShare * 0.6); soil *= mix(vec3(1.0), mix(vec3(luminance(t)), t, 0.6), soilShare * earthScanned); stones = mix(vec3(1.0), chips.tint, soilShare * earthScanned);
    if (litNear > 0.0) sunlit = chipShare > 0.5 ? scanShadow(SCAN_ROCKY_TRAIL, turned, 2.9, 0.07, mat2(0.80, 0.60, -0.60, 0.80) * towards, rise, pixel) : mudShare > 0.5 ? scanShadow(SCAN_MUD_CRACKED_DRY_03, turned, 3.1, 0.04, mat2(0.80, 0.60, -0.60, 0.80) * towards, rise, pixel) : scanShadow(SCAN_DRY_GROUND_ROCKS, xz, 3.7, 0.07, towards, rise, pixel);
    soilTilt = tilt * soilShare * 1.1; soilOpen = mix(1.0, gap, soilShare); }
  vec3 scree = mix(vec3(0.225, 0.205, 0.175), vec3(0.385, 0.340, 0.268), saturate(medium.b * 0.5 + fine.b * 0.7)) * (0.72 + 0.4 * medium.a) * mix(vec3(luminance(stones)), stones, 0.5);
  vec3 ground = mix(soil, grassMass, coverMask * mix(0.55, 1.0, grassFar)); ground = mix(ground, mix(scree, ground, core ? 0.45 : 0.25), screeAmount * mix(0.6, 1.0, grassFar));
  // Wet sand and paving.
  float beach = smoothstep(1.9, 0.6, world.y + (medium.b - 0.5) * 1.1) * step(-3.0, world.y); // the lake leaves pale silt where it has stood
  float sandAmount = smoothstep(0.30, 0.70, max(splat.a, beach) + (medium.b - 0.5) * 0.35); vec3 sand = mix(mix(vec3(0.395, 0.350, 0.270), vec3(0.300, 0.272, 0.218), medium.a), mix(vec3(0.560, 0.530, 0.475), vec3(0.455, 0.430, 0.390), medium.a), beach) * (0.85 + 0.3 * fine.b); if (sandAmount > 0.01) { Scan grains = scanFlat(SCAN_DAMP_SAND, 1.0 - smoothstep(40.0, 90.0, distanceToEye), xz, px.xz, py.xz, 2.3); sand *= grains.tint; soilTilt = mix(soilTilt, grains.tilt * 2.0, sandAmount); soilRough = mix(soilRough, grains.roughness, sandAmount); if (litNear > 0.0 && sandAmount > 0.5) sunlit = scanShadow(SCAN_DAMP_SAND, xz, 2.3, 0.03, towards, rise, pixel); } float shoreline = world.y + (medium.b - 0.5) * 0.06, wet = smoothstep(0.065, 0.02, shoreline) * step(-3.0, world.y), damp = smoothstep(0.22, 0.05, shoreline) * step(-3.0, world.y);
  ground = mix(ground, sand, sandAmount * 0.85);
  float turf = ledge * rockAmount; ground = mix(ground, mix(rock, meadow * 0.62, ledge * 0.85), rockAmount);
  // Peaks go pale.
  float snow = smoothstep(560.0, 900.0, world.y + 260.0 * (broad.b - 0.5)) * smoothstep(0.55, 0.80, rn.y); ground = mix(ground, vec3(0.62, 0.63, 0.64), snow * 0.85);
  ground *= mix(vec3(1.0), vec3(0.62, 0.63, 0.65), damp * (1.0 - rockAmount * 0.4)) * mix(1.0, 0.72, wet);
  vec3 gn = normalize(n + vec3((medium.r - 0.5) * 0.55 + (fine.r - 0.5) * 0.4 * near, 0.0, (medium.g - 0.5) * 0.55 + (fine.g - 0.5) * 0.4 * near) * (0.35 + 0.4 * sandAmount + 0.9 * screeAmount) + soilTilt * mix(1.0, 0.45, max(sandAmount, coverMask * 0.6)));
  gn = normalize(mix(gn, n, 0.75 * wet)); // a film of water lies flat over the grains
  s.normal = normalize(mix(gn, rn, rockAmount)); s.albedo = ground; float planted = max(coverMask * mix(0.55, 1.0, grassFar) * (1.0 - rockAmount), ledge * rockAmount) * (1.0 - sandAmount);
  s.roughness = mix(mix(mix(soilRough, rockRough, rockAmount), 0.80, planted), 0.72, snow * 0.85); s.matte = 0.70 * planted; // a mass of grass is blades with air between them, not a face
  s.roughness = mix(mix(s.roughness, min(s.roughness, 0.70), damp), 0.16, wet); s.matte *= 1.0 - wet;
  // Pores and cracks hide little of the sky from level ground.
  soilOpen = mix(1.0, soilOpen, 0.55 * (1.0 - 0.8 * sandAmount));
  s.ao = mix(min(soilOpen, 1.0), 0.42 + 0.58 * grassFar, coverMask * smoothstep(0.1, 0.7, cover)); s.ao = mix(s.ao * (0.75 + 0.25 * fine.b), mix(0.25, 1.0, smoothstep(0.15, 0.62, open)), rockAmount);
  s.sunlit = mix(1.0, sunlit, litNear * (1.0 - rockAmount) * (1.0 - wet));
  if (distanceToEye > 480.0) s.sunlit *= mix(1.0, smoothstep(-6.0, 9.0, world.y - vSurface.x), smoothstep(480.0, 680.0, distanceToEye)); // where the shadow maps end
  s.hollow = clamp(hollow * 1.6 + 0.10 - grade * 2.4, -1.0, 1.0) - rockAmount * 0.5; // where rain will stand
  float grassy = coverMask * (1.0 - rockAmount) * (1.0 - sandAmount) * (1.0 - 0.6 * screeAmount) * grassFar; s.translucency = grassy * 0.75; s.transmission = meadow * vec3(1.35, 1.30, 0.75); s.sheen = max(grassy * (0.55 + 0.7 * sheen), turf * 0.4); s.wrap = grassy * 0.4;
}
`;

/** Half width of each ring in cells. Wide enough for ledges at 200 m and gullies at 3 km. */
const RING_HALF = [64, 80, 96, 128, 128, 128, 128, 128];

/** Clipmap: nested square rings around the camera, displaced from the height textures, morphing into the next level. */
const DEFORM = /* glsl */ `
uniform vec2 uClipCentre; uniform sampler2D uFarShade;
void deform(inout vec3 p, inout vec3 n, float windTime) {
  // position.y carries the ring's cell size, normal.x its half width in cells; xz are in cells.
  float cell = p.y; vec2 snapped = floor(uClipCentre / (cell * 2.0)) * cell * 2.0; vec2 xz = snapped + p.xz * cell; vec2 q = abs(xz - uClipCentre) / (cell * n.x);
  float morph = smoothstep(0.72, 0.94, max(q.x, q.y)); vec2 odd = fract(p.xz * 0.5) * 2.0; xz -= odd * cell * morph;
  p = vec3(xz.x, terrainHeight(xz), xz.y); n = vec3(0.0, 1.0, 0.0);
  // Read once per corner and compared per pixel, so the edge of a far shadow is as sharp as the ground is fine.
  vSurface.x = textureLod(uFarShade, terrainUv(xz, uTerrainSize.z, float(${FAR_SHADE_SIZE})), 0.0).r;
}
`;

function heightTexture(heights: Float32Array, size: number): DataTexture {
  const texture = new DataTexture(heights as Float32Array<ArrayBuffer>, size, size, RedFormat, FloatType);
  texture.minFilter = texture.magFilter = LinearFilter; texture.wrapS = texture.wrapT = ClampToEdgeWrapping; texture.needsUpdate = true;
  return texture;
}

function ringGeometry(level: number, cell: number, half: number, inner: number, sideX: number, sideZ: number): BufferGeometry {
  const positions: number[] = [], indices: number[] = [], lookup = new Map<number, number>();
  const vertex = (x: number, z: number) => {
    const key = (x + 512) * 2048 + (z + 512);
    let index = lookup.get(key);
    if (index === undefined) { index = positions.length / 3; positions.push(x, cell, z); lookup.set(key, index); }
    return index;
  };
  for (let z = sideZ < 0 ? -half : 0; z < (sideZ < 0 ? 0 : half); z++) for (let x = sideX < 0 ? -half : 0; x < (sideX < 0 ? 0 : half); x++) {
    // The middle is covered by the finer level; overlap two cells to hide snapping differences.
    if (x >= -inner && x < inner && z >= -inner && z < inner) continue;
    const a = vertex(x, z), b = vertex(x + 1, z), c = vertex(x + 1, z + 1), d = vertex(x, z + 1);
    if ((x + z) & 1) indices.push(a, d, b, b, d, c); else indices.push(a, d, c, a, c, b);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(positions.length).fill(half), 3));
  geometry.setIndex(indices);
  geometry.boundingSphere = new Sphere(new Vector3(), 1e6);
  return geometry;
}

export class TerrainView {
  readonly object = new Object3D();
  readonly shadowObject = new Object3D();
  readonly material: GameMaterial;
  readonly meshes: Mesh[] = [];
  /** Heading of the middle of each quarter ring, and how far past its straight edges it can reach because the rings move in steps of two cells. */
  private readonly quarters: { x: number; z: number; slack: number }[] = [];
  /** Far shadows by the sun and by the eye. */
  private readonly shades: Texture[];
  readonly uniforms;

  constructor(renderer: WebGLRenderer, fields: TerrainFields) {
    const core = heightTexture(fields.coreHeights, fields.coreSize), farSpacing = (2 * fields.farExtent) / (FAR_RELIEF_SIZE - 1);
    globals.uHeightCore.value = core;
    globals.uHeightFar.value = carveFarRelief(renderer, heightTexture(fields.farHeights, fields.farSize), fields.farSize, fields.farExtent);
    const detail = createGroundDetail(renderer);
    const splat = new DataTexture(fields.splat as Uint8Array<ArrayBuffer>, fields.coreSize, fields.coreSize, RGBAFormat, UnsignedByteType);
    splat.minFilter = LinearMipmapLinearFilter; splat.magFilter = LinearFilter; splat.generateMipmaps = true; splat.anisotropy = 8; splat.needsUpdate = true;
    globals.uSplat.value = splat;
    this.uniforms = {
      uNormalCore: { value: slopeMap(renderer, core, fields.coreSize, (2 * fields.coreExtent) / (fields.coreSize - 1), [5, 18]) },
      uNormalFar: { value: slopeMap(renderer, globals.uHeightFar.value, FAR_RELIEF_SIZE, farSpacing, [30, 120]) },
      uTerrainSize: { value: [fields.coreExtent, fields.coreSize, fields.farExtent, FAR_RELIEF_SIZE] },
      uCliff: { value: detail.cliff },
      uFarShade: { value: null as Texture | null },
      uClipCentre: { value: [0, 0] as [number, number] },
    };
    this.shades = [SUN_DIRECTION, MOON_DIRECTION].map((direction) => farShade(renderer, globals.uHeightFar.value!, fields.farExtent, direction)); this.uniforms.uFarShade.value = this.shades[0]!;
    this.material = createMaterial({ name: 'terrain', shared: TERRAIN_GLSL, deform: DEFORM, surface: SURFACE, streams: 'world', uniforms: this.uniforms });
    for (let level = 0; level < RING_HALF.length; level++) for (const sideX of [-1, 1]) for (const sideZ of [-1, 1]) {
      const cell = 0.5 * 2 ** level, half = RING_HALF[level]!, geometry = ringGeometry(level, cell, half, level > 0 ? RING_HALF[level - 1]! / 2 - 2 : 0, sideX, sideZ);
      const mesh = new Mesh(geometry, this.material.color);
      mesh.frustumCulled = false; mesh.renderOrder = 5 + level; trackMotion(mesh);
      this.meshes.push(mesh); this.object.add(mesh); this.quarters.push({ x: sideX * Math.SQRT1_2, z: sideZ * Math.SQRT1_2, slack: level > 0 ? Math.asin(4 / (RING_HALF[level - 1]! / 2 - 2)) : Math.PI });
      // The fifth ring starts beyond the reach of the two near cascades, which are drawn every frame.
      if (level < 5) { const shadow = new Mesh(geometry, this.material.shadow); shadow.frustumCulled = false; if (level === 4) shadow.layers.set(FAR_LAYER); this.shadowObject.add(shadow); }
    }
  }
  /** Recentres the rings and hides the quarters to the side and behind. The mirror image shares the camera's heading, so it needs the same ones. */
  update(camera: PerspectiveCamera): void {
    this.uniforms.uFarShade.value = this.shades[globals.uSunDirection.value.equals(MOON_DIRECTION) ? 1 : 0]!;
    const e = camera.matrixWorld.elements; this.uniforms.uClipCentre.value = [e[12]!, e[14]!];
    const level = Math.hypot(e[8]!, e[10]!), up = Math.tan((camera.fov * Math.PI) / 360), ahead = level - up * Math.abs(e[9]!), everything = ahead < 0.15;
    const forwardX = -e[8]! / Math.max(level, 1e-6), forwardZ = -e[10]! / Math.max(level, 1e-6), spread = Math.atan((up * camera.aspect) / Math.max(ahead, 0.15));
    // Seen from the middle of the rings a quarter is a wedge of ninety degrees.
    this.quarters.forEach(({ x, z, slack }, i) => { this.meshes[i]!.visible = everything || Math.acos(Math.max(-1, Math.min(1, x * forwardX + z * forwardZ))) < spread + Math.PI / 4 + slack; });
  }
}

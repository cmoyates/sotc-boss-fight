import { ExternalTexture, type CompressedTexture, type Texture, type WebGLRenderer } from 'three';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { globals } from './globals';
import { SCAN_LAYERS, SCAN_SIZE, scanLayer, type ScanName } from './scanLayers';

/**
 * Scanned stone, earth, bark and metal in two texture arrays. The scans say how a surface differs from its own mean, so
 * every material keeps the game's colours. They arrive after the game has started and each fades in when it is complete.
 */
export const SCANS = /* glsl */ `
uniform highp sampler2DArray uScanColour; // rgb = sqrt(ratio / 4), a = height
uniform highp sampler2DArray uScanRelief; // rg = normal, b = roughness, a = occlusion
uniform float uScanAmount[${SCAN_LAYERS.length}];
${SCAN_LAYERS.map((layer) => `#define SCAN_${layer.name.toUpperCase()} ${scanLayer(layer.name)}`).join('\n')}
struct Scan { vec3 tint; float height; vec3 tilt; float roughness; float open; }; // roughness is measured, not relative; dry stone (0.85) where there is no scan
Scan blankScan() { return Scan(vec3(1.0), 0.5, vec3(0.0), 0.85, 1.0); }
void addScan(inout Scan s, float layer, vec2 uv, vec2 dx, vec2 dy, float w, vec3 along, vec3 up) {
  vec4 c = textureGrad(uScanColour, vec3(uv, layer), dx, dy), r = textureGrad(uScanRelief, vec3(uv, layer), dx, dy); vec2 g = r.rg * 2.0 - 1.0; g /= sqrt(max(1.0 - dot(g, g), 0.1));
  s.tint += c.rgb * w; s.height += c.a * w; s.tilt += (along * g.x + up * g.y) * w; s.roughness += r.b * w; s.open += r.a * w;
}
/** How much of the light from that side the scan's own stones let through. relief = metres from its lowest to its highest point, texel = metres on a side of a pixel. */
float scanShadow(int layer, vec2 p, float tile, float relief, vec2 towards, float rise, float texel) {
  float lod = max(0.0, log2(texel / tile * ${SCAN_SIZE}.0)), here = textureLod(uScanColour, vec3(p / tile, float(layer)), lod).a, over = 0.0;
  for (int i = 1; i <= 5; i++) { float run = 0.011 * float(i * i); over = max(over, (textureLod(uScanColour, vec3((p + towards * run) / tile, float(layer)), lod).a - here) * relief - run * rise); }
  return 1.0 - 0.85 * smoothstep(0.0, 0.007, over) * uScanAmount[layer];
}
Scan finishScan(Scan s, float amount) { return Scan(mix(vec3(1.0), 4.0 * s.tint * s.tint, amount), mix(0.5, s.height, amount), s.tilt * amount, mix(0.85, s.roughness, amount), mix(1.0, s.open, amount)); }
/** One scan from three sides. w = triplanar weights, px and py = screen derivatives of p; faces that hardly show are not read. */
Scan scanAround(int layer, float amount, vec3 p, vec3 px, vec3 py, vec3 w, float tile) {
  amount *= uScanAmount[layer]; if (amount < 0.004) return blankScan();
  w = max(w - 0.06, 0.0); w /= w.x + w.y + w.z; p /= tile; px /= tile; py /= tile; Scan s = Scan(vec3(0.0), 0.0, vec3(0.0), 0.0, 0.0); float l = float(layer);
  if (w.x > 0.0) addScan(s, l, p.zy, px.zy, py.zy, w.x, vec3(0.0, 0.0, 1.0), vec3(0.0, 1.0, 0.0));
  if (w.y > 0.0) addScan(s, l, p.xz + 0.37, px.xz, py.xz, w.y, vec3(1.0, 0.0, 0.0), vec3(0.0, 0.0, 1.0));
  if (w.z > 0.0) addScan(s, l, p.xy + 0.71, px.xy, py.xy, w.z, vec3(1.0, 0.0, 0.0), vec3(0.0, 1.0, 0.0));
  return finishScan(s, amount);
}
/** One scan from above. */
Scan scanFlat(int layer, float amount, vec2 p, vec2 px, vec2 py, float tile) {
  amount *= uScanAmount[layer]; if (amount < 0.004) return blankScan(); Scan s = Scan(vec3(0.0), 0.0, vec3(0.0), 0.0, 0.0);
  addScan(s, float(layer), p / tile, px / tile, py / tile, 1.0, vec3(1.0, 0.0, 0.0), vec3(0.0, 0.0, 1.0)); return finishScan(s, amount);
}
`;

const MAPS = ['colour', 'relief'] as const, LEVELS = Math.log2(SCAN_SIZE) + 1, FADE_SECONDS = 1.6, AT_ONCE = 2;
interface Upload { layer: number; map: number; texture: CompressedTexture }

export class Scans {
  private readonly loader: KTX2Loader;
  private readonly gl: WebGL2RenderingContext;
  private readonly arrays: (WebGLTexture | null)[] = [null, null];
  private readonly uploads: Upload[] = [];
  private readonly complete = SCAN_LAYERS.map(() => 0);

  constructor(private readonly renderer: WebGLRenderer) { this.gl = renderer.getContext() as WebGL2RenderingContext; this.loader = new KTX2Loader().detectSupport(renderer); }

  // The figure shares the transcoder during startup. Keep it alive through
  // those two requests even on a cache hit for every landscape layer.
  private readonly pending = new Set<Promise<Texture>>();
  async loadTexture(url: string): Promise<Texture> {
    const request = this.loader.loadAsync(url);
    this.pending.add(request);
    try { return await request; } finally { this.pending.delete(request); }
  }

  /** Fetches every layer. With `atOnce` false the pictures reach the GPU one per frame, through `update`. */
  async load(atOnce: boolean): Promise<void> {
    const queue: ScanName[] = SCAN_LAYERS.map((layer) => layer.name);
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let name = queue.shift(); name; name = queue.shift()) {
        const layer = scanLayer(name);
        try {
          const textures = await Promise.all(MAPS.map((map) => this.loader.loadAsync(`/assets/scans/${name}-${map}.ktx2`)));
          textures.forEach((texture, map) => this.uploads.push({ layer, map, texture: texture as CompressedTexture }));
        } catch (error) { console.warn(`the scan ${name} is missing; its surfaces stay plain`, error); }
      }
    }));
    await Promise.allSettled(this.pending);
    this.loader.dispose();
    if (atOnce) { while (this.uploads.length) this.upload(this.uploads.shift()!); this.complete.forEach((maps, layer) => { globals.uScanAmount.value[layer] = maps === MAPS.length ? 1 : 0; }); }
  }

  update(dt: number): void {
    const next = this.uploads.shift(); if (next) this.upload(next);
    this.complete.forEach((maps, layer) => { const amounts = globals.uScanAmount.value; if (maps === MAPS.length && amounts[layer]! < 1) amounts[layer] = Math.min(1, amounts[layer]! + dt / FADE_SECONDS); });
  }

  /** Three would keep the whole array in main memory and send it again for every layer, so this talks to WebGL directly. */
  private upload({ layer, map, texture }: Upload): void {
    const { gl } = this, format = texture.format as number; // for compressed formats three uses WebGL's own numbers
    gl.activeTexture(gl.TEXTURE0);
    if (!this.arrays[map]) {
      this.arrays[map] = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.arrays[map]); gl.texStorage3D(gl.TEXTURE_2D_ARRAY, LEVELS, format, SCAN_SIZE, SCAN_SIZE, SCAN_LAYERS.length);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      const anisotropy = gl.getExtension('EXT_texture_filter_anisotropic'); if (anisotropy) gl.texParameterf(gl.TEXTURE_2D_ARRAY, anisotropy.TEXTURE_MAX_ANISOTROPY_EXT, 8);
      const shown = new ExternalTexture(this.arrays[map]) as Texture; (map === 0 ? globals.uScanColour : globals.uScanRelief).value = shown;
    } else gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.arrays[map]!);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    texture.mipmaps!.forEach((level, index) => gl.compressedTexSubImage3D(gl.TEXTURE_2D_ARRAY, index, 0, 0, layer, level.width, level.height, 1, format, level.data as Uint8Array<ArrayBuffer>));
    this.renderer.resetState(); texture.dispose(); this.complete[layer]!++;
  }
}

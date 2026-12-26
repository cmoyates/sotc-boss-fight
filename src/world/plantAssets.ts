/** What all scanned plants share: the picture their leaves are cut from, and the file format written by tools/plants/scan.py. */
import { LinearFilter, LinearMipmapLinearFilter, type IUniform, type Texture, type WebGLRenderer } from 'three';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { inflate } from '../core/tmsh';

const FOLDER = '/assets/plants/', ATLAS_SIZE = 2048, MAX_SPRITES = 40;
type TypedArray = Uint8Array | Int8Array | Int16Array | Uint16Array | Uint32Array | Float32Array;
const KINDS: Record<string, new (buffer: ArrayBuffer, start: number, count: number) => TypedArray> = { uint8: Uint8Array, int8: Int8Array, int16: Int16Array, uint16: Uint16Array, uint32: Uint32Array, float32: Float32Array };
interface Block { start: number; type: string; count: number }

/** A JSON header followed by named typed arrays. */
export async function loadBlocks<Header>(file: string): Promise<{ header: Header; blocks: Record<string, TypedArray> }> {
  const response = await fetch(FOLDER + file);
  if (!response.ok) throw new Error(`${file}: ${response.status}`);
  const buffer = await inflate(await response.arrayBuffer()), length = new DataView(buffer).getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, length))) as Header & { blocks: Record<string, Block> };
  const blocks: Record<string, TypedArray> = {};
  for (const [name, { start, type, count }] of Object.entries(header.blocks)) blocks[name] = new KINDS[type]!(buffer, 4 + length + start, count);
  return { header, blocks };
}

export const atlasUniforms: Record<string, IUniform> = {
  uAtlas: { value: null }, // rgb = sqrt(ratio to the sprite's mean / 4), a = distance to the outline, 0.5 on it
  uSprites: { value: new Float32Array(MAX_SPRITES * 4) },
  /** 0 until the picture has arrived; leaves are plain ovals until then. */
  uAtlasReady: { value: 0 },
};

export async function loadAtlas(renderer: WebGLRenderer): Promise<void> {
  const loader = new KTX2Loader().detectSupport(renderer);
  try {
    const [texture, sprites] = await Promise.all([loader.loadAsync(`${FOLDER}atlas.ktx2`), fetch(`${FOLDER}atlas.json`).then((response) => response.json() as Promise<number[][]>)]);
    texture.minFilter = LinearMipmapLinearFilter; texture.magFilter = LinearFilter; texture.anisotropy = 4;
    (atlasUniforms.uSprites!.value as Float32Array).set(sprites.flat());
    renderer.initTexture(texture as Texture);
    atlasUniforms.uAtlas!.value = texture; atlasUniforms.uAtlasReady!.value = 1;
  } catch (error) { console.warn('the picture of the leaves is missing; they stay plain', error); }
  loader.dispose();
}

/** Declarations for the vertex stage of anything that reads the atlas. */
export const SPRITES_GLSL = /* glsl */ `uniform vec4 uSprites[${MAX_SPRITES}];`;

/** Reading and cutting out, for fragment stages. vUv = place in the atlas, vCorner = place on the leaf (0..1, 0 = foot). */
export const ATLAS_GLSL = /* glsl */ `
uniform sampler2D uAtlas; uniform float uAtlasReady;
/** Detail as a ratio to the palette colour, and coverage. Small pictures lose their thin parts, so far leaves count as a little wider. */
vec4 readAtlas(vec2 uv) {
  vec2 texels = fwidth(uv) * ${ATLAS_SIZE.toFixed(1)}; float level = max(0.0, log2(max(texels.x, texels.y)));
  vec4 c = texture(uAtlas, uv); return vec4(4.0 * c.rgb * c.rgb, c.a + min(level, 6.0) * 0.045);
}
`;

/** Turns a vector by a unit quaternion. */
export const TURN_GLSL = /* glsl */ `vec3 turned(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }`;

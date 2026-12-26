import { BufferAttribute, BufferGeometry } from 'three';

interface PartHeader {
  name: string; vertices: number; indices: number; min: number[]; max: number[]; origin: number[];
  position: number; normal: number; attributes: number; index: number;
}

/**
 * Loads sculpted parts written by tools/sculpt/kit.py. Geometry gets float positions, normals and a normalised
 * `surface` attribute (AO, cavity, moss, material id / 255).
 */
export async function loadSculpt(url: string): Promise<Map<string, BufferGeometry>> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return parseSculpt(await inflate(await response.arrayBuffer()));
}

/** Some servers decompress .gz transparently, so test for the gzip magic instead of trusting the name. */
export async function inflate(buffer: ArrayBuffer): Promise<ArrayBuffer> {
  const bytes = new Uint8Array(buffer);
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return buffer;
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

export function parseSculpt(buffer: ArrayBuffer): Map<string, BufferGeometry> {
  const view = new DataView(buffer);
  if (new TextDecoder().decode(new Uint8Array(buffer, 0, 4)) !== 'TMSH') throw new Error('not a TMSH file');
  const headerLength = view.getUint32(4, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, headerLength))) as { parts: PartHeader[] };
  const base = 8 + headerLength;
  const parts = new Map<string, BufferGeometry>();
  for (const part of header.parts) {
    const quantised = new Uint16Array(buffer, base + part.position, part.vertices * 4);
    const position = new Float32Array(part.vertices * 3);
    for (let axis = 0; axis < 3; axis++) {
      const low = part.min[axis]!, scale = (part.max[axis]! - low) / 65535;
      for (let i = 0; i < part.vertices; i++) position[i * 3 + axis] = low + quantised[i * 4 + axis]! * scale;
    }
    const geometry = new BufferGeometry();
    geometry.name = part.name;
    geometry.setAttribute('position', new BufferAttribute(position, 3));
    geometry.setAttribute('normal', new BufferAttribute(new Int8Array(buffer, base + part.normal, part.vertices * 4), 4, true));
    geometry.setAttribute('surface', new BufferAttribute(new Uint8Array(buffer, base + part.attributes, part.vertices * 4), 4, true));
    geometry.setIndex(new BufferAttribute(new Uint32Array(buffer, base + part.index, part.indices), 1));
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    parts.set(part.name, geometry);
  }
  return parts;
}

/** Physics material ids and grip from the `surface` attribute. */
export function surfaceArrays(geometry: BufferGeometry): { vertexMaterial: Uint8Array; vertexGrip: Float32Array } {
  const data = geometry.attributes.surface!.array as Uint8Array;
  const count = data.length / 4;
  const vertexMaterial = new Uint8Array(count), vertexGrip = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const moss = data[i * 4 + 2]! / 255, material = data[i * 4 + 3]!;
    vertexMaterial[i] = moss > 0.5 ? 7 : material === 11 ? 6 : material; // 11 in a sculpt is freshly broken stone
    // Bronze (8) is slick; root (9) and wood (10) hold well; stone sits between.
    const bare = material === 8 ? 0.02 : material === 9 ? 1 : material === 10 ? 0.8 : 0.45;
    vertexGrip[i] = Math.min(1, bare + (1 - bare) * moss);
  }
  return { vertexMaterial, vertexGrip };
}

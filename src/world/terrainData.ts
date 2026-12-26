import { inflate } from '../core/tmsh';
import type { TerrainSource } from '../physics/world';

interface Range { min: number; max: number; size: number }
interface TerrainMeta {
  core: Range;
  far: Range;
  flowLines: Record<string, [number, number][]>;
}

function row(data: Float32Array, i: number, t: number): number {
  return cubic(data[i-1], data[i], data[i+1], data[i+2], t);
}

// Catmull-Rom through the samples with shared central differences at each knot.
function cubic(a: number, b: number, c: number, d: number, t: number): number {
  return b + .5*t*(c-a + t*(2*a-5*b+4*c-d + t*(3*(b-c)+d-a)));
}

function sampler(data: Float32Array, n: number, spacing: number) {
  return (x: number, z: number) => {
    const u = Math.max(1, Math.min(n-3, x/spacing + (n-1)/2));
    const v = Math.max(1, Math.min(n-3, z/spacing + (n-1)/2));
    const i = u|0, j = v|0, k = j*n+i, t = u-i;
    return cubic(row(data,k-n,t), row(data,k,t), row(data,k+n,t), row(data,k+2*n,t), v-j);
  };
}

/** baseUrl points to the directory containing meta.json. */
export async function loadTerrain(baseUrl = '/assets/terrain') {
  async function get(file: string) {
    const url = baseUrl.replace(/\/$/, '') + '/' + file;
    const response = await fetch(url);
    if (!response.ok) throw new Error(url + ' HTTP ' + response.status);
    return response;
  }
  async function bytes(file: string, length: number) {
    const buffer = await inflate(await (await get(file)).arrayBuffer());
    if (buffer.byteLength !== length) throw new Error('Bad terrain length for ' + file);
    return buffer;
  }
  const [meta, core, far, splat] = await Promise.all([
    get('meta.json').then(r => r.json() as Promise<TerrainMeta>),
    bytes('core.height.u16.gz', 1537**2*2),
    bytes('far.height.u16.gz', 1025**2*2),
    bytes('core.splat.rgba.gz', 1537**2*4),
  ]);
  function unpack(buffer: ArrayBuffer, { min, max, size }: Range) {
    const raw = new Uint16Array(buffer);
    if (size*size !== raw.length || !(max > min)) throw new Error('Bad terrain metadata');
    const result = new Float32Array(raw.length);
    const scale = (max-min)/65535;
    for (let i=0; i<raw.length; i++) result[i] = min + scale*raw[i];
    return result;
  }
  const coreHeights = unpack(core, meta.core);
  const farHeights = unpack(far, meta.far);
  const coreSplat = new Uint8Array(splat);
  const near = sampler(coreHeights,1537,.5), distant = sampler(farHeights,1025,12);
  function height(x: number, z: number) {
    if (Math.abs(x) >= 380 || Math.abs(z) >= 380) return distant(x,z);
    return near(x,z);
  }
  function water(x: number, z: number) {
    return Math.abs(x+25)<128 && Math.abs(z+15)<92 && height(x,z)<0 ? 0 : -Infinity;
  }
  const source: TerrainSource = {
    height, water,
    material(x,z) {
      if (water(x,z) === 0) return 'water';
      if (Math.abs(x)>384 || Math.abs(z)>384) return 'rock';
      const k = 4*(Math.round(z*2+768)*1537 + Math.round(x*2+768));
      if (coreSplat[k+3]>90) return 'sand';
      if (coreSplat[k+2]>90) return 'paving';
      if (coreSplat[k+1]>90) return 'rock';
      return coreSplat[k]<40 ? 'earth' : 'grass';
    },
  };
  return { source, coreHeights, farHeights, coreSplat, meta };
}

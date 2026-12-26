import { BufferAttribute, BufferGeometry, DataArrayTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, Vector3 } from 'three';
import { KEEP_OUT_OF_LENS } from '../../render/cutaway';
import type { Scans } from '../../render/scans';
import { inflate } from '../../core/tmsh';
import { createMaterial } from '../../render/materials';

interface Part {
  name: string; vertices: number; indices: number; min: number[]; max: number[];
  position: number; normal: number; uv: number; grain: number; surface: number; skinIndex: number; skinWeight: number; index: number;
}

export function parseFigure(buffer: ArrayBuffer): BufferGeometry[] {
  const view = new DataView(buffer), length = view.getUint32(4, true), base = length + 8;
  if (view.getUint32(0) !== 0x524e4752) throw new Error('Expected RNGR mesh');
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, length))) as { version: number; parts: Part[] };
  if (header.version !== 1 || header.parts.length !== 2) throw new Error('Unsupported figure version');
  return header.parts.map(part => {
    const geometry = new BufferGeometry(), count = part.vertices;
    geometry.name = part.name;
    const quantised = new Uint16Array(buffer, base + part.position, count * 4), position = new Float32Array(count * 3);
    for (let axis = 0; axis < 3; axis++) {
      const low = part.min[axis], scale = (part.max[axis] - low) / 65535;
      for (let i = 0; i < count; i++) position[i * 3 + axis] = low + quantised[i * 4 + axis] * scale;
    }
    geometry.setAttribute('position', new BufferAttribute(position, 3));
    geometry.setAttribute('normal', new BufferAttribute(new Int8Array(buffer, base + part.normal, count * 4), 4, true));
    geometry.setAttribute('uv', new BufferAttribute(new Uint16Array(buffer, base + part.uv, count * 2), 2, true));
    geometry.setAttribute('grain', new BufferAttribute(new Float32Array(buffer, base + part.grain, count * 2), 2));
    for (const name of ['surface', 'skinIndex', 'skinWeight'] as const) {
      geometry.setAttribute(name, new BufferAttribute(new Uint8Array(buffer, base + part[name], count * 4), 4, name !== 'skinIndex'));
    }
    geometry.setIndex(new BufferAttribute(new Uint32Array(buffer, base + part.index, part.indices), 1));
    return geometry;
  });
}

async function binary(name: string) {
  const response = await fetch('/assets/player/' + name + '.bin.gz');
  if (!response.ok) throw new Error(name + ' ' + response.status);
  return inflate(await response.arrayBuffer());
}

export const FIBRES = /* glsl */ `
uniform highp sampler2DArray uFibres;
uniform float uFibreAmount;
// Cotangent frame, with the same common normalisation as the offline relief bake.
mat3 threadFrame(vec3 n, vec3 world, vec2 uv) {
  vec3 a = cross(dFdy(world), n), b = cross(n, dFdx(world));
  vec2 dx = dFdx(uv), dy = dFdy(uv);
  vec3 t = a * dx.x + b * dy.x, u = a * dx.y + b * dy.y;
  float scale = inversesqrt(max(1e-24, max(dot(t,t), dot(u,u))));
  return mat3(t * scale, u * scale, n);
}
vec4 fibres(vec2 metres, float layer) {
  vec4 scan = texture(uFibres, vec3(metres, layer));
  return (scan - 0.5) * uFibreAmount;
}
`;

const DRESS = /* glsl */ `${FIBRES}${KEEP_OUT_OF_LENS}
uniform sampler2D uDye, uRelief;
void surface(inout Surface s, vec3 world, vec3 view) {
  keepOutOfLens(world);
  vec4 relief = texture(uRelief, vUv);
  vec3 dye = texture(uDye, vUv).rgb;
  float kind = floor(vSurface.a * 255.0 + 0.5);
  bool wool = kind == 2.0 || kind == 3.0, fabric = kind < 4.5, leather = kind == 5.0 || kind == 6.0;
  vec2 grain = vColor.xy * (wool ? 7.0 : 5.0);
  vec4 fleck = fibres(grain, wool || kind == 4.0 ? 0.0 : leather ? 2.0 : 1.0);
  float strength = fabric ? 0.88 : leather ? 0.65 : 0.0;
  vec2 xy = (relief.rg * 2.0 - 1.0) * vSurface.b;
  mat3 frame = threadFrame(s.normal, world, vUv);
  s.normal = normalize(frame * vec3(xy + strength * fleck.rg, sqrt(max(0.045, 1.0 - dot(xy, xy)))));
  s.albedo = pow((dye + .055) / 1.055, vec3(2.4)) * (1.0 + strength * 1.65 * fleck.b);
  s.albedo *= mix(vec3(1.0), vec3(.42,.38,.62), smoothstep(.12, .34, s.albedo.r - 3.0 * s.albedo.g)); // the hood is of the mantle's wool: in sunlight a brighter red has no folds
  s.roughness = clamp(relief.a + strength * 0.4 * fleck.a, .29, .98);
  s.ao = mix(vSurface.r, relief.b, vSurface.b * .72);
  if (fabric) {
    s.matte = .94; s.sheen = wool ? .86 : .43; s.wrap = .12;
    s.translucency = wool ? .22 : .08; s.transmission = s.albedo * .82;
  } else if (kind == 9.0) { // old brass: bright where hands rub it, brown and dull in the grooves
    float rubbed = smoothstep(.45, .95, relief.b) * smoothstep(.2, .7, texture(uDetail, vColor.xy * 9.0).b);
    s.albedo = luminance(s.albedo) * mix(vec3(1.22, .94, .70), vec3(1.42, .95, .48), rubbed) * mix(.48, 2.0, rubbed); s.roughness = mix(.58, .30, rubbed); s.metallic = .90;
  }
  else if (kind == 7.0 || kind == 8.0) s.wrap = .22;
}`;

export const textiles = { uFibres: { value: new DataArrayTexture(new Uint8Array(12).fill(128), 1, 1, 3) }, uFibreAmount: { value: 0 } };
export type Textiles = typeof textiles;

export async function loadFibres(uniforms: Textiles) {
  const data = new Uint8Array(await binary('fibres'));
  const texture = new DataArrayTexture(data, 512, 512, 3);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter; texture.minFilter = LinearMipmapLinearFilter; texture.generateMipmaps = true;
  texture.anisotropy = 4; texture.needsUpdate = true;
  uniforms.uFibres.value.dispose();
  uniforms.uFibres.value = texture; uniforms.uFibreAmount.value = 1;
}

export async function loadFigure(scans: Scans, textiles: Textiles) {
  const [[body, key], dye, relief] = await Promise.all([
    binary('figure').then(parseFigure),
    scans.loadTexture('/assets/player/figure-colour.ktx2'),
    scans.loadTexture('/assets/player/figure-relief.ktx2'),
  ]);
  dye.anisotropy = relief.anisotropy = 2;
  const breath = { value: new Vector3() }, previousBreath = { value: new Vector3() };
  const sway = { value: new Vector3() }, previousSway = { value: new Vector3() };
  const material = (skinned: boolean) => createMaterial({
    name: skinned ? 'ringer-wool' : 'ringer-crook', sculpted: true, skinned, hasUv: true,
    uniforms: { ...textiles, uDye: { value: dye }, uRelief: { value: relief }, uBreath: breath, uLastBreath: previousBreath, uSway: sway, uLastSway: previousSway },
    vertexPars: 'in vec2 grain; uniform vec3 uBreath, uLastBreath, uSway, uLastSway; int pass = 0;',
    deform: /* glsl */ `void deform(inout vec3 p, inout vec3 n, float windTime) {
      vColor.xy = grain;
      float hood = smoothstep(1.5,1.72,position.y) * (1.0-smoothstep(-.11,.03,position.z));
      p += surface.g * (pass == 0 ? uBreath : uLastBreath);
      p += hood * (pass++ == 0 ? uSway : uLastSway);
    }`,
    surface: DRESS,
  });
  return { body, key, suit: material(true), bronze: material(false), breath, previousBreath, sway, previousSway };
}

import { BufferAttribute, BufferGeometry, DataTexture, DoubleSide, FloatType, Mesh, RGBAFormat } from 'three';
import type { PhysicsWorld } from '../../contracts';
import { KEEP_OUT_OF_LENS } from '../../render/cutaway';
import type { Player } from '../../player';
import { createMaterial, trackMotion } from '../../render/materials';
import { NEAR_LAYER, type Shadows } from '../../render/shadows';
import { DEFORM_PASS } from '../movingInstances';
import { COLUMNS, COUNT, Drape, MANTLE, ROWS, TAIL } from './drape';
import { FIBRES, type Textiles } from './figure';

const SHAPE = /* glsl */ `${DEFORM_PASS}
uniform highp sampler2D uSheet, uSheetBefore;
vec3 node(int index) {
  ivec2 address = ivec2(index % 64, index / 64);
  return deformPass == 0 ? texelFetch(uSheet, address, 0).xyz : texelFetch(uSheetBefore, address, 0).xyz;
}
vec3 safeUnit(vec3 v) { return v * inversesqrt(max(dot(v,v), 1e-14)); }
vec3 at(int c, int r) { return node(clamp(c, 0, ${COLUMNS-1}) * ${ROWS} + clamp(r, 0, ${ROWS-1})); }
// Evaluation and derivative of a cubic half way between two simulation nodes.
vec3 middle(vec3 a, vec3 b, vec3 c, vec3 d) { return (9.0*(b+c)-a-d)*.0625; }
vec3 slope(vec3 a, vec3 b, vec3 c, vec3 d) { return (a-d)*.125 + (c-b)*1.375; }
void mantle(inout vec3 p, inout vec3 n) {
  int column = int(position.x) / 2, row = int(position.y) / 2;
  bool halfColumn = fract(position.x*.5) > .1, halfRow = fract(position.y*.5) > .1;
  vec3 line[4], along[4];
  for (int i=0; i<4; i++) {
    int c = column+i-1;
    vec3 a=at(c,row-1), b=at(c,row), d=at(c,row+1), e=at(c,row+2);
    line[i] = halfRow ? middle(a,b,d,e) : b;
    along[i] = halfRow ? slope(a,b,d,e) : .5*(d-a);
  }
  p = halfColumn ? middle(line[0],line[1],line[2],line[3]) : line[1];
  vec3 across = halfColumn ? slope(line[0],line[1],line[2],line[3]) : .5*(line[2]-line[0]);
  vec3 down = halfColumn ? mix(along[1],along[2],.5) : along[1];
  n = safeUnit(cross(down, across));
  // Turn the wool around a cord at the outer edge.
  vec3 edge = safeUnit(normal.x*across + normal.y*down);
  float roll = normal.z, thickness = .0027 + .0017 * smoothstep(.96, 1.0, uv.y);
  p += n * position.z * thickness + edge * roll;
  n = safeUnit(n * position.z + edge * smoothstep(.0,.003,roll));
  if (deformPass == 0) {
    // How deep this spot lies in a fold, or how far it stands out on one, against the cloth two threads of the net away.
    vec3 around = .25*(at(column-2,row) + at(column+2,row) + at(column,row-2) + at(column,row+2)) - at(column,row);
    vSurface = vec4(clamp(dot(around, n) / .035, -1.0, 1.0), 0.0, position.z, 0.0);
  }
}
void ribbon(inout vec3 p, inout vec3 n) {
  int row = int(position.y), base = int(position.z-2.0)*${TAIL}, i = base+row;
  vec3 centre = node(${MANTLE}+i);
  vec3 along = safeUnit(node(${MANTLE}+base+min(row+1,${TAIL-1})) - node(${MANTLE}+base+max(row-1,0)));
  vec3 wide = node(${COUNT}+i), face = cross(along,wide);
  float u = position.x, v = uv.y;
  float radius = .032 * mix(.34,1.0,smoothstep(.0,.26,v)) * (1.0-.22*smoothstep(.72,1.0,v));
  float curl = .4*sin(9.0*v+position.z);
  p = centre + wide*(u*radius) + face*radius*(.18*u*u + curl*u) + along*(.028*u*smoothstep(.91,1.0,v));
  n = safeUnit(face - wide*(.36*u+curl));
  if (deformPass == 0) vSurface = vec4(0.0, 0.0, 1.0, 1.0);
}
void deform(inout vec3 p, inout vec3 n, float windTime) {
  if (position.z > 1.5) ribbon(p,n); else mantle(p,n);
  deformPass++;
}`;

const WOOL = /* glsl */ `${FIBRES}${KEEP_OUT_OF_LENS}
void surface(inout Surface s, vec3 world, vec3 view) {
  keepOutOfLens(world);
  bool tail = vSurface.a > .5;
  vec2 size = tail ? vec2(.062,1.55) : vec2(1.40,.47);
  vec2 pattern = vUv * size;
  float hem = size.y - pattern.y, side = min(pattern.x, size.x - pattern.x);
  vec4 scan = fibres(pattern * 9.8, 0.0);
  vec4 stain = texture(uDetail, pattern * 1.23);
  vec4 nap = texture(uDetail, pattern * vec2(7.0,2.6));
  float edge = min(hem, side);
  float border = abs(hem - (tail ? .091 : .031));
  float stripe = 1.0 - smoothstep(.006,.009,border);
  float piping = 1.0 - smoothstep(.001,.0025,abs(border-.013));
  float seam = 1.0 - smoothstep(.001,.0025,abs(edge-.006));
  float stitches = seam * smoothstep(-.3,.4,sin((hem < side ? pattern.x : pattern.y)*990.0));
  float fibresVisible = 1.0 - smoothstep(.0012,.003, fwidth(pattern.x) + fwidth(pattern.y));
  float dirt = smoothstep(.68,1.0,vUv.y)*smoothstep(.37,.75,stain.a);
  float valley = smoothstep(-.15,1.0,vSurface.r), ridge = smoothstep(.05,.8,-vSurface.r);
  // Madder, redder in the depth of the folds and gone pale where sun, rain and rock have been at it.
  float worn = clamp(.55*ridge + .5*(1.0-smoothstep(.0,.35,vUv.y))*float(!tail) + .5*(stain.b-.5) , 0.0, 1.0);
  vec3 dye = mix(mix(vec3(.205,.0115,.0055), vec3(.255,.036,.019), worn), vec3(.062,.0035,.0025), .82*stripe+.46*piping+.24*seam);
  dye *= 1.0 - .38*valley;
  dye = mix(dye,vec3(.105,.034,.016),dirt*.6);
  dye *= mix(.39,1.0,smoothstep(-1.0,1.0,vSurface.b));
  dye *= .72 + .34*stain.b + .18*nap.b + 1.65*scan.b;
  s.albedo = dye + vec3(.16,.044,.012)*stitches*fibresVisible;
  s.matte = .95; s.roughness = .93 + .1*scan.a; s.sheen = .30; s.wrap = .06;
  s.ao = mix(.58,1.0,smoothstep(.0,.3,vUv.y)) * (.92+.15*nap.b) * (1.0 - .55*valley);
  s.transmission = vec3(.33,.019,.006) * (.82 + .36*stain.b);
  s.translucency = (tail ? .30 : .16) + .10 * (1.0 - smoothstep(.0,.04,edge));
  mat3 frame = threadFrame(s.normal,world,pattern);
  s.normal = normalize(frame * vec3(.91*scan.rg + .115*(nap.rg-.5), 1.0));
}`;

/** Position stores the address on the sheet and which face, normal the rolled edge offset. */
export function tailor(): BufferGeometry {
  const positions: number[] = [], rolls: number[] = [], coordinates: number[] = [], triangles: number[] = [];
  const last = 2*(COLUMNS-1), bottom = 2*(ROWS-1);
  const vertex = (x: number, y: number, side: number, dx = 0, dy = 0, reach = 0) => {
    positions.push(x, y, side); rolls.push(dx, dy, reach); coordinates.push(x/last, y/bottom);
    return positions.length/3-1;
  };
  const quad = (a: number, b: number, c: number, d: number) => triangles.push(a,b,c,c,b,d);
  const stride = bottom+1, sheet = (last+1)*stride;
  for (const side of [1,-1]) for (let x=0; x<=last; x++) for (let y=0; y<=bottom; y++) {
    const i = vertex(x,y,side);
    if (x && y) {
      if (side === 1) quad(i-stride-1,i-stride,i-1,i);
      else quad(i-stride-1,i-1,i-stride,i);
    }
  }
  let prior = -1, priorRim = -1;
  for (let step=0; step<=last+2*bottom; step++) {
    const x = Math.max(0,Math.min(last,step-bottom)), y = Math.min(bottom,step,last+2*bottom-step);
    const dx = x === 0 ? -1 : x === last ? 1 : 0, dy = y === bottom ? 1 : 0;
    const rim = vertex(x,y,0,dx,dy,.004), i = x*stride+y;
    if (step) {
      quad(prior,priorRim,i,rim); quad(priorRim,prior+sheet,rim,i+sheet);
      if (dy && x && x%3 !== 0) {
        const reach = .005 + .006 * (.5+.5*Math.sin(x*17.7));
        const root = vertex(x,bottom,.7,0,1,.001);
        const tip = vertex(x,bottom,.17,.19,1,reach);
        const other = vertex(x-.17,bottom,.7,0,1,.001);
        triangles.push(other,tip,root);
      }
    }
    prior = i; priorRim = rim;
  }
  for (const tail of [2,3]) for (let row=0; row<TAIL; row++) for (let col=0; col<7; col++) {
    const i = positions.length/3;
    positions.push((col-3)/3,row,tail); rolls.push(0,0,0); coordinates.push(col/6,row/(TAIL-1));
    if (row && col) quad(i-8,i-1,i-7,i);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions),3));
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(rolls),3));
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(coordinates),2));
  geometry.setIndex(triangles);
  return geometry;
}

export async function dressMantle(player: Player, world: PhysicsWorld, shadows: Shadows, textiles: Textiles) {
  const response = await fetch('/assets/player/mantle.bin');
  if (!response.ok) throw new Error('Missing mantle pattern');
  const cloth = player.cloth!;
  const drape = new Drape(new Int16Array(await response.arrayBuffer()), world, player.animator);
  const texture = () => new DataTexture(new Float32Array((COUNT+2*TAIL)*4),64,(COUNT+2*TAIL)/64,RGBAFormat,FloatType);
  const current = texture(), previous = texture();
  const material = createMaterial({ name: 'ringer-mantle', surface: WOOL, deform: SHAPE, hasUv: true, side: DoubleSide,
    uniforms: { ...textiles, uSheet: { value: current }, uSheetBefore: { value: previous } } });
  const mesh = new Mesh(tailor(),material.color);
  mesh.name = 'mantle'; mesh.frustumCulled = false; mesh.renderOrder = -1; trackMotion(mesh);
  player.view.object.add(mesh);
  shadows.addCaster(mesh,mesh.geometry,material.shadow,NEAR_LAYER).frustumCulled = false;
  cloth.mantle.visible = cloth.ribbons.visible = false;
  let first = true;
  cloth.update = (dt,rig,environment) => {
    drape.update(dt,rig,environment);
    const data = current.image.data as unknown as Float32Array;
    const last = previous.image.data as unknown as Float32Array;
    last.set(data);
    for (let i=0; i<COUNT+2*TAIL; i++) {
      const source = i < COUNT ? drape.position : drape.widths, offset = (i < COUNT ? i : i-COUNT)*3;
      data[4*i] = source[offset]; data[4*i+1] = source[offset+1]; data[4*i+2] = source[offset+2];
    }
    if (first) { last.set(data); first = false; }
    previous.needsUpdate = current.needsUpdate = true;
  };
}

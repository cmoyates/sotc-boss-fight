import { expect, test } from 'bun:test';
import { CatmullRomCurve3, Vector3 } from 'three';
import { loadTerrain } from '../../src/world/terrainData';
import layout from '../../public/assets/layout.json';

const { source, coreHeights, farHeights, coreSplat, meta } =
  await loadTerrain(new URL('../../public/assets/terrain/', import.meta.url).href);
const { height, water, material } = source;

test('baked samples round trip at lattice points', () => {
  expect(coreHeights.length).toBe(1537**2);
  expect(farHeights.length).toBe(1025**2);
  expect(coreSplat.length).toBe(1537**2*4);
  expect(Object.keys(meta.flowLines).length).toBeGreaterThanOrEqual(4);
  expect(height(-125,-98)).toBeCloseTo(7,1);
  expect(height(996,-1380)).toBe(farHeights[(512-115)*1025+512+83]);
  for (let j=80;j<1460;j+=59) for (let i=80;i<1460;i+=31)
    expect(height(i*.5-384,j*.5-384)).toBe(coreHeights[j*1537+i]);
});

test('slopes across a swept 13 by 7 m footprint including turns', () => {
  let steepest = 0;
  const circuit = layout.circuit.map(([x,z]) => new Vector3(x,0,z));
  const curve = new CatmullRomCurve3(circuit,true);
  function sweep(cx:number,cz:number) {
    for (let dx=-7.5;dx<=7.5;dx+=.5)
      for (let dz=-7.5;dz<=7.5;dz+=.5) {
        if (dx*dx+dz*dz>56.25) continue;
        const x=cx+dx, z=cz+dz;
        steepest=Math.max(steepest,Math.hypot(height(x+.1,z)-height(x-.1,z),
          height(x,z+.1)-height(x,z-.1))/.2);
      }
  }
  for (const [i,[a,b]] of layout.circuit.entries()) {
    const [c,d] = layout.circuit[(i+1)%layout.circuit.length];
    const steps = Math.ceil(Math.hypot(c-a,d-b)*2);
    for (let t=0;t<=steps;t++) {
      sweep(a+(c-a)*t/steps,b+(d-b)*t/steps);
      const point = curve.getPoint((i+t/steps)/circuit.length);
      sweep(point.x,point.z);
    }
  }
  console.info('Steepest footprint grade',Math.atan(steepest)*180/Math.PI);
  expect(Math.atan(steepest)*180/Math.PI).toBeLessThan(18);
});

test('lake, island, shelves and dry ground', () => {
  let wet = 0, deep = 0;
  for (let x=-150;x<=100;x++) for (let z=-105;z<=75;z++) {
    if (water(x,z)!==0) continue;
    wet++;
    if (height(x,z)<-.2) deep++;
    expect(height(x,z)).toBeGreaterThan(-.92);
  }
  expect(wet).toBeGreaterThan(22000);
  expect(deep/wet).toBeGreaterThan(.8);
  expect(water(-10,-20)).toBe(-Infinity);
  expect(water(18,232)).toBe(-Infinity);
  expect(material(-85,5)).toBe('water');
  expect(material(18,185)).toBe('paving');
});

test('from the palm the gate and walking Tenor clear the terrain', () => {
  expect(height(18,232)).toBeCloseTo(26,1);
  function clear(x:number,y:number,z:number) {
    for (let i=1;i<1000;i++) {
      const t=i/1000;
      if (height(18+(x-18)*t,232+(z-232)*t)>27.7+(y-27.7)*t) return false;
    }
    return true;
  }
  expect(clear(45,20,-256)).toBeTrue();
  for (const [x,z] of layout.circuit) expect(clear(x,height(x,z)+22,z)).toBeTrue();
  expect(layout.circuit.some(([x,z])=>clear(x,height(x,z)+1,z))).toBeTrue();
});

test('border vertices agree with far interpolation', () => {
  let error=0;
  for (const side of [-384,384]) for (let i=-384;i<=384;i+=.5)
    for (const [x,z] of [[side,i],[i,side]]) {
      error=Math.max(error,Math.abs(height(x,z)-coreHeights[(768+2*z)*1537+768+2*x]));
    }
  expect(error).toBeLessThan(.3);
});

test('ground anchors and elevated lintels', () => {
  expect(layout.props.length).toBeGreaterThan(350);
  for (const {position:[x,y,z],quaternion,part} of layout.props) {
    expect(Math.hypot(...quaternion)).toBeCloseTo(1,5);
    if (/^(block|chunk)_/.test(part)) { // fallen from the cliffs, partly sunk into the ground
      expect(height(x,z)-y).toBeGreaterThan(0); expect(height(x,z)-y).toBeLessThan(2); continue;
    }
    const offset = /^lintel_[ab]$/.test(part) ? 28 : part==='giant_step' ? -.8 : 0;
    expect(Math.abs(y-height(x,z)-offset)).toBeLessThan(part==='dead_kneeling'?2:.3);
  }
});

test('continuous gradients at grid lines and fast scalar samples', () => {
  for (let x=-370;x<370;x+=.5) {
    const z = -x*.5, e=.001;
    expect(Math.abs(height(x+e,z)+height(x-e,z)-2*height(x,z))/e).toBeLessThan(.04);
  }
  const start=performance.now();
  let sum=0;
  for (let i=0;i<1e6;i++) sum+=height(i%570-285,(i*.37)%560-280);
  expect(Number.isFinite(sum)).toBeTrue();
  expect(performance.now()-start).toBeLessThan(500);
});

test('runner lines, gully and lake sightline', () => {
  expect(height(70,190)).toBeCloseTo(18,1);
  expect(height(-40,70)).toBeCloseTo(1,1);
  for (const route of Object.values(meta.flowLines)) {
    expect(height(...route[0])).toBeGreaterThan(24);
    expect(water(...route[route.length-1])).toBe(0);
  }
  for (let i=1;i<=1000;i++) {
    const t=i/1000;
    expect(height(18-18*t,232-299*t)).toBeLessThan(27.7*(1-t));
  }
  for (const [x,,z] of layout.trees) {
    expect(water(x,z)).toBe(-Infinity);
    // Keep the arrival vista free of trunks and low branches.
    if (z<232 && z>195) expect(Math.abs(x-18)).toBeGreaterThan(12);
  }
});

test('ruin anchors and dominant mineral surfaces exclude grass', () => {
  for (let k=0;k<coreSplat.length;k+=4) {
    if (coreSplat[k] && Math.max(coreSplat[k+1],coreSplat[k+2],coreSplat[k+3])>100)
      throw new Error('Grass on mineral surface at pixel '+k/4);
  }
  for (const {asset,position:[x,,z]} of layout.props) {
    if (asset.includes('/ruins/') && Math.max(Math.abs(x),Math.abs(z))<384)
      expect(coreSplat[4*(Math.round(z*2+768)*1537+Math.round(x*2+768))]).toBe(0);
  }
});

test('far terrain rises above all playable eyes before falling away at the mesh edge', () => {
  // Every ray from the core to the mesh boundary crosses the 5.25 km circle.
  // Edges below this rim cannot be visible from terrain, tower or creature.
  for (let i=0;i<36000;i++) {
    const angle=i*Math.PI/18000;
    expect(height(5250*Math.cos(angle),5250*Math.sin(angle))).toBeGreaterThan(200);
  }
  for (let p=-6144;p<=6144;p+=12) for (const side of [-6144,6144]) {
    expect(height(side,p)).toBeLessThan(20);
    expect(height(p,side)).toBeLessThan(20);
  }
});

test('colonnade seats and fallen shaft meet the lintel level', () => {
  for (let z=-75;z<=60;z+=15)
    expect(Math.abs(height(92,z)-height(122,z))).toBeLessThan(.25);
  const ramp=layout.props.find(p=>p.part==='pillar_fallen' && p.position[2]===83)!;
  const [x,y,z,w]=ramp.quaternion;
  const length=28*ramp.scale[0];
  expect(ramp.position[1]+2*(x*y+z*w)*length).toBeCloseTo(height(122,60)+28,2);
  expect(ramp.position[2]+2*(x*z-y*w)*length).toBeCloseTo(60,2);
});

test('the lowest skyline is behind the gate and clears the upper three quarters of the moon', () => {
  let minimum = Infinity, azimuth = 0, lunarHorizon = -Infinity;
  for (let degrees=-180; degrees<180; degrees+=.25) {
    const angle = degrees*Math.PI/180;
    const dx = Math.sin(angle), dz = -Math.cos(angle);
    let grade = -Infinity;
    for (let d=1; d<=5900; d+=d<640 ? 1 : 6) {
      grade = Math.max(grade,(height(18+d*dx,232+d*dz)-27.7)/d);
    }
    const elevation = Math.atan(grade)*180/Math.PI;
    if (elevation<minimum) {
      minimum = elevation;
      azimuth = degrees;
    }
    if (Math.abs(degrees-4)<=6.75) lunarHorizon = Math.max(lunarHorizon,elevation);
  }
  expect(Math.abs(azimuth-4)).toBeLessThan(1);
  expect(lunarHorizon).toBeLessThan(13-13/4);
});

test('grass returns between the hand, the vigil and the terrace margins', () => {
  const cover = (x:number,z:number) => coreSplat[4*((768+2*z)*1537+768+2*x)];
  expect(cover(18,232)).toBe(0);
  expect(cover(19,244)).toBe(0);
  for (const [x,z] of [[10,224],[26,224],[10,240],[26,240]])
    expect(cover(x,z)).toBeGreaterThan(20);
});

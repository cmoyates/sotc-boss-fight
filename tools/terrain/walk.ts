/** bun tools/terrain/walk.ts • sightlines through the baked valley and static scenery */
import { Box3, DoubleSide, Matrix4, Quaternion, Ray, Vector3 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { loadSculpt } from '../../src/core/tmsh';
import { loadTerrain } from '../../src/world/terrainData';
import layout from '../../public/assets/layout.json';

const assets = new URL('../../public/', import.meta.url);
const { source, meta } = await loadTerrain(new URL('assets/terrain', assets).href);
const { height } = source;
const { props, circuit } = layout;
const world: { part: string; box: Box3; inverse: Matrix4; tree: MeshBVH }[] = [];
for (const asset of new Set(props.map((p) => p.asset))) {
  const parts = await loadSculpt(new URL(asset.slice(1), assets).href);
  const trees = new Map<string, MeshBVH>();
  for (const prop of props.filter((p) => p.asset === asset)) {
    const { part, position, quaternion, scale } = prop;
    const matrix = new Matrix4().compose(
      new Vector3().fromArray(position),
      new Quaternion().fromArray(quaternion),
      new Vector3().fromArray(scale),
    );
    const mesh = parts.get(part + '#c') ?? parts.get(part)!;
    if (!trees.has(part)) trees.set(part, new MeshBVH(mesh));
    world.push({
      part,
      box: mesh.boundingBox!.clone().applyMatrix4(matrix),
      inverse: matrix.invert(),
      tree: trees.get(part)!,
    });
  }
}

const ray = new Ray(),
  local = new Ray(),
  point = new Vector3();
function blocker(a: Vector3, b: Vector3, ignore?: RegExp) {
  const length = a.distanceTo(b);
  ray.set(a, point.subVectors(b, a).normalize());
  for (let t = 0.3; t < length - 0.1; t += t < 450 ? 0.45 : 4) {
    ray.at(t, point);
    if (height(point.x, point.z) > point.y) return 'terrain';
  }
  for (const prop of world) {
    if (ignore?.test(prop.part) || !ray.intersectsBox(prop.box)) continue;
    local.copy(ray).applyMatrix4(prop.inverse);
    if (
      prop.tree.raycastFirst(
        local,
        DoubleSide,
        0,
        point.copy(b).applyMatrix4(prop.inverse).distanceTo(local.origin),
      )
    )
      return prop.part;
  }
  return '';
}

function floor(x: number, z: number) {
  let y = height(x, z);
  ray.set(point.set(x, y + 2, z), new Vector3(0, -1, 0));
  for (const prop of world) {
    if (!ray.intersectsBox(prop.box)) continue;
    const hit = prop.tree.raycastFirst(local.copy(ray).applyMatrix4(prop.inverse), DoubleSide);
    if (hit) y = Math.max(y, hit.point.applyMatrix4(prop.inverse.clone().invert()).y);
  }
  return y;
}

const targets: [string, Vector3, RegExp?][] = [
  ['west water', new Vector3(-65, 0, -40)],
  ['east water', new Vector3(10, 0, -80)],
  ['island', new Vector3(-10, 3, -20), /pillar|bell/],
  ['campanile', new Vector3(-125, 48, -98), /tower/],
  ['left pylon', new Vector3(15, 70, -262), /pylon_left/],
  ['right pylon', new Vector3(75, 70, -250), /pylon_right/],
  ['gate', new Vector3(45, 56, -256)],
  [
    'moon',
    new Vector3(
      18 + 5900 * Math.tan((4 * Math.PI) / 180),
      27.7 + 5900 * Math.tan((13 * Math.PI) / 180),
      232 - 5900,
    ),
  ],
  ['colonnade', new Vector3(92, 26, 15), /pillar|lintel/],
  ['ribs', new Vector3(-178, 30, 20), /dead_ribs/],
  ['causeway', new Vector3(-7, 0.35, 43), /causeway/],
  ['disc face', new Vector3(-85, 2, 5), /dead_face/],
  ['west shallows', new Vector3(-74, 0, 35)],
  ['east shallows', new Vector3(33, 0, 37)],
  ['southern ford', new Vector3(-37, 0, 56)],
  ['island bell', new Vector3(-13, 3.5, -21), /fallen_bell/],
  ['waterside vigil', new Vector3(-69, 0.48, 14), /kneeler_c/],
  ['broken aisle', new Vector3(-9, 16, 152), /wall_arch/],
  ['colonnade foot', new Vector3(92, 4, 60), /pillar/],
  ['first stair', new Vector3(18, 24.5, 204), /giant_step/],
];
for (let i = 0; i < circuit.length; i++) {
  const [x, z] = circuit[i];
  for (const rise of [1, 10, 32]) targets.push(['C' + i + '+' + rise, new Vector3(x, height(x, z) + rise, z)]);
}

const palm = new Vector3(18, 27.7, 232);
const required = new Set([
  'west water',
  'east water',
  'campanile',
  'gate',
  'moon',
  'left pylon',
  'right pylon',
  'C0+32',
]);
for (const [key, target, ignore] of targets) {
  if (!required.has(key)) continue;
  const obstacle = blocker(palm, target, ignore);
  if (obstacle) throw new Error(key + ' hidden behind ' + obstacle);
}
console.log('# Walking the four descents\n');
console.log(
  'The view from the palm clears both lake samples, tower, gate, pylons, moon and the creature’s starting waypoint at chest height.\n',
);

// Mirror Brain.seekWater. Check three finger centres. At occluded grid points,
// look for a nearby clear view before the player leaves the bell's 9.5 m radius.
function fingers(x: number, z: number) {
  const eye = new Vector3(x, floor(x, z) + 1.7, z);
  return [-3, 0, 3].map((dx) => blocker(eye, new Vector3(18 + dx, 34, 237), /dead_hand/));
}
let total = 0,
  hidden = 0,
  farthest = 0;
const obstacles = new Set<string>();
for (let x = -140; x <= 85; x += 6)
  for (let z = -94; z <= 60; z += 6) {
    if (source.water(x, z) !== 0) continue;
    total++;
    const rays = fingers(x, z);
    if (!rays.every(Boolean)) continue;
    hidden++;
    obstacles.add(rays[0]);
    let d = 1;
    for (; d <= 9; d++) {
      const offsets = [
        [d, 0],
        [-d, 0],
        [0, -d],
        [0, d],
      ];
      if (offsets.some(([a, b]) => fingers(x + a, z + b).some((v) => !v))) break;
    }
    farthest = Math.max(farthest, d);
  }
console.log(
  'At least one finger is visible from ' +
    (total - hidden) +
    ' of ' +
    total +
    ' shallow-water candidates. The other views encounter ' +
    [...obstacles].join(', ') +
    '. A clear sample is within ' +
    farthest +
    ' m on one of the cardinal axes. These are sightlines only. Paths between samples are untested.\n',
);
if (farthest > 9) throw new Error('No return view near one or more water samples');
console.log(
  'Times below are seconds at 5 m/s along the baked surface. The eye is 1.7 m high with a 100° horizontal field looking 12 m ahead. Each view lasts at least a second, ignoring single-sample flicker at 4 Hz. Rays include terrain and static prop proxies. Grass, the camera rig and moving actors are excluded.\n',
);
console.log(
  'Circuit rows use a fixed X,Z waypoint and a height above the ground. They show when that part of the circuit can be seen, independent of the creature’s current phase. Only repeated circuit views are included. The largest gap counts first sightings of landmarks only, including the walk from the last one to the water.',
);
function path(line: number[][]) {
  const points: Vector3[] = [];
  const lengths: number[] = [];
  let length = 0;
  for (let k = 1; k < line.length; k++) {
    const [a, b] = line[k - 1],
      [c, d] = line[k];
    const n = Math.ceil(Math.hypot(c - a, d - b) * 4);
    for (let i = k === 1 ? 0 : 1; i <= n; i++) {
      const x = a + ((c - a) * i) / n,
        z = b + ((d - b) * i) / n;
      const p = new Vector3(x, floor(x, z) + 1.7, z);
      if (points.length) length += p.distanceTo(points.at(-1)!);
      lengths.push(length);
      points.push(p);
    }
  }
  return { length, at: (metres: number) => points[lengths.findIndex((v) => v >= Math.min(length, metres))] };
}

for (const [name, line] of Object.entries(meta.flowLines)) {
  const route = path(line);
  const duration = route.length / 5;
  console.log('\n## ' + name + ' · ' + route.length.toFixed(1) + ' m · ' + duration.toFixed(1) + ' s\n');
  const sightings: { name: string; times: string[]; first: number; circuit: boolean }[] = [];
  const bands = new Map<string, number[]>();
  for (let i = 0; i * 1.25 < route.length; i++) {
    const eye = route.at(i * 1.25);
    const heading = route
      .at(i * 1.25 + 12)
      .clone()
      .sub(eye)
      .setY(0)
      .normalize();
    for (const [key, target, ignore] of targets) {
      if (target.clone().sub(eye).setY(0).normalize().dot(heading) < Math.cos((50 * Math.PI) / 180)) continue;
      if (blocker(eye, target, ignore)) continue;
      if (!bands.has(key)) bands.set(key, []);
      bands.get(key)!.push(i);
    }
  }
  for (const [key, frames] of bands) {
    let start = 0;
    const windows: string[] = [];
    let first = Infinity;
    for (let i = 0; i < frames.length; i++) {
      if (frames[i + 1] - frames[i] <= 2) continue;
      const begin = frames[start] / 4,
        end = Math.min((frames[i] + 1) / 4, duration);
      if (end - begin >= 1) {
        windows.push(begin + '–' + Number(end.toFixed(2)));
        first = Math.min(first, begin);
      }
      start = i + 1;
    }
    const waypoint = /^C(\d+)\+(\d+)$/.exec(key);
    if (!windows.length || (waypoint && windows.length < 2)) continue;
    const label = waypoint
      ? 'Circuit (' + circuit[Number(waypoint[1])].join(', ') + ') at +' + waypoint[2] + ' m'
      : key;
    sightings.push({ name: label, times: windows, first, circuit: !!waypoint });
  }
  sightings.sort((a, b) => Number(a.circuit) - Number(b.circuit) || a.first - b.first);
  const times = [0, ...sightings.filter((v) => !v.circuit).map((v) => v.first), duration];
  const gap = Math.max(...times.slice(1).map((t, i) => t - times[i]));
  console.log('Longest gap between new landmarks is ' + gap.toFixed(1) + ' s.\n');
  if (gap > 40) throw new Error(name + ' has a quiet stretch longer than 40 seconds');
  if (!sightings.some((v) => v.circuit && v.times.length >= 3))
    throw new Error(name + ' needs another circuit reveal');
  console.log('| Landmark or sightline | Visible intervals (s) |\n|---|---|');
  for (const row of sightings) console.log('| ' + row.name + ' | ' + row.times.join(', ') + ' |');
}

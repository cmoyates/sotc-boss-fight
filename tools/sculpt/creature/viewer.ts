/**
 * Judging light for the sculpture. bunx vite --port 5204, then open
 *   http://127.0.0.1:5204/tools/sculpt/creature/viewer.html?quality=draft|final&view=front&pose=walk
 * Drag to orbit, wheel to zoom. `__toll.look(view, pose, light)` drives it from tools/capture.ts (see shots.ts).
 */
import {
  ACESFilmicToneMapping, CapsuleGeometry, Color, DirectionalLight, DoubleSide, Fog, Group, HemisphereLight, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  PCFShadowMap, PerspectiveCamera, PlaneGeometry, Scene, SRGBColorSpace, Vector3, WebGLRenderer, type BufferGeometry,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { inflate, parseSculpt } from '../../../src/core/tmsh';
import anatomy from '../../../src/creature/anatomy.json';
import { POSES, VIEWS } from './views';

const query = new URLSearchParams(location.search);
const quality = query.get('quality') ?? 'final';
const renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = PCFShadowMap;
renderer.toneMapping = ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.outputColorSpace = SRGBColorSpace;
document.body.appendChild(renderer.domElement);
const scene = new Scene();
const haze = new Color(0.56, 0.66, 0.72);
scene.background = haze;
scene.fog = new Fog(haze, 60, 900);
const camera = new PerspectiveCamera(38, 1, 0.1, 2000);
const controls = new OrbitControls(camera, renderer.domElement);
const sun = new DirectionalLight(new Color(1, 0.83, 0.62), 4.6);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
sun.shadow.bias = -0.0006;
sun.shadow.normalBias = 0.05;
scene.add(sun, sun.target, new HemisphereLight(new Color(0.62, 0.74, 0.95), new Color(0.38, 0.35, 0.24), 1.35));

const surface = new MeshStandardMaterial({ side: DoubleSide, roughness: 0.93 });
surface.onBeforeCompile = (shader) => {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute vec4 surface; varying vec4 vSurface; varying vec3 vRest;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSurface = surface; vRest = position;');
  shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
    varying vec4 vSurface; varying vec3 vRest;
    float hash3(vec3 p){ p = fract(p*.3183099+.1); p *= 17.; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
    float vnoise(vec3 x){ vec3 i=floor(x), f=fract(x); f=f*f*(3.-2.*f);
      return mix(mix(mix(hash3(i),hash3(i+vec3(1,0,0)),f.x),mix(hash3(i+vec3(0,1,0)),hash3(i+vec3(1,1,0)),f.x),f.y),
      mix(mix(hash3(i+vec3(0,0,1)),hash3(i+vec3(1,0,1)),f.x),mix(hash3(i+vec3(0,1,1)),hash3(i+vec3(1,1,1)),f.x),f.y),f.z); }`)
    .replace('#include <color_fragment>', `#include <color_fragment>
    float cavity = vSurface.y, moss = vSurface.z; int id = int(vSurface.w*255.+.5);
    float large = vnoise(vRest*.35), mid = vnoise(vRest*1.7), fine = vnoise(vRest*9.)*.6+vnoise(vRest*23.)*.4;
    vec3 tint = mix(vec3(.60,.55,.46), vec3(.73,.69,.60), large*.6+mid*.4) * (.86+.24*fine);
    tint = mix(tint, vec3(.42,.42,.40), smoothstep(.55,.8,vnoise(vRest*vec3(1.3,.22,1.3)))*.4);
    if (id==8) { tint = mix(vec3(.13,.24,.21), vec3(.27,.41,.35), mid*.6+fine*.4); tint = mix(tint, vec3(.20,.13,.065), smoothstep(.45,.75,large*.5+fine*.3+vnoise(vRest*vec3(2.,.4,2.))*.35)*.8); tint = mix(tint, vec3(.42,.29,.13), smoothstep(.72,.98,cavity)*.45); }
    if (id==9) tint = mix(vec3(.055,.045,.04), vec3(.15,.12,.09), fine);
    if (id==10) tint = mix(vec3(.17,.13,.10), vec3(.33,.27,.21), fine);
    if (id==11) tint = mix(vec3(.78,.58,.36), vec3(.90,.74,.52), fine);
    tint *= mix(.45,1.12,smoothstep(.1,.75,cavity));
    vec3 green = mix(vec3(.13,.16,.045), vec3(.30,.30,.10), fine*.7+mid*.3); tint = mix(tint, green, smoothstep(.3,.7,moss+(fine-.5)*.5));
    diffuseColor.rgb = tint;`)
    .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nif (int(vSurface.w*255.+.5)==8 && vSurface.z<.5) roughnessFactor = .5;')
    .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nif (int(vSurface.w*255.+.5)==8 && vSurface.z<.5) metalnessFactor = .35;')
    .replace('#include <aomap_fragment>', `#include <aomap_fragment>
    reflectedLight.indirectDiffuse *= vSurface.x*vSurface.x*.85+.15; reflectedLight.directDiffuse *= .55+.45*smoothstep(0.,.45,vSurface.x);`);
};

type Bone = { name: string; parent: string | null; head: number[] };
const bones = new Map<string, { node: Group; rest: Vector3 }>();
const root = new Group();
scene.add(root);
for (const source of (anatomy as unknown as { bones: Bone[] }).bones) {
  for (const side of source.name.endsWith('L') ? ['L', 'R'] : ['']) {
    const twin = (name: string) => (side === 'R' && name.endsWith('L') ? `${name.slice(0, -1)}R` : name);
    const node = new Group();
    const rest = new Vector3(side === 'R' ? -source.head[0]! : source.head[0]!, source.head[1]!, source.head[2]!);
    const parent = source.parent ? bones.get(twin(source.parent))! : null;
    node.position.copy(rest);
    if (parent) node.position.sub(parent.rest);
    (parent?.node ?? root).add(node);
    bones.set(twin(source.name), { node, rest });
  }
}
const partBone = (name: string) => {
  if (name.startsWith('lid')) return 'head';
  if (name.startsWith('plate_back')) return Number(name.at(-1)) < 3 ? 'chest' : 'spine2';
  return name.startsWith('plate_') ? name.slice(6, -1) : name;
};
const plates: Mesh[] = [], stays: Mesh[] = [];
const addPart = (name: string, geometry: BufferGeometry, origin: number[]) => {
  const mesh = new Mesh(geometry, surface);
  mesh.name = name;
  mesh.castShadow = mesh.receiveShadow = true;
  if (name === 'stay') {
    for (const stay of anatomy.stays) {
      const copy = mesh.clone(), bone = bones.get(stay.bone)!;
      copy.position.fromArray(stay.pos).sub(bone.rest);
      copy.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), new Vector3().fromArray(stay.dir).normalize());
      bone.node.add(copy);
      stays.push(copy);
    }
    return;
  }
  const bone = bones.get(partBone(name))!;
  mesh.position.fromArray(origin).sub(bone.rest);
  bone.node.add(mesh);
  if (name.startsWith('plate')) plates.push(mesh);
};

const ground = new Mesh(new PlaneGeometry(3000, 3000), new MeshStandardMaterial({ color: new Color(0.34, 0.33, 0.17), roughness: 1 }));
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);
const people = new Group();
scene.add(people);
const person = (x: number, y: number, z: number) => {
  const mesh = new Mesh(new CapsuleGeometry(0.22, 1.31), new MeshStandardMaterial({ color: new Color(0.75, 0.1, 0.05) }));
  mesh.position.set(x, y + 0.875, z);
  mesh.castShadow = true;
  people.add(mesh);
};
person(3, 0, 13); person(-6.75, 12.7, -2.4); person(1.2, 55.15, -3.6); person(10.5, 0, -6);

const fit = () => {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
};
addEventListener('resize', fit);
fit();
const LIGHTS: Record<string, [number, number, number]> = { key: [-0.55, 0.42, 0.72], back: [-0.5, 0.36, -0.78], side: [0.85, 0.35, 0.3], low: [-0.9, 0.22, 0.45] };
const ink = new MeshBasicMaterial({ color: 0x000000 });
const look = (view: string, pose = 'rest', light = 'key', showPlates = true, showStays = true) => {
  const outline = light === 'ink';
  scene.overrideMaterial = outline ? ink : null;
  scene.background = outline ? new Color(1, 1, 1) : haze;
  ground.visible = !outline;
  for (const stay of stays) stay.visible = showStays;
  for (const { node } of bones.values()) node.rotation.set(0, 0, 0);
  const stance = POSES[pose]!;
  for (const [name, r] of Object.entries(stance.bones)) bones.get(name)!.node.rotation.set(r[0]!, r[1]!, r[2]!, 'YXZ');
  root.position.set(0, stance.lift ?? 0, 0);
  people.visible = pose === 'rest' && !outline;
  for (const plate of plates) plate.visible = showPlates;
  const v = VIEWS[view]!;
  camera.fov = v.fov ?? 38;
  camera.position.fromArray(v.eye);
  controls.target.fromArray(v.at);
  camera.updateProjectionMatrix();
  controls.update();
  const direction = new Vector3().fromArray(LIGHTS[light] ?? LIGHTS.key!).normalize(), distance = camera.position.distanceTo(controls.target);
  const extent = Math.min(46, Math.max(7, distance * 0.8)), focus = distance > 45 ? new Vector3(0, 32, 0) : controls.target;
  sun.target.position.copy(focus);
  sun.position.copy(focus).addScaledVector(direction, 120);
  Object.assign(sun.shadow.camera, { left: -extent, right: extent, top: extent, bottom: -extent, near: 1, far: 260 });
  sun.shadow.camera.updateProjectionMatrix();
};
const frame = () => { controls.update(); renderer.render(scene, camera); };
const ready = (async () => {
  const url = quality === 'draft' ? '/.tmp/creature/draft.tmsh.gz' : '/assets/creature/tenor.tmsh.gz';
  const buffer = await inflate(await (await fetch(url)).arrayBuffer());
  const length = new DataView(buffer).getUint32(4, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, length))) as { parts: { name: string; origin: number[] }[] };
  const origins = new Map(header.parts.map((part) => [part.name, part.origin]));
  const suffix = query.has('collision') ? '#c' : '';
  for (const [name, geometry] of parseSculpt(buffer)) {
    const plain = name.replace('#c', '');
    if (name === plain + suffix && (query.has('lids') || !name.startsWith('lid'))) addPart(plain, geometry, origins.get(name)!);
  }
  look(query.get('view') ?? 'threeQuarter', query.get('pose') ?? 'rest', query.get('light') ?? 'key');
})();
(window as unknown as { __toll: unknown }).__toll = { ready, frame, look, camera };
if (!query.has('capture')) void ready.then(() => renderer.setAnimationLoop(frame));

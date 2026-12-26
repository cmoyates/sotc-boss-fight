import {
  BufferGeometry, Color, Float32BufferAttribute, LineBasicMaterial, LineSegments, PerspectiveCamera, Raycaster, Scene,
  Vector2, Vector3, WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createEventBus } from '../../core/events';
import { loadSculpt } from '../../core/tmsh';
import type { CreatureMood } from '../../contracts';
import { createCreature, type Stay } from '../../creature';
import { durations } from '../../creature/brain';
import { sides } from '../../creature/gait';
import { World } from '../../physics/world';
import { stage, lamps } from './stage';

const query = new URLSearchParams(location.search);
const capture = query.has('capture');
document.body.classList.toggle('clean', capture);
const renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: capture });
renderer.shadowMap.enabled = true;
renderer.setPixelRatio(capture ? 1 : Math.min(devicePixelRatio, 1.6));
document.body.append(renderer.domElement);
const scene = new Scene(), world = new World(), events = createEventBus();
const set = stage(scene, world);
const camera = new PerspectiveCamera(39, 1, 0.12, 1800);
const controls = new OrbitControls(camera, renderer.domElement);
controls.maxDistance = 450;
controls.minDistance = 2;
const telemetry = document.querySelector<HTMLElement>('#telemetry')!;
const resize = () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
};
resize();
window.addEventListener('resize', resize);

const spawn = (byTower = false) => createCreature({ scene, world, events, player: () => set.player,
  circuit: byTower ? [[-100, -70], [-125, -98]] : [[0, 0], [0, 160], [-85, 140], [-110, -65], [0, -120]],
  obstacles: [{ x: -125, z: -98, radius: 8 }] });
let creature = spawn(), drawEyes = lamps(creature);
let paused = false, slow = false, tracking = true, bumpy = false, accumulator = 0;
let sequence = '', sequenceAge = 0, sculpted = false;
const fixed = 1 / 120;
const keys = new Set<string>();
const target = new Vector3(), delta = new Vector3(), last = new Vector3();
const perspectives: Record<string, number[]> = {
  side: [121, 16, 32], front: [16, 18, 119], below: [19, 2, 45], far: [99, 36, 171],
  orbit: [85, 16, 92], face: [17, 42, 37], low: [16, 4, 72],
};
function cameraView(name: string) {
  const eye = perspectives[name] ?? perspectives.orbit;
  camera.fov = name === 'below' ? 76 : name === 'low' ? 57 : 39;
  camera.updateProjectionMatrix();
  target.copy(creature.debug.gait.centre);
  last.copy(target);
  camera.position.copy(target).add(delta.fromArray(eye));
  controls.target.copy(target);
  controls.target.y += name === 'face' ? 48 : name === 'below' ? 24 : name === 'low' ? 21 : 31;
  controls.update();
  tracking = true;
}
cameraView(query.get('view') ?? 'orbit');
function reset(byTower = false) {
  creature.dispose();
  creature = spawn(byTower);
  drawEyes = lamps(creature);
  if (sculpted && parts) creature.attachParts(parts);
  sequence = '';
  for (const property of ['speed', 'turn'] as const) {
    const slider = document.getElementById(property) as HTMLInputElement;
    slider.value = String(creature.params[property]);
    slider.nextElementSibling!.textContent = slider.value;
  }
  sequenceAge = accumulator = 0;
  cameraView(query.get('view') ?? 'orbit');
}

const layers = new Set<string>();
const diagnostics = new LineSegments(new BufferGeometry(), new LineBasicMaterial({ vertexColors: true, depthTest: false }));
diagnostics.renderOrder = 100;
diagnostics.frustumCulled = false;
scene.add(diagnostics);
const points: Vector3[] = [], colors: Color[] = [];
for (let index = 0; index < 256; index++) {
  points.push(new Vector3());
  colors.push(new Color());
}
diagnostics.geometry.setFromPoints(points);
diagnostics.geometry.setAttribute('color', new Float32BufferAttribute(new Float32Array(256 * 3), 3));
function overlays() {
  let count = 0;
  const { gait, body, senses } = creature.debug;
  const line = (a: Vector3, b: Vector3, color = 0xffe880) => {
    points[count].copy(a);
    colors[count++].set(color);
    points[count].copy(b);
    colors[count++].set(color);
  };
  const cross = (point: Vector3, color = 0xffe880) => {
    for (const axis of ['x', 'y', 'z'] as const) {
      const a = point.clone(), b = point.clone();
      a[axis] -= 1.2;
      b[axis] += 1.2;
      line(a, b, color);
    }
  };
  if (layers.has('COM')) {
    cross(creature.view.centreOfMass);
    line(creature.view.centreOfMass, gait.centre);
    cross(gait.capture, 0xff8044);
  }
  const corners: Vector3[] = [];
  for (const side of sides) {
    const foot = gait.feet[side];
    if (layers.has('Steps')) {
      cross(foot.target.position, 0x66edff);
      line(foot.ankle, foot.target.position, 0x66edff);
    }
    if (layers.has('Contacts')) {
      if (foot.planted) cross(foot.position, 0x75ffad);
      cross(body.arms[side].tip);
      cross(body.legs[side].lower.position);
    }
    if (layers.has('Support') && foot.planted) {
      for (const z of side === 'L' ? [-5.5, 7.2] : [7.2, -5.5])
        corners.push(new Vector3(foot.sign * 3.4, 0.1, z).applyQuaternion(foot.rotation).add(foot.position));
      if (gait.active && gait.active.side !== side)
        for (const z of side === 'L' ? [7.2, -5.5] : [-5.5, 7.2])
          corners.push(new Vector3(-foot.sign * 3.4, 0.1, z).applyQuaternion(foot.rotation).add(foot.position));
    }
  }
  corners.forEach((point, index) => line(point, corners[(index + 1) % corners.length], 0x69ec9b));
  if (layers.has('Senses')) {
    for (const eye of senses.eyes) line(eye, set.player.headPosition, senses.sight ? 0xffac40 : 0x968cff);
    cross(senses.memory, 0xfc8449);
  }
  const geometry = diagnostics.geometry;
  geometry.setDrawRange(0, count);
  for (let index = 0; index < count; index++) {
    points[index].toArray(geometry.attributes.position.array, index * 3);
    colors[index].toArray(geometry.attributes.color.array, index * 3);
  }
  geometry.attributes.position.needsUpdate = geometry.attributes.color.needsUpdate = true;
}

function button(section: string, label: string, action: (element: HTMLButtonElement) => void) {
  const element = document.createElement('button');
  element.textContent = label;
  element.onclick = () => action(element);
  document.getElementById(section)!.append(element);
  return element;
}
const force = (mood: CreatureMood | null) => {
  sequence = '';
  if ((mood === 'scrape' || mood === 'rest') && creature.debug.gait.centre.distanceTo(new Vector3(-125, 0, -98)) > 48)
    reset(true);
  creature.force(mood);
};
button('moods', 'Auto', () => force(null));
for (const mood of Object.keys(durations) as CreatureMood[]) button('moods', mood, () => force(mood));
for (const prop of ['speed', 'turn'] as const) {
  const slider = document.getElementById(prop) as HTMLInputElement;
  slider.oninput = () => {
    force('patrol');
    creature.params[prop] = Number(slider.value);
    slider.nextElementSibling!.textContent = slider.value;
  };
}
function test(name: string) {
  reset();
  sequence = name;
  creature.force('dormant');
  if (name === 'Step') creature.debug.brain.singleStep();
  if (name === 'Turn') {
    creature.force('patrol');
    creature.params.speed = 0;
    creature.params.turn = 0.26;
  }
  if (name === 'Limb') creature.force('inspect');
  if (name === 'Shake') creature.force('shake');
  if (name === 'Kneel & rise') creature.force('kneel');
  if (name === 'Recovery') creature.applyImpulse(new Vector3(6.5, 0, 1));
}
for (const name of ['Step', 'Limb', 'Turn', 'Shake', 'Recovery', 'Kneel & rise']) button('tests', name, () => test(name));
button('tests', 'Push', () => creature.applyImpulse(new Vector3(-5, 0, 2)));
for (const stay of Object.keys(creature.view.drawn) as Stay[])
  button('stays', stay, () => creature.setDrawn(stay, !creature.view.drawn[stay]));
let parts: Map<string, BufferGeometry> | undefined;
async function sculpt() {
  const path = query.get('sculpt') || '/assets/creature/tenor.tmsh.gz';
  try {
    parts ??= await loadSculpt(path);
    sculpted = !sculpted;
    creature.attachParts(sculpted ? parts : new Map());
    sculptButton.textContent = sculpted ? 'Blockout' : 'Sculpt';
  } catch {
    sculptButton.textContent = 'Sculpt unavailable';
  }
}
const sculptButton = button('stage', 'Sculpt', sculpt);
button('stage', 'Hills', element => {
  bumpy = !bumpy;
  element.classList.toggle('active', bumpy);
  set.landscape(bumpy);
  reset();
});
button('stage', 'Free', element => {
  tracking = !tracking;
  element.classList.toggle('active', !tracking);
});
for (const name of Object.keys(perspectives)) button('stage', name, () => cameraView(name));
for (const name of ['COM', 'Support', 'Steps', 'Contacts', 'Senses']) button('overlays', name, element => {
  if (layers.has(name)) layers.delete(name); else layers.add(name);
  element.classList.toggle('active', layers.has(name));
});
const pauseButton = button('playback', 'Pause', element => { paused = !paused; element.textContent = paused ? 'Play' : 'Pause'; });
button('playback', '¼ speed', element => { slow = !slow; element.classList.toggle('active', slow); });
button('playback', '+1 tick', () => { paused = true; pauseButton.textContent = 'Play'; tick(); });
button('playback', 'Reset', () => reset());
window.onkeydown = event => {
  keys.add(event.code);
  if (event.code === 'KeyH') document.body.classList.toggle('clean');
};
window.onkeyup = event => keys.delete(event.code);
renderer.domElement.addEventListener('pointerdown', event => {
  if (!event.shiftKey) return;
  const ray = new Raycaster();
  ray.setFromCamera(new Vector2(event.clientX / innerWidth * 2 - 1, 1 - event.clientY / innerHeight * 2), camera);
  const point = ray.intersectObject(set.floor)[0]?.point;
  if (point) set.place(point.x, point.z);
});

const pull = document.querySelector<HTMLInputElement>('#pull')!;
const stay = document.querySelector<HTMLSelectElement>('#stay')!;
const release = () => {
  creature.pullStay(stay.value as Stay, 0);
  pull.value = '0';
};
pull.onchange = release;
stay.onchange = release;
function tick() {
  if (Number(pull.value)) creature.pullStay(stay.value as Stay, Number(pull.value));
  sequenceAge += fixed;
  if ((sequence === 'Kneel & rise' && sequenceAge > 9) || (sequence === 'Limb' && sequenceAge > 8) ||
      (sequence === 'Shake' && sequenceAge > 5) || (sequence === 'Turn' && sequenceAge > 12)) force('dormant');
  creature.step(fixed);
}
function frame(dt: number) {
  if (!paused) {
    accumulator += dt * (slow ? 0.25 : 1);
    while (accumulator >= fixed - 1e-10) {
      tick();
      accumulator -= fixed;
    }
  }
  creature.render(paused ? 1 : Math.max(0, accumulator / fixed), dt);
  drawEyes();
  const { gait } = creature.debug;
  delta.subVectors(gait.centre, last);
  if (tracking) {
    controls.target.add(delta);
    camera.position.add(delta);
  }
  last.copy(gait.centre);
  if (keys.size) {
    delta.set(Number(keys.has('KeyD')) - Number(keys.has('KeyA')), 0,
      Number(keys.has('KeyS')) - Number(keys.has('KeyW'))).applyQuaternion(camera.quaternion).multiplyScalar(dt * 36);
    camera.position.add(delta);
    controls.target.add(delta);
  }
  controls.update();
  set.follow(gait.centre, camera.position);
  overlays();
  if (!capture) {
    const { mood, awareness, distress } = creature.view;
    telemetry.textContent = `${mood}   ${gait.velocity.length().toFixed(1)} m/s   ${gait.stepCount} steps\nAwareness ${awareness.toFixed(2)}   Distress ${distress.toFixed(2)}`;
    for (const element of document.querySelectorAll('button')) {
      const label = element.textContent!;
      if (label in durations) element.classList.toggle('active', label === mood);
      if (label in creature.view.drawn) element.classList.toggle('active', creature.view.drawn[label as Stay]);
    }
  }
  renderer.render(scene, camera);
}
const ready = query.has('blockout') ? Promise.resolve() : sculpt();
const api = { ready, frame, get creature() { return creature; }, cameraView, test, force, set, camera, controls };
Object.assign(window, { __toll: api });
if (query.has('mood')) force(query.get('mood') as CreatureMood);
if (!capture) {
  let lastFrame = performance.now();
  renderer.setAnimationLoop(now => {
    frame(Math.min(0.1, (now - lastFrame) / 1000));
    lastFrame = now;
  });
}

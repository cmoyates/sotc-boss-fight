/**
 * Playground for the player: run about, open the panel (Tab) for debug drawing, slow motion, sliders and record/replay.
 * With ?capture it does not run its own loop; tools/capture.ts drives window.__toll instead.
 */
import {
  ACESFilmicToneMapping, Color, DirectionalLight, Fog, HemisphereLight, MathUtils, PCFShadowMap, PerspectiveCamera, SRGBColorSpace, Scene, Vector3, WebGLRenderer,
} from 'three';
import type { InputFrame } from '../../contracts';
import { createEventBus } from '../../core/events';
import { windState } from '../../core/wind';
import { createPlayer } from '../../player';
import { Course, courseSettings } from './course';
import { DebugOverlay } from './debug';
import { Controls, neutralInput } from './controls';
import { Panel } from './panel';

const STEP = 1 / 120;
const capturing = new URLSearchParams(location.search).has('capture');
const renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: capturing });
renderer.setPixelRatio(capturing ? 1 : Math.min(devicePixelRatio, 2)); renderer.shadowMap.enabled = true; renderer.shadowMap.type = PCFShadowMap;
renderer.toneMapping = ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05; renderer.outputColorSpace = SRGBColorSpace;
document.body.append(renderer.domElement);

const scene = new Scene(); scene.background = new Color('#cfd6d3'); scene.fog = new Fog('#cfd6d3', 60, 260);
const sun = new DirectionalLight('#ffe3b8', 3.4); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.015;
const extent = sun.shadow.camera; extent.left = extent.bottom = -11; extent.right = extent.top = 11; extent.near = 1; extent.far = 90;
scene.add(sun, sun.target, new HemisphereLight('#c3d6ea', '#8d7a5c', 1.35));
const sunDirection = new Vector3(-0.55, 0.62, 0.45).normalize();

const course = new Course(); scene.add(course.root);
const events = createEventBus(), player = createPlayer({ world: course.world, events, scene });
player.setStays(course.stays);
player.teleport(course.stations[0]!.position, 0);

const camera = new PerspectiveCamera(52, 1, 0.05, 600), controls = new Controls(renderer.domElement);
const overlay = new DebugOverlay(player); scene.add(overlay.object); overlay.object.visible = false;
const settings = { timeScale: 1, paused: false, freeCamera: false, impulse: 6 };

const resize = () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); };
window.addEventListener('resize', resize); resize();

// ------------------------------------------------------------------ follow camera
const view = { yaw: 0, pitch: -0.2, distance: 4.6, focus: new Vector3(0, 1.2, 20), idle: 0 };
/** Fixed framing for contact sheets: angle from the player's facing (or the world), distance, height, field of view. */
type Framing = { angle: number; relative?: boolean; pitch?: number; distance: number; height?: number; fov?: number; lock?: boolean } | null;
let framing: Framing = null; const framed = new Vector3();
const target = new Vector3(), direction = new Vector3();

function updateCamera(dt: number): void {
  const at = player.view.renderPosition;
  if (framing) {
    if (!framing.lock || framed.lengthSq() === 0) framed.copy(at);
    const base = framing.relative ? Math.atan2(player.view.facing.x, player.view.facing.z) : 0, angle = base + MathUtils.degToRad(framing.angle), pitch = MathUtils.degToRad(framing.pitch ?? 4);
    target.copy(framed); target.y += framing.height ?? 0.9;
    camera.position.set(target.x + Math.sin(angle) * Math.cos(pitch) * framing.distance, target.y + Math.sin(pitch) * framing.distance, target.z + Math.cos(angle) * Math.cos(pitch) * framing.distance);
    camera.lookAt(target);
    if (camera.fov !== (framing.fov ?? 30)) { camera.fov = framing.fov ?? 30; camera.updateProjectionMatrix(); }
    return;
  }
  if (settings.freeCamera) { controls.fly(camera, dt); return; }
  view.yaw -= controls.look.x; view.pitch = MathUtils.clamp(view.pitch + controls.look.y, -1.35, 1.2);
  view.idle = controls.look.lengthSq() > 0 ? 0 : view.idle + dt;
  // Drift in behind a running player, never fight the hand.
  const speed = Math.hypot(player.view.relativeVelocity.x, player.view.relativeVelocity.z);
  if (view.idle > 0.9 && speed > 2.5) {
    const heading = Math.atan2(-player.view.relativeVelocity.x, -player.view.relativeVelocity.z), delta = Math.atan2(Math.sin(heading - view.yaw), Math.cos(heading - view.yaw));
    if (Math.abs(delta) < 2.4) view.yaw += delta * (1 - Math.exp(-dt * 0.9 * Math.min(1, speed / 9)));
  }
  target.copy(at).addScaledVector(player.view.up, 0.75); target.y += 0.55; target.addScaledVector(player.view.velocity, 0.03);
  view.focus.lerp(target, 1 - Math.exp(-14 * dt));
  const distance = view.distance + Math.min(2.2, player.view.velocity.length() * 0.09);
  direction.set(Math.sin(view.yaw) * Math.cos(view.pitch), -Math.sin(view.pitch), Math.cos(view.yaw) * Math.cos(view.pitch));
  let reach = distance;
  if (course.world.raycast(view.focus, direction, distance, cameraHit)) reach = Math.max(0.6, cameraHit.distance - 0.25);
  camera.position.copy(view.focus).addScaledVector(direction, reach); camera.lookAt(view.focus);
  const fov = 52 + Math.min(14, player.view.velocity.length() * 0.8);
  if (Math.abs(camera.fov - fov) > 0.05) { camera.fov += (fov - camera.fov) * (1 - Math.exp(-4 * dt)); camera.updateProjectionMatrix(); }
}
import { makeHit } from '../../physics/world';
const cameraHit = makeHit();

// ------------------------------------------------------------------ record and replay
interface Recording { version: 1; position: number[]; yaw: number; frames: InputFrame[]; cameraYaw: number[] }
let recording: Recording | null = null, playback: { data: Recording; index: number } | null = null;
const recorder = {
  start() { recording = { version: 1, position: player.view.position.toArray(), yaw: Math.atan2(-player.view.facing.x, -player.view.facing.z), frames: [], cameraYaw: [] }; playback = null; },
  stop(): Recording | null { const done = recording; recording = null; return done; },
  play(data: Recording) { recording = null; player.teleport(new Vector3().fromArray(data.position), data.yaw); playback = { data, index: 0 }; },
  get active() { return recording !== null; }, get playing() { return playback !== null; },
};

// ------------------------------------------------------------------ loop
let driver: ((time: number) => Partial<InputFrame>) | null = null, driverTime = 0, driverYaw: number | null = null, accumulator = 0;
const blank = neutralInput();
function nextInput(): InputFrame {
  if (playback) { const frame = playback.data.frames[playback.index++]; if (frame) { view.yaw = playback.data.cameraYaw[playback.index - 1] ?? view.yaw; return frame; } playback = null; }
  if (driver) { driverTime += STEP; return { ...blank, ...driver(driverTime) }; }
  return controls.frame;
}
function advance(dt: number): void {
  accumulator += dt;
  let steps = 0;
  while (accumulator >= STEP * 0.9999 && steps++ < 24) {
    accumulator -= STEP; windState.time += STEP;
    const input = nextInput(), yaw = driver && driverYaw !== null ? driverYaw : view.yaw;
    if (recording) { recording.frames.push({ ...input }); recording.cameraYaw.push(yaw); }
    course.step(STEP); player.step(STEP, input, yaw);
  }
  const alpha = Math.max(0, Math.min(1, accumulator / STEP)); // 0 shows the previous step, 1 the latest
  course.render(capturing ? 1 : alpha); player.render(capturing ? 1 : alpha, dt);
}
function draw(dt: number): void {
  updateCamera(dt);
  sun.target.position.copy(player.view.renderPosition); sun.position.copy(sun.target.position).addScaledVector(sunDirection, 40);
  overlay.update(); renderer.render(scene, camera);
}
const panel = capturing ? null : new Panel({ player, course, courseSettings, settings, overlay, recorder, step: () => { advance(STEP); draw(0); } });

if (!capturing) {
  let last = performance.now();
  renderer.setAnimationLoop((now) => {
    const real = Math.min(0.1, (now - last) / 1000); last = now;
    controls.poll(real, settings.freeCamera);
    if (controls.pressedImpulse) player.applyImpulse(new Vector3(Math.sin(view.yaw + 2), 0.35, Math.cos(view.yaw + 2)).multiplyScalar(settings.impulse));
    if (controls.pressedReset) { const s = panel!.station; player.teleport(s.position, s.yaw); view.yaw = s.yaw; }
    const dt = settings.paused ? 0 : real * settings.timeScale;
    if (dt > 0) advance(dt);
    draw(real); panel!.update(real);
  });
}

// ------------------------------------------------------------------ capture interface
const toll = {
  ready: player.ready.then(() => { draw(0); }),
  frame(dt: number) { advance(dt); draw(dt); },
  player, course, courseSettings, camera, overlay, recorder, view, settings, Vector3, windState, scene, events,
  setDriver(source: string | null, yaw: number | null = null) { driver = source ? (new Function('t', `return (${source})`) as never) : null; driverTime = 0; driverYaw = yaw; },
  setFraming(value: Framing) { framing = value; framed.set(0, 0, 0); },
  station(name: string, yaw?: number) {
    const s = course.stations.find((station) => station.name === name)!; player.teleport(s.position, yaw ?? s.yaw); view.yaw = yaw ?? s.yaw; view.focus.copy(s.position).y += 1.2; accumulator = 0;
  },
};
export type PlaygroundHandle = typeof toll;
(window as unknown as { __toll: PlaygroundHandle }).__toll = toll;

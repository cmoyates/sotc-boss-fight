import {
  ACESFilmicToneMapping,
  BackSide,
  Color,
  DirectionalLight,
  FogExp2,
  HemisphereLight,
  Mesh,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
  WebGLRenderer,
} from 'three';
import { createCameraRig, RAD2DEG } from '../../camera';
import type { InputFrame } from '../../contracts';
import { createEventBus } from '../../core/events';
import { createEmptyInputFrame, createHaptics, createInput, type InputDevice } from '../../input';
import { createPauseMenu, createSettings, type PauseSection } from '../../ui';
import { createCameraLabArena } from './arena';
import { createLabOverlays } from './overlays';
import { createScriptedPlayer, SCENARIO_START_TIMES, type LabScenarioId } from './scriptedPath';

/** Pale teal-to-peach golden afternoon sky matching docs/VISION.md. */
function createSkyDome(): Mesh {
  const geo = new SphereGeometry(900, 24, 16);
  const mat = new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    uniforms: {
      uSunDir: { value: new Vector3(-0.6, 0.3, -0.74).normalize() },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 vDir;
      uniform vec3 uSunDir;
      void main() {
        vec3 d = normalize(vDir);
        float h = clamp(d.y * 0.5 + 0.5, 0.0, 1.0);
        vec3 horizon = vec3(0.88, 0.78, 0.67);
        vec3 midSky  = vec3(0.60, 0.74, 0.77);
        vec3 zenith  = vec3(0.36, 0.50, 0.62);
        vec3 col = mix(horizon, midSky, smoothstep(0.46, 0.68, h));
        col = mix(col, zenith, smoothstep(0.68, 0.96, h));
        float sunAmt = max(dot(d, uSunDir), 0.0);
        col += vec3(0.95, 0.66, 0.38) * pow(sunAmt, 14.0) * 0.55;
        col += vec3(1.0, 0.92, 0.78) * pow(sunAmt, 240.0) * 0.9;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  return new Mesh(geo, mat);
}

const isCaptureMode = new URLSearchParams(window.location.search).has('capture');

const renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.toneMapping = ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.02;
document.body.appendChild(renderer.domElement);

const scene = new Scene();
scene.background = new Color(0xc7c9be);
scene.fog = new FogExp2(0x9ea8b0, 0.0024);
scene.add(createSkyDome());

// Late golden afternoon sun (normalize(-0.60, 0.30, -0.74)) + cool blue shadow fill
const sunDir = new Vector3(-0.6, 0.3, -0.74).normalize();
const sun = new DirectionalLight(0xffe1b8, 2.35);
sun.position.copy(sunDir).multiplyScalar(140);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.near = 10;
sun.shadow.camera.far = 320;
sun.shadow.camera.left = -90;
sun.shadow.camera.right = 90;
sun.shadow.camera.top = 90;
sun.shadow.camera.bottom = -90;
scene.add(sun);

const hemi = new HemisphereLight(0xaac2d4, 0x566475, 0.85);
scene.add(hemi);

const events = createEventBus();
const settings = createSettings({ storageKey: 'toll.cameraLab.settings.v1' });
const arena = createCameraLabArena(true);
scene.add(arena.rootGroup);

const player = createScriptedPlayer(true);
scene.add(player.view.object);

const input = createInput(renderer.domElement, { settings, autoPointerLock: false });
const haptics = createHaptics({ events, settings, getGamepad: () => input.getActiveGamepad() });
const rig = createCameraRig({
  world: arena.world,
  events,
  settings,
  aspect: window.innerWidth / window.innerHeight,
});

const overlays = createLabOverlays(rig.debugState.probes.length);
scene.add(overlays.group);
overlays.setVisible(!isCaptureMode);

let paused = false;
const pauseMenu = createPauseMenu({
  settings,
  initialDevice: input.device,
  onResume: () => {
    paused = false;
    input.setPaused(false);
  },
  onRestart: () => {
    simTime = SCENARIO_START_TIMES[scenario];
    player.reset();
    arena.update(simTime, 1 / 60);
    player.update(simTime, 1 / 60, arena.world, arena.creature);
    rig.reset(player.view, arena.creature);
    paused = false;
    input.setPaused(false);
  },
});

input.onDeviceChange((dev) => pauseMenu.setDevice(dev));
input.onPause(() => {
  paused = !paused;
  input.setPaused(paused);
  pauseMenu.setOpen(paused);
});
input.onPhotoToggle(() => {
  const next = !rig.photoMode;
  rig.setPhotoMode(next);
  if (next) {
    overlays.setVisible(false);
    pauseMenu.setOpen(false);
    paused = false;
    input.setPaused(false);
  }
});

// Apply renderScale setting live
const applyPictureSettings = () => {
  const s = settings.get();
  const baseDpr = Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(Math.max(0.5, baseDpr * s.renderScale));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
};
settings.subscribe(applyPictureSettings);
applyPictureSettings();

let scenario: LabScenarioId = 'full';
let simTime = 0;
let scriptedRunning = true;
let inputOverride: Partial<InputFrame> | null = null;

// Telemetry metrics
let maxAngleDeltaDeg = 0;
let penetrationCount = 0;
const prevForward = new Vector3(0, 0, -1);
const currForward = new Vector3(0, 0, -1);
let hasPrevForward = false;

const sampleInput = createEmptyInputFrame();

function jumpToScenario(next: LabScenarioId) {
  scenario = next;
  simTime = SCENARIO_START_TIMES[next];
  maxAngleDeltaDeg = 0;
  penetrationCount = 0;
  hasPrevForward = false;
  player.reset();
  arena.update(simTime, 1 / 60);
  player.update(simTime, 1 / 60, arena.world, arena.creature);
  const startYaw = next === 'under' ? 0 : next === 'corridor' ? 0 : Math.atan2(-player.view.facing.x, -player.view.facing.z);
  const startPitch = next === 'under' ? 58 * (Math.PI / 180) : -8 * (Math.PI / 180);
  rig.reset(player.view, arena.creature, startYaw, startPitch);
}

// Lab hotkeys (1-8 switch scenarios, O toggles probe overlays, Space pauses scripted time)
window.addEventListener('keydown', (e) => {
  if (paused) return;
  if (e.code === 'KeyO') overlays.setVisible(!overlays.visible);
  else if (e.code === 'Digit1') jumpToScenario('approach');
  else if (e.code === 'Digit2') jumpToScenario('colonnade');
  else if (e.code === 'Digit3') jumpToScenario('corridor');
  else if (e.code === 'Digit4') jumpToScenario('under');
  else if (e.code === 'Digit5') jumpToScenario('climb');
  else if (e.code === 'Digit6') jumpToScenario('hang_sweep');
  else if (e.code === 'Digit7') jumpToScenario('fall');
  else if (e.code === 'Digit8') jumpToScenario('focus');
});

window.addEventListener('resize', () => {
  rig.setAspect(window.innerWidth / window.innerHeight);
  applyPictureSettings();
});

// Initialize at t = 0
jumpToScenario('full');

function stepFrame(dt: number) {
  const safeDt = Math.max(1 / 240, Math.min(0.05, dt));

  if (paused) {
    const actions = input.pollMenuNav(safeDt);
    for (const act of actions) pauseMenu.handleNav(act);
    haptics.update(safeDt, { player: player.view, paused: true });
    renderer.render(scene, rig.camera);
    return;
  }

  input.step(safeDt, sampleInput);

  // Apply scenario-level scripted look/focus cues unless overridden or manual input arrived
  const hasUserLook = Math.hypot(sampleInput.lookX, sampleInput.lookY) > 1e-5;
  if (scenario === 'under' || (scenario === 'full' && simTime >= 22 && simTime < 29)) {
    if (!hasUserLook && !inputOverride) {
      // Gently pitch up while under the creature so we see the 85 deg low-angle framing
      if (rig.debugState.pitch < 72 * (Math.PI / 180)) {
        sampleInput.lookY = 0.55 * safeDt;
      }
    }
  }
  if (scenario === 'focus' || (scenario === 'full' && simTime >= 56.5)) {
    if (!inputOverride) sampleInput.focus = true;
  }

  if (inputOverride) {
    Object.assign(sampleInput, inputOverride);
  }

  if (rig.photoMode) {
    const rollAxis = (input.isKeyDown('KeyE') ? 1 : 0) - (input.isKeyDown('KeyQ') ? 1 : 0);
    const fovAxis = (input.isKeyDown('BracketRight') || input.isKeyDown('Equal') ? 1 : 0) -
      (input.isKeyDown('BracketLeft') || input.isKeyDown('Minus') ? 1 : 0);
    rig.updatePhoto(safeDt, sampleInput, { rollAxis, fovAxis, reset: input.isKeyDown('KeyR') });
    renderer.render(scene, rig.camera);
    return;
  }

  if (scriptedRunning) {
    simTime += safeDt;
    arena.update(simTime, safeDt, events);
    player.update(simTime, safeDt, arena.world, arena.creature, events);
  }

  rig.update(safeDt, sampleInput, player.view, arena.creature);
  player.applyFade(rig.playerFade);
  arena.creature.applyFadedParts(rig.fadedCreatureParts);
  haptics.update(safeDt, { player: player.view, paused: false });

  // Track frame-to-frame view angle delta & penetration metric
  currForward.set(0, 0, -1).applyQuaternion(rig.camera.quaternion);
  if (hasPrevForward && Math.hypot(sampleInput.lookX, sampleInput.lookY) < 1e-5) {
    const dAngle = Math.acos(Math.max(-1, Math.min(1, prevForward.dot(currForward)))) * RAD2DEG;
    if (dAngle > maxAngleDeltaDeg) maxAngleDeltaDeg = dAngle;
  }
  prevForward.copy(currForward);
  hasPrevForward = true;

  const contacts = arena.world.sphereContacts(rig.camera.position, 0.2, 0.01);
  if (contacts.count > 0 && contacts.hits[0]!.distance < -0.02) {
    penetrationCount++;
  }

  const hap = haptics.getCurrentOutput();
  overlays.update(rig.debugState, {
    scenario,
    phase: player.currentPhase,
    time: simTime,
    maxAngleDeltaDeg,
    penetrations: penetrationCount,
    hapticsStrong: hap.strong,
    hapticsWeak: hap.weak,
    photoMode: rig.photoMode,
    device: input.device,
  });

  renderer.render(scene, rig.camera);
}

// Expose deterministic capture & inspection API per tools/capture.ts
(window as unknown as Record<string, unknown>).__toll = {
  ready: Promise.resolve(),
  frame: (dt: number) => stepFrame(dt),
  setScenario: (id: LabScenarioId) => jumpToScenario(id),
  setTime: (t: number) => {
    simTime = t;
    player.reset();
    arena.update(simTime, 1 / 60);
    player.update(simTime, 1 / 60, arena.world, arena.creature);
    rig.reset(player.view, arena.creature);
  },
  setOverlay: (on: boolean) => overlays.setVisible(on),
  setPause: (on: boolean) => {
    paused = on;
    input.setPaused(on);
    pauseMenu.setOpen(on);
  },
  setPauseSection: (sec: PauseSection) => pauseMenu.setSection(sec),
  setPauseDevice: (dev: InputDevice) => pauseMenu.setDevice(dev),
  setPhotoMode: (on: boolean) => {
    rig.setPhotoMode(on);
    if (on) overlays.setVisible(false);
  },
  setInputOverride: (patch: Partial<InputFrame> | null) => {
    inputOverride = patch;
  },
  setScriptedRunning: (on: boolean) => {
    scriptedRunning = on;
  },
  getMetrics: () => ({
    time: simTime,
    phase: player.currentPhase,
    distance: rig.debugState.distance,
    desiredDistance: rig.debugState.desiredDistance,
    fov: rig.debugState.fov,
    yawDeg: rig.debugState.yaw * RAD2DEG,
    pitchDeg: rig.debugState.pitch * RAD2DEG,
    rollDeg: rig.debugState.roll * RAD2DEG,
    playerFade: rig.playerFade,
    fadedCreatureParts: [...rig.fadedCreatureParts],
    autoHelpActive: rig.debugState.autoHelpActive,
    focusWeight: rig.debugState.focusWeight,
    underCreature: rig.debugState.underCreature,
    maxAngleDeltaDeg,
    penetrationCount,
  }),
};

if (!isCaptureMode) {
  let last = performance.now();
  const loop = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    stepFrame(dt);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
} else {
  // Render initial frame immediately in capture mode
  stepFrame(1 / 60);
}

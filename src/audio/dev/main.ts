/** Mixer page: every event as a button, every piece of state as a slider, and meters. See audio.html. */
import type { GameStage, SurfaceMaterial } from '../../contracts';
import { createEventBus } from '../../core/events';
import { Engine } from '../engine';
import { SOUNDS, type SoundName } from '../soundMap';
import { MockGame, type Dials } from './mockGame';
import { SCENES, renderScene, type Solo } from './scenes';

const STAGES: GameStage[] = ['arrival', 'indifference', 'noticed', 'struggle', 'surrender', 'silence', 'choice', 'remain', 'leave'];
const GROUNDS: SurfaceMaterial[] = ['grass', 'earth', 'sand', 'rock', 'paving', 'water', 'stone', 'moss', 'bronze', 'root', 'wood', 'bone'];
const SLIDERS: [keyof Dials, number, number][] = [
  ['distance', 5, 600], ['bearing', -3.14, 3.14], ['height', 0, 64], ['playerSpeed', 0, 25], ['stamina', 0, 1], ['strain', 0, 1],
  ['awareness', 0, 1], ['distress', 0, 1], ['wind', 0, 1], ['grass', 0, 1], ['water', 0, 1],
];

const events = createEventBus();
const game = new MockGame(events);
const engine = new Engine(events);
const root = document.querySelector('main')!;

const element = <K extends keyof HTMLElementTagNameMap>(tag: K, parent: Element, text = '', className = '') => {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  parent.append(node);
  return node;
};
const section = (title: string) => {
  const box = element('section', root);
  element('h2', box, title);
  return box;
};

const start = element('button', root, 'Start audio', 'start');
start.onclick = async () => {
  start.textContent = 'Loading';
  try {
    await engine.unlock();
    start.textContent = 'Running';
    start.disabled = true;
  } catch (error) {
    start.textContent = `Could not start: ${error}`;
  }
};

const stageBox = section('Stage');
const stageButtons = STAGES.map((stage) => {
  const button = element('button', stageBox, stage);
  button.onclick = () => {
    game.dials.stage = stage;
    if (stage === 'silence' || stage === 'choice' || stage === 'leave') setSlider('wind', 0);
    if (stage === 'remain') setSlider('wind', 0.25);
  };
  return button;
});

const stateBox = section('State');
const sliders = new Map<string, HTMLInputElement>();
function addSlider(parent: Element, label: string, low: number, high: number, value: number, change: (value: number) => void) {
  const row = element('label', parent, '', 'row');
  element('span', row, label);
  const input = element('input', row);
  Object.assign(input, { type: 'range', min: String(low), max: String(high), step: String((high - low) / 200), value: String(value) });
  const out = element('output', row, value.toFixed(2));
  input.oninput = () => {
    out.textContent = Number(input.value).toFixed(2);
    change(Number(input.value));
  };
  sliders.set(label, input);
}
function setSlider(label: string, value: number) {
  const input = sliders.get(label)!;
  input.value = String(value);
  input.dispatchEvent(new Event('input'));
}
for (const [key, low, high] of SLIDERS) addSlider(stateBox, key, low, high, game.dials[key] as number, (value) => { (game.dials[key] as number) = value; });
for (const key of ['onCreature', 'walking', 'playerWalking', 'pillar', 'paused'] as const) {
  const row = element('label', stateBox, '', 'check');
  const input = element('input', row);
  input.type = 'checkbox';
  input.checked = game.dials[key];
  input.onchange = () => { game.dials[key] = input.checked; };
  element('span', row, key);
}
const groundRow = element('label', stateBox, '', 'row');
element('span', groundRow, 'ground');
const ground = element('select', groundRow);
for (const material of GROUNDS) element('option', ground, material);
ground.onchange = () => { game.dials.ground = ground.value as SurfaceMaterial; };

const eventBox = section('Events');
for (const [name, act] of Object.entries(game.actions)) element('button', eventBox, name).onclick = act;
element('button', eventBox, 'give the stays back').onclick = () => game.resetStays();

const volumes = { master: 1, music: 1, effects: 1 };
const volumeBox = section('Volumes');
for (const name of ['master', 'music', 'effects'] as const) addSlider(volumeBox, name, 0, 1, 1, (value) => { volumes[name] = value; engine.setVolumes(volumes); });

const soundBox = section('Single sounds, 15 m ahead');
for (const name of Object.keys(SOUNDS) as SoundName[]) {
  element('button', soundBox, name).onclick = () => engine.mixer?.play(name, SOUNDS[name] && 'space' in SOUNDS[name] ? { position: { x: 0, y: game.player.position.y + 2, z: -12 } } : {});
}

const monitorBox = section('Now');
const monitor = element('pre', monitorBox);

let last = performance.now();
function loop(now: number) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  frame(dt);
  requestAnimationFrame(loop);
}
let sinceMonitor = 1;
function frame(dt: number) {
  engine.update(game.step(dt));
  stageButtons.forEach((button, i) => button.classList.toggle('on', STAGES[i] === game.dials.stage));
  if ((sinceMonitor += dt) < 0.2) return;
  sinceMonitor = 0;
  const { mixer, music } = engine;
  if (!mixer || !music) {
    monitor.textContent = 'Press Start audio. Browsers only allow sound after a click.';
    return;
  }
  const { section: part, intensity, bar, levels, placeholders } = music.state;
  monitor.textContent = [
    `music     ${part}  intensity ${intensity.toFixed(2)}  bar ${bar}${placeholders ? '  (placeholder tones)' : ''}`,
    ...Object.entries(levels).map(([id, level]) => `  ${id.padEnd(12)}${'#'.repeat(Math.round((level as number) * 30))}`),
    `contact   ${mixer.contact.toFixed(2)}   inside chest ${mixer.insideChest.toFixed(2)}   life ${mixer.life.toFixed(2)}   duck music ${mixer.ducking.value('music', mixer.context.currentTime).toFixed(1)} wind ${mixer.ducking.value('world', mixer.context.currentTime).toFixed(1)} dB`,
    `voices    ${mixer.activeVoices}`,
    ...mixer.activeSounds().map((name) => `  ${name}`),
  ].join('\n');
}

const scenes = {
  names: Object.keys(SCENES),
  /** Render a scene through the real graph and hand it back as base64 float32 stereo, for tools/audio/renderScenes.ts. */
  async render(name: string, solo?: Solo) {
    const { channels, rate, log } = await renderScene(name, solo);
    const interleaved = new Float32Array(channels[0]!.length * 2);
    for (let i = 0; i < channels[0]!.length; i++) {
      interleaved[i * 2] = channels[0]![i]!;
      interleaved[i * 2 + 1] = channels[1]![i]!;
    }
    const bytes = new Uint8Array(interleaved.buffer);
    let text = '';
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return { base64: btoa(text), rate, log };
  },
};
(window as unknown as Record<string, unknown>).__toll = { ready: Promise.resolve(), frame, engine, game, scenes };
if (!new URLSearchParams(location.search).has('capture')) requestAnimationFrame(loop);

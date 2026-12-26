import { WebGLRenderer } from 'three';
import type { GameStage } from './contracts';
import { windState } from './core/wind';
import { Game } from './game/game';
import { showLoading } from './ui/loading';
import { loadValley } from './world/valley';

const development = import.meta.env.DEV, parameters = new URLSearchParams(location.search), capture = development && parameters.has('capture');
const loading = capture ? null : showLoading();
const renderer = new WebGLRenderer({ antialias: false, alpha: false, powerPreference: 'high-performance', stencil: false, depth: false });
document.body.prepend(renderer.domElement);

const valley = await loadValley();
const game = new Game(renderer, valley, {
  capture, places: { spawn: valley.spawn, spawnYaw: valley.spawnYaw }, circuit: valley.layout.circuit, obstacles: valley.layout.obstacles, roosts: valley.layout.birds, practiceStay: valley.layout.practiceStay,
});
const frame = (dt: number) => game.frame(dt);
// A capture waits for the scanned surfaces and undergrowth; a player starts without them and they fade/grow in.
const ready = game.load().then(() => (capture ? Promise.all([game.stage.scans.load(true), game.stage.loadAfterStart(true)]) : undefined));
if (development) {
  Object.assign(window as never, { __toll: { ready, frame, game, windState, stage: game.stage } });
  // Arrive at a later part of the encounter: /?stage=struggle, surrender, silence or choice. With &drawn=knee,shoulder the struggle is at its worst.
  const stage = parameters.get('stage') as GameStage | null;
  if (stage) void ready.then(() => game.encounter.jump(stage, parameters.get('drawn')?.split(',') as never));
}

if (!capture) {
  await ready;
  // Two hidden frames compile every shader, so the first visible one does not stutter.
  frame(1 / 60); frame(1 / 60);
  loading!.finish(); game.fadeIn(3.2); void game.stage.scans.load(false); void game.stage.loadAfterStart(false);
  let last = performance.now();
  renderer.setAnimationLoop((now: number) => { frame(Math.min(0.1, (now - last) / 1000)); last = now; });
}

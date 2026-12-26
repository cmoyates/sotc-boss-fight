import { WebGLRenderer } from 'three';
import { windState } from './core/wind';
import { Game } from './game/game';
import { loadValley } from './world/valley';

const capture = new URLSearchParams(location.search).has('capture');
const renderer = new WebGLRenderer({ antialias: false, alpha: false, powerPreference: 'high-performance', stencil: false, depth: false });
document.body.append(renderer.domElement);

const valley = await loadValley();
const game = new Game(renderer, valley, {
  capture, places: { spawn: valley.spawn, spawnYaw: valley.spawnYaw }, circuit: valley.layout.circuit, obstacles: valley.layout.obstacles,
});
const frame = (dt: number) => game.frame(dt);
const ready = game.load();
Object.assign(window as never, { __toll: { ready, frame, game, windState, stage: game.stage } });

if (!capture) {
  await ready;
  let last = performance.now();
  renderer.setAnimationLoop((now: number) => { frame(Math.min(0.1, (now - last) / 1000)); last = now; });
}

import { Vector3, WebGLRenderer } from 'three';
import { windState } from './core/wind';
import { Game } from './game/game';
import { placeholderTerrain } from './world/placeholderTerrain';

const capture = new URLSearchParams(location.search).has('capture');
const renderer = new WebGLRenderer({ antialias: false, alpha: false, powerPreference: 'high-performance', stencil: false, depth: false });
document.body.append(renderer.domElement);

const data = placeholderTerrain(), spawn = new Vector3(12, 0, 218);
spawn.y = data.source.height(spawn.x, spawn.z);
const game = new Game(renderer, data, { capture, places: { spawn, spawnYaw: 0 } });
const frame = (dt: number) => game.frame(dt);
const ready = game.load();
Object.assign(window as never, { __toll: { ready, frame, game, windState, stage: game.stage } });

if (!capture) {
  await ready;
  let last = performance.now();
  renderer.setAnimationLoop((now: number) => { frame(Math.min(0.1, (now - last) / 1000)); last = now; });
}

import { PerspectiveCamera, WebGLRenderer } from 'three';
import { windState } from './core/wind';
import { placeholderTerrain } from './world/placeholderTerrain';
import { Stage } from './world/stage';

const capture = new URLSearchParams(location.search).has('capture');
const renderer = new WebGLRenderer({ antialias: false, alpha: false, powerPreference: 'high-performance', stencil: false, depth: false });
document.body.append(renderer.domElement);

const camera = new PerspectiveCamera(50, innerWidth / innerHeight, 0.2, 16000);
camera.position.set(18, 28, 232);
camera.lookAt(30, 22, 0);

const stage = new Stage(renderer, placeholderTerrain());
const resize = () => { camera.aspect = innerWidth / innerHeight; stage.pipeline.resize(innerWidth, innerHeight, capture ? 1 : Math.min(devicePixelRatio, 1.5)); };
addEventListener('resize', resize);
resize();

const frame = (dt: number) => { windState.time += dt; stage.render(camera, dt); };
const ready = stage.load();
Object.assign(window as never, { __toll: { ready, frame, stage, camera, windState } });

if (!capture) {
  await ready;
  let last = performance.now();
  renderer.setAnimationLoop((now: number) => { frame(Math.min(0.05, (now - last) / 1000)); last = now; });
}

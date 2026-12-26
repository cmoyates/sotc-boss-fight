import { Scene, WebGLRenderer, Vector3 } from 'three';
import type { CaptureContext } from '../../tools/capture';
import { createCameraRig } from '../../src/camera';
import { loadSculpt } from '../../src/core/tmsh';
import { stage } from '../../src/dev/creature/stage';
import { createEmptyInputFrame } from '../../src/input';
import { World } from '../../src/physics/world';
import { dt } from './fixture';
import { moves, pose, viewpoints } from './tells';

// bun tools/capture.ts --url 'http://127.0.0.1:5202/creature.html?capture' --scenario tests/creature/tellCapture.ts --size 2688x1112 --out progress/creature-tells
export default async function capture({ page, shot, out }: CaptureContext) {
  await page.evaluate("import('/tests/creature/tellCapture.ts').then(module => module.sheet())");
  await shot(out + '.png');
}

export async function sheet() {
  const parts = await loadSculpt('/assets/creature/tenor.tmsh.gz');
  const scene = new Scene(), lab = stage(scene, new World());
  const renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(432, 288);
  const board = document.createElement('canvas');
  board.width = 2688;
  board.height = 1112;
  const context = board.getContext('2d')!;
  context.fillStyle = '#1c2426';
  context.fillRect(0, 0, board.width, board.height);
  context.font = '17px monospace';
  context.fillStyle = '#ffefd6';
  const input = createEmptyInputFrame();
  const samples = [0, 48, 156];
  const views = Object.keys(viewpoints) as Array<keyof typeof viewpoints>;
  for (const [column, view] of views.entries()) {
    const left = 114 + column * 642;
    context.fillText(view === 'front' ? '25 m in front' : view, left, 26);
    for (const [index, tick] of samples.entries()) context.fillText((tick * dt).toFixed(2) + ' s', left + index * 210, 56);
    for (const [row, move] of moves.entries()) {
      const top = 74 + row * 172;
      const { creature, player, update, world, events } = pose(move, view);
      creature.attachParts(parts);
      scene.add(creature.view.object);
      const rig = createCameraRig({ world, events, aspect: 1.5 });
      player.renderPosition.copy(player.position);
      const rear = view === 'back' || view === 'yoke';
      rig.reset(player, creature.view, rear ? -2.48 : view === 'thigh' ? -0.66 : 0, view === 'front' ? 0.48 : 0.18);
      for (let tick = 0; tick < 156; tick++) rig.update(dt, input, player, creature.view);
      const last = new Vector3(), acceleration = new Vector3(), change = new Vector3();
      if (!column) context.fillText(move, 14, top + 76);
      for (let tick = 0; tick <= samples[2]; tick++) {
        if (tick) {
          creature.step(dt);
          update();
          player.renderPosition.copy(player.position);
          player.support?.frame?.velocityAt(player.position, player.velocity);
          acceleration.lerp(change.subVectors(player.velocity, last).divideScalar(dt), 1 - Math.exp(-22 * dt));
          last.copy(player.velocity);
          rig.update(dt, input, player, creature.view);
        }
        const index = samples.indexOf(tick);
        if (index < 0) continue;
        creature.render(1, dt);
        lab.player.position.copy(player.position);
        lab.follow(creature.view.centreOfMass, rig.camera.position);
        renderer.render(scene, rig.camera);
        const x = left + index * 210;
        context.drawImage(renderer.domElement, x, top, 207, 138);
        if (column) context.fillText(acceleration.length().toFixed(1) + ' m/s²', x, top + 158);
      }
      scene.remove(creature.view.object);
      rig.dispose();
      creature.dispose();
    }
  }
  document.body.replaceChildren(board);
  renderer.dispose();
}

import { Box3, Color, Mesh, MeshBasicMaterial, PerspectiveCamera, Scene, Vector3, WebGLRenderer } from 'three';
import { loadSculpt } from '../../src/core/tmsh';
import { studies, study } from './studies';
import index from '../../public/assets/creature/index.json';

// Same perspective lens in every panel. The distant studies retain their actual screen size.
export async function sheets() {
  const parts = await loadSculpt('/assets/creature/tenor.tmsh.gz');
  const side = 320;
  const renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(side, side);
  const ink = new MeshBasicMaterial({ color: 0 });
  const camera = new PerspectiveCamera(76, 1, 0.5, 700);
  const distances = [500, 200, 60];
  const sheets = distances.map(distance => {
    const canvas = document.createElement('canvas');
    canvas.width = 6 * side;
    canvas.height = 4 * 360;
    canvas.id = 'sheet' + distance;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = 'black';
    context.font = '18px monospace';
    context.textAlign = 'center';
    return context;
  });
  for (const [slot, entry] of studies.entries()) {
    const [mood, , stay] = entry;
    const { creature, rig, gait } = study(entry);
    const scene = new Scene();
    scene.background = new Color(0xffffff);
    scene.add(rig.object);
    for (const joint of rig.ordered) joint.mesh.visible = false;
    for (const [name, info] of Object.entries(index.parts)) {
      const geometry = parts.get(name);
      if (!geometry || !rig.bones[info.bone] || name === 'stay' || name.startsWith('lid')) continue;
      rig.bones[info.bone].node.add(new Mesh(geometry, ink));
    }
    const target = new Box3().setFromObject(scene).getCenter(new Vector3());
    const offset = gait.forward.clone().multiplyScalar(0.9).addScaledVector(gait.lateral, 0.44).normalize();
    for (const [column, distance] of distances.entries()) {
      camera.position.copy(target).addScaledVector(offset, distance);
      camera.lookAt(target);
      renderer.render(scene, camera);
      const context = sheets[column];
      const x = slot % 6 * side, y = Math.floor(slot / 6) * 360;
      context.drawImage(renderer.domElement, x, y);
      context.fillText((stay ? 'drawn ' + stay : mood) + ' / ' + distance + ' m', x + 160, y + 342);
    }
    creature.dispose();
  }
  renderer.dispose();
  document.body.replaceChildren(...sheets.map(context => context.canvas));
}

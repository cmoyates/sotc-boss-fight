import layout from '../../public/assets/layout.json';
import { loadTerrain } from '../../src/world/terrainData';
import { loadSculpt } from '../../src/core/tmsh';
import { createCreature } from '../../src/creature';
import { World } from '../../src/physics/world';
import { dt, fixture } from './fixture';
import { Group } from 'three';

const world = new World();
world.terrain = (await loadTerrain(new URL('../../public/assets/terrain/', import.meta.url).href)).source;
const { player, events } = fixture();
player.position.set(18, 26, 232);
player.headPosition.copy(player.position).y += 1.7;
const creature = createCreature({ world, events, scene: new Group(), player: () => player,
  circuit: layout.circuit, obstacles: layout.obstacles });
creature.attachParts(await loadSculpt(new URL('../../public/assets/creature/tenor.tmsh.gz', import.meta.url).href));
const { brain, gait } = creature.debug;
let last = 0, longest = 0;
function log(action: string) {
  longest = Math.max(longest, brain.time - last);
  last = brain.time;
  console.log(brain.time.toFixed(1), action, Math.round(gait.centre.x), Math.round(gait.centre.z));
}
events.on('creature/mood', ({ to }) => log(to));
events.on('creature/toll', ({ strength }) => { if (strength > 0.7) log('strike'); });
log('patrol');
for (let tick = 0; tick < 300 / dt; tick++) creature.step(dt);
log('end');
console.log('Longest gap', longest.toFixed(1), 'seconds');

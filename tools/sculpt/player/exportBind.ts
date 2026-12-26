/** Writes the bind-pose joint positions so the sculpture and the skeleton can never disagree. bun tools/sculpt/player/exportBind.ts */
import { BIND_RIG, BONE_NAMES } from '../../../src/player/skeleton';
const joints = Object.fromEntries(BONE_NAMES.map((name, i) => [name, BIND_RIG.position[i]!.toArray().map((v) => +v.toFixed(5))]));
await Bun.write(new URL('./bind.json', import.meta.url).pathname, JSON.stringify(joints, null, 1) + '\n');

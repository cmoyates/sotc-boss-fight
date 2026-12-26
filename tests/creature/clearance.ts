import { Matrix4 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { loadSculpt } from '../../src/core/tmsh';
import { studies, study } from './studies';

const sculpt = await loadSculpt(new URL('../../public/assets/creature/tenor.tmsh.gz', import.meta.url).href);
const solids = [...sculpt].filter(([name]) => name.endsWith('#c')).map(([key, geometry]) => {
  const bvh = new MeshBVH(geometry);
  geometry.boundsTree = bvh;
  return { name: key.slice(0, -2), geometry, bvh };
});
const relative = new Matrix4();
for (const entry of studies) {
  const contacts = new Map<string, number>();
  const { creature } = study(entry, ({ rig }) => {
    for (const arm of solids) {
      if (!/^(hand|forearm|upperArm|finger|thumb)/.test(arm.name)) continue;
      const joint = rig.bones[arm.name];
      for (const other of solids) {
        if (!/^(head|yoke|bell|chest|spine|thigh|shin|foot|toes|pelvis|hand|forearm|upperArm)/.test(other.name)) continue;
        if (/^(hand|forearm|upperArm)/.test(other.name) && arm.name.at(-1) === other.name.at(-1)) continue;
        if (arm.name.startsWith('upperArm') && other.name === 'chest') continue; // shoulder socket
        const target = rig.bones[other.name];
        relative.multiplyMatrices(joint.frame.inverse, target.frame.matrix);
        if (arm.bvh.intersectsGeometry(other.geometry, relative)) {
          const key = arm.name + '/' + other.name;
          contacts.set(key, (contacts.get(key) ?? 0) + 1);
        }
      }
    }
  });
  console.log(entry[2] ?? entry[0], ...[...contacts].map(([pair, count]) => pair + '=' + (count / 20).toFixed(1)));
  creature.dispose();
}

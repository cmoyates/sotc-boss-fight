/** bun recordCritters.ts out.json */
import { Vector3 } from 'three';
import { Critters, HARE_POSE_SIZE } from '../../../src/world/wildlife/critters';
import { createValley, DT, resetWind, valleyHeight } from '../puppet';

resetWind();
const critters = new Critters(createValley()), player = new Vector3(critters.harePosition[0] - 25, 0, critters.harePosition[2] + 55);
const hares: number[][] = [], pose: number[][] = [], walker: number[][] = [], insects: Record<string, number[][]> = {}, fish: number[][] = [], dragonflies: number[][] = [];
const serial = new Int32Array(40); const was = new Uint8Array(40);
for (let i = 0; i < 120 * 30; i++) {
  const dx = critters.harePosition[0] - player.x, dz = critters.harePosition[2] - player.z, d = Math.hypot(dx, dz);
  player.x += (dx / d) * 5 * DT; player.z += (dz / d) * 5 * DT; player.y = valleyHeight(player.x, player.z);
  if (i === 120 * 8) critters.ripple(new Vector3(critters.fishPosition[0] + 1, 0, critters.fishPosition[2]), 1);
  critters.update(DT, player);
  if (i % 4 === 0) hares.push([...critters.harePosition, ...critters.hareState]);
  if (i % 12 === 0) { walker.push([player.x, player.z]); }
  if (critters.hareSpeed[0] > 11 && pose.length < 90) pose.push([...critters.harePose.slice(0, HARE_POSE_SIZE)]);
  if (i > 120 * 7.5 && i < 120 * 11 && i % 4 === 0) fish.push([...critters.fishPosition]);
  if (i < 120 * 15 && i % 3 === 0) dragonflies.push([...critters.dragonflyPosition.slice(0, 3)]);
  critters.insectActive.forEach((a, k) => {
    if (a && !was[k]) serial[k]++; was[k] = a;
    if (a && i % 3 === 0) (insects[`${k}-${serial[k]}-${critters.insectKind[k]}`] ??= []).push([critters.insectPosition[k * 3], critters.insectPosition[k * 3 + 1] - valleyHeight(critters.insectPosition[k * 3], critters.insectPosition[k * 3 + 2]), critters.insectPosition[k * 3 + 2]]);
  });
}
await Bun.write(process.argv[2], JSON.stringify({ hares, pose, walker, insects, fish, dragonflies }));

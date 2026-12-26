import type { CaptureContext } from '../capture';

/**
 * Plays the game with simulated input only: run to the creature's left foot, jump, hold grip and climb.
 * Prints a trace of what the body was doing so a failed attempt can be understood without watching it.
 */
export default async ({ page, record, shot, out }: CaptureContext) => {
  await page.evaluate(() => {
    const { game } = (window as any).__toll;
    const Vector3 = game.player.view.position.constructor;
    // Start on the meadow a short run from the creature, facing it, so the clip is about the approach and the climb.
    const pelvis = game.creature.view.boneMatrix('pelvis').elements, { physics } = game.stage, start = new Vector3();
    for (let i = 0; i < 24; i++) {
      const angle = i * 0.2618, dry = [15, 28, 42].every((r) => physics.waterHeight(pelvis[12] + Math.sin(angle) * r, pelvis[14] + Math.cos(angle) * r) === -Infinity);
      if (!dry) continue;
      start.set(pelvis[12] + Math.sin(angle) * 42, 0, pelvis[14] + Math.cos(angle) * 42); start.y = physics.terrainHeight(start.x, start.z);
      game.placePlayer(start, angle, 0.25); break;
    }
    const trace: string[] = []; (window as any).__trace = trace;
    let last = '', highest = 0;
    game.autopilot = (input: any) => {
      const view = game.player.view, p = view.position;
      const foot = game.creature.view.boneMatrix('footL').elements;
      const dx = foot[12] - p.x, dz = foot[14] - p.z, distance = Math.hypot(dx, dz), held = view.mode === 'climb' || view.mode === 'hang';
      const yaw = game.rig.yaw, forward = (dx * -Math.sin(yaw) + dz * -Math.cos(yaw)) / distance, right = (dx * Math.cos(yaw) - dz * Math.sin(yaw)) / distance;
      input.moveX = held ? 0 : right; input.moveY = held ? 1 : forward; input.sprint = !held && distance > 12;
      input.grip = distance < 9 || held; input.jump = !held && distance < 7.5 && view.mode === 'ground' && Math.floor(game.time * 2) % 2 === 0;
      highest = Math.max(highest, view.heightAboveGround);
      if (view.mode !== last) { last = view.mode; trace.push(`${game.time.toFixed(2)}s ${view.mode} on ${view.support?.frame?.id ?? 'ground'} height ${view.heightAboveGround.toFixed(1)} foot ${distance.toFixed(1)} mood ${game.creature.view.mood}`); }
      (window as any).__highest = highest;
    };
  });
  await record(`${out}.mp4`, 10);
  await shot(`${out}-end.png`);
  console.log(await page.evaluate(() => [...(window as any).__trace, `highest ${(window as any).__highest.toFixed(1)} m`].join('\n')));
};

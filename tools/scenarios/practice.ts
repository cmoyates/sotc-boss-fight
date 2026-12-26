import type { CaptureContext } from '../capture';
/** The first two minutes as a bot plays them: turn to the mossy stone beside the palm, climb it, draw the stay, see what answers. */
export default async ({ page, record, frames, shot, out }: CaptureContext) => {
  await frames(20); await shot(`${out}-0-start.png`);
  await page.evaluate(() => {
    const { game } = (window as any).__toll, socket = game.options.practiceStay.position as number[]; (window as any).__trace = [];
    let last = '';
    game.autopilot = (input: any) => {
      const view = game.player.view, p = view.position, dx = socket[0]! - p.x, dz = socket[2]! - p.z, distance = Math.hypot(dx, dz), done = game.encounter.practice.stay.progress >= 1;
      const yaw = game.rig.yaw, held = view.mode === 'climb' || view.mode === 'hang';
      input.moveX = done || held ? 0 : (dx * Math.cos(yaw) - dz * Math.sin(yaw)) / distance; input.moveY = done ? 0 : held ? 1 : (dx * -Math.sin(yaw) + dz * -Math.cos(yaw)) / distance;
      input.grip = !done && distance < 4.5; input.jump = false;
      if (view.mode !== last) { last = view.mode; (window as any).__trace.push(`${game.time.toFixed(1)}s ${view.mode} at ${p.toArray().map((v: number) => v.toFixed(1))} distance ${distance.toFixed(1)}`); }
    };
  });
  await record(`${out}.mp4`, 24);
  await shot(`${out}-1-end.png`);
  console.log(await page.evaluate(() => { const { game } = (window as any).__toll; return [...(window as any).__trace, `creature at ${game.creature.view.boneMatrix('pelvis').elements.slice(12, 15).map((v: number) => v.toFixed(0))}`, `progress ${game.encounter.practice.stay.progress.toFixed(2)} creature ${game.creature.view.mood}`].join('\n'); }));
};

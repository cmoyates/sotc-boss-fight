import type { CaptureContext } from '../capture';
/** Plays the opening at different frame rates with the same bot. The outcome has to be the same, and the drawn body must never jump. RATE=24|60|144|uneven */
export default async ({ page }: CaptureContext) => {
  const rate = process.env.RATE ?? '60';
  const result = await page.evaluate((rate) => {
    const toll = (window as any).__toll, { game } = toll, socket = game.options.practiceStay.position as number[]; let drawn = -1, climbed = -1, seed = 7;
    game.autopilot = (input: any) => {
      const view = game.player.view, p = view.position, dx = socket[0]! - p.x, dz = socket[2]! - p.z, distance = Math.hypot(dx, dz), done = game.encounter.practice.stay.progress >= 1, yaw = game.rig.yaw, held = view.mode === 'climb' || view.mode === 'hang';
      if (held && climbed < 0) climbed = game.time; if (done && drawn < 0) drawn = game.time;
      input.moveX = done || held ? 0 : (dx * Math.cos(yaw) - dz * Math.sin(yaw)) / distance; input.moveY = done ? 0 : held ? 1 : (dx * -Math.sin(yaw) + dz * -Math.cos(yaw)) / distance; input.grip = !done && distance < 4.5;
    };
    let highestStep = 0, t = 0, mode = game.player.view.mode; const jumps: string[] = [];
    while (t < 22 && drawn < 0) { seed = (seed * 16807) % 2147483647; const dt = rate === 'uneven' ? 0.006 + 0.05 * (seed / 2147483647) ** 3 : 1 / Number(rate), before = game.player.view.renderPosition.clone(); toll.frame(dt); t += dt; const now = game.player.view.mode, step = before.distanceTo(game.player.view.renderPosition); if (step > 0.25 + dt * 14) jumps.push(game.time.toFixed(2) + 's ' + mode + ' to ' + now + ': ' + step.toFixed(2) + ' m'); mode = now; highestStep = Math.max(highestStep, before.distanceTo(game.player.view.renderPosition) / dt); }
    return { rate, climbed: +climbed.toFixed(2), drawn: +drawn.toFixed(2), fastest: +highestStep.toFixed(1), jumps };
  }, rate);
  console.log(JSON.stringify(result));
};

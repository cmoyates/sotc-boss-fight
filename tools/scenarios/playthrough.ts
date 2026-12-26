import type { CaptureContext } from '../capture';

/**
 * A bot that plays the whole game with controller-like input: practice stay, knee, shoulder, crown, tongue, then an ending.
 * The simulation is stepped without drawing, so ten minutes of play take about a minute. A still is drawn now and then.
 *
 *   BRACE=0 (a bot that never holds still while it is shaken)
 *   LIMIT=900 (game seconds)  STILLS=45 (seconds between stills)  ENDING=remain|leave  ORDER=knee,shoulder,crown  FROM=knee
 */
export default async ({ page, shot, out }: CaptureContext) => {
  const limit = Number(process.env.LIMIT ?? 900), stills = Number(process.env.STILLS ?? 45);
  await page.evaluate(({ order, ending, from, brace }) => {
    const toll = (window as any).__toll, { game } = toll, { player, creature, encounter, rig } = game, V = player.view.position.constructor;
    const target = new V(), socket = new V(), foot = new V(), away = new V(), before = new V();
    const bot = { yaw: 0, log: [] as string[], falls: 0, thrown: 0, mode: '', idle: 0, side: 1, sideTime: 0, stage: '', rest: false, highest: 0, checkTime: 0, best: Infinity, stuck: 0, milestones: [] as string[], onBody: false, done: false, alarm: 0, tense: false, spent: false };
    (window as any).__bot = bot;
    Object.defineProperty(rig, 'yaw', { get: () => bot.yaw, configurable: true });
    const say = (text: string) => bot.log.push(`${game.time.toFixed(0)}s ${text}`);
    game.events.on('player/gripLost', (e: any) => { bot.thrown++; say(`grip lost: ${e.cause} on ${player.view.support?.frame?.id} during ${creature.view.mood}`); });
    game.events.on('creature/stayDrawn', (e: any) => bot.milestones.push(`${game.time.toFixed(0)}s drew ${e.name}`));
    game.events.on('game/stage', (e: any) => bot.milestones.push(`${game.time.toFixed(0)}s stage ${e.stage}`));
    if (from) { const names = order.slice(0, order.indexOf(from)); encounter.practice.stay.progress = 1; for (const name of names) { encounter.stays.find((s: any) => s.name === name).progress = 1; creature.setDrawn(name); } }
    const turn = (goal: number, rate: number, dt: number) => { let d = goal - bot.yaw; d -= Math.PI * 2 * Math.round(d / (Math.PI * 2)); bot.yaw += d * (1 - Math.exp(-rate * dt)); };
    const current = () => {
      if (encounter.practice && encounter.practice.stay.progress < 1) return encounter.practice.stay;
      if (encounter.stage === 'surrender') return encounter.tongueOffered ? encounter.tongue : null;
      return order.map((name: string) => encounter.stays.find((s: any) => s.name === name)).find((s: any) => s.progress < 1) ?? null;
    };
    game.autopilot = (input: any, dt: number) => {
      const view = player.view, p = view.position, { mode } = view, held = mode === 'climb' || mode === 'hang', support = view.support?.frame ?? null;
      Object.assign(input, { moveX: 0, moveY: 0, lookX: 0, lookY: 0, jump: false, grip: false, slide: false, sprint: false, focus: false, interact: false });
      const onBody = held || mode === 'draw' || mode === 'vault' ? true : mode === 'ground' ? support !== null : bot.onBody;
      if (bot.onBody && !onBody) { bot.falls++; say(`back on the ground from ${bot.highest.toFixed(0)} m during ${creature.view.mood}`); bot.highest = 0; }
      bot.onBody = onBody; if (onBody) bot.highest = Math.max(bot.highest, p.y);
      if (mode !== bot.mode) bot.mode = mode;
      const stay = current(), walkTo = (goal: any, sprint = 8) => {
        const dx = goal.x - p.x, dz = goal.z - p.z, flat = Math.hypot(dx, dz); turn(Math.atan2(-dx, -dz), 4, dt); input.moveY = 1; input.moveX = bot.side * (bot.sideTime > 0 ? 0.9 : 0); input.sprint = flat > sprint; return flat;
      };
      bot.sideTime -= dt;
      // A person notices the shaking a third of a second late, holds still, and goes on a third of a second after it has passed.
      const shaking = player.controller.shaken > 0.25; bot.alarm = shaking === bot.tense ? 0 : bot.alarm + dt;
      if (bot.alarm > 0.33) { bot.tense = shaking; bot.alarm = 0; }
      const calm = !brace || !bot.tense;
      if (encounter.stage === 'choice' || encounter.stage === 'remain') {
        if (ending === 'leave') { walkTo(game.options.places.spawn, 6); if (bot.stuck > 1) { input.jump = Math.floor(game.time * 2) % 2 === 0; input.grip = true; } }
        else { foot.setFromMatrixPosition(creature.view.boneMatrix('bell')); const flat = Math.hypot(foot.x - p.x, foot.z - p.z); if (flat > 7) walkTo(foot, 14); else input.interact = game.time % 1 < 0.2; }
        progress(p.distanceTo(ending === 'leave' ? game.options.places.spawn : foot), dt); return;
      }
      if (!stay) { foot.setFromMatrixPosition(creature.view.boneMatrix('pelvis')); if (!onBody && Math.hypot(foot.x - p.x, foot.z - p.z) > 45) walkTo(foot); return; }
      socket.copy(stay.localPosition); if (stay.frame) socket.applyMatrix4(stay.frame.matrix);
      target.copy(socket).sub(p); target.y -= 1.1;
      if (stay.name === 'practice') { const flat = walkTo(socket, 99); if (held) turn(bot.yaw, 1, dt); input.grip = flat < 4.5; input.moveX = 0; if (flat < 0.8 && mode === 'ground') input.moveY = 0; return; }
      if (mode === 'draw') { input.grip = true; if (view.stamina < 0.25) bot.spent = true; if (view.stamina > 0.6) bot.spent = false; input.moveY = calm && !bot.spent ? 1 : 0; return; }
      if (stay.name === 'tongue') {
        // Walk to the open hand, stand still in the palm while it lifts, then take hold.
        if (target.length() < 2) { input.grip = true; return; }
        const palm = creature.view.boneMatrix('handR'); foot.set(0, -4.9, 3.75).applyMatrix4(palm); before.set(-9, -4.9, 3.75).applyMatrix4(palm);
        const inHand = /^(hand|finger|thumb).*R$/.test(support?.id ?? ''), flat = Math.hypot(foot.x - p.x, foot.z - p.z);
        if (!inHand && flat > 7.5) { const away = walkTo(before, 12); if (away > 1.5) { progress(away, dt); return; } }
        if (inHand && flat < 1.6) return;
        walkTo(foot, 12); input.moveY = flat < 3 ? 0.5 : 1; input.jump = !inHand && bot.stuck > 0 && mode === 'ground' && Math.floor(game.time * 2) % 2 === 0; progress(flat, dt); return;
      }
      if (!onBody) {
        // Run at whichever limb is planted and near, then grab it.
        let nearest = Infinity;
        for (const bone of ['footL', 'footR', ...(stay.name === 'tongue' ? ['handL', 'handR', 'shinL', 'shinR'] : [])]) { away.setFromMatrixPosition(creature.view.boneMatrix(bone)); const d = away.distanceTo(p); if (d < nearest) { nearest = d; foot.copy(away); } }
        const flat = walkTo(foot); input.grip = flat < 9; input.jump = (flat < 7.5 || bot.stuck > 1) && mode === 'ground' && Math.floor(game.time * 2) % 2 === 0; progress(flat, dt); return;
      }
      // On the body: rest where there is a floor, otherwise go for the stay by the straightest line.
      if (mode === 'ground' && view.stamina < 0.8) bot.rest = true; if (view.stamina > 0.93 || mode !== 'ground') bot.rest = false;
      if (bot.rest) { input.grip = false; return; }
      const flat = Math.hypot(target.x, target.z), right = target.x * Math.cos(bot.yaw) - target.z * Math.sin(bot.yaw);
      if (held) { const n = view.support?.normal; if (n && Math.hypot(n.x, n.z) > 0.3) turn(Math.atan2(n.x, n.z), 2.5, dt); }
      else if (flat > 1) turn(Math.atan2(-target.x, -target.z), 4, dt);
      input.grip = view.stamina > 0.06; input.moveY = held ? Math.max(-0.7, Math.min(1, target.y * 0.8)) : flat > 1.4 || target.y > 1 ? 1 : 0; input.moveX = held ? Math.max(-0.8, Math.min(0.8, right * 0.5)) : 0;
      if (bot.sideTime > 0) { input.moveX = bot.side; input.moveY = 1; }
      if (held && !calm) input.moveX = input.moveY = 0;
      if (mode === 'ground' && bot.stuck > 1) input.jump = Math.floor(game.time * 1.5) % 2 === 0;
      progress(target.length(), dt);
    };
    /** Every four seconds without getting nearer, try the other way round. */
    const progress = (distance: number, dt: number) => {
      bot.checkTime += dt; if (distance < bot.best - 0.8) { bot.best = distance; bot.checkTime = 0; bot.stuck = 0; }
      if (bot.checkTime > 4) { bot.checkTime = 0; bot.stuck++; bot.side = -bot.side; bot.sideTime = 1.2 + 0.8 * Math.min(4, bot.stuck); bot.best = distance; }
    };
    (window as any).__advance = (seconds: number) => {
      const started = performance.now(), steps = Math.round(seconds * 120); let moment = '';
      const count = bot.milestones.length;
      for (let i = 0; i < steps; i++) {
        game.step(1 / 120); if (i % 4 === 3) { encounter.render(1 / 30, game.stage.pipeline.sky); game.ruin.destruction.bodies.clearEvents(); }
        if (encounter.finished) { bot.done = true; break; }
        if (bot.milestones.length !== count) { moment = bot.milestones[bot.milestones.length - 1]!; break; }
      }
      const v = player.view, stay = current(); before.copy(v.position);
      const text = `${game.time.toFixed(0)}s ${encounter.stage}/${creature.view.mood} ${v.mode} on ${v.support?.frame?.id ?? 'earth'} at ${before.toArray().map((n: number) => n.toFixed(0))} stamina ${v.stamina.toFixed(2)} for ${stay?.name ?? '-'} ${stay ? target.length().toFixed(1) : ''} m, stuck ${bot.stuck}, ${((performance.now() - started) / Math.max(1, steps)).toFixed(2)} ms/step`;
      return { text, moment, done: bot.done, time: game.time, log: bot.log.splice(0) };
    };
  }, { order: (process.env.ORDER ?? 'knee,shoulder,crown').split(','), ending: process.env.ENDING ?? 'remain', from: process.env.FROM ?? '', brace: process.env.BRACE !== '0' });
  const wall = performance.now(); let time = 0, lastStill = 0, index = 0;
  while (time < limit && performance.now() - wall < 100_000) {
    const result = await page.evaluate(() => (window as any).__advance(15)); time = result.time;
    for (const line of result.log) console.log('   ', line);
    console.log(result.moment ? `** ${result.moment} | ${result.text}` : result.text);
    if (result.moment || time - lastStill > stills) {
      lastStill = time;
      await page.evaluate(() => { const { game } = (window as any).__toll; game.player.render(1, 0); game.creature.render(1, 0); game.rig.reset(game.player.view, game.creature.view, (window as any).__bot.yaw, 0.1); game.stage.pipeline.cut(); const step = game.step; game.step = () => {}; for (let i = 0; i < 12; i++) game.frame(1 / 60); game.step = step; });
      await shot(`${out}-${String(index++).padStart(2, '0')}.png`);
    }
    if (result.done) break;
  }
  console.log(await page.evaluate(() => { const b = (window as any).__bot; return `milestones: ${b.milestones.join(', ')}\nreturns to ground ${b.falls}, grips lost ${b.thrown}`; }));
};

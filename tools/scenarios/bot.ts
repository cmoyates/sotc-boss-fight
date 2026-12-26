/**
 * A bot that plays TOLL with controller-like input, installed into the page by scenarios. It sees through the game's own camera and turns it with the stick,
 * so what it can and cannot see, and where its stick points, is what a person would get.
 * Afterwards `__advance(seconds)` steps the game without drawing and reports what happened.
 */
export interface BotOptions { order: string[]; ending: string; from: string; brace: boolean; seed?: number }

export function installBot({ order, ending, from, brace, seed = 0 }: BotOptions): void {
  const toll = (window as any).__toll, { game } = toll, { player, creature, encounter, rig } = game, V = player.view.position.constructor;
  const probe = { point: new V(), normal: new V(), distance: 0, material: 'stone', grip: 0, frame: null as any };
  const target = new V(), socket = new V(), foot = new V(), away = new V(), before = new V();
  const bot = { look: 0, lost: 0, breather: false, trail: [] as string[], log: [] as string[], falls: 0, thrown: 0, mode: '', idle: 0, side: 1, sideTime: 0, stage: '', rest: false, highest: 0, checkTime: 0, best: Infinity, stuck: 0, milestones: [] as string[], onBody: false, done: false, alarm: 0, tense: false, spent: false };
  (window as any).__bot = bot;
  const view = player.view;
  const say = (text: string) => bot.log.push(`${game.time.toFixed(0)}s ${text}`);
  game.events.on('player/gripLost', (e: any) => { bot.thrown++; say(`grip lost: ${e.cause} on ${view.support?.frame?.id} during ${creature.view.mood}, stamina ${view.stamina.toFixed(2)} acceleration ${player.controller.frameAcceleration.length().toFixed(0)} braced ${player.controller.braced.toFixed(1)} grip ${player.controller.climbGrip.toFixed(2)}`); });
  game.events.on('creature/stayDrawn', (e: any) => bot.milestones.push(`${game.time.toFixed(0)}s drew ${e.name}`));
  game.events.on('game/stage', (e: any) => bot.milestones.push(`${game.time.toFixed(0)}s stage ${e.stage}`));
  if (from === 'tongue') { encounter.practice.stay.progress = 1; encounter.jump('surrender'); } else if (from) { const names = order.slice(0, order.indexOf(from)); encounter.practice.stay.progress = 1; for (const name of names) { encounter.stays.find((s: any) => s.name === name).progress = 1; creature.setDrawn(name); } }
  // No two people start alike: another spot, another first turn, quicker or slower to react.
  const reaction = 0.33 + 0.05 * ((seed * 7) % 5 - 2) * +(seed > 0);
  if (seed) { bot.side = seed % 2 ? 1 : -1; const at = player.view.position.clone(); at.x += Math.sin(seed * 2.4) * 3; at.z += Math.cos(seed * 2.4) * 3; at.y = game.stage.physics.terrainHeight(at.x, at.z); game.placePlayer(at, rig.yaw, 0); }
  const turned = (goal: number) => { const d = goal - rig.yaw; return d - Math.PI * 2 * Math.round(d / (Math.PI * 2)); };
  /** Turns the camera as a thumb would: at most 150 degrees a second, and not at all when it already points well enough. */
  const turn = (goal: number, rate: number, dt: number) => { const d = turned(goal); bot.look = Math.abs(d) < 0.04 ? 0 : -Math.max(-2.6, Math.min(2.6, d * rate)) * dt; };
  const current = () => {
    if (encounter.practice && encounter.practice.stay.progress < 1) return encounter.practice.stay;
    if (encounter.stage === 'surrender') return encounter.tongueOffered ? encounter.tongue : null;
    return order.map((name: string) => encounter.stays.find((s: any) => s.name === name)).find((s: any) => s.progress < 1) ?? null;
  };
  game.autopilot = (input: any, dt: number) => { bot.look = 0; play(input, dt); input.lookX = bot.look; };
  const play = (input: any, dt: number) => {
    const view = player.view, p = view.position, { mode } = view, held = mode === 'climb' || mode === 'hang', support = view.support?.frame ?? null;
    Object.assign(input, { moveX: 0, moveY: 0, lookX: 0, lookY: 0, jump: false, grip: false, slide: false, sprint: false, focus: false, interact: false });
    const onBody = held || mode === 'draw' || mode === 'vault' ? true : mode === 'ground' ? support !== null : bot.onBody;
    if (bot.onBody && !onBody) { bot.falls++; say(`back on the ground from ${bot.highest.toFixed(0)} m during ${creature.view.mood}: ${bot.trail.join(' > ')}`); bot.highest = 0; }
    bot.onBody = onBody; if (onBody) bot.highest = Math.max(bot.highest, p.y);
    // Why did it leave the body? Remember the last few changes of mode.
    if (mode !== bot.mode) { bot.trail.push(`${mode}@${support?.id ?? '-'} ${p.y.toFixed(0)}m s${view.stamina.toFixed(2)} a${player.controller.frameAcceleration.length().toFixed(0)}`); if (bot.trail.length > 6) bot.trail.shift(); bot.mode = mode; }
    const stay = current(), walkTo = (goal: any, sprint = 8) => {
      const dx = goal.x - p.x, dz = goal.z - p.z, flat = Math.hypot(dx, dz); turn(Math.atan2(-dx, -dz), 4, dt);
      const detour = bot.sideTime > 0 && stay?.name === 'tongue';
      input.moveY = detour && bot.stuck > 2 ? -0.75 : detour && bot.stuck > 1 ? 0.15 : 1;
      input.moveX = bot.side * (bot.sideTime > 0 ? 0.9 : 0); input.sprint = flat > sprint && input.moveY > 0.5; return flat;
    };
    if (!held) bot.breather = false;
    bot.sideTime -= dt;
    // A person notices the shaking a third of a second late, holds still, and goes on a third of a second after it has passed.
    const shaking = player.controller.shaken > 0.25; bot.alarm = shaking === bot.tense ? 0 : bot.alarm + dt;
    if (bot.alarm > reaction) { bot.tense = shaking; bot.alarm = 0; }
    const calm = !brace || !bot.tense;
    // Home lies above the great stair. People go up the narrow flight at its side.
    const homeward = () => { const { spawn } = game.options.places; foot.copy(spawn); if (p.z < 171) foot.set(12, 0, 172); else if (p.z < 206) foot.set(12, 0, 208); walkTo(foot, foot.z === spawn.z ? 6 : 0.5); };
    // In the silence there is nothing to do but to walk out from under the body. Whoever has the eye before them stands still.
    if (encounter.stage === 'silence' && encounter.stageTime > 9) {
      if (encounter.regard === 0) { homeward(); if (bot.stuck > 1) input.jump = Math.floor(game.time * 2) % 2 === 0; progress(p.distanceTo(game.options.places.spawn), dt); }
      return;
    }
    if (encounter.stage === 'choice' || encounter.stage === 'remain') {
      if (ending === 'leave') { homeward(); if (bot.stuck > 1) { input.jump = Math.floor(game.time * 2) % 2 === 0; input.grip = true; } }
      else { foot.setFromMatrixPosition(creature.view.boneMatrix('bell')); const flat = Math.hypot(foot.x - p.x, foot.z - p.z); if (flat > 7) walkTo(foot, 14); else input.interact = game.time % 1 < 0.2; }
      progress(p.distanceTo(ending === 'leave' ? game.options.places.spawn : foot), dt); return;
    }
    if (!stay) {
      foot.setFromMatrixPosition(creature.view.boneMatrix('pelvis'));
      const flat = Math.hypot(foot.x - p.x, foot.z - p.z);
      if (!onBody && flat > 45) walkTo(foot);
      else if (!onBody && creature.view.mood === 'shelter' && flat < 24) {
        away.copy(p).sub(foot).setY(0); if (away.lengthSq() < 1) away.set(1, 0, 0);
        walkTo(before.copy(p).addScaledVector(away.normalize(), 12));
      }
      return;
    }
    socket.copy(stay.localPosition); if (stay.frame) socket.applyMatrix4(stay.frame.matrix);
    target.copy(socket).sub(p); target.y -= 1.1;
    if (stay.name === 'practice') { const flat = walkTo(socket, 99); input.grip = flat < 4.5; input.moveX = 0; if (flat < 0.8 && mode === 'ground') input.moveY = 0; return; }
    if (mode === 'draw') { input.grip = true; if (view.stamina < 0.25) bot.spent = true; if (view.stamina > 0.6) bot.spent = false; input.moveY = calm && !bot.spent ? 1 : 0; return; }
    if (stay.name === 'tongue') {
      // Walk to the open hand, stand still in the palm while it lifts, then take hold.
      if (target.length() < 2) { input.grip = true; return; }
      if (mode === 'hang') { input.slide = Math.floor(game.time * 2) % 2 === 0; return; }
      const palm = creature.view.boneMatrix('handR'); foot.set(0, -4.9, 3.75).applyMatrix4(palm); before.set(-9, -4.9, 3.75).applyMatrix4(palm);
      const inHand = /^(hand|finger|thumb).*R$/.test(support?.id ?? ''), flat = Math.hypot(foot.x - p.x, foot.z - p.z);
      const canJump = mode === 'ground' || mode === 'slide';
      if (!inHand && flat > 7.5) { const away = walkTo(before, 12); if (away > 1.5) { input.jump = bot.stuck > 0 && canJump && Math.floor(game.time * 2) % 2 === 0; progress(away, dt); return; } }
      if (inHand && flat < 1.6) return;
      walkTo(foot, 12); input.moveY = flat < 3 ? 0.5 : 1; input.jump = !inHand && bot.stuck > 0 && canJump && Math.floor(game.time * 2) % 2 === 0; progress(flat, dt); return;
    }
    if (!onBody) {
      // Run at whichever limb is planted and near, then grab it.
      let nearest = Infinity;
      // Once the knee is gone it leans on its left knuckles, and once the shoulder is gone that arm drags: a ramp that anyone would notice.
      const { drawn } = creature.view, arm = drawn.knee && creature.view.boneMatrix('fingerB2L').elements[13]! - p.y < 7;
      for (const bone of arm ? ['footL', 'footR', 'fingerB2L'] : ['footL', 'footR']) { away.setFromMatrixPosition(creature.view.boneMatrix(bone)); const d = away.distanceTo(p) - (bone === 'fingerB2L' ? 25 : 0); if (d < nearest) { nearest = d; foot.copy(away); } }
      const flat = walkTo(foot); input.grip = flat < 9; input.jump = (flat < 7.5 || bot.stuck > 1) && mode === 'ground' && Math.floor(game.time * 2) % 2 === 0; progress(flat, dt); return;
    }
    // On the body: rest where there is a floor, otherwise go for the stay by the straightest line.
    if (mode === 'ground' && view.stamina < 0.8) bot.rest = true; if (view.stamina > 0.93 || mode !== 'ground') bot.rest = false;
    if (bot.rest) { input.grip = false; return; }
    const flat = Math.hypot(target.x, target.z), right = target.x * Math.cos(rig.yaw) - target.z * Math.sin(rig.yaw);
    if (held) {
      // On the wall a thumb rarely leaves the left stick. The camera is turned only when it has looked along or through the wall for a second.
      const n = view.support?.normal, wall = n && Math.hypot(n.x, n.z) > 0.3 ? Math.atan2(n.x, n.z) : rig.yaw, off = Math.abs(turned(wall));
      bot.lost = off > 1.35 ? bot.lost + dt : off < 0.7 ? 0 : bot.lost; if (bot.lost > 1) turn(wall, 2.5, dt);
    }
    else if (flat > 1) turn(Math.atan2(-target.x, -target.z), 4, dt);
    input.grip = view.stamina > 0.06; input.moveY = held ? Math.max(-0.7, Math.min(1, target.y * 0.8)) : flat > 1.4 || target.y > 1 ? 1 : 0; input.moveX = held ? Math.max(-0.8, Math.min(0.8, right * 0.5)) : 0;
    if (bot.sideTime > 0) { input.moveX = bot.side; input.moveY = 1; }
    if (mode === 'ground' && (input.moveX || input.moveY)) {
      // Nobody walks over an edge they can see. Take the nearest heading that meets a wall or a floor, and stand still when there is none.
      const heading = bot.sideTime > 0 ? rig.yaw - bot.side * 0.9 : Math.atan2(-target.x, -target.z); let found = false;
      for (const offset of [0, 0.45, -0.45, 0.9, -0.9, 1.4, -1.4, 2, -2, 2.6, -2.6]) {
        const way = heading + offset * bot.side; away.set(-Math.sin(way), 0, -Math.cos(way)); before.copy(p); before.y += 0.9;
        if (!game.stage.physics.raycast(before, away, 1.3, probe)) { before.addScaledVector(away, 1.1); away.set(0, -1, 0); if (!game.stage.physics.raycast(before, away, 2.6, probe)) continue; }
        const turnBy = way - rig.yaw; input.moveX = -Math.sin(turnBy); input.moveY = Math.cos(turnBy); found = true; break;
      }
      if (!found && bot.stuck < 3) input.moveX = input.moveY = 0;
    }
    if (held && !calm) input.moveX = input.moveY = 0;
    // Tired, and moss under the hands: wait there.
    const mossy = held && (view.support?.grip ?? 0) > 0.7; if (!mossy || view.stamina > 0.72) bot.breather = false; else if (view.stamina < 0.45) bot.breather = true;
    if (bot.breather) { input.moveX = input.moveY = 0; bot.checkTime = 0; return; }
    if (mode === 'ground' && bot.stuck > 1) input.jump = Math.floor(game.time * 1.5) % 2 === 0;
    progress(target.length(), dt);
  };
  /** Every four seconds without getting nearer, try the other way round. */
  const progress = (distance: number, dt: number) => {
    bot.checkTime += dt; if (distance < bot.best - 0.8) { bot.best = distance; bot.checkTime = 0; bot.stuck = 0; }
    if (bot.checkTime > 4) { bot.checkTime = 0; bot.stuck++; bot.side = -bot.side; bot.sideTime = 1.2 + 0.8 * Math.min(4, bot.stuck); bot.best = distance; }
  };
  /** The camera moves as it does in play, sixty times a second. */
  const look = (dt: number) => {
    const { lookInput, frameInput } = game;
    creature.render(1, dt); player.view.renderPosition.copy(player.view.position); Object.assign(lookInput, frameInput); lookInput.lookX *= 2; lookInput.lookY *= 2;
    rig.update(dt, lookInput, player.view, creature.view); lookInput.lookX = lookInput.lookY = 0; rig.camera.updateMatrixWorld();
  };
  // What the player can see: is the Ringer in the frame, and how much of the picture is filled by things between the camera and the Ringer?
  const sight = { why: '', bad: 0, cooldown: 0, yaw: 0, tables: {} as Record<string, { time: number; offScreen: number; hidden: number; unseen: number; cover: number; crowded: number; buried: number; distance: number; turning: number }> };
  (window as any).__sight = sight;
  const eye = new V(), ray = new V(), chest = new V(), hit = { point: new V(), normal: new V(), distance: 0, material: 'stone', grip: 0, frame: null as any };
  /** What the rig believes about the view, to compare with what is really there. */
  const solver = () => {
    const d = rig.debugState, { physics } = game.stage, far = d.pivot.distanceTo(eye), cast = (from: any, to: any) => { ray.copy(to).sub(from).normalize(); return physics.raycast(from, ray, far, hit) ? `${hit.distance.toFixed(1)} ${hit.frame?.id ?? 'world'}` : 'clear'; };
    ray.copy(eye).sub(d.pivot).normalize(); const side = ray.dot(d.outward).toFixed(2), normal = player.view.support ? ray.dot(player.view.support.normal).toFixed(2) : '-';
    return `blocked ${d.blocked.toFixed(2)} side ${side} normal ${normal} out from pivot ${cast(d.pivot, eye)}, back from eye ${cast(eye, d.pivot)}, wanted ${d.desiredDistance.toFixed(1)} idle look ${game.lookInput.lookX}`;
  };
  const watch = (dt: number): boolean => {
    const { camera } = rig, view = player.view, { physics } = game.stage; eye.copy(camera.position); chest.copy(view.position); chest.y += 1;
    const kind = view.mode === 'climb' || view.mode === 'hang' ? 'climb' : view.mode === 'draw' ? 'draw' : view.support?.frame ? 'ride' : view.mode === 'ground' ? 'ground' : 'air';
    const row = (sight.tables[kind] ??= { time: 0, offScreen: 0, hidden: 0, unseen: 0, cover: 0, crowded: 0, buried: 0, distance: 0, turning: 0 }), far = eye.distanceTo(chest);
    ray.copy(chest).project(camera); const offScreen = Math.abs(ray.x) > 0.9 || Math.abs(ray.y) > 0.92 || ray.z > 1;
    // Hidden: something is in the way. Unseen: and it is not one of the parts the picture opens a window through.
    let hidden = 0, unseen = 0;
    for (const lift of [-0.7, 0, 0.45]) {
      ray.copy(chest); ray.y += lift; ray.sub(eye); const reach = ray.length() - 0.45; ray.normalize(); before.copy(eye);
      for (let at = 0, layer = 0; layer < 6 && reach - at > 0.05 && physics.raycast(before, ray, reach - at, hit); layer++) {
        if (layer === 0) hidden += 1 / 3;
        if (!hit.frame || !rig.fadedCreatureParts.includes(hit.frame.id)) { unseen += 1 / 3; break; }
        at += hit.distance + 0.02; before.copy(eye).addScaledVector(ray, at);
      }
    }
    let cover = 0; for (let i = 0; i < 28; i++) { ray.set(((i % 7) + 0.5) / 3.5 - 1, (Math.floor(i / 7) + 0.5) / 2 - 1, 0.5).unproject(camera).sub(eye).normalize(); if (physics.raycast(eye, ray, Math.max(0.1, far - 1.2), hit) && hit.frame) cover += 1 / 28; }
    // Buried: the lens is inside a part. Faces are one-sided, so from inside most ways out cross a face that can only be hit on the way back.
    let ways = 0; for (let i = 0; i < 12; i++) {
      const up = 1 - (2 * i + 1) / 12, flat = Math.sqrt(1 - up * up), angle = i * 2.39996; ray.set(Math.cos(angle) * flat, up, Math.sin(angle) * flat); const free = physics.raycast(eye, ray, 25, hit) ? hit.distance - 0.02 : 25;
      before.copy(eye).addScaledVector(ray, free); if (free > 0.05 && physics.raycast(before, ray.multiplyScalar(-1), free, hit) && hit.frame) ways++;
    }
    const buried = ways >= 7;
    const turning = Math.abs(turned(sight.yaw)) / dt; sight.yaw = rig.yaw;
    row.time += dt; row.offScreen += +offScreen * dt; row.hidden += hidden * dt; row.unseen += unseen * dt; row.cover += cover * dt; row.crowded += +(cover > 0.4) * dt; row.buried += +buried * dt; row.distance += far * dt; row.turning += turning * dt;
    sight.bad = offScreen || unseen > 0.6 || cover > 0.4 || buried ? sight.bad + dt : 0; sight.cooldown -= dt;
    if (sight.bad < 1 || sight.cooldown > 0 || !(window as any).__stopAtBadViews) return false;
    sight.cooldown = 20; sight.why = `${kind} ${offScreen ? 'off screen ' : ''}hidden ${hidden.toFixed(1)} unseen ${unseen.toFixed(1)} cover ${cover.toFixed(2)} buried ${ways}/12 at ${far.toFixed(1)} m, faded ${rig.fadedCreatureParts.join('+')}; ${solver()}`; return true;
  };
  (window as any).__advance = (seconds: number) => {
    const started = performance.now(), steps = Math.round(seconds * 120); let moment = '';
    const count = bot.milestones.length;
    for (let i = 0; i < steps; i++) {
      game.step(1 / 120); if (i % 4 === 3) { encounter.render(1 / 30, game.stage.pipeline.sky); game.ruin.destruction.bodies.clearEvents(); }
      if (i % 2 === 1) look(1 / 60);
      if (i % 12 === 11 && watch(0.1)) { moment = `bad view: ${sight.why}`; break; }
      if (encounter.finished) { bot.done = true; game.leaving = true; break; } // stay on the page: the report is still to come
      if (bot.milestones.length !== count) { moment = bot.milestones[bot.milestones.length - 1]!; break; }
    }
    const v = player.view, stay = current(); before.copy(v.position);
    const text = `${game.time.toFixed(0)}s ${encounter.stage}/${creature.view.mood} ${v.mode} on ${v.support?.frame?.id ?? 'earth'} at ${before.toArray().map((n: number) => n.toFixed(0))} stamina ${v.stamina.toFixed(2)} for ${stay?.name ?? '-'} ${stay ? target.length().toFixed(1) : ''} m, stuck ${bot.stuck}, ${((performance.now() - started) / Math.max(1, steps)).toFixed(2)} ms/step`;
    return { text, moment, stuck: bot.stuck, done: bot.done, time: game.time, log: bot.log.splice(0) };
  };
}

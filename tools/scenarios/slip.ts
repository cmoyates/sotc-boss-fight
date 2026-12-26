import type { CaptureContext } from '../capture';
import { installBot } from './bot';

/**
 * Does a hand or foot slide while the bot plays the real game? Asks nobody what is planted: for every drawn frame it takes the
 * bones the mesh is skinned to and their speed against whichever drawn part of the creature they follow best (or the ground).
 * Planted limbs are still, swinging ones fast. Slow, long and at the rock is sliding; slow in the open air is a leg that dangles.
 *   SECONDS=150 FROM=shoulder SEED=1 bun tools/capture.ts --url "http://127.0.0.1:5199/?capture" --scenario tools/scenarios/slip.ts --out .tmp/slip
 */
export default async ({ page }: CaptureContext) => {
  await page.evaluate(installBot, { order: ['knee', 'shoulder', 'crown'], ending: 'remain', from: process.env.FROM ?? '', brace: true, seed: Number(process.env.SEED ?? 1) });
  await page.evaluate(() => {
    const toll = (window as any).__toll, { game } = toll, { player, creature, stage } = game, V = player.view.position.constructor;
    const names = ['handL', 'handR', 'toeL', 'toeR'], bones = names.map((name) => player.skeleton.bones.find((bone: any) => bone.name === name));
    if (bones.some((bone: any) => !bone)) throw new Error('bones not found: ' + player.skeleton.bones.map((bone: any) => bone.name).join());
    const parts = Object.values(creature.debug.rig.bones).map((joint: any) => joint.mesh), last = names.map(() => parts.map(() => new V())), world = names.map(() => new V()), local = new V(), at = new V();
    const inverses = parts.map((part: any) => part.matrixWorld.clone()), counts: Record<string, any> = {}, runs = names.map(() => ({ seconds: 0, metres: 0, near: 0 })), worst: any[] = [];
    const surface = { point: new V(), normal: new V(), distance: 0, material: 'stone', grip: 0, frame: null as any }, REACH = 0.14, touching: number[] = [];
    /** From the bone to the rock; planted palms and soles sit about 5 cm off it. */
    const gap = (point: any) => stage.physics.closestSurface(point, 0.4, surface) ? Math.max(0, surface.distance) : 0.4;
    let fresh = true; stage.render = () => {};
    (window as any).__slip = (seconds: number) => {
      for (let i = 0; i < seconds * 60 && !game.encounter.finished; i++) {
        toll.frame(1 / 60);
        const { mode, modeTime, support } = player.view; if (mode !== 'climb' && mode !== 'hang') { fresh = true; continue; }
        parts.forEach((part: any, p: number) => { part.updateWorldMatrix(true, false); inverses[p].copy(part.matrixWorld).invert(); });
        const row = (counts[mode] ??= { frames: 0, still: 0, slow: 0, fast: 0, allUp: 0, dangling: 0 }); let still = 0;
        bones.forEach((bone: any, k: number) => {
          bone.updateWorldMatrix(true, false); at.setFromMatrixPosition(bone.matrixWorld); let least = fresh ? NaN : at.distanceTo(world[k]);
          parts.forEach((_: any, p: number) => { local.copy(at).applyMatrix4(inverses[p]); if (!fresh) least = Math.min(least, local.distanceTo(last[k]![p]!)); last[k]![p]!.copy(local); }); world[k].copy(at);
          if (fresh) return; const speed = least * 60, run = runs[k]!; row.frames++;
          if (speed < 0.01) { row.still++; still++; if (touching.length < 4000) touching.push(gap(at)); } else if (speed < 0.35) { if (gap(at) < REACH) row.slow++; else row.dangling++; } else row.fast++;
          if (speed >= 0.01 && speed < 0.35) { run.seconds += 1 / 60; run.metres += least; run.near += +(gap(at) < REACH) / 60; } else {
            if (run.near > 0.12) worst.push({ at: +game.time.toFixed(2), limb: names[k], mode, since: +modeTime.toFixed(2), on: support?.frame?.id, ms: Math.round(run.seconds * 1000), near: Math.round(run.near * 1000), mm: Math.round(run.metres * 1000) });
            run.seconds = run.metres = run.near = 0;
          }
        });
        if (!fresh && !still) row.allUp++; fresh = false;
      }
      return `${game.time.toFixed(0)}s ${player.view.mode} on ${player.view.support?.frame?.id ?? 'earth'}, drawn ${JSON.stringify(creature.view.drawn)}`;
    };
    (window as any).__slipReport = () => ({ counts, worst: worst.sort((a, b) => b.mm - a.mm).slice(0, 14), total: worst.length, gaps: touching.sort((a, b) => a - b).filter((_, i, all) => i % Math.ceil(all.length / 8) === 0).map((x) => +x.toFixed(3)) });
  });
  const seconds = Number(process.env.SECONDS ?? 120);
  for (let done = 0; done < seconds; done += 15) console.log(await page.evaluate(() => (window as any).__slip(15)));
  const { counts, worst, total, gaps } = await page.evaluate(() => (window as any).__slipReport());
  for (const [mode, { frames, still, slow, fast, allUp, dangling }] of Object.entries(counts) as [string, any][]) {
    const share = (n: number) => `${((100 * n) / frames).toFixed(1)}%`;
    console.log(`${mode}: ${(frames / 240).toFixed(0)} s, limbs still ${share(still)}, swinging ${share(fast)}, slow at the rock ${share(slow)}, dangling ${share(dangling)}; nothing holding ${((400 * allUp) / frames).toFixed(1)}% of the time`);
  }
  console.log('bone to rock while still, from least to most:', gaps.join(' '));
  console.log(`${total} slow movements at the rock longer than 0.12 s; the longest:`); for (const row of worst) console.log(JSON.stringify(row));
};

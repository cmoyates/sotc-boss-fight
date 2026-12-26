import type { CaptureContext } from '../capture';
/**
 * Birds, strands and small animals, each found where the simulation put it. ONLY=birds,ribbon,... picks parts:
 * birds, far, scatter, ribbon, rope, moss, walk, gate, fish, dragonfly, insects, hare, silence, breath.
 */
export default async ({ page, frames, shot, out }: CaptureContext) => {
  const only = process.env.ONLY?.split(','), wanted = (name: string) => !only || only.includes(name);
  const view = (at: number[], target: number[], fov = 50) => page.evaluate(([at, target, fov]) => {
    const { game } = (window as any).__toll, camera = game.rig.camera.clone(); camera.fov = fov; camera.position.set(...at as [number, number, number]);
    camera.up.set(0, 1, 0); camera.lookAt(...target as [number, number, number]); camera.updateMatrixWorld(); game.freeCamera = camera; game.stage.pipeline.cut();
  }, [at, target, fov] as [number[], number[], number]);
  const add = (a: number[], x: number, y: number, z: number) => [a[0]! + x, a[1]! + y, a[2]! + z];
  /** Evaluates an expression with g = game, w = game.wildlife. */
  const read = <T>(code: string) => page.evaluate(`(() => { const g = window.__toll.game, w = g.wildlife; return ${code}; })()`) as Promise<T>;
  const bone = (name: string) => read<number[]>(`Array.from(g.creature.view.boneMatrix('${name}').elements).slice(12, 15)`);
  const birdAt = (i: number) => read<number[]>(`Array.from(w.birds.position).slice(${i * 3}, ${i * 3 + 3})`);
  const birdsIn = (mode: number) => read<number[]>(`Array.from(w.birds.mode).flatMap((m, i) => (m === ${mode} ? [i] : []))`);
  /** Lets the game run on without drawing anything. */
  const skip = (seconds: number) => page.evaluate((seconds) => {
    const { game } = (window as any).__toll, { stage } = game, render = stage.render; stage.render = () => {};
    for (let i = 0; i < seconds * 60; i++) game.frame(1 / 60); stage.render = render; stage.pipeline.cut();
  }, seconds);
  await frames(90);
  console.log(await read<string>('JSON.stringify({ birds: w.birds.count, roosts: w.roosts.length, airborne: w.birds.airborne, strands: w.strands.count, fish: w.critters.fishCount, dragonflies: w.critters.dragonflyCount })'));

  if (wanted('birds')) {
    const perched = (await birdsIn(0)).filter((_, k) => k % 23 === 3).slice(0, 4);
    for (const [k, i] of perched.entries()) { const p = await birdAt(i); await view(add(p, 1.1, 0.5, 1.4), p, 40); await frames(10); await shot(`${out}-perched${k}.png`); }
    for (const [k, name] of ['clavL', 'clavR', 'head'].entries()) { const c = await bone(name); await view(add(c, 11, 9, 9), add(c, 0, 2, 0), 45); await frames(10); await shot(`${out}-colony${k}.png`); }
    const flying = (await birdsIn(3)).slice(0, 3);
    for (const [k, i] of flying.entries()) {
      const p = await birdAt(i), v = (await read<number[]>(`Array.from(w.birds.velocity).slice(${i * 3}, ${i * 3 + 3})`)).map((speed) => speed * 0.2) as [number, number, number];
      await view(add(p, 3 + v[0], k * 2 - 1.5, 3 + v[2]), add(p, ...v), 45); await frames(12); await shot(`${out}-flying${k}.png`);
    }
  }
  if (wanted('far')) {
    const c = await bone('chest'); await view(add(c, 44, 16, 34), add(c, 0, 4, 0), 50); await frames(40); await shot(`${out}-circling60.png`);
    await view(add(c, -40, -42, 70), add(c, 0, 4, 0), 55); await frames(40); await shot(`${out}-circling90.png`);
  }
  if (wanted('scatter')) {
    const c = await bone('yoke'); await view(add(c, 40, 4, 38), add(c, 0, 2, 0), 52); await frames(20); await shot(`${out}-scatter0.png`);
    await page.evaluate(() => { const { game } = (window as any).__toll; game.wildlife.birds.scatter(game.creature.view.headPosition.clone(), 0.9); });
    for (const [i, n] of [30, 24, 30, 48, 60].entries()) { await frames(n); await shot(`${out}-scatter${i + 1}.png`); }
  }
  for (const [kind, type] of [['ribbon', 0], ['rope', 1], ['moss', 2]] as const) if (wanted(kind)) {
    const chosen = (await read<number[]>(`Array.from(w.strands.type).flatMap((t, i) => (t === ${type} ? [i] : []))`)).filter((_, k) => k % 17 === 5).slice(0, 4);
    for (const [k, s] of chosen.entries()) {
      const [root, tip, normal] = await read<[number[], number[], number[]]>(`(() => {
        const o = ${s} * 48, p = w.strands.positions, n = g.camera.position.clone().fromArray(w.strands.localNormal, ${s} * 3), id = w.strands.attachFrameId[${s}];
        if (id >= 0) n.transformDirection(w.strands.frames[id].matrix); return [[p[o], p[o+1], p[o+2]], [p[o+44], p[o+45], p[o+46]], [n.x, n.y, n.z]]; })()`);
      const reach = type === 1 ? 5 : 3, flat = Math.hypot(normal[0]!, normal[2]!) || 1, middle = root.map((value, axis) => value * 0.65 + tip[axis]! * 0.35);
      await view(add(middle, (normal[0]! / flat) * reach + 0.6, 0.3, (normal[2]! / flat) * reach), middle, 50); await frames(8); await shot(`${out}-${kind}${k}.png`);
    }
  }
  if (wanted('walk')) {
    const at = await bone('forearmR'); await view(add(at, 16, -10, 26), add(at, 4, -8, 4), 60);
    for (let i = 0; i < 6; i++) { await frames(24); await shot(`${out}-walk${i}.png`); }
  }
  if (wanted('gate')) { await view([38, 21, -232], [21, 22, -254], 55); await frames(40); await shot(`${out}-gate0.png`); await view([32, 21, -236], [20, 22, -252], 40); await frames(30); await shot(`${out}-gate1.png`); }
  if (wanted('fish')) {
    const p = await read<number[]>('Array.from(w.critters.fishPosition).slice(0, 3)'); await view(add(p, 1.6, 2.2, 1.8), p, 50); await frames(30); await shot(`${out}-fish0.png`);
    await page.evaluate((p) => { const { game } = (window as any).__toll; game.wildlife.critters.ripple(game.camera.position.clone().set(p[0]!, 0, p[2]!), 1); }, p); await frames(16); await shot(`${out}-fish1.png`);
  }
  if (wanted('dragonfly')) { for (let i = 0; i < 3; i++) { const p = await read<number[]>(`Array.from(w.critters.dragonflyPosition).slice(${i * 3}, ${i * 3 + 3})`); await view(add(p, 0.35, 0.22, 0.45), p, 45); await frames(3); await shot(`${out}-dragonfly${i}.png`); } }
  if (wanted('insects')) {
    const x = 40, z = 180, y = await read<number>(`g.stage.physics.terrainHeight(${x}, ${z})`); await view([x, y + 1.7, z + 3.2], [x, y + 1.1, z], 50); await frames(20);
    for (let i = 0; i < 4; i++) { await page.evaluate(([x, z]) => (window as any).__toll.game.wildlife.critters.burst(x, z, 0, -1, 6), [x, z]); await frames(14); await shot(`${out}-insects${i}.png`); }
    const flying = await read<number[]>('Array.from(w.critters.insectActive).flatMap((on, i) => (on ? [i] : []))'); console.log(`insects ${flying.length}`);
    for (const [k, i] of flying.slice(0, 2).entries()) { const p = await read<number[]>(`Array.from(w.critters.insectPosition).slice(${i * 3}, ${i * 3 + 3})`); await view(add(p, 0.3, 0.25, 0.4), p, 45); await frames(2); await shot(`${out}-insect-close${k}.png`); }
  }
  if (wanted('hare')) {
    const hare = (k: number) => read<number[]>(`Array.from(w.critters.harePosition).slice(${k * 3}, ${k * 3 + 3})`);
    const grass = (visible: boolean) => page.evaluate((visible) => { (window as any).__toll.game.stage.grass.meshes.forEach((mesh: any) => mesh.layers.set(visible ? 0 : 31)); }, visible);
    // Bare ground first, so that the animal itself can be judged; then the meadow, so that the glimpse can.
    await grass(false); let p = await hare(0); await view(add(p, 1.1, 0.5, 0.6), add(p, 0, 0.25, 0), 40); await frames(20); await shot(`${out}-hare0.png`);
    await page.evaluate(() => { const { critters } = (window as any).__toll.game.wildlife; critters.hareState[0] = 1; critters.hareTimer[0] = 9; }); await frames(60); await shot(`${out}-hare1.png`);
    await page.evaluate((p) => { (window as any).__toll.game.wildlife.critters.bolt(0, p[0]! + 6, p[2]!, false); }, p); await frames(40);
    for (let i = 0; i < 6; i++) {
      p = await hare(0); const yaw = await read<number>('w.critters.hareYaw[0]'), ahead = 0.4, sine = Math.sin(yaw), cosine = Math.cos(yaw);
      await view(add(p, cosine * 2.2 + sine * ahead, 0.5, -sine * 2.2 + cosine * ahead), add(p, sine * ahead, 0.3, cosine * ahead), 45); await frames(3); await shot(`${out}-hare${i + 2}.png`);
    }
    await grass(true); p = await hare(1); await view(add(p, 7, 2, 7), add(p, 0, 0.4, 0), 40); await frames(30); await shot(`${out}-hare8.png`);
  }
  if (wanted('silence') || wanted('breath')) {
    const c = await bone('chest'); await view(add(c, 50, -8, 60), add(c, 0, 12, 0), 60); await page.evaluate(() => (window as any).__toll.game.encounter.jump('silence'));
    for (let i = 0; i < 5; i++) { await skip(i === 0 ? 5 : 11); await frames(10); await shot(`${out}-silence${i}.png`); console.log(await read<string>('JSON.stringify({ alive: w.birds.alive, airborne: w.birds.airborne, solved: w.strands.solved, wind: window.__toll.windState.strength })')); }
  }
  if (wanted('breath')) {
    await page.evaluate(() => { const { game } = (window as any).__toll; game.encounter.enter('leave'); });
    const at = await bone('forearmR'); await view(add(at, 9, 1, 14), add(at, 0, -1, 0), 55);
    for (let i = 0; i < 3; i++) { await skip(3); await frames(12); await shot(`${out}-breath${i}.png`); console.log(await read<string>('`wind ${window.__toll.windState.strength.toFixed(2)} birds ${w.birds.alive}`')); }
  }
};

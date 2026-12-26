import type { CaptureContext } from '../capture';

/**
 * Film and inspect the campanile crown collapse (Issue #8):
 *   1. Verify the 25 m player safety guard and clean reset.
 *   2. Close-up zero-pop verification: intact standing tower_crown vs first frame after swap.
 *   3. Shot B (shore): full-tower view from the lake shore in clear daylight, capturing sound arrival,
 *      1 s joint dust, course separation, ~3 s fall hugging the shaft, slow heavy landing dust cloud,
 *      and settled rubble + intact spiral stair top.
 *   4. Shot A (shoulder): reset crown, mount camera cleanly outside the Tenor's upper shoulder looking
 *      across the lake at the campanile, draw the 2nd stay so the Tenor tolls in pain and brings the
 *      crown down across the water.
 */
export default async ({ page, frames, shot, record, out }: CaptureContext) => {
  const setCamera = (at: number[], target: number[], fov = 50, cut = true) =>
    page.evaluate(
      ([at, target, fov, cut]) => {
        const { game } = (window as any).__toll;
        const cam = game.freeCamera ?? game.rig.camera.clone();
        cam.fov = fov;
        cam.updateProjectionMatrix();
        cam.position.set(...(at as [number, number, number]));
        cam.up.set(0, 1, 0);
        cam.lookAt(...(target as [number, number, number]));
        cam.updateMatrixWorld();
        game.freeCamera = cam;
        if (cut) game.stage.pipeline.cut();
      },
      [at, target, fov, cut] as [number[], number[], number, boolean],
    );

  // Settle initial scene
  await frames(30);

  // 0. Verify 25 m safety guard: place player 12 m from tower foot, trigger must refuse and stay 'armed'
  const guardCheck = await page.evaluate(() => {
    const { game } = (window as any).__toll;
    game.player.teleport(game.player.view.position.clone().set(-125, 9, -86), 0);
    const firedNear = game.ruin.triggerCrown();
    const phaseNear = game.ruin.crownPhase;
    game.player.teleport(game.options.places.spawn, game.options.places.spawnYaw);
    game.ruin.reset();
    return { firedNear, phaseNear, phaseAfterReset: game.ruin.crownPhase };
  });
  console.log('guardCheck', JSON.stringify(guardCheck));

  // 1. Close-up intact vs swap check (zero-pop verification)
  await setCamera([-106, 61, -82], [-125, 57.5, -98], 42, true);
  await frames(10);
  await shot(`${out}-01-intact-close.png`);

  // Measure Ruin.step() directly alongside total game.stepSeconds on trigger & swap
  await page.evaluate(() => {
    const { game } = (window as any).__toll;
    const orig = game.ruin.step.bind(game.ruin);
    (window as any).__ruinMaxMs = 0;
    game.ruin.step = (dt: number) => {
      const t0 = performance.now();
      orig(dt);
      const ms = performance.now() - t0;
      if (ms > (window as any).__ruinMaxMs) (window as any).__ruinMaxMs = ms;
    };
    const bell = game.creature.view.boneMatrix('bell').elements as number[];
    game.ruin.triggerCrown(game.player.view.position.clone().set(bell[12]!, bell[13]!, bell[14]!));
  });
  let dustStepMs = 0, swapStepMs = 0, swappedAt = -1;
  for (let f = 0; f < 240; f++) {
    const info = await page.evaluate(() => {
      const { game } = (window as any).__toll;
      const before = game.ruin.crownPhase;
      game.frame(1 / 60);
      return { before, phase: game.ruin.crownPhase, stepMs: game.stepSeconds * 1000, ruinMs: (window as any).__ruinMaxMs };
    });
    if (info.before === 'traveling' && info.phase === 'dusting') dustStepMs = info.stepMs;
    if (info.before === 'dusting' && info.phase === 'falling') { swapStepMs = info.stepMs; swappedAt = f; break; }
  }
  const ruinSwapMax = await page.evaluate(() => (window as any).__ruinMaxMs as number);
  await shot(`${out}-02-swap-close.png`);
  console.log(`swap frame=${swappedAt}, dustStepMs=${dustStepMs.toFixed(2)} ms, swapStepMs=${swapStepMs.toFixed(2)} ms, ruinStepMax=${ruinSwapMax.toFixed(2)} ms`);

  // Reset cleanly and let earlier close-up dust dissipate before filming Shot B (lake shore, crisp daylight!)
  await page.evaluate(() => {
    const { game } = (window as any).__toll;
    game.ruin.reset();
    (window as any).__ruinMaxMs = 0;
  });
  await frames(60, 0.25);

  // 2. Shot B: Lake shore view (dry clear air, full tower + ground + sky)
  await setCamera([-62, 22, -52], [-125, 34, -98], 52, true);
  await frames(15);

  let shoreMaxStep = 0;
  let capturedDust = false, capturedMidfall = false, capturedImpact = false;
  await record(`${out}-shore.mp4`, 9.5, {
    fps: 30,
    onFrame: async (i, t) => {
      if (i === 10) {
        await page.evaluate(() => {
          const { game } = (window as any).__toll;
          const bell = game.creature.view.boneMatrix('bell').elements as number[];
          game.ruin.triggerCrown(game.player.view.position.clone().set(bell[12]!, bell[13]!, bell[14]!));
        });
      }
      const info = await page.evaluate(() => {
        const { game } = (window as any).__toll;
        return { phase: game.ruin.crownPhase, stepMs: game.stepSeconds * 1000 };
      });
      if (info.stepMs > shoreMaxStep) shoreMaxStep = info.stepMs;
      if (!capturedDust && info.phase === 'dusting' && t > 1.35) { capturedDust = true; await shot(`${out}-03-dusting.png`); }
      if (!capturedMidfall && info.phase === 'falling' && t > 3.6) { capturedMidfall = true; await shot(`${out}-04-midfall.png`); }
      if (!capturedImpact && info.phase === 'falling' && t > 5.4) { capturedImpact = true; await shot(`${out}-05-impact.png`); }
    },
  });
  const shoreRuinMax = await page.evaluate(() => (window as any).__ruinMaxMs as number);
  console.log(`shore shot maxStepMs=${shoreMaxStep.toFixed(2)} ms, ruinStepMax=${shoreRuinMax.toFixed(2)} ms`);

  // Let remaining blocks finish settling & inspect settled rubble + intact top
  await frames(150);
  const settledStats = await page.evaluate(() => {
    const { game } = (window as any).__toll;
    const crown = game.ruin.destruction.structures.find((s: any) => s.id === 'campanile-crown');
    const bodies = game.ruin.destruction.bodies;
    const ys: number[] = [];
    const rs: number[] = [];
    const states: number[] = [];
    const p = game.player.view.position.clone();
    const pts: [number, number, number][] = [];
    for (const id of crown.bodyIds) {
      bodies.getPosition(id, p);
      ys.push(Number(p.y.toFixed(2)));
      rs.push(Number(Math.hypot(p.x + 125, p.z + 98).toFixed(2)));
      states.push(bodies.state[id]);
      pts.push([p.x, p.y, p.z]);
    }
    let minSpacing = Infinity;
    for (let a = 0; a < pts.length; a++) {
      for (let b = a + 1; b < pts.length; b++) {
        const d = Math.hypot(pts[a]![0] - pts[b]![0], pts[a]![1] - pts[b]![1], pts[a]![2] - pts[b]![2]);
        if (d < minSpacing) minSpacing = d;
      }
    }
    return { phase: game.ruin.crownPhase, state: crown.state, asleep: states.filter((s) => s === 2).length, total: states.length, minSpacing: Number(minSpacing.toFixed(2)), ys, rs };
  });
  console.log('settledStats', JSON.stringify(settledStats));

  // Close-up of settled blocks around the tower base (from two angles!)
  await setCamera([-100, 17, -75], [-125, 8.5, -98], 48, true);
  await frames(10);
  await shot(`${out}-06-settled-close.png`);

  await setCamera([-146, 18, -74], [-125, 8.5, -98], 48, true);
  await frames(10);
  await shot(`${out}-06b-settled-west.png`);

  // Close-up of truncated tower top (+48.96) showing spiral stair intact
  await setCamera([-109, 63, -84], [-125, 56, -98], 44, true);
  await frames(10);
  await shot(`${out}-07-top-after.png`);

  // 3. Shot A: Reset crown, let landing dust clear, mount camera on the outer edge of the Tenor's shoulder
  //    looking across the lake at the campanile, draw 1st stay (knee), then draw 2nd stay (shoulder)!
  await page.evaluate(() => {
    const { game } = (window as any).__toll;
    game.ruin.reset();
    game.creature.setDrawn('knee');
  });
  await frames(60, 0.25);

  const shoulderView = async (cut: boolean) => {
    await page.evaluate((cut) => {
      const { game } = (window as any).__toll;
      const cl = game.creature.view.boneMatrix('upperArmL').elements as number[];
      const cr = game.creature.view.boneMatrix('upperArmR').elements as number[];
      // Pick whichever outer shoulder faces the campanile, then step just past its mossy crest
      const dL = Math.hypot(cl[12]! + 125, cl[14]! + 98);
      const dR = Math.hypot(cr[12]! + 125, cr[14]! + 98);
      const s = dL < dR ? cl : cr;
      const sx = s[12]!, sy = s[13]!, sz = s[14]!;
      const dx = -125 - sx, dz = -98 - sz;
      const len = Math.hypot(dx, dz) || 1;
      const fx = dx / len, fz = dz / len;
      const rx = -fz, rz = fx;
      const sideSign = dL < dR ? -1 : 1;
      // Frame the outer edge of the Tenor's mossy shoulder in the lower corner with clear sightline across the lake
      const camX = sx + fx * 1.0 + rx * sideSign * 4.5;
      const camY = sy + 5.2;
      const camZ = sz + fz * 1.0 + rz * sideSign * 4.5;
      const cam = game.freeCamera ?? game.rig.camera.clone();
      cam.fov = 42;
      cam.updateProjectionMatrix();
      cam.position.set(camX, camY, camZ);
      cam.up.set(0, 1, 0);
      cam.lookAt(-125, 34, -98);
      cam.updateMatrixWorld();
      game.freeCamera = cam;
      if (cut) game.stage.pipeline.cut();
    }, cut);
  };

  await shoulderView(true);
  await frames(10);

  let shoulderShotCaptured = false;
  await record(`${out}-shoulder.mp4`, 8.5, {
    fps: 30,
    onFrame: async (i, t) => {
      if (i === 12) {
        await page.evaluate(() => { (window as any).__toll.game.creature.setDrawn('shoulder'); });
      }
      await shoulderView(false);
      if (!shoulderShotCaptured && t > 4.4) { shoulderShotCaptured = true; await shot(`${out}-08-shoulder-midfall.png`); }
    },
  });
};

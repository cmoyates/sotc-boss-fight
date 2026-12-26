import type { CaptureContext } from '../../tools/capture';

// Run with tools/capture.ts against /?capture. Skip only rendering between studies.
export default async function capture({ page, frames, shot, out }: CaptureContext) {
  await frames(6);
  const advance = async (stage: string, seconds: number, x: number, z: number, yaw: number, pitch: number) => {
    console.log(await page.evaluate(({ stage, seconds, x, z, yaw, pitch }) => {
      const { game } = (window as any).__toll;
      if (stage) game.encounter.jump(stage);
      for (let tick = 0; tick < seconds * 120; tick++) {
        game.step(1 / 120);
        if (tick % 10 === 0) game.encounter.render(1 / 12, game.stage.pipeline.sky);
      }
      const point = game.player.view.position.clone().set(x, game.stage.physics.terrainHeight(x, z), z);
      game.placePlayer(point, yaw, pitch);
      const { gait } = game.creature.debug;
      return [game.time, game.creature.view.mood, game.encounter.tongueOffered, gait.centre.toArray()];
    }, { stage, seconds, x, z, yaw, pitch }));
    await frames(12, 1 / 24);
  };
  await advance('surrender', 22, 20, 6, 0.85, 0.36);
  await shot(out + '-walk.png');
  await advance('', 40, 56, 91, 0.68, 0.22);
  await shot(out + '-kneel.png');
  await advance('silence', 48, 26, 51, 0.4, 0.26);
  await shot(out + '-moon.png');
  await advance('', 1, 26, 55, 0.56, 0.36);
  await shot(out + '-east.png');
  await advance('', 1, 25, 54, 0.2, 0.24);
  await shot(out + '-north.png');
}

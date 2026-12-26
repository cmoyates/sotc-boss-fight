import type { CaptureContext } from '../../tools/capture';

export default async function capture({ page, out, record, shot }: CaptureContext) {
  const scenario = process.env.STUDY ?? 'walk';
  const run = (source: string) => page.evaluate('window.__toll.' + source);
  if (scenario === 'bell') {
    await run("creature.setDrawn('crown')");
    await run("frame(12)");
    await run("creature.setDrawn('tongue')");
    await run("frame(28)");
    await run("set.place(-4, 35)");
    await run("camera.position.set(7, 2.3, 56)");
    await run("controls.target.set(0, 9.8, 23)");
    await record(out + '.mp4', 8.5, { fps: 24 });
    if (!await run("creature.bellFallen")) throw new Error('Bell did not settle');
  } else if (scenario === 'walk') {
    await run("force('patrol')");
    await run('frame(2.8)');
    await record(out + '.mp4', 12, { fps: 24, onFrame: async index => {
      if (index % 72 === 0) await run("cameraView('" + ['side', 'front', 'below', 'far'][index / 72] + "')");
    } });
  } else if (scenario === 'yield') {
    await run("force('surrender')");
    await record(out + '.mp4', 10, { fps: 24, onFrame: async index => {
      if (index === 134) await run("cameraView('low')");
    } });
  } else if (scenario === 'curious') {
    await run("force('curious')");
    await run("cameraView('below')");
    await record(out + '.mp4', 9, { fps: 24 });
  } else {
    const views = ['side', 'front', 'below', 'far'];
    const moods = ['patrol', 'surrender', 'curious', 'inspect', 'drink', 'shake'];
    for (const mood of moods) {
      await run("test('reset')");
      await run("force('" + mood + "')");
      for (let index = 0; index < 4; index++) {
        await run("cameraView('" + views[index] + "')");
        await run('frame(' + (mood === 'patrol' ? 1.41 : mood === 'shake' ? 0.74 : 2.6) + ')');
        await shot(out + '-' + mood + '-' + index + '.png');
      }
    }
  }
}

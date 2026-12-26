import type { CaptureContext } from '../../tools/capture';

// bun tools/capture.ts --url 'http://127.0.0.1:5202/creature.html?capture' --scenario tests/creature/sheetCapture.ts --out progress/raw/poses --size 1920x1440
export default async function capture({ page, out, shot }: CaptureContext) {
  await page.evaluate("import('/tests/creature/silhouettes.ts').then(module => module.sheets())");
  for (const distance of [500, 200, 60]) {
    await page.evaluate(distance => {
      for (const canvas of document.querySelectorAll('canvas'))
        canvas.style.display = canvas.id === 'sheet' + distance ? 'block' : 'none';
    }, distance);
    await shot(out + '-' + distance + '.png');
  }
}

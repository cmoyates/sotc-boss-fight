import { expect, test } from 'bun:test';

/** A small run of the statistical climb test. Run climbReal.ts itself for the full table. */
async function survey(extra: string[]) {
  const script = new URL('./climbReal.ts', import.meta.url).pathname;
  const child = Bun.spawn(['bun', script, '--samples', '180', '--workers', '3', ...extra], { stdout: 'pipe', stderr: 'inherit' });
  const all = (await new Response(child.stdout).text()).split('\n').find((line) => line.startsWith('all'))!;
  const share = (pattern: RegExp) => Number(all.match(pattern)![1]);
  return { succeeded: share(/ ok\s+(\d+)%/), froze: share(/froze>1\.5s\s+(\d+)%/) };
}

for (const [name, extra] of [['standing', []], ['walking', ['--walk']]] as [string, string[]][]) {
  test(`at least 95 % of random starts on the real creature get somewhere: ${name}`, async () => {
    const { succeeded, froze } = await survey(extra);
    expect(succeeded).toBeGreaterThanOrEqual(95);
    expect(froze).toBeLessThanOrEqual(5);
  }, 60_000);
}

test('from beside the foot, wedged between two toes, the grip still finds the way up', async () => {
  const child = Bun.spawn(['bun', new URL('./climbToKnee.ts', import.meta.url).pathname], { stdout: 'pipe', stderr: 'inherit' });
  expect(await new Response(child.stdout).text()).toMatch(/beside footR: reached/);
}, 90_000);

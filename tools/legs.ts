/**
 * Plays legs of the game with the bot, side by side, and prints how long each took and what went wrong.
 *   bun tools/legs.ts [--url http://127.0.0.1:5199/?capture] [--limit 600] [--wall 75] shoulder crown crown:2 crown:3
 * `crown:2` is the crown leg played by another player (SEED=2). Judge pacing by the middle of several, never by one run.
 * `shoulder-crown:1` plays on from the shoulder until the crown is drawn.
 * A leg starts from the ground with the earlier stays already drawn and ends when its own stay is drawn.
 */
const args = process.argv.slice(2), option = (name: string, fallback: string) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args.splice(i, 2)[1]!; };
const url = option('url', 'http://127.0.0.1:5199/?capture'), limit = option('limit', '600'), wall = Number(option('wall', '75'));
const legs = args.length ? args : ['shoulder', 'crown'];

await Promise.all(legs.map(async (name, index) => {
  const [span = '', seed = '0'] = name.split(':'), [first = '', leg = first] = span.split('-');
  const process_ = Bun.spawn(['bun', 'tools/capture.ts', '--size', '480x270', '--url', url, '--scenario', 'tools/scenarios/playthrough.ts', '--out', `.tmp/leg-${leg}-${index}`],
    { env: { ...process.env, SEED: seed, FROM: first === 'knee' ? '' : first, UNTIL: `drew ${leg}`, LIMIT: limit, STILLS: '99999' }, stdout: 'pipe', stderr: 'pipe' });
  const timer = setTimeout(() => process_.kill(), wall * 1000);
  const text = await new Response(process_.stdout).text(); clearTimeout(timer);
  const lines = text.split('\n'); await Bun.write(`.tmp/leg-${leg}-${index}.txt`, text);
  const falls = lines.filter((line) => line.includes('back on the ground')), lost = lines.filter((line) => line.includes('grip lost')), count = (list: string[], pattern: RegExp) => {
    const counts = new Map<string, number>(); for (const line of list) { const key = pattern.exec(line)?.[1] ?? '?'; counts.set(key, (counts.get(key) ?? 0) + 1); }
    return [...counts].sort((a, b) => b[1] - a[1]).map(([key, n]) => `${key} ${n}`).join(', ');
  };
  const high = falls.filter((line) => Number(/from (-?\d+) m/.exec(line)?.[1]) > 8), last = lines.filter((line) => /^\d+s |^\*\* /.test(line)).at(-1) ?? '';
  console.log(`== ${name}: ${lines.find((line) => line.includes(`drew ${leg}`)) ? 'DONE' : 'not done'}; ${last.slice(0, 170)}\n   ${lines.filter((line) => /drew /.test(line) && line.startsWith('**')).map((line) => line.slice(3, 24)).join(', ')}\n   grips lost ${lost.length} (${count(lost, /lost: (\w+)/)}; ${count(lost, /during (\w+)/)}; on ${count(lost, / on (\w+)/)})\n   falls from above 8 m: ${high.length} (${count(high, /during (\w+)/)}), all returns to the ground ${falls.length}`);
  for (const line of high.slice(-6)) console.log(`   ${line.trim().slice(0, 230)}`);
  for (const line of lines.filter((l) => l.startsWith('view climb') || l.startsWith('view ride'))) console.log(`   ${line}`);
}));

export {};

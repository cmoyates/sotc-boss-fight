/** Contact sheet of stills: bun tools/sheet.ts out.png <tile width> <columns> a.png b.png ... */
const [out, width, columns, ...files] = process.argv.slice(2);
if (!out || !width || !columns || files.length === 0) throw new Error('usage: bun tools/sheet.ts out.png <tile width> <columns> files...');
const tileHeight = Math.round((Number(width) * 9) / 16 / 2) * 2;
const scaled = files.map((_, i) => `[${i}]scale=${width}:${tileHeight}:force_original_aspect_ratio=decrease,pad=${width}:${tileHeight}[t${i}]`).join(';');
const layout = files.map((_, i) => `${(i % Number(columns)) * Number(width)}_${Math.floor(i / Number(columns)) * tileHeight}`).join('|');
const filter = files.length === 1 ? `${scaled};[t0]copy` : `${scaled};${files.map((_, i) => `[t${i}]`).join('')}xstack=inputs=${files.length}:layout=${layout}:fill=black`;
const run = Bun.spawnSync(['ffmpeg', '-loglevel', 'error', '-y', ...files.flatMap((file) => ['-i', file]), '-filter_complex', filter, '-frames:v', '1', out], { stdout: 'inherit', stderr: 'inherit' });
process.exit(run.exitCode);

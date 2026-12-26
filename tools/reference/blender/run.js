/**
 * Entry for Baku's script_run (see build.js for its parameters). Two more are for looking before the long render:
 * `previews: { name: [left, right, bottom, top, percentage, samples] }` renders parts of the frame to `<view>/<name>.exr`;
 * develop.ts turns those into pictures.
 */
import { buildView } from './build.js';

const report = params.previewsOnly ? {} : await buildView({ fs, bulk, params }), { render } = C.scene;
for (const [name, [left, right, bottom, top, percentage, samples]] of Object.entries(params.previews ?? {})) {
  const whole = right - left > 0.99 && top - bottom > 0.99; render.use_border = render.use_crop_to_border = !whole; [render.border_min_x, render.border_max_x, render.border_min_y, render.border_max_y] = [left, right, bottom, top];
  const still = await ba.render.frame({ path: `${params.absolute}/${params.view}/${name}.exr`, file_format: 'OPEN_EXR', percentage, samples, attach: 'none' }); (report.previews ??= {})[name] = Math.round(still.elapsed_ms / 1000);
}
render.use_border = render.use_crop_to_border = false;
if (params.save) await ba.session.save({ path: params.save, compress: true });
return report;

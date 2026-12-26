/**
 * The day moon that is an eye: a real sphere far behind the mountains, shut by day, open at the end. The air in front of it is as
 * bright as the sky beside it, so its own light is added to the sky's rather than drawn over it. Lids, folds, iris and gaze follow
 * moonShading() in src/render/sky.ts; relief, wet edges and the depth of the socket are what the game's flat disc cannot have.
 * Once open it must be darker than the sky, which nothing behind all that air can be: then it stands just past the ruins.
 */
import bpy from 'bpy';
import { Matrix } from 'mathutils';
import { Graph } from './nodes.js';

export async function buildMoon({ behind, scene, absolute, data, eye }) {
  const { direction: [dx, dy, dz], radiusDegrees, stir, open, gaze } = scene.moon, toward = [dx, -dz, dy], distance = open > 0.01 ? 900 : 60000, radius = distance * Math.tan((radiusDegrees * Math.PI) / 180);
  bpy.ops.mesh.primitive_uv_sphere_add({ radius: 1, segments: 256, ring_count: 128 }); const ball = bpy.context.active_object; ball.name = 'moon'; bpy.ops.object.shade_smooth();
  // Local axes: X to the viewer's right, Z up, -Y towards the viewer.
  const flat = Math.hypot(toward[0], toward[1]), right = [toward[1] / flat, -toward[0] / flat, 0], up = [-toward[2] * toward[0] / flat, -toward[2] * toward[1] / flat, flat];
  ball.matrix_world = Matrix([[right[0] * radius, toward[0] * radius, up[0] * radius, eye[0] + toward[0] * distance], [right[1] * radius, toward[1] * radius, up[1] * radius, eye[1] + toward[1] * distance], [right[2] * radius, toward[2] * radius, up[2] * radius, eye[2] + toward[2] * distance], [0, 0, 0, 1]]);
  for (const kind of ['diffuse', 'transmission', 'volume_scatter', 'shadow']) ball[`visible_${kind}`] = false;

  const { material, g } = Graph.material('moon'), p = g.local(), [x, , z] = g.split(p), maria = g.noise(p, 1.5, { detail: 6, roughness: 0.6, distortion: 0.4 }), rough = g.noise(p, 9, { detail: 8, roughness: 0.62 });
  const bell = (value, sharpness) => { const wide = g.mul(value, sharpness); return g.math('EXPONENT', g.mul(g.mul(wide, wide), -1)); };
  const crater = (frequency, depth) => { const d = g.cells(p, frequency), rim = g.smooth(0.16, 0.24, d), wall = g.smooth(0.4, 0.25, d); return g.mul(g.sub(g.mul(rim, wall), g.mul(g.not(g.smooth(0.05, 0.2, d)), 1.1)), depth); };
  const few = g.smooth(0.45, 0.62, g.noise(p, 2.2)), pits = g.sum(g.mul(crater(4.5, 0.012), few), g.mul(crater(11, 0.005), g.smooth(0.4, 0.6, g.noise(p, 3.7))), crater(27, 0.0016));
  // The lids meet on a line that sags like a sleeping eye, and part from it.
  const bow = g.sub(1, g.mul(x, x)), line = g.sub(g.add(z, g.mul(bow, 0.1)), 0.02), wide = g.mul(g.math('SQRT', g.max(bow, 0)), open * 0.62), upper = g.sub(line, g.mul(wide, 0.95)), lower = g.add(line, g.mul(wide, 0.55)), ends = g.smooth(0, 0.3, g.not(g.math('ABSOLUTE', x)));
  const closed = g.mul(g.mul(bell(line, 42), ends), 1 - open), inside = open > 0.01 ? g.mul(g.not(g.smooth(-0.004, 0.004, upper)), g.smooth(-0.004, 0.004, lower)) : 0;
  const folds = [1, 2, 3, 4, 5].map((i) => g.mul(bell(g.sub(g.sub(g.sub(line, wide), i * 0.115 + 0.01 * i * i), g.mul(g.math('SINE', g.add(g.mul(x, 9), i * 2)), 0.018)), 24), 0.8 / i)).reduce((a, b) => g.add(a, b)), swell = g.mul(bell(g.max(upper, 0), 5.5), ends);
  const skin = g.sum(pits, g.mul(rough, 0.006), g.mul(closed, -0.03), g.mul(swell, 0.028), g.mul(folds, -(0.004 + 0.022 * stir)), g.mul(g.noise(g.vec('MULTIPLY', p, [5, 5, 34]), 1, { detail: 4 }), 0.008 * stir)), relief = open > 0.01 ? g.mix(skin, -0.02, inside) : skin, normal = g.bump(relief, radius);
  const [sx, sy, sz] = scene.sun.direction, sun = [sx, -sz, sy], long = Math.hypot(...sun), side = sun.map((v, k) => (v / long) * 0.8 - toward[k] * 1.25), sideLong = Math.hypot(...side), light = side.map((v) => v / sideLong), lit = g.add(g.pow(g.max(g.vec('DOT_PRODUCT', normal, light), 0), 0.8), 0.1);
  let own = g.scale(g.scale(g.tint([0.94, 0.9, 0.82], [0.6, 0.6, 0.62], g.smooth(0.45, 0.62, maria)), g.not(g.add(g.mul(closed, 0.5), g.mul(folds, 0.7 * stir)))), g.mul(lit, 0.66 + 0.3 * open)), veil = 1;
  if (open > 0.01) {
    const across = g.sub(x, gaze[0] * 0.3), above = g.sub(z, gaze[1] * 0.3), r = g.math('SQRT', g.add(g.mul(across, across), g.mul(above, above))), angle = g.math('ARCTAN2', above, across), cos = g.math('COSINE', angle), sin = g.math('SINE', angle), fibre = (count, along) => g.noise(g.combine(g.mul(cos, count), g.mul(sin, count), g.mul(r, along)), 1, { detail: 5, roughness: 0.65 });
    // Fibres run from the pupil outwards, gold about it and slate at the rim.
    const strands = g.add(g.mul(fibre(16, 3), 0.55), g.mul(fibre(42, 5), 0.45)), collar = g.add(0.2, g.mul(g.sub(fibre(7, 1), 0.5), 0.12)), crypts = g.not(g.smooth(0.12, 0.3, g.cells(g.combine(g.mul(cos, 6), g.mul(sin, 6), g.mul(r, 14)), 1))), pupil = g.smooth(gaze[2] - 0.004, gaze[2] + 0.012, r);
    let iris = g.tint([0.6, 0.33, 0.07], [0.075, 0.12, 0.165], g.smooth(-0.03, 0.07, g.sub(r, collar))); iris = g.scale(iris, g.range(0.32, 0.68, strands, 0.3, 1.75)); iris = g.scale(iris, g.sub(1, g.mul(crypts, 0.45))); iris = g.scale(iris, g.mul(g.sub(1, g.mul(g.smooth(0.315, 0.365, r), 0.78)), pupil));
    const vessel = (frequency, width) => g.mul(g.not(g.smooth(0, width, g.math('ABSOLUTE', g.sub(g.noise(p, frequency, { detail: 4, distortion: 1.1 }), 0.5)))), g.smooth(0.42, 0.85, r)); let white = g.tint([0.78, 0.72, 0.66], [0.5, 0.13, 0.09], g.sat(g.add(g.mul(vessel(3.2, 0.012), 0.75), g.mul(vessel(7, 0.014), 0.45)))); white = g.scale(white, g.range(0.3, 0.7, rough, 0.88, 1.08)); white = g.tint(white, [0.62, 0.3, 0.24], g.smooth(0.72, 0.97, g.math('ABSOLUTE', x), 0, 0.7));
    // The lids shade the ball beneath them, more from above; their own edges are wet.
    const shade = g.mul(g.smooth(0, 0.2, g.mul(upper, -1), 0.3, 1), g.smooth(0, 0.07, lower, 0.6, 1)), round = g.add(0.25, g.mul(g.max(g.vec('DOT_PRODUCT', g.geometry('Normal'), light), 0), 0.85)), glint = g.mul(g.not(g.smooth(0.03, 0.055, g.vec('LENGTH', g.combine(g.add(across, 0.12), g.mul(g.sub(above, 0.13), 0.8), 0)))), 0.9);
    let globe = g.scale(g.scale(g.tint(iris, white, g.smooth(0.35, 0.372, r)), g.mul(shade, round)), [1.25, 1.25, 1.25]); globe = g.vec('ADD', globe, g.combine(glint, g.mul(glint, 0.96), g.mul(glint, 0.88)));
    const rim = g.max(bell(g.sub(upper, 0.012), 85), bell(g.add(lower, 0.012), 85)); own = g.tint(own, g.scale([0.8, 0.45, 0.37], g.add(lit, 0.35)), g.mul(g.mul(rim, ends), 0.6)); own = g.tint(own, globe, inside); veil = 1 - 0.85 * open;
  }
  const colour = behind(g, { absolute, data, scene }, g.vec('MULTIPLY', g.geometry('Incoming'), [-1, -1, -1]), (sky) => g.vec('ADD', g.scale(sky, [veil, veil, veil]), own), distance < 5000 ? distance : Infinity);
  g.surface(g.node('ShaderNodeEmission', {}, { Color: colour, Strength: 1 }).outputs[0]); ball.data.materials.append(material); return ball;
}

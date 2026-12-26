/**
 * The day moon that is a closed eye: a real sphere far behind the mountains. By day the air in front of it is as bright as the
 * sky beside it, so its own light is added to the sky's rather than drawn over it.
 */
import bpy from 'bpy';
import { Matrix } from 'mathutils';
import { Graph } from './nodes.js';

export async function buildMoon({ scene, home, absolute, data, eye }) {
  const { direction: [dx, dy, dz], radiusDegrees, stir } = scene.moon, toward = [dx, -dz, dy], distance = 60000, radius = distance * Math.tan((radiusDegrees * Math.PI) / 180);
  bpy.ops.mesh.primitive_uv_sphere_add({ radius: 1, segments: 256, ring_count: 128 }); const ball = bpy.context.active_object; ball.name = 'moon'; bpy.ops.object.shade_smooth();
  // Local axes: X to the viewer's right, Z up, -Y towards the viewer.
  const flat = Math.hypot(toward[0], toward[1]), right = [toward[1] / flat, -toward[0] / flat, 0], up = [-toward[2] * toward[0] / flat, -toward[2] * toward[1] / flat, flat];
  ball.matrix_world = Matrix([[right[0] * radius, toward[0] * radius, up[0] * radius, eye[0] + toward[0] * distance], [right[1] * radius, toward[1] * radius, up[1] * radius, eye[1] + toward[1] * distance], [right[2] * radius, toward[2] * radius, up[2] * radius, eye[2] + toward[2] * distance], [0, 0, 0, 1]]);
  for (const kind of ['diffuse', 'glossy', 'transmission', 'volume_scatter', 'shadow']) ball[`visible_${kind}`] = false;

  const { material, g } = Graph.material('moon'), p = g.local(), [x, , z] = g.split(p), maria = g.noise(p, 1.5, { detail: 6, roughness: 0.6, distortion: 0.4 }), rough = g.noise(p, 9, { detail: 8, roughness: 0.62 });
  const crater = (frequency, depth) => { const d = g.cells(p, frequency), rim = g.smooth(0.16, 0.24, d), wall = g.smooth(0.4, 0.25, d); return g.mul(g.sub(g.mul(rim, wall), g.mul(g.not(g.smooth(0.05, 0.2, d)), 1.1)), depth); };
  const few = g.smooth(0.45, 0.62, g.noise(p, 2.2)), pits = g.sum(g.mul(crater(4.5, 0.012), few), g.mul(crater(11, 0.005), g.smooth(0.4, 0.6, g.noise(p, 3.7))), crater(27, 0.0016));
  // The seam where two lids meet, with the soft folds of skin that no moon should have.
  const line = g.sub(g.add(z, 0.05), g.mul(g.mul(x, x), 0.11)), seam = g.math('EXPONENT', g.mul(g.pow(g.math('ABSOLUTE', g.mul(line, 42)), 2), -1)), ends = g.smooth(0.98, 0.7, g.math('ABSOLUTE', x)), closed = g.mul(seam, ends), swell = g.mul(g.math('EXPONENT', g.mul(g.pow(g.mul(line, 5.5), 2), -1)), ends);
  const folds = g.mul(g.math('SINE', g.add(g.mul(line, 95), g.mul(maria, 3))), g.mul(g.math('EXPONENT', g.mul(g.math('ABSOLUTE', g.sub(line, 0.13)), -16)), ends));
  const relief = g.sum(pits, g.mul(rough, 0.006), g.mul(closed, -0.03), g.mul(swell, 0.03), g.mul(folds, 0.0022 + 0.004 * stir)), normal = g.bump(relief, radius);
  const [sx, sy, sz] = scene.sun.direction, sun = [sx, -sz, sy], long = Math.hypot(...sun), side = sun.map((v, k) => v / long * 0.8 - toward[k] * 1.25), sideLong = Math.hypot(...side), lit = g.max(g.vec('DOT_PRODUCT', normal, side.map((v) => v / sideLong)), 0);
  const dome = g.node('ShaderNodeTexEnvironment', { image: bpy.data.images.load(`${absolute}/${data}/sky.hdr`, { check_existing: true }) }, { 0: g.vec('MULTIPLY', g.geometry('Incoming'), [-1, -1, -1]) }).outputs[0];
  const rock = g.scale(g.tint([0.94, 0.9, 0.82], [0.6, 0.6, 0.62], g.smooth(0.45, 0.62, maria)), g.not(g.mul(closed, 0.5))), own = g.scale(rock, g.mul(g.add(g.pow(lit, 0.8), 0.1), 0.66));
  g.surface(g.node('ShaderNodeEmission', {}, { Color: g.vec('ADD', dome, own), Strength: 1 }).outputs[0]); ball.data.materials.append(material); return ball;
}

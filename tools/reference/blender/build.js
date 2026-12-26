/**
 * Builds one reference view in an empty Baku (Blender 5.3) session and saves it. Run through script_run with
 *   root: the repository, module_paths: [tools/reference/blender],
 *   params: { view: '.tmp/reference/<view>', sources: '<scan folder>', save: '<absolute .blend>', only?: 'ground,parts,…' }
 * after export.ts and prepare.ts. Axes: X east, Y north, Z up.
 */
import bpy from 'bpy';
import { Matrix } from 'mathutils';
import { Graph } from './nodes.js';
import { createMaterials } from './materials.js';
import { grassTuft, mossSprig, random } from './plants.js';
import { buildMoon } from './moon.js';

const D = bpy.data;
/** Dust and blue air as shares of the game's densities, and the height in metres over which the blue air thins. */
const HAZE = { dust: 0.6, blue: 1.6, height: 700 };

/**
 * The game's sky as it must be behind the haze box to look the same through it: the dome has the whole atmosphere painted in already,
 * so what the box adds on the way is taken out and what it swallows is given back.
 * `colour` turns the sky's own light into what should be seen there, for the moon, and
 * `distance` is where it stands when that is not beyond all the air.
 */
export function skyBehindHaze(g, { absolute, data, scene }, direction, colour = (sky) => sky, distance = Infinity) {
  const load = (name) => D.images.load(`${absolute}/${data}/${name}`, { check_existing: true }), sample = (name) => g.node('ShaderNodeTexEnvironment', { image: load(name), interpolation: 'Cubic' }, { 0: direction }).outputs[0], [rayleigh, mie, falloff] = scene.fog;
  const rise = g.max(g.split(direction)[2], 0.05), path = g.math('DIVIDE', distance === Infinity ? -1 : g.sub(g.math('EXPONENT', g.mul(rise, -distance / HAZE.height)), 1), rise), left = g.combine(...[0.55, 1, 1.75].map((tint) => g.math('EXPONENT', g.mul(path, (mie * HAZE.dust) / falloff + rayleigh * HAZE.blue * HAZE.height * tint)))), added = g.vec('MULTIPLY', sample('haze.hdr'), g.vec('SUBTRACT', [1, 1, 1], left));
  const seen = colour(sample('sky.hdr'));
  return g.vec('MAXIMUM', g.vec('DIVIDE', g.vec('SUBTRACT', seen, g.scale(added, 0.7)), left), g.scale(seen, distance === Infinity ? 0.35 : 0.05));
}

export async function buildView({ fs, bulk, params }) {
  HAZE.dust = params.dust ?? 0.6;
  const { view, sources, only } = params, data = `${view}/build`, scene = JSON.parse(fs.read(`${view}/scene.json`)), manifest = JSON.parse(fs.read(`${data}/manifest.json`)), C = bpy.context, report = {};
  const wanted = (name) => !only || only.split(',').includes(name), raw = (name) => { const b = fs.read_bytes(`${data}/${name}`); return b.byteOffset % 4 ? b.slice() : b; };
  const floats = (name) => { const b = raw(name); return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4); }, ints = (name) => { const b = raw(name); return new Int32Array(b.buffer, b.byteOffset, b.byteLength / 4); };
  const m = scene.camera.matrix, eye = [m[12], -m[14], m[13]], material = createMaterials({ textures: `${sources}/textures`, eye });
  /** The game's matrix (columns) for something whose vertices were turned to Z up. */
  const upright = (e) => Matrix([[e[0], -e[8], e[4], e[12]], [-e[2], e[10], -e[6], -e[14]], [e[1], -e[9], e[5], e[13]], [0, 0, 0, 1]]);
  const collection = (name, parent = C.scene.collection) => { const made = D.collections.new(name); parent.children.link(made); return made; };
  const mesh = async (name, home, { positions, index, sizes = 3, slots, uvs, materials, attributes = {} }) => {
    const object = D.objects.new(name, D.meshes.new(name)); home.objects.link(object); for (const item of materials) object.data.materials.append(item);
    const [first, ...others] = Object.entries(attributes);
    await bulk.mesh_upload({ object: object.name, positions, face_vertices: index, face_sizes: new Int32Array(index.length / sizes).fill(sizes), smooth: true, ...(slots ? { material_indices: slots } : {}), ...(uvs ? { uvs } : {}), ...(first ? { colors: first[1], color_name: first[0], color_domain: 'POINT' } : {}) });
    for (const [key, values] of others) object.data.attributes.new({ name: key, type: 'FLOAT_COLOR', domain: 'POINT' }).data.foreach_set('color', values);
    return object;
  };

  // ---- Sculpted things ---------------------------------------------------------------------------------------------------------
  if (wanted('parts')) {
    const home = collection('sculpted'), slots = ['limestone', 'bronze', 'root', 'wood', 'fresh', 'rock'].map(material), known = new Map(); let count = 0;
    for (const { geometry, group, name, matrices } of scene.objects) {
      for (const e of matrices) {
        const label = `${group} ${name.split('|').pop()}`; let object;
        if (known.has(geometry)) { object = D.objects.new(label, known.get(geometry)); home.objects.link(object); }
        else { object = await mesh(label, home, { positions: floats(`${geometry}.position.f32`), index: ints(`${geometry}.index.i32`), slots: ints(`${geometry}.slot.i32`), materials: slots, attributes: { surface: floats(`${geometry}.surface.f32`) } }); known.set(geometry, object.data); }
        object.matrix_world = upright(e); count++;
      }
    }
    report.sculpted = count;
  }

  // ---- Ground ------------------------------------------------------------------------------------------------------------------
  if (wanted('ground')) await mesh('ground', collection('ground'), { positions: floats('ground.position.f32'), index: ints('ground.index.i32'), sizes: 4, materials: [material('ground')], attributes: { masks: floats('ground.masks.f32'), more: floats('ground.more.f32'), turf: floats('ground.colour.f32') } });

  if (wanted('water')) {
    const half = 260, [x, y] = [-25, 15]; await mesh('lake', C.scene.collection, { positions: new Float32Array([x - half, y - half, 0, x + half, y - half, 0, x + half, y + half, 0, x - half, y + half, 0]), index: new Int32Array([0, 1, 2, 3]), sizes: 4, materials: [material('water')] });
  }

  // ---- Plants and stones ---------------------------------------------------------------------------------------------------------
  if (wanted('plants')) {
    const library = collection('library'), field = collection('scattered'), kinds = {};
    const family = (name) => { const made = collection(name, library); kinds[name] = made; return made; };
    const tall = family('tall kinds'), low = family('low kinds'), sprigs = family('sprig kinds'), stones = family('stone kinds');
    const plant = async (home, name, shape, use) => mesh(name, home, { positions: shape.positions, index: shape.index, materials: [material(use)], attributes: { blade: shape.blade } });
    for (let i = 0; i < 20; i++) await plant(tall, `tall ${String(i).padStart(2, '0')}`, grassTuft(random(100 + i), i < 10 ? { blades: 26, spread: 0.09, width: 0.005, heads: 0.24 } : { blades: 60, spread: 0.42, width: 0.009, heads: 0.3, segments: 3 }), 'grass');
    for (let i = 0; i < 5; i++) await plant(low, `low ${i}`, grassTuft(random(200 + i), { blades: 30, spread: 0.05, width: 0.0032, heads: 0, height: 0.2, splay: 0.9 }), 'turf');
    for (let i = 0; i < 10; i++) await plant(sprigs, `sprig ${i}`, mossSprig(random(300 + i)), 'sprig');
    // Scanned pebbles, each brought to its own centre.
    const before = new Set(Array.from(D.objects).map((o) => o.name)); bpy.ops.import_scene.gltf({ filepath: `${sources}/models/namaqualand_stones_01/namaqualand_stones_01_2k.gltf` });
    Array.from(D.objects).filter((o) => !before.has(o.name)).forEach((o, i) => {
      for (const c of Array.from(o.users_collection)) c.objects.unlink(o); if (o.type !== 'MESH') return;
      const n = o.data.vertices.length, p = new Float32Array(n * 3); o.data.vertices.foreach_get('co', p); const low3 = [Infinity, Infinity, Infinity], high3 = low3.map(() => -Infinity); for (let v = 0; v < n * 3; v++) { low3[v % 3] = Math.min(low3[v % 3], p[v]); high3[v % 3] = Math.max(high3[v % 3], p[v]); }
      const across = Math.max(high3[0] - low3[0], high3[1] - low3[1], high3[2] - low3[2]); for (let v = 0; v < n; v++) { p[v * 3] = (p[v * 3] - (low3[0] + high3[0]) / 2) / across * 0.16; p[v * 3 + 1] = (p[v * 3 + 1] - (low3[1] + high3[1]) / 2) / across * 0.16; p[v * 3 + 2] = ((p[v * 3 + 2] - low3[2]) / across - 0.12) * 0.16; }
      o.data.vertices.foreach_set('co', p); o.data.update(); o.parent = null; o.matrix_world = Matrix.Identity(4); o.name = `stone ${i}`; o.data.materials.clear(); o.data.materials.append(material('pebble')); stones.objects.link(o);
    });
    C.view_layer.layer_collection.children.get('library').exclude = true;
    for (const [name, kind] of [['tall', 'tall kinds'], ['low', 'low kinds'], ['stones', 'stone kinds'], ['moss', 'sprig kinds'], ['blades', 'low kinds'], ['litter', 'stone kinds']]) {
      const count = manifest.scatter?.[name] ?? 0; if (!count) continue; const rows = floats(`${name}.scatter.f32`), pick = (from, width) => { const out = new Float32Array(count * width); for (let i = 0; i < count; i++) for (let k = 0; k < width; k++) out[i * width + k] = rows[i * 13 + from + k]; return out; };
      const points = D.meshes.new(name), object = D.objects.new(`scatter ${name}`, points); field.objects.link(object); points.vertices.add(count); points.vertices.foreach_set('co', pick(0, 3));
      points.attributes.new({ name: 'turn', type: 'FLOAT_VECTOR', domain: 'POINT' }).data.foreach_set('vector', pick(3, 3)); points.attributes.new({ name: 'size', type: 'FLOAT_VECTOR', domain: 'POINT' }).data.foreach_set('vector', pick(6, 3));
      points.attributes.new({ name: 'kind', type: 'INT', domain: 'POINT' }).data.foreach_set('value', Int32Array.from(pick(9, 1))); const tint = new Float32Array(count * 4).fill(1); for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) tint[i * 4 + k] = rows[i * 13 + 10 + k]; points.attributes.new({ name: 'tint', type: 'FLOAT_COLOR', domain: 'POINT' }).data.foreach_set('color', tint); points.update();
      const tree = D.node_groups.new(`scatter ${name}`, 'GeometryNodeTree'); tree.interface.new_socket({ name: 'Geometry', in_out: 'INPUT', socket_type: 'NodeSocketGeometry' }); tree.interface.new_socket({ name: 'Geometry', in_out: 'OUTPUT', socket_type: 'NodeSocketGeometry' });
      const g = new Graph(tree), input = g.node('NodeGroupInput'), named = (key, data_type) => { const node = g.node('GeometryNodeInputNamedAttribute', { data_type }, { Name: key }); return Array.from(node.outputs).find((s) => s.enabled && s.name === 'Attribute'); };
      const models = g.node('GeometryNodeCollectionInfo', {}, { 'Separate Children': true, 'Reset Children': true }); models.inputs.get('Collection').default_value = kinds[kind];
      const placed = g.node('GeometryNodeInstanceOnPoints', {}, { Points: input.outputs[0], Instance: models.outputs[0], 'Pick Instance': true, 'Instance Index': named('kind', 'INT'), Rotation: g.node('FunctionNodeEulerToRotation', {}, { 0: named('turn', 'FLOAT_VECTOR') }).outputs[0], Scale: named('size', 'FLOAT_VECTOR') });
      g.node('NodeGroupOutput', {}, { 0: placed.outputs[0] }); object.modifiers.new('scatter', 'NODES').node_group = tree; report[name] = count;
    }
  }

  // ---- The Ringer --------------------------------------------------------------------------------------------------------------
  if (wanted('ringer')) {
    const home = collection('ringer'), body = ['tunic', 'wrap', 'tunic', 'sash', 'hood', 'bone', 'slit', 'boot', 'hook', 'trouser', 'skin', 'sole'];
    for (const { name, kind } of scene.ringer.parts) {
      const cloth = kind === 'mantle' || kind === 'ribbons', object = await mesh(`ringer ${kind}`, home, { positions: floats(`${name}.position.f32`), index: ints(`${name}.index.i32`), slots: ints(`${name}.slot.i32`), materials: (kind === 'body' ? body : [kind === 'metal' ? 'hook' : kind === 'mantle' ? 'mantle' : 'ribbon']).map(material), attributes: { Color: floats(`${name}.colour.f32`), rest: floats(`${name}.local.f32`) }, ...(cloth ? { uvs: floats(`${name}.uv.f32`) } : {}) });
      const smooth = object.modifiers.new('smooth', 'SUBSURF'); smooth.levels = smooth.render_levels = cloth ? 3 : 1;
      if (cloth) {
        // Gathers and creases that a cloth this coarse cannot hold, then a hem with some thickness.
        const folds = D.textures.new(`${kind} folds`, 'CLOUDS'); folds.noise_scale = kind === 'mantle' ? 0.1 : 0.07; folds.noise_depth = 2; const push = object.modifiers.new('folds', 'DISPLACE'); push.texture = folds; push.texture_coords = 'UV'; push.strength = kind === 'mantle' ? 0.022 : 0.008; push.mid_level = 0.5;
        const thick = object.modifiers.new('thickness', 'SOLIDIFY'); thick.thickness = 0.003; thick.offset = 0;
      }
    }
  }
  if (wanted('shapes')) {
    const home = collection('shapes'), use = { ribbon: 'ribbon', rope: 'rope', birds: 'bird', hares: 'hare', leaves: 'leaf', moss: 'beard', fish: 'fish' };
    for (const { name, kind } of manifest.shapes ?? []) {
      const index = ints(`shape-${name}.index.i32`); await mesh(name, home, { positions: floats(`shape-${name}.position.f32`), index, uvs: floats(`shape-${name}.uv.f32`), materials: [material(use[kind] ?? (kind.includes('leaves') ? 'leaf' : 'root'))], attributes: { surface: floats(`shape-${name}.surface.f32`) } });
      if (!use[kind]) (report.unknown ??= []).push(name);
    }
  }

  // ---- Light -------------------------------------------------------------------------------------------------------------------
  const [sx, sy, sz] = scene.sun.direction, sun = [sx, -sz, sy], away = 1 / Math.hypot(...sun), light = D.lights.new('sun', 'SUN'), lamp = D.objects.new('sun', light), air = scene.sun.color;
  // The haze box takes a little of the sun on its way down; the game's colour is what arrives, so give that back.
  light.energy = 1; light.color = [1, 1, 1]; const arriving = air.map((v, k) => v * Math.exp(((scene.fog[1] * HAZE.dust) / scene.fog[2] + scene.fog[0] * HAZE.blue * HAZE.height * [0.55, 1, 1.75][k]) / (sun[2] * away))), strongest = Math.max(...arriving); light.energy = strongest; light.color = arriving.map((v) => v / strongest); light.angle = 0.012;
  lamp.rotation_mode = 'QUATERNION'; lamp.matrix_world = lookAlong(sun.map((v) => -v * away)); C.scene.collection.objects.link(lamp);

  const world = D.worlds.new('sky'); C.scene.world = world; world.use_nodes = true;
  { const g = new Graph(world.node_tree), direction = g.node('ShaderNodeTexCoord').outputs.get('Generated'), dome = skyBehindHaze(g, { absolute: params.absolute, data, scene }, direction), toward = g.vec('DOT_PRODUCT', g.vec('NORMALIZE', direction), sun.map((v) => v * away));
    const disc = g.smooth(Math.cos(0.0125), Math.cos(0.0095), toward), seen = g.vec('ADD', dome, g.scale(g.scale(air, 45), g.mul(disc, g.ray('Is Camera Ray')))); g.node('ShaderNodeOutputWorld', {}, { Surface: g.node('ShaderNodeBackground', {}, { Color: seen, Strength: 1 }).outputs[0] }); }

  if (wanted('clouds')) {
    // Cloud shadows: a sheet at the clouds' height that only shadow rays can see.
    const size = 40000, sheet = await mesh('cloud shadow', C.scene.collection, { positions: new Float32Array([-size, -size, 1700, size, -size, 1700, size, size, 1700, -size, size, 1700]), index: new Int32Array([0, 1, 2, 3]), sizes: 4, materials: [] }), { material: shade, g } = Graph.material('cloud shadow'), [ox, oy, per, strength] = scene.cloudShadow.map;
    const [x, y] = g.split(g.geometry('Position')), light = g.image(params.absolute + `/${data}/cloud-shadow.png`, g.combine(g.mul(g.add(x, ox), per), g.mul(g.sub(y, oy), per), 0), { raw: true }); g.surface(g.node('ShaderNodeBsdfTransparent', {}, { 0: g.tint([1, 1, 1], light, strength) }).outputs[0]);
    sheet.data.materials.append(shade); for (const kind of ['camera', 'diffuse', 'glossy', 'transmission', 'volume_scatter']) sheet[`visible_${kind}`] = false;
  }

  if (wanted('haze')) {
    // Haze hugs the ground; clear blue air reaches higher. Both are the game's own densities, lit here by sun and sky.
    const half = 8300, low = -60, top = 1500, corners = []; for (const z of [low, top]) for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) corners.push(x * half, y * half, z);
    const box = await mesh('haze', C.scene.collection, { positions: new Float32Array(corners), index: new Int32Array([0, 3, 2, 1, 4, 5, 6, 7, 0, 1, 5, 4, 1, 2, 6, 5, 2, 3, 7, 6, 3, 0, 4, 7]), sizes: 4, materials: [] }), { material: haze, g } = Graph.material('haze'), z = g.split(g.geometry('Position'))[2], [rayleigh, mie, falloff] = scene.fog;
    // Light scatters more than once here and never does in the game, so the same veil needs less dust.
    const { dust: thin, blue, height } = HAZE;
    const dust = g.mul(mie * thin, g.math('EXPONENT', g.mul(g.max(z, -2), -falloff))), clear = g.mul(rayleigh * 1.75 * blue, g.math('EXPONENT', g.mul(g.max(z, 0), -1 / height)));
    // Mist on the lake: six metres deep, in slow banks.
    const place = g.geometry('Position'), banks = g.smooth(0.42, 0.66, g.noise(place, 0.02, { detail: 3 })), shore = g.smooth(150, 60, g.vec('LENGTH', g.vec('MULTIPLY', g.vec('SUBTRACT', place, [-25, 15, 0]), [0.8, 1, 0]))), mist = g.mul(g.mul(0.0032 * scene.fog[3] * thin, g.math('EXPONENT', g.mul(g.max(z, 0), -0.16))), g.mul(shore, banks));
    const both = g.node('ShaderNodeAddShader', {}, { 0: g.node('ShaderNodeVolumeScatter', {}, { Color: [1, 1, 1], Density: g.add(dust, mist), Anisotropy: 0.7 }).outputs[0], 1: g.node('ShaderNodeVolumeScatter', {}, { Color: [0.55 / 1.75, 1 / 1.75, 1], Density: clear, Anisotropy: 0 }).outputs[0] }).outputs[0];
    g.node('ShaderNodeOutputMaterial', {}, { Volume: both }); box.data.materials.append(haze); box.visible_shadow = true;
  }
  if (wanted('moon')) await buildMoon({ behind: skyBehindHaze, scene, mesh, home: C.scene.collection, absolute: params.absolute, data, eye });
  for (const { matrix, radius, lamp: glow, aperture } of scene.lamps ?? []) {
    bpy.ops.mesh.primitive_uv_sphere_add({ radius, segments: 48, ring_count: 32 }); const ball = C.active_object, { material: ember, g } = Graph.material('eye lamp'); ball.name = 'eye lamp'; ball.matrix_world = upright(matrix); bpy.ops.object.shade_smooth();
    g.surface(g.principled({ 'Base Color': [0.05, 0.035, 0.02], Roughness: 0.12, 'Emission Color': [1, 0.48, 0.14], 'Emission Strength': 4 * (glow ?? 1) * (aperture ?? 1) })); ball.data.materials.append(ember);
  }

  // ---- Camera and render settings -------------------------------------------------------------------------------------------------
  const camera = D.cameras.new('view'), shot = D.objects.new('view', camera); C.scene.collection.objects.link(shot); C.scene.camera = shot; camera.sensor_fit = 'VERTICAL'; camera.angle_y = (scene.camera.fov * Math.PI) / 180; camera.clip_start = 0.05; camera.clip_end = 120000;
  shot.matrix_world = Matrix([[m[0], m[4], m[8], m[12]], [-m[2], -m[6], -m[10], -m[14]], [m[1], m[5], m[9], m[13]], [0, 0, 0, 1]]);
  const { render, cycles, view_settings: grade } = C.scene; render.engine = 'CYCLES'; [render.resolution_x, render.resolution_y] = params.size ?? [1600, 900]; render.resolution_percentage = 100; cycles.device = 'GPU'; cycles.samples = 384; cycles.use_adaptive_sampling = true; cycles.adaptive_threshold = 0.02; cycles.adaptive_min_samples = 48;
  cycles.use_denoising = true; cycles.denoiser = 'OPENIMAGEDENOISE'; cycles.denoising_use_gpu = true; cycles.denoising_input_passes = 'RGB_ALBEDO_NORMAL'; cycles.max_bounces = 8; cycles.diffuse_bounces = 4; cycles.glossy_bounces = 4; cycles.transmission_bounces = 4; cycles.transparent_max_bounces = 16; cycles.volume_bounces = 1; cycles.sample_clamp_indirect = 6; cycles.caustics_reflective = cycles.caustics_refractive = false;
  render.use_persistent_data = false; render.use_simplify = true; cycles.texture_limit_render = "2048"; grade.view_transform = 'AgX'; grade.look = 'None'; grade.exposure = scene.exposureStops;
  report.objects = D.objects.length; return report;
}

/** World matrix whose -Z looks along `direction`. */
function lookAlong(direction) {
  const z = direction.map((v) => -v), flat = Math.hypot(z[0], z[1]) || 1, x = [-z[1] / flat, z[0] / flat, 0], y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
  return Matrix([[x[0], y[0], z[0], 0], [x[1], y[1], z[1], 0], [x[2], y[2], z[2], 0], [0, 0, 0, 1]]);
}

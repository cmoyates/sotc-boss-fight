/** Shader graphs written as expressions. Every function takes numbers, [r, g, b] colours or sockets, and returns a socket. */
import bpy from 'bpy';

const isSocket = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

export class Graph {
  constructor(tree) { this.tree = tree; tree.nodes.clear(); this.cache = new Map(); }
  static material(name) {
    const material = bpy.data.materials.new(name); material.use_nodes = true;
    return { material, g: new Graph(material.node_tree) };
  }
  set(socket, value) {
    if (value === undefined) return;
    if (isSocket(value)) this.tree.links.new(value, socket);
    else if (Array.isArray(value)) socket.default_value = socket.type === 'RGBA' ? [...value.slice(0, 3), 1] : value;
    else if (socket.type === 'RGBA') socket.default_value = [value, value, value, 1];
    else if (socket.type === 'VECTOR') socket.default_value = [value, value, value];
    else socket.default_value = value;
  }
  /** `inputs` maps a socket's name or index to its value. */
  node(type, properties = {}, inputs = {}) {
    const node = this.tree.nodes.new(type);
    for (const [key, value] of Object.entries(properties)) node[key] = value;
    for (const [key, value] of Object.entries(inputs)) this.set(/^\d+$/.test(key) ? node.inputs[Number(key)] : node.inputs.get(key), value);
    return node;
  }
  once(key, make) { if (!this.cache.has(key)) this.cache.set(key, make()); return this.cache.get(key); }

  math(operation, a, b, c, clamp = false) { return this.node('ShaderNodeMath', { operation, use_clamp: clamp }, { 0: a, 1: b, 2: c }).outputs[0]; }
  add(a, b) { return this.math('ADD', a, b); }
  sub(a, b) { return this.math('SUBTRACT', a, b); }
  mul(a, b) { return this.math('MULTIPLY', a, b); }
  max(a, b) { return this.math('MAXIMUM', a, b); }
  min(a, b) { return this.math('MINIMUM', a, b); }
  pow(a, b) { return this.math('POWER', a, b); }
  not(a) { return this.math('SUBTRACT', 1, a, undefined, true); }
  sat(a) { return this.math('MULTIPLY', a, 1, undefined, true); }
  sum(...values) { return values.reduce((a, b) => this.add(a, b)); }
  smooth(from, to, value, low = 0, high = 1) {
    return this.node('ShaderNodeMapRange', { interpolation_type: 'SMOOTHSTEP', clamp: true }, { 0: value, 1: from, 2: to, 3: low, 4: high }).outputs[0];
  }
  /** Linear, clamped. */
  range(from, to, value, low = 0, high = 1) { return this.node('ShaderNodeMapRange', { clamp: true }, { 0: value, 1: from, 2: to, 3: low, 4: high }).outputs[0]; }
  mix(a, b, factor) { return this.node('ShaderNodeMix', { data_type: 'FLOAT', clamp_factor: true }, { 0: factor, 2: a, 3: b }).outputs[0]; }
  tint(a, b, factor, blend_type = 'MIX') { return this.node('ShaderNodeMix', { data_type: 'RGBA', clamp_factor: true, blend_type }, { 0: factor, 6: a, 7: b }).outputs[2]; }
  /** Colour times a number or a colour. */
  scale(colour, factor) { return this.vec('MULTIPLY', colour, isSocket(factor) && factor.type === 'VALUE' ? this.combine(factor, factor, factor) : factor); }
  vec(operation, a, b) { return this.node('ShaderNodeVectorMath', { operation }, { 0: a, 1: b }).outputs[operation === 'DOT_PRODUCT' || operation === 'LENGTH' || operation === 'DISTANCE' ? 1 : 0]; }
  combine(x, y, z) { return this.node('ShaderNodeCombineXYZ', {}, { 0: x, 1: y, 2: z }).outputs[0]; }
  split(vector) { const node = this.node('ShaderNodeSeparateXYZ', {}, { 0: vector }); return [node.outputs[0], node.outputs[1], node.outputs[2]]; }
  luminance(colour) { return this.node('ShaderNodeRGBToBW', {}, { 0: colour }).outputs[0]; }

  attribute(name, type = 'GEOMETRY') { return this.once(`a:${type}:${name}`, () => this.node('ShaderNodeAttribute', { attribute_name: name, attribute_type: type })); }
  local() { return this.once('local', () => this.node('ShaderNodeTexCoord')).outputs.get('Object'); }
  uv() { return this.once('local', () => this.node('ShaderNodeTexCoord')).outputs.get('UV'); }
  geometry(output) { return this.once('geometry', () => this.node('ShaderNodeNewGeometry')).outputs.get(output); }
  ray(output) { return this.once('ray', () => this.node('ShaderNodeLightPath')).outputs.get(output); }

  noise(position, frequency, { detail = 4, roughness = 0.55, distortion = 0 } = {}) {
    return this.node('ShaderNodeTexNoise', { noise_dimensions: '3D' }, { Vector: position, Scale: frequency, Detail: detail, Roughness: roughness, Distortion: distortion }).outputs[0];
  }
  cells(position, frequency, { feature = 'F1', randomness = 1, smoothness } = {}) {
    return this.node('ShaderNodeTexVoronoi', { feature }, { Vector: position, Scale: frequency, Randomness: randomness, ...(smoothness === undefined ? {} : { Smoothness: smoothness }) }).outputs[0];
  }
  image(path, position, { raw = false, box = 0 } = {}) {
    const image = bpy.data.images.load(path, { check_existing: true }); image.colorspace_settings.name = raw ? 'Non-Color' : 'sRGB';
    return this.node('ShaderNodeTexImage', { image, projection: box ? 'BOX' : 'FLAT', projection_blend: box, interpolation: 'Linear', extension: 'REPEAT' }, { Vector: position }).outputs[0];
  }
  bump(height, distance = 1, strength = 1, normal) { return this.node('ShaderNodeBump', {}, { Strength: strength, Distance: distance, Height: height, ...(normal ? { Normal: normal } : {}) }).outputs[0]; }
  principled(inputs) { return this.node('ShaderNodeBsdfPrincipled', {}, inputs).outputs[0]; }
  blend(a, b, factor) { return this.node('ShaderNodeMixShader', {}, { 0: factor, 1: a, 2: b }).outputs[0]; }
  surface(shader, displacement) { const out = this.node('ShaderNodeOutputMaterial', {}, { Surface: shader }); if (displacement) this.set(out.inputs.get('Displacement'), displacement); return out; }
}

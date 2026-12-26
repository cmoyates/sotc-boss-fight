/**
 * Takes the real scene out of the running game, as it stands at one of the views in views.ts, for a path tracer.
 *
 *   VIEW=meadow bun tools/capture.ts --url "http://127.0.0.1:5207/?capture" --scenario tools/reference/export.ts --out .tmp/reference --size 2560x1440
 *
 * Writes `<out>/<view>/`: game.png (the game's own frame), scene.json (camera, sun, exposure, list of objects) and raw little-endian
 * buffers. Coordinates are the game's: metres, +X east, +Y up, -Z north. Nothing in src/ is changed: the scenario reads the scene
 * graph, and shapes that only exist in vertex shaders (cloth strips, roots, leaves, birds) are captured with transform feedback.
 */
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import type { CaptureContext } from '../capture';
import { poseView, viewByName } from './views';

/** Floats per captured corner: world 3, normal 3, colour 3, uv 2, surface 4, local 3. */
const CAPTURED = ['vWorld', 'vNormal', 'vColor', 'vUv', 'vSurface', 'vLocal'];

/** Asks every material built by the game to hand its vertex output over when we want it. Runs before the page's own code. */
const installCapture = (names: string[]) => {
  const prototype = WebGL2RenderingContext.prototype, sources = new WeakMap<WebGLShader, string>(), shaders = new WeakMap<WebGLProgram, WebGLShader[]>(), able = new WeakSet<WebGLProgram>();
  const { shaderSource, attachShader, linkProgram, useProgram, drawElements, drawElementsInstanced } = prototype; let program: WebGLProgram | null = null;
  const capture = { armed: null as string | null, results: [] as { name: string; data: Float32Array }[] }; (window as any).__capture = capture;
  prototype.shaderSource = function (shader, source) { sources.set(shader, source); shaderSource.call(this, shader, source); };
  prototype.attachShader = function (to, shader) { shaders.set(to, [...(shaders.get(to) ?? []), shader]); attachShader.call(this, to, shader); };
  prototype.linkProgram = function (target) {
    const vertex = (shaders.get(target) ?? []).find((shader) => this.getShaderParameter(shader, this.SHADER_TYPE) === this.VERTEX_SHADER);
    // Shadow variants share the declarations but not the motion vectors; they are never captured.
    if (vertex && names.every((name) => new RegExp(`out vec\\d ${name};`).test(sources.get(vertex) ?? ''))) { this.transformFeedbackVaryings(target, names, this.INTERLEAVED_ATTRIBS); able.add(target); }
    linkProgram.call(this, target);
  };
  prototype.useProgram = function (next) { program = next; useProgram.call(this, next); };
  /** Indexed draws are not allowed while feedback is active: every vertex is captured once, as a point, and the index applied here. */
  const intercept = (gl: WebGL2RenderingContext, count: number, type: number, offset: number, instances: number, draw: () => void) => {
    const name = capture.armed; draw(); if (!name || !program || !able.has(program) || count * instances === 0) return;
    capture.armed = null; const index = type === gl.UNSIGNED_INT ? new Uint32Array(count) : new Uint16Array(count); gl.getBufferSubData(gl.ELEMENT_ARRAY_BUFFER, offset, index);
    let vertices = 0; for (const i of index) vertices = Math.max(vertices, i + 1);
    const floats = vertices * instances * 18, buffer = gl.createBuffer(), feedback = gl.createTransformFeedback();
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, feedback); gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, buffer); gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER, floats * 4, gl.STREAM_READ);
    gl.enable(gl.RASTERIZER_DISCARD); gl.beginTransformFeedback(gl.POINTS); gl.drawArraysInstanced(gl.POINTS, 0, vertices, instances); gl.endTransformFeedback(); gl.disable(gl.RASTERIZER_DISCARD);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null); gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null); gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, null);
    const each = new Float32Array(floats), data = new Float32Array(count * instances * 18); gl.bindBuffer(gl.COPY_READ_BUFFER, buffer); gl.getBufferSubData(gl.COPY_READ_BUFFER, 0, each); gl.bindBuffer(gl.COPY_READ_BUFFER, null); gl.deleteBuffer(buffer); gl.deleteTransformFeedback(feedback);
    for (let n = 0, to = 0; n < instances; n++) for (let i = 0; i < count; i++, to += 18) { const from = (n * vertices + index[i]!) * 18; data.set(each.subarray(from, from + 18), to); }
    capture.results.push({ name, data });
  };
  prototype.drawElements = function (mode, count, type, offset) { intercept(this, count, type, offset, 1, () => drawElements.call(this, mode, count, type, offset)); };
  prototype.drawElementsInstanced = function (mode, count, type, offset, instances) { intercept(this, count, type, offset, instances, () => drawElementsInstanced.call(this, mode, count, type, offset, instances)); };
};

/** Runs inside the page. Sends every buffer to `address` and returns the description of the scene. */
const collect = async ({ address }: { address: string }) => {
  const { game } = (window as any).__toll, { stage } = game, { pipeline } = stage, { renderer } = pipeline, capture = (window as any).__capture;
  const gl = renderer.getContext() as WebGL2RenderingContext, V = game.player.view.position.constructor;
  const send = async (name: string, data: ArrayBufferView) => { const reply = await fetch(`${address}/${name}`, { method: 'POST', body: data as BodyInit }); if (!reply.ok) throw new Error(`could not store ${name}`); return name; };
  /** Reads a texture that lives on the GPU. */
  const pixels = (texture: any, width: number, height: number, float: boolean) => {
    const buffer = gl.createFramebuffer(), before = gl.getParameter(gl.FRAMEBUFFER_BINDING); gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, renderer.properties.get(texture).__webglTexture, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('texture cannot be read');
    const data = float ? new Float32Array(width * height * 4) : new Uint8Array(width * height * 4); gl.readPixels(0, 0, width, height, gl.RGBA, float ? gl.FLOAT : gl.UNSIGNED_BYTE, data);
    gl.bindFramebuffer(gl.FRAMEBUFFER, before); gl.deleteFramebuffer(buffer); return data;
  };

  // Capture shader-made shapes during the main pass of one ordinary frame.
  const shaped: string[] = [], skip = new Set(['terrain', 'pebbles', 'grass0', 'grass1', 'grass2', 'tufts', 'lamp', 'ringer-body', 'ringer-cloth', 'ringer-metal']);
  const restore: (() => void)[] = []; let main = false; const after = pipeline.afterReflection; pipeline.afterReflection = () => { after(); main = true; };
  let index = 0;
  pipeline.scene.traverse((object: any) => {
    const name = object.material?.name; if (!object.isMesh || !name || skip.has(name) || object.geometry.attributes.surface) return;
    const tag = `${name}-${index++}`, previous = object.onBeforeRender; object.onBeforeRender = (...all: unknown[]) => { previous.apply(object, all); if (main) capture.armed = tag; };
    restore.push(() => { object.onBeforeRender = previous; });
  });
  (window as any).__toll.frame(1 / 60);
  for (const undo of restore) undo(); pipeline.afterReflection = after; capture.armed = null;
  for (const { name, data } of capture.results) { await send(`shape-${name}.bin`, data); shaped.push(name); } capture.results.length = 0;

  // Sculpted parts keep their own space, so that surface detail stays fixed to a moving limb.
  const geometries = new Map<any, string>(), objects: { geometry: string; group: string; name: string; tint: number[]; matrices: number[][] }[] = [];
  const store = async (geometry: any, hint: string) => {
    const known = geometries.get(geometry); if (known) return known;
    const name = `part-${geometries.size}-${hint.replace(/[^a-zA-Z0-9_]/g, '_')}`; geometries.set(geometry, name); const { position, surface, normal } = geometry.attributes, count = position.count;
    const normals = new Float32Array(count * 3); for (let i = 0; i < count; i++) { normals[i * 3] = normal.getX(i); normals[i * 3 + 1] = normal.getY(i); normals[i * 3 + 2] = normal.getZ(i); }
    await send(`${name}.position.f32`, new Float32Array(position.array)); await send(`${name}.normal.f32`, normals); await send(`${name}.surface.u8`, new Uint8Array(surface.array)); await send(`${name}.index.u32`, new Uint32Array(geometry.index.array));
    return name;
  };
  for (const batch of stage.props.batches) {
    if (!batch.matrices.length) continue; const { asset, part } = batch.placements[0]; if (!batch.mesh.geometry.attributes.surface) continue;
    objects.push({ geometry: await store(batch.mesh.geometry, part), group: asset.includes('rocks') ? 'rock' : asset.includes('trees') ? 'tree' : 'ruin', name: `${asset}|${part}`, tint: batch.mesh.material.uniforms.uStoneTint.value, matrices: batch.matrices.map((m: any) => [...m.elements]) });
  }
  const propMeshes = new Set(); stage.props.object.traverse((object: any) => propMeshes.add(object));
  const bodies: any[] = []; pipeline.scene.traverseVisible((object: any) => { if (object.isMesh && object.geometry.attributes.surface && !propMeshes.has(object)) bodies.push(object); });
  for (const object of bodies) {
    let matrices = [[...object.matrixWorld.elements]];
    if (object.isInstancedMesh) { if (!object.count) continue; matrices = Array.from({ length: object.count }, (_, i) => { const m = object.matrixWorld.clone(); object.getMatrixAt(i, m); return [...m.premultiply(object.matrixWorld).elements]; }); }
    let owner = object, bone = ''; while (owner && !bone) { for (const [name, joint] of Object.entries(game.creature.debug.rig.bones) as [string, any][]) if (joint.mesh === owner) bone = name; owner = owner.parent; }
    objects.push({ geometry: await store(object.geometry, object.geometry.name || bone || object.material.name), group: bone ? 'creature' : 'debris', name: bone || object.material.name, tint: object.material.uniforms.uStoneTint?.value ?? [1, 1, 1], matrices });
  }

  // The Ringer, posed by the skeleton and dressed by the cloth simulation. Corners stay shared so that the figure can be smoothed.
  const figure: { name: string; kind: string }[] = []; const point = new V();
  const pose = async (mesh: any, kind: string) => {
    mesh.updateMatrixWorld(true); const { position, color, uv } = mesh.geometry.attributes, posed = new Float32Array(position.count * 3), colours = new Float32Array(position.count * 3), local = new Float32Array(position.array);
    for (let i = 0; i < position.count; i++) { point.fromBufferAttribute(position, i); if (mesh.isSkinnedMesh) mesh.applyBoneTransform(i, point); point.applyMatrix4(mesh.matrixWorld).toArray(posed, i * 3); colours.set([color.getX(i), color.getY(i), color.getZ(i)], i * 3); }
    const name = `ringer-${figure.length}-${kind}`; await send(`${name}.position.f32`, posed); await send(`${name}.color.f32`, colours); await send(`${name}.local.f32`, local); await send(`${name}.index.u32`, new Uint32Array(mesh.geometry.index.array));
    if (uv) await send(`${name}.uv.f32`, new Float32Array(uv.array)); figure.push({ name, kind });
  };
  await pose(game.player.model.body, 'body'); await pose(game.player.model.key, 'metal');
  if (game.player.cloth) { await pose(game.player.cloth.mantle, 'mantle'); await pose(game.player.cloth.ribbons, 'ribbons'); }

  // Where grass grows on the creature.
  const tufts: { name: string; count: number; matrix: number[] }[] = [];
  for (const { mesh, owner } of game.creatureVisual.tufts) {
    const { aRoot, aNormal, aHeight } = mesh.geometry.attributes, name = `tufts-${tufts.length}`; owner.updateMatrixWorld(true);
    await send(`${name}.root.f32`, new Float32Array(aRoot.array)); await send(`${name}.normal.f32`, new Float32Array(aNormal.array)); await send(`${name}.height.f32`, new Float32Array(aHeight.array)); tufts.push({ name, count: aHeight.count, matrix: [...owner.matrixWorld.elements] });
  }
  const lamps = game.creatureVisual.eyes.map(({ ball, uniforms }: any) => ({ matrix: [...ball.matrixWorld.elements], radius: ball.geometry.parameters.radius, gaze: uniforms.uGaze.value.toArray(), aperture: uniforms.uAperture.value, lamp: uniforms.uLamp.value }));

  // Ground, sky and light.
  const { fields } = stage.data, globals = pipeline.sky.uniforms;
  await send('terrain-core.f32', fields.coreHeights); await send('terrain-splat.u8', fields.splat);
  const farSize = globals.uHeightFar.value.image.width, far = pixels(globals.uHeightFar.value, farSize, farSize, true), farHeights = new Float32Array(farSize * farSize); for (let i = 0; i < farHeights.length; i++) farHeights[i] = far[i * 4]!;
  await send('terrain-far.f32', farHeights);
  const dome = globals.uSkyA.value.image, a = pixels(globals.uSkyA.value, dome.width, dome.height, true) as Float32Array, b = pixels(globals.uSkyB.value, dome.width, dome.height, true) as Float32Array, blend = globals.uSkyBlend.value;
  for (let i = 0; i < a.length; i++) a[i] = a[i]! + (b[i]! - a[i]!) * blend; await send('sky.f32', a);
  const clear = globals.uSkyClear.value.image; await send('sky-clear.f32', pixels(globals.uSkyClear.value, clear.width, clear.height, true));
  const shade = globals.uCloudShadow.value.image, shadeData = pixels(globals.uCloudShadow.value, shade.width, shade.height, false), shadeOnly = new Uint8Array(shade.width * shade.height); for (let i = 0; i < shadeOnly.length; i++) shadeOnly[i] = shadeData[i * 4]!; await send('cloud-shadow.u8', shadeOnly);
  const trample = globals.uTrampleNear.value; if (trample?.image) { const { width, height } = trample.image; try { await send('trample.f32', pixels(trample, width, height, true)); } catch { /* only needed for trodden grass */ } }

  const camera = game.camera, measured = [0, 1].map((i) => pixels(pipeline.exposure[i].texture, 1, 1, true)[0]!), average = measured[(pipeline.frame + 1) & 1]!;
  const exposure = 2 ** (Math.min(1.4, Math.max(-2.6, -2.35 - average)) * 0.55 + pipeline.exposureBias);
  const list = (value: any) => value.toArray();
  return {
    camera: { matrix: [...camera.matrixWorld.elements], fov: camera.fov, aspect: camera.aspect },
    exposure, exposureStops: Math.log2(exposure), grade: list(pipeline.grade), logAverage: average,
    sun: { direction: list(globals.uSunDirection.value), color: list(globals.uSunColor.value) },
    fog: list(globals.uFog.value), groundBounce: list(globals.uGroundBounce.value),
    moon: { direction: list(globals.uMoonDirection.value), radiusDegrees: 6.5, open: globals.uMoonOpen.value, stir: globals.uMoonStir.value, gaze: list(globals.uMoonGaze.value), dread: globals.uDread.value },
    cloudShadow: { width: shade.width, height: shade.height, map: list(globals.uCloudShadowMap.value) },
    sky: { width: dome.width, height: dome.height, clearWidth: clear.width, clearHeight: clear.height },
    wind: { time: globals.uWindTime.value, strength: globals.uWindStrength.value },
    trample: { size: trample?.image?.width ?? 0, area: list(globals.uTrampleArea.value) },
    terrain: { coreSize: fields.coreSize, coreExtent: fields.coreExtent, farSize, farExtent: fields.farExtent },
    ringer: { position: list(game.player.view.renderPosition), parts: figure }, objects, shapes: shaped, tufts, lamps,
  };
};

export default async (context: CaptureContext) => {
  const view = viewByName(process.env.VIEW ?? 'spawn'), folder = resolve(context.out, view.name), { page } = context; mkdirSync(folder, { recursive: true });
  await page.addInitScript(installCapture, CAPTURED); await page.reload();
  await page.waitForFunction(() => (window as any).__toll?.ready, null, { timeout: 180_000 }); await page.evaluate(() => (window as any).__toll.ready);
  // Only this page, on this run, may write: other pages on this machine do not know the secret in the address.
  const origin = new URL(page.url()).origin, secret = crypto.randomUUID(); let bytes = 0;
  const headers = { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Private-Network': 'true', 'Access-Control-Allow-Headers': 'content-type' };
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, maxRequestBodySize: 2 ** 31, idleTimeout: 120, async fetch(request) {
    const [, given, name = '', ...rest] = new URL(request.url).pathname.split('/');
    if (given !== secret || request.headers.get('origin') !== origin) return new Response('refused', { status: 403 });
    if (request.method === 'OPTIONS') return new Response(null, { headers });
    if (request.method !== 'POST' || rest.length || !/^\w[\w.-]*$/.test(name)) return new Response('bad request', { status: 400, headers });
    const body = await request.arrayBuffer(); bytes += body.byteLength; await Bun.write(resolve(folder, name), body); return new Response('ok', { headers });
  } });
  try {
    await poseView(context, view); await context.shot(resolve(folder, 'game.png'));
    const scene = await page.evaluate(collect, { address: `http://127.0.0.1:${server.port}/${secret}` });
    await Bun.write(resolve(folder, 'scene.json'), JSON.stringify({ view: view.name, title: view.title, size: page.viewportSize(), ...scene }, null, 1));
    console.log(`${view.name}: ${scene.objects.length} objects, ${scene.shapes.length} shader shapes, ${scene.tufts.length} tuft beds, ${(bytes / 1e6).toFixed(0)} MB, exposure ${scene.exposure.toFixed(3)}`);
  } finally { await server.stop(true); }
};

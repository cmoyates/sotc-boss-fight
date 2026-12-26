import {
  BufferAttribute, BufferGeometry, DoubleSide, InstancedBufferAttribute, InstancedBufferGeometry, Matrix4, Mesh, Object3D, Quaternion, Sphere, SphereGeometry, Vector3,
} from 'three';
import { loadSculpt, surfaceArrays } from '../core/tmsh';
import { BONE_BY_NAME, EYES, STAYS, STAY_TRAVEL, type StaySpec } from '../creature/anatomy';
import type { Creature } from '../creature';
import { Collider, type World } from '../physics/world';
import { CUTAWAY } from '../render/cutaway';
import { globals } from '../render/globals';
import { createMaterial, createSculptMaterial, SCULPT_SURFACE, trackMotion, type GameMaterial } from '../render/materials';
import { CLOSE_LAYER, FAR_LAYER, MIDDLE_LAYER, type Shadows } from '../render/shadows';
import { DETAIL_REACH, edgeLength } from './props';

/** A part that has just left the body, drawn in world space from now on. */
export interface ReleasedPart { mesh: Mesh; shadow: Mesh; kind: 'stay' | 'plate' | 'tongue'; name: string; bone: string | null }

interface PartInfo { bone: string; breakable: boolean; optional: boolean }

const TUFT_DEFORM = /* glsl */ `
void deform(inout vec3 p, inout vec3 n, float windTime) {
  float t = p.y, side = p.x, blade = p.z; vec3 up = normalize(aNormal); vec2 r = hash22(vec2(aRoot.w * 913.1, blade * 7.7)), q = hash22(vec2(aRoot.w * 371.3 + 3.0, blade * 3.1)); mat3 basis = mat3(modelMatrix); vec3 worldRoot = (modelMatrix * vec4(aRoot.xyz, 1.0)).xyz; float away = distance(worldRoot, uCameraPosition);
  float keep = 1.0 - smoothstep(24.0, 78.0, away); float blades = mix(8.0, 3.0, smoothstep(9.0, 34.0, away)); if (aRoot.w > keep || blade >= blades) { p = aRoot.xyz; n = up; return; } float height = (0.13 + 0.34 * r.y * r.y) * aHeight; float g = windAt(worldRoot.xz + worldRoot.y * 0.6) * 1.35 + 0.1;
  vec3 windLocal = transpose(basis) * vec3(WIND_DIR.x, 0.0, WIND_DIR.y), gravity = transpose(basis) * vec3(0.0, -1.0, 0.0); vec3 random = normalize(vec3(q.x - 0.5, 0.25, q.y - 0.5)); vec3 grow = normalize(up + random * 0.62); float flutter = sin(windTime * (6.0 + 5.0 * q.x) + aRoot.w * 60.0) * 0.12 * g;
  vec3 bend = windLocal * (0.50 * g + flutter) + gravity * 0.34; vec3 root = aRoot.xyz + (random - up * dot(random, up)) * 0.10; vec3 centre = root + (grow * t + bend * t * t) * height; vec3 tangent = normalize(grow + bend * 2.0 * t); vec3 eyeLocal = transpose(basis) * normalize(uCameraPosition - worldRoot); vec3 across = normalize(cross(tangent, eyeLocal)); float width = (0.0042 + 0.0042 * r.y) * (1.0 + away * 0.05) * sqrt(8.0 / blades) * (1.0 - t * 0.9);
  p = centre + across * side * width; n = normalize(mix(up, normalize(cross(across, tangent)) * sign(dot(cross(across, tangent), eyeLocal)), 0.45)); vec3 c = mix(vec3(0.085, 0.105, 0.032), vec3(0.225, 0.200, 0.112), saturate(q.x * 0.8 + 0.25 * r.x)); vColor = c * mix(0.6, 1.3, t); vUv = vec2(side, t); vSurface = vec4(mix(0.35, 1.0, t), 0.5, 0.0, 0.0);
}`;
const TUFT_SURFACE = /* glsl */ `${CUTAWAY}void surface(inout Surface s, vec3 world, vec3 view) { if (cutAway(world, 1.0, 1.5)) discard; s.albedo = vColor; s.roughness = 0.66; s.matte = 0.70; s.ao = vSurface.r; s.translucency = 1.0; s.transmission = vColor * vec3(0.92, 0.95, 0.60); s.sheen = 0.3; s.wrap = 0.35; }`;

function tuftBlades(): InstancedBufferGeometry {
  const positions: number[] = [], indices: number[] = [];
  for (let blade = 0; blade < 8; blade++) {
    const start = positions.length / 3;
    for (let j = 0; j < 3; j++) positions.push(-1, j / 3, blade, 1, j / 3, blade);
    positions.push(0, 1, blade);
    indices.push(start, start + 1, start + 2, start + 1, start + 3, start + 2, start + 2, start + 3, start + 4, start + 3, start + 5, start + 4, start + 4, start + 5, start + 6);
  }
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3)); geometry.setAttribute('normal', new BufferAttribute(new Float32Array(positions.length), 3)); geometry.setIndex(indices);
  return geometry;
}

/** Scatter points over mossy, upward-facing triangles in proportion to area. Deterministic. */
function scatterMoss(geometry: BufferGeometry, perSquareMetre: number, limit: number): { roots: Float32Array; normals: Float32Array; heights: Float32Array } {
  const position = geometry.attributes.position!, surface = geometry.attributes.surface!.array as Uint8Array, index = geometry.index!, roots: number[] = [], normals: number[] = [], heights: number[] = [];
  const a = new Vector3(), b = new Vector3(), c = new Vector3(), ab = new Vector3(), ac = new Vector3(), normal = new Vector3();
  let seed = 12345, debt = 0; const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let i = 0; i < index.count && roots.length < limit * 4; i += 3) {
    const ia = index.getX(i), ib = index.getX(i + 1), ic = index.getX(i + 2), moss = (surface[ia * 4 + 2]! + surface[ib * 4 + 2]! + surface[ic * 4 + 2]!) / 765, open = surface[ia * 4]! / 255;
    if (moss < 0.52) continue;
    a.fromBufferAttribute(position, ia); b.fromBufferAttribute(position, ib); c.fromBufferAttribute(position, ic); normal.crossVectors(ab.subVectors(b, a), ac.subVectors(c, a)); const area = normal.length() / 2; if (area < 1e-7) continue; normal.divideScalar(area * 2);
    if (normal.y < 0.1) continue;
    debt += area * perSquareMetre * (0.3 + 0.7 * normal.y) * Math.min(1, (moss - 0.5) * 3.5);
    while (debt > random()) {
      debt -= 1; let u = random(), v = random(); if (u + v > 1) { u = 1 - u; v = 1 - v; }
      roots.push(a.x + ab.x * u + ac.x * v, a.y + ab.y * u + ac.y * v, a.z + ab.z * u + ac.z * v, random()); normals.push(normal.x, normal.y, normal.z); heights.push((0.45 + 0.75 * normal.y) * (0.5 + 0.7 * open));
      if (roots.length >= limit * 4) break;
    }
  }
  const order = heights.map((_, i) => i).sort((a, b) => roots[a * 4 + 3]! - roots[b * 4 + 3]!);
  const sorted = { roots: new Float32Array(roots.length), normals: new Float32Array(normals.length), heights: new Float32Array(heights.length) };
  order.forEach((from, to) => { for (let k = 0; k < 4; k++) sorted.roots[to * 4 + k] = roots[from * 4 + k]!; for (let k = 0; k < 3; k++) sorted.normals[to * 3 + k] = normals[from * 3 + k]!; sorted.heights[to] = heights[from]!; });
  return sorted;
}

const EYE_SURFACE = /* glsl */ `
uniform vec3 uGaze; uniform float uAperture; uniform float uLamp;
void surface(inout Surface s, vec3 world, vec3 view) { vec3 d = normalize(vLocal); float angle = acos(clamp(dot(d, uGaze), -1.0, 1.0)); float size = mix(0.16, 0.46, uAperture); float core = smoothstep(size, size * 0.55, angle), halo = exp(-max(angle - size, 0.0) * 5.5); float flicker = 0.93 + 0.07 * sin(uTime * 7.3 + sin(uTime * 3.1) * 2.0);
  float ring = exp(-pow((angle - size * 1.25) * 24.0, 2.0)); s.albedo = vec3(0.018, 0.015, 0.012); s.roughness = 0.18; s.emission = (vec3(17.0, 8.6, 2.7) * core + vec3(2.1, 0.72, 0.15) * halo + vec3(1.2, 0.5, 0.12) * ring) * uLamp * flicker * (0.7 + 0.8 * (1.0 - uAperture)); }`;

const GHOST_SURFACE = /* glsl */ `uniform float uFade; ${CUTAWAY}${SCULPT_SURFACE.replace('void surface(', 'void stoneSurface(')}
void surface(inout Surface s, vec3 world, vec3 view) { if (cutAway(world, uFade, 2.1)) discard; stoneSurface(s, world, view); s.ao = mix(s.ao, max(s.ao, 0.7), uSeeThrough * uFade); }`; // with the wall before it gone, the inside is no longer a dark hollow

/** The stay was sculpted with a short, thin root. What nobody sees until it is pulled is drawn out to the depth it really has. */
function deepen(spike: BufferGeometry): void {
  const position = spike.attributes.position!, from = -0.5, reach = (STAY_TRAVEL + 0.2 + from) / (1.72 + from);
  for (let i = 0; i < position.count; i++) {
    const y = position.getY(i); if (y >= from) continue;
    const stout = 1 + 0.6 * Math.min(1, (from - y) / 0.3); position.setXYZ(i, position.getX(i) * stout, from + (y - from) * reach, position.getZ(i) * stout);
  }
  position.needsUpdate = true; spike.computeBoundingBox(); spike.computeBoundingSphere();
}

/** Everything about the Tenor that is seen but not thought: materials, lamps, lids, stays, moss grass. */
export class CreatureVisual {
  readonly material: GameMaterial = createSculptMaterial({ name: 'tenor' });
  readonly headMaterial: GameMaterial;
  private readonly eyes: { ball: Mesh; upper: Mesh; lower: Mesh; uniforms: Record<string, { value: unknown }>; pivot: Object3D }[] = [];
  readonly stays = new Map<string, { spec: StaySpec; mesh: Mesh; rest: Vector3; axis: Vector3 }>();
  readonly plates = new Map<string, { mesh: Mesh; collider: Collider; bone: string }>();
  private readonly tufts: { mesh: Mesh<InstancedBufferGeometry>; owner: Object3D }[] = [];
  lamp = 1;
  private readonly levels: { mesh: Mesh; full: BufferGeometry; coarse: BufferGeometry; reach: number }[] = [];
  private readonly eye = new Vector3();
  /** Between frames every part has its full geometry; only while drawing do far and mirrored parts use the coarse one. */
  showDetail(mirrored: boolean): void {
    for (const { mesh, full, coarse, reach } of this.levels) {
      if (!full.boundingSphere) full.computeBoundingSphere();
      mesh.geometry = mirrored || this.sphere.copy(full.boundingSphere!).applyMatrix4(mesh.matrixWorld).distanceToPoint(this.eye) > reach ? coarse : full;
    }
  }
  restoreDetail(): void { for (const { mesh, full } of this.levels) mesh.geometry = full; }

  constructor(private readonly creature: Creature, private readonly world: World, private readonly shadows: Shadows) {
    this.headMaterial = createMaterial({ name: 'tenor-head', sculpted: true, surface: `uniform vec3 uLampAt[2]; uniform float uLampGlow; ${SCULPT_SURFACE.replace('void surface(', 'void stoneSurface(')}
      void surface(inout Surface s, vec3 world, vec3 view) { stoneSurface(s, world, view); for (int i = 0; i < 2; i++) { vec3 d = vLocal - uLampAt[i]; float r = length(d); s.emission += s.albedo * vec3(5.2, 2.2, 0.62) * uLampGlow * saturate(dot(normalize(vLocalNormal), -d / r) * 0.8 + 0.3) * exp(-r * 1.55); } }`,
      uniforms: { uStoneTint: { value: [1.08, 1.06, 1.02] }, uSculptScale: { value: 1 }, uWetLine: { value: 0 }, uLampAt: { value: EYES.map((eye) => new Vector3(...eye).sub(new Vector3(...BONE_BY_NAME.head!.head)).add(new Vector3(0, 0, -1.0))) }, uLampGlow: { value: 1 } } });
  }

  async load(url = '/assets/creature/'): Promise<void> {
    const index = (await (await fetch(`${url}index.json`)).json()) as { files: string[]; hollows?: string; parts: Record<string, PartInfo> };
    const parts = new Map<string, BufferGeometry>();
    for (const file of await Promise.all(index.files.map((f) => loadSculpt(url + f)))) for (const [name, geometry] of file) parts.set(name, geometry);
    this.creature.attachParts(parts);
    const rig = this.creature.debug.rig;
    if (index.hollows) rig.fillHollows(await (await fetch(url + index.hollows)).json());
    for (const joint of rig.ordered) {
      if (!joint.spec.radius) continue;
      this.dress(joint.mesh, parts.get(`${joint.spec.name}#c`) ?? joint.mesh.geometry, joint.spec.name === 'head' ? this.headMaterial : this.material);
      if (joint.mesh.geometry.attributes.surface) this.plant(joint.mesh);
    }
    for (const [name, info] of Object.entries(index.parts)) {
      const geometry = parts.get(name), joint = rig.bones[info.bone];
      if (!geometry || !joint || name === info.bone || name === 'stay' || name.startsWith('lid')) continue;
      const mesh = new Mesh(geometry, this.material.color);
      joint.mesh.add(mesh); mesh.updateMatrixWorld(true);
      const coarse = parts.get(`${name}#c`) ?? geometry;
      this.dress(mesh, coarse, this.material); this.plant(mesh);
      const collider = this.world.add(new Collider(geometry, { frame: joint.frame, ...surfaceArrays(geometry) }));
      this.plates.set(name, { mesh, collider, bone: info.bone });
    }
    const spike = parts.get('stay'); if (spike) deepen(spike);
    for (const spec of STAYS) {
      if (!spike) break;
      const joint = rig.bones[spec.bone]!, axis = new Vector3(...spec.dir).normalize(), rest = new Vector3(...spec.pos).sub(new Vector3(...BONE_BY_NAME[spec.bone]!.head));
      const mesh = new Mesh(spike, this.material.color);
      mesh.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), axis); mesh.position.copy(rest); joint.mesh.add(mesh); mesh.updateMatrixWorld(true);
      this.dress(mesh, spike, this.material); this.stays.set(spec.name, { spec, mesh, rest, axis });
    }
    this.buildEyes(rig.bones.head!.mesh, parts);
  }

  private dress(mesh: Mesh, coarse: BufferGeometry, material: GameMaterial): void {
    mesh.material = material.color; mesh.castShadow = mesh.receiveShadow = false; mesh.renderOrder = 0; trackMotion(mesh);
    this.shadows.addCaster(mesh, mesh.geometry, material.shadow, CLOSE_LAYER); this.shadows.addCaster(mesh, coarse, material.shadow, MIDDLE_LAYER, FAR_LAYER);
    if (coarse !== mesh.geometry) this.levels.push({ mesh, full: mesh.geometry, coarse, reach: edgeLength(mesh.geometry) * DETAIL_REACH });
  }

  private tuftMaterial: GameMaterial | null = null;
  private plant(mesh: Mesh): void {
    const { roots, normals, heights } = scatterMoss(mesh.geometry, 42, 16000);
    if (heights.length < 12) return;
    this.tuftMaterial ??= createMaterial({ name: 'tufts', side: DoubleSide, vertexPars: 'in vec4 aRoot; in vec3 aNormal; in float aHeight;', deform: TUFT_DEFORM, surface: TUFT_SURFACE });
    const geometry = tuftBlades();
    geometry.setAttribute('aRoot', new InstancedBufferAttribute(roots, 4)); geometry.setAttribute('aNormal', new InstancedBufferAttribute(normals, 3)); geometry.setAttribute('aHeight', new InstancedBufferAttribute(heights, 1));
    geometry.instanceCount = heights.length; geometry.boundingSphere = mesh.geometry.boundingSphere!.clone(); geometry.boundingSphere.radius += 0.6;
    const tufts = new Mesh(geometry, this.tuftMaterial.color); mesh.add(tufts); trackMotion(tufts); tufts.renderOrder = 2;
    this.tufts.push({ mesh: tufts, owner: mesh });
  }

  private buildEyes(head: Object3D, parts: Map<string, BufferGeometry>): void {
    const joint = new Vector3(...BONE_BY_NAME.head!.head);
    // Stone lids: two worn caps that turn about the socket's horizontal axis.
    const lidGeometry = new SphereGeometry(0.86, 40, 14, 0, Math.PI * 2, 0, Math.PI * 0.5), count = lidGeometry.attributes.position!.count, surface = new Uint8Array(count * 4);
    for (let i = 0; i < count; i++) surface.set([215, 128, 0, 6], i * 4);
    lidGeometry.setAttribute('surface', new BufferAttribute(surface, 4, true));
    for (const [side, eye] of EYES.entries()) {
      const lid = parts.get(side === 0 ? 'lidL' : 'lidR'), sculpted = lid !== undefined;
      const pivot = new Object3D(); pivot.position.set(eye[0], eye[1], eye[2]).sub(joint); pivot.position.z -= sculpted ? 0.55 : 1.15; head.add(pivot);
      const uniforms = { uGaze: { value: new Vector3(0, 0, 1) }, uAperture: { value: 1 }, uLamp: { value: 1 } };
      const material = createMaterial({ name: 'lamp', surface: EYE_SURFACE, uniforms });
      const ball = new Mesh(new SphereGeometry(sculpted ? 0.58 : 0.74, 40, 28), material.color); pivot.add(ball); trackMotion(ball);
      const upper = new Mesh(lid ?? lidGeometry, this.material.color), lower = new Mesh(lid ?? lidGeometry, this.material.color);
      for (const cap of [upper, lower]) { pivot.add(cap); trackMotion(cap); }
      this.eyes.push({ ball, upper, lower, uniforms, pivot });
    }
  }

  private readonly fades = new Map<string, { amount: number; ghost: GameMaterial; solid: [Mesh, Mesh['material']][] }>();
  /** Body parts between the camera and the player dissolve instead of filling the screen. */
  private readonly infront: string[] = [];
  /** While the camera looks through the body, all of it that is nearer than the Ringer takes part, not only what lies on the line of sight. */
  private partsInFront(blocking: ReadonlyArray<string>, eye: Vector3): ReadonlyArray<string> {
    if (globals.uSeeThrough.value < 0.01) return blocking;
    const { infront, sphere } = this; infront.length = 0; infront.push(...blocking);
    this.sight.copy(globals.uPlayerPosition.value); this.sight.y += 0.95; this.sight.sub(eye); const reach = this.sight.length(); this.sight.multiplyScalar(1 / Math.max(reach, 0.01));
    for (const [name, { mesh }] of Object.entries(this.creature.debug.rig.bones)) {
      if (!mesh || infront.includes(name)) continue;
      mesh.geometry.boundingSphere ?? mesh.geometry.computeBoundingSphere(); sphere.copy(mesh.geometry.boundingSphere!).applyMatrix4(mesh.matrixWorld);
      const along = sphere.center.sub(eye).dot(this.sight), beside = Math.sqrt(Math.max(0, sphere.center.lengthSq() - along * along)); // what frames the picture without covering them stays stone
      if (along + sphere.radius > 0 && along - sphere.radius * 0.7 < reach - 0.35 && beside < sphere.radius * 0.7) infront.push(name);
    }
    return infront;
  }
  private updateFades(blocking: ReadonlyArray<string>, dt: number): void {
    for (const name of blocking) {
      if (this.fades.has(name) || !this.creature.debug.rig.bones[name] || (name === 'tongue' && this.tongueless)) continue;
      const uniforms = { uStoneTint: { value: [1, 1, 1] }, uSculptScale: { value: 1 }, uWetLine: { value: 0 }, uFade: { value: 0 } };
      this.fades.set(name, { amount: 0, ghost: createMaterial({ name: 'tenor-ghost', sculpted: true, surface: GHOST_SURFACE, uniforms }), solid: [] });
    }
    for (const [name, fade] of this.fades) {
      const target = blocking.includes(name) ? 1 : 0;
      if (target === 0 && fade.amount === 0) continue;
      fade.amount += (target - fade.amount) * (1 - Math.exp(-dt * (target > fade.amount ? 16 : 6)));
      if (target === 0 && fade.amount < 0.02) {
        fade.amount = 0; for (const [mesh, material] of fade.solid) mesh.material = material; fade.solid.length = 0; continue;
      }
      if (!fade.solid.length) {
        const joint = this.creature.debug.rig.bones[name]!.mesh;
        for (const mesh of [joint, ...[...this.plates.values()].filter((plate) => plate.bone === name).map((plate) => plate.mesh)]) { fade.solid.push([mesh, mesh.material]); mesh.material = fade.ghost.color; }
      }
      fade.ghost.color.uniforms.uFade!.value = fade.amount;
    }
  }

  private readonly sphere = new Sphere(); private readonly sight = new Vector3();
  update(eye: Vector3, blocking: ReadonlyArray<string>, dt: number): void {
    this.updateFades(this.partsInFront(blocking, eye), dt); this.eye.copy(eye);
    const { eyes, view } = this.creature;
    this.eyes.forEach((parts, i) => {
      (parts.uniforms.uGaze!.value as Vector3).copy(eyes.targets[i]!); parts.uniforms.uAperture!.value = eyes.aperture; parts.uniforms.uLamp!.value = this.lamp * (0.12 + 0.88 * Math.min(1, eyes.openness * 1.6));
      const gap = eyes.openness * 0.95; // half-angle of the opening
      parts.upper.rotation.x = 0.06 - gap; parts.lower.rotation.set(gap * 0.72, 0, Math.PI);
    });
    this.headMaterial.color.uniforms.uLampGlow!.value = this.lamp * (0.15 + 0.85 * eyes.openness);
    for (const [name, stay] of this.stays) {
      if (!stay.mesh.visible) continue;
      const progress = view.drawProgress[name as 'knee'];
      stay.mesh.position.copy(stay.rest).addScaledVector(stay.axis, progress * STAY_TRAVEL);
      if (view.drawn[name as 'knee']) this.releaseStay(name, stay.mesh);
    }
    if (view.drawn.tongue && !this.tongueless) this.releaseTongue();
    for (const { mesh, owner } of this.tufts) {
      this.sphere.copy(mesh.geometry.boundingSphere!).applyMatrix4(owner.matrixWorld);
      const ghostly = [...this.fades.values()].some((fade) => fade.amount > 0.25 && fade.solid.some(([solid]) => solid === owner));
      // Tufts are sorted by how long they last: past the nearest one that the shader would drop, none need to be sent.
      const near = this.sphere.center.distanceTo(eye) - this.sphere.radius, gone = Math.min(1, Math.max(0, (near - 24) / 54)), keep = 1 - gone * gone * (3 - 2 * gone);
      const few = Math.min(1, Math.max(0, (near - 9) / 25)); mesh.geometry.setDrawRange(0, Math.ceil(8 - 5 * few * few * (3 - 2 * few)) * 15);
      mesh.geometry.instanceCount = Math.ceil((mesh.geometry.attributes.aRoot!.count + 1) * Math.min(1, keep + 0.02)); mesh.visible = !ghostly && near < 74;
    }
  }
  /** World pose of a stay socket, for the player's draw mode. */
  stayPose(name: string, position: Vector3, axis: Vector3): void {
    const stay = this.stays.get(name)!, owner = stay.mesh.parent!;
    position.copy(stay.rest).applyMatrix4(owner.matrixWorld); axis.copy(stay.axis).transformDirection(owner.matrixWorld);
  }

  /** Called with the world transform when a part leaves the body; the game turns it into a falling object. */
  onRelease: ((part: ReleasedPart) => void) | null = null;
  private releaseStay(name: string, mesh: Mesh): void { const bone = this.stays.get(name)!.spec.bone; this.onRelease?.({ ...this.detach(mesh), kind: 'stay', name, bone }); }
  private tongueless = false;
  /** The tongue comes out of the bell for good: from now on it can only be struck by hand. */
  private releaseTongue(): void {
    const joint = this.creature.debug.rig.bones.tongue!; this.tongueless = true;
    const fade = this.fades.get('tongue'); if (fade) { for (const [mesh, material] of fade.solid) mesh.material = material; this.fades.delete('tongue'); }
    if (joint.collider) this.world.remove(joint.collider);
    this.onRelease?.({ ...this.detach(joint.mesh), kind: 'tongue', name: 'tongue', bone: 'tongue' });
  }
  breakPlate(name: string): void {
    const plate = this.plates.get(name); if (!plate) return;
    this.plates.delete(name); this.world.remove(plate.collider); this.onRelease?.({ ...this.detach(plate.mesh), kind: 'plate', name, bone: plate.bone });
  }
  private detach(mesh: Mesh): { mesh: Mesh; shadow: Mesh } {
    const position = new Vector3(), quaternion = new Quaternion(), scale = new Vector3(), matrix = new Matrix4().copy(mesh.matrixWorld); matrix.decompose(position, quaternion, scale);
    let root: Object3D = mesh; while (root.parent) root = root.parent;
    const visible = mesh.clone(false); visible.userData = {}; visible.position.copy(position); visible.quaternion.copy(quaternion); visible.scale.copy(scale); root.add(visible); visible.updateMatrixWorld(true); trackMotion(visible);
    const shadow = this.shadows.addCaster(visible, visible.geometry, this.material.shadow);
    mesh.visible = false; mesh.traverse((o) => { o.visible = false; });
    for (const proxy of this.shadows.scene.children) if (proxy.matrixWorld === mesh.matrixWorld) proxy.visible = false;
    return { mesh: visible, shadow };
  }
}

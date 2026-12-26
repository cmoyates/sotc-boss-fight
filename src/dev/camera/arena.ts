import {
  BoxGeometry,
  BufferGeometry,
  CapsuleGeometry,
  CylinderGeometry,
  Euler,
  Group,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  Quaternion,
  Vector3,
} from 'three';
import type { CreatureMood, CreatureView, EventBus, MovingFrame, SurfaceMaterial } from '../../contracts';
import { BONES, type BoneSpec } from '../../creature/anatomy';
import { Collider, Frame, World, type TerrainSource } from '../../physics/world';

export interface MockCreature extends CreatureView {
  readonly rootPosition: Vector3;
  readonly frames: Map<string, Frame>;
  readonly boneMeshes: Map<string, Mesh>;
  readonly boneMaterials: Map<string, MeshStandardMaterial>;
  update(time: number, dt: number, events?: EventBus): void;
  applyFadedParts(fadedIds: ReadonlyArray<string>): void;
}

export interface CameraLabArena {
  world: World;
  creature: MockCreature;
  rootGroup: Group;
  terrainMesh?: Mesh;
  update(time: number, dt: number, events?: EventBus): void;
}

/** Gentle rolling meadow terrain, flat around the ruins plaza and creature stage. */
export function createLabTerrain(): TerrainSource {
  return {
    height(x: number, z: number): number {
      // Keep the test ruins & creature plaza smooth and readable, with rolling hills beyond.
      const plazaDist = Math.hypot(x, z - 4);
      const plazaBlend = Math.min(1, Math.max(0, (plazaDist - 36) / 48));
      const gentleRoll =
        (Math.sin(x * 0.025) * Math.cos(z * 0.022) * 3.2 +
          Math.sin((x + z) * 0.014) * 2.4 +
          Math.max(0, (z - 55) * 0.09)) *
        plazaBlend;
      return gentleRoll;
    },
    material(x: number, z: number): SurfaceMaterial {
      if (Math.hypot(x - 12, z - 24) < 16) return 'paving';
      if (Math.hypot(x + 21, z - 6) < 12) return 'stone';
      return 'grass';
    },
    water(): number {
      return -Infinity;
    },
  };
}

/** Build a capsule BufferGeometry aligned from (0,0,0) to (tail - head) in bone-head space. */
function makeBoneCapsuleGeometry(bone: BoneSpec): BufferGeometry {
  const dx = bone.tail[0] - bone.head[0];
  const dy = bone.tail[1] - bone.head[1];
  const dz = bone.tail[2] - bone.head[2];
  const totalLen = Math.hypot(dx, dy, dz);
  const r = Math.max(0.35, bone.radius);
  const cylLen = Math.max(0.1, totalLen - r * 0.7);
  const geo = new CapsuleGeometry(r, cylLen, 5, 10);

  // Align capsule +Y axis with bone vector and center at midpoint (tail - head) / 2
  const dir = new Vector3(dx, dy, dz);
  if (dir.lengthSq() > 1e-6) {
    dir.normalize();
    const q = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), dir);
    geo.applyQuaternion(q);
  }
  geo.translate(dx * 0.5, dy * 0.5, dz * 0.5);
  return geo;
}

/**
 * Animated 65 m mock Tenor built directly from anatomy.ts capsules.
 * Every bone registers a moving Collider in PhysicsWorld so the camera occlusion solver
 * tests against authentic creature proportions and high-speed (12+ m/s) limb sweeps.
 */
export function createMockCreature(world: World, createVisuals = true): MockCreature {
  const rootPosition = new Vector3(0, 0, -34);
  const object = new Group();
  object.name = 'MockTenor';

  const boneMap = new Map<string, BoneSpec>();
  const frames = new Map<string, Frame>();
  const worldMatrices = new Map<string, Matrix4>();
  const localMatrices = new Map<string, Matrix4>();
  const boneMeshes = new Map<string, Mesh>();
  const boneMaterials = new Map<string, MeshStandardMaterial>();

  const tmpPos = new Vector3();
  const tmpQuat = new Quaternion();
  const tmpEuler = new Euler();
  const tmpScale = new Vector3(1, 1, 1);
  const headPosition = new Vector3(0, 51, -24);
  const gazeTarget = new Vector3(0, 2, 20);
  const centreOfMass = new Vector3(0, 34, -34);

  let prevStepPhase = 0;

  for (const bone of BONES) {
    boneMap.set(bone.name, bone);
    const frame = new Frame(bone.name);
    frames.set(bone.name, frame);
    worldMatrices.set(bone.name, new Matrix4());
    localMatrices.set(bone.name, new Matrix4());

    if (bone.radius > 0) {
      const geo = makeBoneCapsuleGeometry(bone);
      const isBronze = bone.name === 'bell' || bone.name === 'tongue';
      const isMoss = bone.name === 'clavL' || bone.name === 'clavR' || bone.name === 'chest';
      world.add(
        new Collider(geo, {
          frame,
          material: isBronze ? 'bronze' : isMoss ? 'moss' : 'stone',
          grip: isBronze ? 0 : isMoss ? 1 : 0.55,
        }),
      );

      if (createVisuals) {
        const color =
          bone.name === 'bell' || bone.name === 'tongue'
            ? 0x567367 // verdigris bronze
            : bone.name === 'head' || bone.name === 'yoke'
              ? 0xddd4c0 // bone pale limestone
              : bone.name === 'clavL' || bone.name === 'clavR'
                ? 0x6f7c5c // shoulder moss
                : 0xb9b09c; // weathered stone
        const mat = new MeshStandardMaterial({
          color,
          roughness: isBronze ? 0.58 : 0.9,
          metalness: isBronze ? 0.35 : 0.03,
          transparent: false,
          opacity: 1,
        });
        const mesh = new Mesh(geo, mat);
        mesh.matrixAutoUpdate = false;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        object.add(mesh);
        boneMeshes.set(bone.name, mesh);
        boneMaterials.set(bone.name, mat);
      }
    }
  }

  // Track bone local animation rotations (relative to parent bone head)
  const boneRot = (name: string, t: number, outEuler: Euler): void => {
    const stride = Math.sin(t * 0.85);
    const breath = Math.sin(t * 0.55);
    outEuler.set(0, 0, 0);

    switch (name) {
      case 'pelvis':
        outEuler.set(0.03 * breath, 0.06 * stride, 0.04 * Math.cos(t * 0.85));
        break;
      case 'spine1':
      case 'spine2':
        outEuler.set(0.025 * breath, 0.04 * Math.sin(t * 0.4), 0.02 * stride);
        break;
      case 'chest':
        outEuler.set(0.035 * breath, -0.05 * stride, 0);
        break;
      case 'neck1':
      case 'head':
        outEuler.set(0.06 * Math.sin(t * 0.35), 0.14 * Math.sin(t * 0.27), 0);
        break;
      case 'bell':
        outEuler.set(0.18 * Math.sin(t * 0.85 - 0.6), 0, 0.12 * Math.cos(t * 0.85 - 0.6));
        break;
      // Left leg: deliberate rhythmic climbing motion (tilts and swings while player climbs it)
      case 'thighL':
        outEuler.set(0.24 * Math.sin(t * 0.85), 0, 0.06 * Math.cos(t * 0.85));
        break;
      case 'shinL':
        outEuler.set(-0.22 * Math.max(0, Math.sin(t * 0.85 + 0.4)), 0, 0.04 * Math.sin(t * 0.6));
        break;
      case 'thighR':
        outEuler.set(-0.24 * Math.sin(t * 0.85), 0, -0.06 * Math.cos(t * 0.85));
        break;
      case 'shinR':
        outEuler.set(-0.22 * Math.max(0, -Math.sin(t * 0.85 + 0.4)), 0, 0);
        break;
      // Left arm: calm heavy pendulum
      case 'upperArmL':
        outEuler.set(-0.28 * stride, 0, 0.08 + 0.06 * breath);
        break;
      case 'forearmL':
        outEuler.set(-0.22 - 0.16 * Math.sin(t * 0.85 - 0.4), 0, 0);
        break;
      // Right arm: sweeps briskly across upper back/chest during t=42..51s (reaches 12+ m/s at hand/forearm!)
      case 'upperArmR': {
        const sweepBoost = t >= 41 && t <= 52 ? 1 : 0;
        const fastSweep = sweepBoost ? Math.sin((t - 41) * 2.15) * 0.92 : 0.28 * stride;
        const lift = sweepBoost ? -0.55 - 0.35 * Math.cos((t - 41) * 2.15) : -0.08;
        outEuler.set(fastSweep, sweepBoost ? 0.45 * Math.sin((t - 41) * 1.6) : 0, lift);
        break;
      }
      case 'forearmR': {
        const sweepBoost = t >= 41 && t <= 52 ? 1 : 0;
        const whip = sweepBoost ? -0.85 + 0.65 * Math.sin((t - 41) * 2.6) : -0.22 + 0.15 * stride;
        outEuler.set(whip, 0, sweepBoost ? -0.45 * Math.cos((t - 41) * 2.15) : 0);
        break;
      }
      default:
        break;
    }
  };

  let initialized = false;

  const update = (time: number, dt: number, events?: EventBus) => {
    const safeDt = Math.max(1 / 240, dt);
    const groundY = world.terrainHeight(rootPosition.x, rootPosition.z);
    const baseY = Number.isFinite(groundY) ? groundY : 0;

    // Gentle body sway on root
    const bob = Math.abs(Math.sin(time * 0.85)) * 0.75;
    const swayX = Math.sin(time * 0.425) * 1.1;

    for (const bone of BONES) {
      const worldMat = worldMatrices.get(bone.name)!;
      const localMat = localMatrices.get(bone.name)!;
      boneRot(bone.name, time, tmpEuler);
      tmpQuat.setFromEuler(tmpEuler);

      if (!bone.parent) {
        tmpPos.set(rootPosition.x + swayX, baseY + bob, rootPosition.z);
        localMat.compose(tmpPos, tmpQuat, tmpScale);
        worldMat.copy(localMat);
      } else {
        const parent = boneMap.get(bone.parent)!;
        const parentMat = worldMatrices.get(bone.parent)!;
        tmpPos.set(
          bone.head[0] - parent.head[0],
          bone.head[1] - parent.head[1],
          bone.head[2] - parent.head[2],
        );
        localMat.compose(tmpPos, tmpQuat, tmpScale);
        worldMat.multiplyMatrices(parentMat, localMat);
      }

      const frame = frames.get(bone.name)!;
      if (!initialized) frame.reset(worldMat);
      else frame.advance(worldMat, safeDt);

      const mesh = boneMeshes.get(bone.name);
      if (mesh) {
        mesh.matrix.copy(worldMat);
        mesh.matrixWorldNeedsUpdate = true;
      }
    }

    initialized = true;
    world.refreshMovers();

    // Update head & COM readouts
    headPosition.setFromMatrixPosition(worldMatrices.get('head')!);
    headPosition.y += 1.5;
    centreOfMass.setFromMatrixPosition(worldMatrices.get('spine2')!);

    // Emit periodic seismic footstep events on stride zero-crossings
    const phase = Math.sin(time * 0.85);
    if (events && ((prevStepPhase < 0 && phase >= 0) || (prevStepPhase > 0 && phase <= 0))) {
      const foot = phase >= 0 ? 'L' : 'R';
      const footMat = worldMatrices.get(foot === 'L' ? 'footL' : 'footR')!;
      const pos = new Vector3().setFromMatrixPosition(footMat);
      pos.y = baseY;
      events.emit('creature/footstep', { position: pos, foot, impact: 0.95, material: 'earth' });
    }
    prevStepPhase = phase;
  };

  // Prime matrices at t=0
  update(0, 1 / 60);

  const creature: MockCreature = {
    mood: 'patrol' as CreatureMood,
    awareness: 0.35,
    distress: 0.2,
    drawn: { knee: false, shoulder: false, crown: false, tongue: false },
    drawProgress: { knee: 0, shoulder: 0, crown: 0, tongue: 0 },
    boneMatrix(name: string): Matrix4 {
      return worldMatrices.get(name) ?? worldMatrices.get('root')!;
    },
    boneRenderMatrix(name: string): Matrix4 {
      return worldMatrices.get(name) ?? worldMatrices.get('root')!;
    },
    frame(name: string): MovingFrame {
      return frames.get(name) ?? frames.get('root')!;
    },
    headPosition,
    gazeTarget,
    breath: 0.5,
    centreOfMass,
    object,
    rootPosition,
    frames,
    boneMeshes,
    boneMaterials,
    update,
    applyFadedParts(fadedIds: ReadonlyArray<string>): void {
      for (const [id, mat] of boneMaterials) {
        const isFaded = fadedIds.includes(id);
        const targetOpacity = isFaded ? 0.24 : 1.0;
        if (Math.abs(mat.opacity - targetOpacity) > 0.01) {
          mat.opacity = targetOpacity;
          mat.transparent = targetOpacity < 0.99;
          mat.depthWrite = targetOpacity >= 0.99;
          mat.needsUpdate = true;
        }
      }
    },
  };

  return creature;
}

/**
 * Create the Camera Lab arena: terrain + walls + colonnade + low corridor + plinth + 65 m mock Tenor.
 */
export function createCameraLabArena(createVisuals = true): CameraLabArena {
  const world = new World();
  const terrain = createLabTerrain();
  world.terrain = terrain;

  const rootGroup = new Group();
  rootGroup.name = 'CameraLabArena';

  const stoneMat = createVisuals
    ? new MeshStandardMaterial({ color: 0xc9c0ad, roughness: 0.92, metalness: 0.02 })
    : null;
  const graphiteMat = createVisuals
    ? new MeshStandardMaterial({ color: 0x454a54, roughness: 0.88, metalness: 0.04 })
    : null;

  const addStaticBox = (
    cx: number,
    cy: number,
    cz: number,
    w: number,
    h: number,
    d: number,
    mat: MeshStandardMaterial | null,
    surface: SurfaceMaterial = 'stone',
  ) => {
    const geo = new BoxGeometry(w, h, d);
    geo.translate(cx, cy, cz);
    world.add(new Collider(geo, { material: surface }));
    if (createVisuals && mat) {
      const mesh = new Mesh(geo, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      rootGroup.add(mesh);
    }
  };

  const addStaticPillar = (cx: number, cz: number, radius: number, height: number) => {
    const baseY = terrain.height(cx, cz);
    const geo = new CylinderGeometry(radius * 0.92, radius, height, 12);
    geo.translate(cx, baseY + height * 0.5, cz);
    world.add(new Collider(geo, { material: 'stone' }));
    if (createVisuals && stoneMat) {
      const mesh = new Mesh(geo, stoneMat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      rootGroup.add(mesh);
    }
  };

  // 1. Colonnade of thick columns (x = 8 and x = 16, z = 12..36) + overhead lintels
  for (let i = 0; i < 5; i++) {
    const z = 12 + i * 6;
    addStaticPillar(8.5, z, 1.05, 13);
    addStaticPillar(15.5, z, 1.05, 13);
  }
  addStaticBox(8.5, 13.5, 24, 2.2, 1.6, 28, stoneMat, 'stone');
  addStaticBox(15.5, 13.5, 24, 2.2, 1.6, 28, stoneMat, 'stone');

  // 2. Tight L-corner walls (x = -12..-2, z = 18..30)
  addStaticBox(-7, 3.5, 29.5, 11, 7.5, 1.4, stoneMat, 'stone');
  addStaticBox(-12.2, 3.5, 23.5, 1.4, 7.5, 12, stoneMat, 'stone');

  // 3. Narrow low-ceiling stone corridor (x = -24..-18, z = -2..14, interior width ~3.6 m, ceiling at y = 3.4 m)
  addStaticBox(-23.2, 2.2, 6, 1.0, 4.8, 16, graphiteMat, 'rock');
  addStaticBox(-18.6, 2.2, 6, 1.0, 4.8, 16, graphiteMat, 'rock');
  addStaticBox(-20.9, 4.1, 6, 5.6, 1.1, 16, stoneMat, 'stone');

  // 4. Elevated platform / jump plinth (x = 24, z = 4)
  addStaticBox(24, 3.5, 4, 7, 7, 7, graphiteMat, 'rock');

  // 5. Visual rolling terrain mesh
  let terrainMesh: Mesh | undefined;
  if (createVisuals) {
    const size = 340;
    const segs = 96;
    const geo = new PlaneGeometry(size, size, segs, segs);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position!;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      pos.setY(i, terrain.height(x, z));
    }
    geo.computeVertexNormals();
    const groundMat = new MeshStandardMaterial({
      color: 0xa79e79, // straw-gold / silver-green meadow tone
      roughness: 0.96,
      metalness: 0.0,
    });
    terrainMesh = new Mesh(geo, groundMat);
    terrainMesh.receiveShadow = true;
    rootGroup.add(terrainMesh);
  }

  // 6. Animated 65 m mock Tenor
  const creature = createMockCreature(world, createVisuals);
  if (createVisuals) {
    rootGroup.add(creature.object);
  }

  return {
    world,
    creature,
    rootGroup,
    terrainMesh,
    update(time: number, dt: number, events?: EventBus): void {
      creature.update(time, dt, events);
    },
  };
}

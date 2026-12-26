import { Frustum, Matrix4, type PerspectiveCamera, type WebGLRenderer } from 'three';
import { windState } from '../core/wind';
import type { TerrainSource } from '../physics/world';
import { World } from '../physics/world';
import { createDetailTexture } from '../render/detail';
import { globals } from '../render/globals';
import { rememberMotion, uPreviousWindTime } from '../render/materials';
import { Scans } from '../render/scans';
import { Pipeline } from '../render/pipeline';
import { Disturbance } from './disturbance';
import { Foliage, type PlantPlacement } from './foliage';
import { Grass } from './grass';
import { loadAtlas } from './plantAssets';
import { Pebbles } from './pebbles';
import { Props, type PropPlacement } from './props';
import { TerrainView, type TerrainFields } from './terrain';
import { createWater } from './water';
import type { Mesh } from 'three';

export interface StageData { fields: TerrainFields; source: TerrainSource; placements: PropPlacement[] }

/** The visible valley: everything except the two characters. */
export class Stage {
  readonly pipeline: Pipeline;
  readonly physics = new World();
  readonly terrain: TerrainView;
  readonly grass: Grass;
  readonly pebbles: Pebbles;
  readonly foliage: Foliage;
  readonly disturbance: Disturbance;
  readonly props = new Props();
  readonly scans: Scans;
  private readonly frustum = new Frustum();
  private readonly matrix = new Matrix4();

  constructor(readonly renderer: WebGLRenderer, readonly data: StageData) {
    this.pipeline = new Pipeline(renderer);
    createDetailTexture(renderer);
    this.scans = new Scans(renderer);
    this.physics.terrain = data.source;
    this.terrain = new TerrainView(renderer, data.fields);
    this.pipeline.scene.add(this.terrain.object);
    this.pipeline.shadows.scene.add(this.terrain.shadowObject);
    this.grass = new Grass((x, z) => data.source.height(x, z), data.fields.splat, data.fields.coreSize, this.terrain.uniforms);
    this.pebbles = new Pebbles((x, z) => data.source.height(x, z), this.terrain.uniforms);
    this.foliage = new Foliage(this.pipeline.shadows);
    this.pipeline.scene.add(this.grass.object, this.pebbles.mesh, this.props.object, this.foliage.object);
    this.disturbance = new Disturbance(renderer, this.terrain.uniforms);
    this.pipeline.waterScene.add(createWater(this.pipeline.frameUniforms, this.disturbance.uRipple));
    this.pipeline.beforeReflection = () => { this.grass.object.visible = this.pebbles.mesh.visible = false; };
    this.pipeline.afterReflection = () => { this.grass.object.visible = this.pebbles.mesh.visible = true; };
  }

  async load(): Promise<void> {
    await Promise.all([this.foliage.load(this.data.placements as PlantPlacement[]), loadAtlas(this.renderer), this.props.load('/assets/', this.data.placements, this.physics, this.pipeline.shadows)]);
  }

  render(camera: PerspectiveCamera, dt: number): void {
    camera.updateMatrixWorld(); camera.matrixWorldInverse.copy(camera.matrixWorld).invert(); camera.updateProjectionMatrix();
    globals.uTime.value += dt;
    uPreviousWindTime.value = globals.uWindTime.value;
    globals.uWindTime.value = windState.time; globals.uWindStrength.value = windState.strength;
    globals.uGust.value.set(windState.gustX, windState.gustZ, windState.gustRadius, windState.gustAmplitude);
    const x = camera.matrixWorld.elements[12]!, z = camera.matrixWorld.elements[14]!;
    this.scans.update(dt);
    this.disturbance.update(dt, x, z);
    this.terrain.update(camera);
    this.grass.update(camera);
    this.pebbles.update(camera);
    this.frustum.setFromProjectionMatrix(this.matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    this.props.update(camera, this.frustum);
    this.foliage.update(camera, this.frustum);
    this.pipeline.render(camera, dt);
    this.pipeline.scene.traverse((object) => { if (object.userData.previousMatrix) rememberMotion(object as Mesh); });
  }
}

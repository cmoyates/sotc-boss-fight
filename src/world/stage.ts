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
import { Foliage } from './foliage';
import { Grass } from './grass';
import { Pebbles } from './pebbles';
import { Props, type PropPlacement } from './props';
import { TerrainView, type TerrainFields } from './terrain';
import { createWater, LAKE_BOUNDS } from './water';
import type { Mesh } from 'three';

export interface StageData { fields: TerrainFields; source: TerrainSource; placements: PropPlacement[] }

/** The visible valley: everything except the two characters. */
export class Stage {
  readonly pipeline: Pipeline;
  readonly physics = new World();
  readonly terrain: TerrainView;
  readonly grass: Grass;
  readonly pebbles: Pebbles;
  readonly disturbance: Disturbance;
  readonly props = new Props();
  readonly scans: Scans;
  /** Called with true before the lake's mirror image is drawn and with false before the picture itself, so that things can show the right detail. */
  readonly onDetail: ((mirrored: boolean) => void)[] = [];
  private readonly frustum = new Frustum();
  private readonly matrix = new Matrix4();

  constructor(readonly renderer: WebGLRenderer, readonly data: StageData) {
    this.pipeline = new Pipeline(renderer);
    createDetailTexture(renderer);
    this.scans = new Scans(renderer);
    this.physics.terrain = data.source;
    this.terrain = new TerrainView(renderer, data.fields);
    this.pipeline.uValleyRelief.value = this.terrain.uniforms.uNormalCore.value;
    this.pipeline.uValleyScale.value = (data.fields.coreSize - 1) / (2 * data.fields.coreExtent * data.fields.coreSize);
    this.pipeline.scene.add(this.terrain.object);
    this.pipeline.shadows.scene.add(this.terrain.shadowObject);
    this.grass = new Grass((x, z) => data.source.height(x, z), data.fields.splat, data.fields.coreSize, this.terrain.uniforms);
    this.pebbles = new Pebbles((x, z) => data.source.height(x, z), this.terrain.uniforms);
    this.pipeline.scene.add(this.grass.object, this.pebbles.mesh, this.props.object);
    this.disturbance = new Disturbance(renderer, this.terrain.uniforms);
    this.pipeline.waterScene.add(createWater(this.pipeline.frameUniforms, this.disturbance.uRipple));
    this.pipeline.beforeReflection = () => { this.grass.object.visible = this.pebbles.mesh.visible = false; this.props.showMirrored(true); for (const show of this.onDetail) show(true); };
    this.pipeline.afterReflection = () => { this.grass.object.visible = this.pebbles.mesh.visible = true; this.props.showMirrored(false); for (const show of this.onDetail) show(false); };
    this.pipeline.reflectionBounds = LAKE_BOUNDS;
  }

  async load(): Promise<void> {
    const [foliage] = await Promise.all([Foliage.load(this.data.placements, this.pipeline.shadows), this.props.load('/assets/', this.data.placements, this.physics, this.pipeline.shadows)]);
    this.pipeline.scene.add(foliage.object);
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
    for (const show of this.onDetail) show(false);
    this.pipeline.render(camera, dt);
    this.pipeline.scene.traverse((object) => { if (object.userData.previousMatrix) rememberMotion(object as Mesh); });
  }
}

import { Frustum, Matrix4, type Mesh, type Object3D, type PerspectiveCamera, type WebGLRenderer } from 'three';
import { windState } from '../core/wind';
import type { TerrainSource } from '../physics/world';
import { World } from '../physics/world';
import { createDetailTexture } from '../render/detail';
import { globals } from '../render/globals';
import { rememberMotion, uPreviousWindTime } from '../render/materials';
import { Scans } from '../render/scans';
import { MirrorWindow } from '../render/mirrorWindow';
import { Pipeline } from '../render/pipeline';
import { Disturbance, LAKE_AREA } from './disturbance';
import { Foliage, type PlantPlacement } from './foliage';
import { Grass } from './grass';
import { atlasUniforms, loadAtlas } from './plantAssets';
import { Pebbles } from './pebbles';
import { Props, type PropPlacement } from './props';
import { TerrainView, type TerrainFields } from './terrain';
import { loadPlaces, Undergrowth } from './undergrowth';
import { createWater, LAKE_BOUNDS } from './water';

export interface StageData { fields: TerrainFields; source: TerrainSource; placements: PropPlacement[] }

const UNMIRRORED = new Set(['hares', 'moss', 'rope', 'insects']);

/** The visible valley: everything except the two characters. */
export class Stage {
  readonly pipeline: Pipeline;
  readonly physics = new World();
  readonly terrain: TerrainView;
  readonly grass: Grass;
  readonly pebbles: Pebbles;
  readonly foliage: Foliage;
  readonly undergrowth: Undergrowth;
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
    this.foliage = new Foliage(this.pipeline.shadows);
    this.undergrowth = new Undergrowth((x, z) => data.source.height(x, z), this.pipeline.shadows);
    this.undergrowth.bindAtlas(atlasUniforms);
    this.pipeline.scene.add(this.grass.object, this.pebbles.mesh, this.props.object, this.foliage.object, this.undergrowth.object);
    this.onDetail.push((mirrored) => this.foliage.showMirrored(mirrored));
    this.disturbance = new Disturbance(renderer, this.terrain.uniforms);
    this.pipeline.waterScene.add(createWater(this.pipeline.frameUniforms, this.disturbance.uRipple));
    this.pipeline.beforeReflection = () => { this.grass.object.visible = this.pebbles.mesh.visible = this.undergrowth.object.visible = false; this.showSmall(false); this.props.showMirrored(true, this.pipeline.mirrorEye, this.pipeline.mirrorFrustum); for (const show of this.onDetail) show(true); };
    this.pipeline.afterReflection = () => { this.grass.object.visible = this.pebbles.mesh.visible = this.undergrowth.object.visible = true; this.showSmall(true); this.props.showMirrored(false, this.pipeline.mirrorEye, this.pipeline.mirrorFrustum); for (const show of this.onDetail) show(false); };
    this.pipeline.reflectionBounds = LAKE_BOUNDS; this.pipeline.mirrorWindow = new MirrorWindow((x, z) => data.source.water(x, z) === 0, LAKE_AREA);
  }

  /** Things that nobody would find in the ripples are left out of the mirror image. */
  private readonly small: Object3D[] = []; private smallAge = 0;
  private showSmall(on: boolean): void {
    if (!on && this.smallAge-- <= 0) { this.smallAge = 240; this.small.length = 0; this.pipeline.scene.traverse((object) => { const name = ((object as Mesh).material as { name?: string } | undefined)?.name; if (name && UNMIRRORED.has(name)) this.small.push(object); }); }
    for (const object of this.small) if (on) object.layers.enable(0); else object.layers.disable(0);
  }

  async load(): Promise<void> {
    await Promise.all([this.foliage.load(this.data.placements as PlantPlacement[]), this.props.load('/assets/', this.data.placements, this.physics, this.pipeline.shadows)]);
    const hand = this.props.batches.find((b) => b.placements[0]?.part === 'dead_hand');
    if (hand) this.grass.plantTerrace(hand.mesh.geometry, hand.matrices[0]!);
  }

  /** Loads the leaf atlas, shrubs and small undergrowth after start so arrival stays fast. Captures await this with atOnce=true. */
  async loadAfterStart(atOnce: boolean): Promise<void> {
    const [, places] = await Promise.all([loadAtlas(this.renderer), loadPlaces((x, z) => this.data.source.height(x, z))]);
    await Promise.all([this.foliage.load(places.bushes, !atOnce), this.undergrowth.load(places, !atOnce)]);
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
    this.foliage.update(camera, this.frustum, dt);
    this.undergrowth.update(camera, this.frustum, dt);
    for (const show of this.onDetail) show(false);
    this.pipeline.render(camera, dt);
    this.pipeline.scene.traverse((object) => { if (object.userData.previousMatrix) rememberMotion(object as Mesh); });
  }
}

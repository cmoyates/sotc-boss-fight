import { Vector3, type PerspectiveCamera, type WebGLRenderer } from 'three';
import { createAudioEngine } from '../audio';
import { createCameraRig, type TollCameraRig } from '../camera';
import type { AudioState, InputFrame, SurfaceHit } from '../contracts';
import { createEventBus } from '../core/events';
import { windState } from '../core/wind';
import { createCreature, type Creature } from '../creature';
import type { Obstacle } from '../creature/gait';
import { createEmptyInputFrame, createHaptics, createInput } from '../input';
import { globals, MOON_DIRECTION } from '../render/globals';
import { createPlayer, type Player } from '../player';
import { createPauseMenu, createSettings, type QualityPreset } from '../ui';
import { showTitleCard } from '../ui/titleCard';
import { CreatureVisual } from '../world/creatureVisual';
import { createRingerMaterials, PlayerVisual } from '../world/playerVisual';
import { createMotes, Particles } from '../world/particles';
import { Rain } from '../world/rain';
import { Stage, type StageData } from '../world/stage';
import { WorldEffects } from './effects';
import { Encounter, type Places } from './encounter';
import { remember } from './memory';
import { PracticeStay } from './practice';
import { AdaptiveResolution } from './resolution';
import { BodyShade } from '../world/bodyShade';
import { Ruin } from './ruin';
import { Sifting } from './sifting';
import { Wildlife } from './wildlife';

export const FIXED_STEP = 1 / 120;
const UP = new Vector3(0, 1, 0), regarded = new Vector3();
const MAX_STEPS = 10;

export interface GameOptions { capture: boolean; places: Places; circuit?: number[][]; obstacles?: Obstacle[]; roosts?: number[][]; practiceStay?: { position: number[]; direction: number[] } }

/** Owns the clock. Everything that simulates advances in 1/120 s steps; everything that is seen is interpolated. */
export class Game {
  readonly events = createEventBus();
  readonly settings = createSettings();
  readonly stage: Stage;
  readonly creature: Creature;
  readonly creatureVisual: CreatureVisual;
  readonly player: Player;
  readonly playerVisual: PlayerVisual;
  readonly rig: TollCameraRig;
  readonly input;
  readonly haptics;
  readonly menu;
  readonly effects: WorldEffects;
  readonly particles: Particles; private readonly bodyShade: BodyShade;
  readonly motes;
  readonly rain: Rain;
  readonly encounter: Encounter;
  readonly ruin: Ruin; private readonly sifting: Sifting;
  private readonly practice: PracticeStay | null;
  readonly wildlife: Wildlife;
  readonly audio = createAudioEngine(this.events);
  /** Development hooks: slow motion, scripted input, a camera the rig does not own. */
  timeScale = 1; autopilot: ((frame: InputFrame, dt: number) => void) | null = null; freeCamera: PerspectiveCamera | null = null;
  time = 0; paused = false; stepSeconds = 0;
  private accumulator = 0;
  private readonly resolution = new AdaptiveResolution();
  private readonly frameInput = createEmptyInputFrame(); private readonly lookInput = createEmptyInputFrame();
  private readonly audioState: AudioState;

  constructor(readonly renderer: WebGLRenderer, data: StageData, readonly options: GameOptions) {
    this.stage = new Stage(renderer, data);
    const { physics, pipeline } = this.stage, scene = pipeline.scene;
    this.input = createInput(renderer.domElement, { settings: this.settings });
    const ringer = createRingerMaterials();
    this.player = createPlayer({ world: physics, events: this.events, scene, materials: ringer.color });
    this.playerVisual = new PlayerVisual(this.player, ringer, pipeline.shadows, this.stage.scans, options.capture, physics);
    this.creature = createCreature({ world: physics, events: this.events, scene, circuit: options.circuit, obstacles: options.obstacles, player: () => this.player.view });
    this.player.setCreature(this.creature.view);
    this.creatureVisual = new CreatureVisual(this.creature, physics, pipeline.shadows); this.stage.onDetail.push((mirrored) => this.creatureVisual.showDetail(mirrored));
    this.rig = createCameraRig({ world: physics, events: this.events, settings: this.settings, getDevice: () => this.input.device, near: 0.2, far: 16000 });
    this.haptics = createHaptics({ events: this.events, settings: this.settings, getGamepad: () => this.input.getActiveGamepad() as never });
    this.bodyShade = new BodyShade(pipeline);
    this.particles = new Particles(pipeline.frameUniforms, (x, z) => physics.terrainHeight(x, z)); this.motes = createMotes(pipeline.frameUniforms);
    this.rain = new Rain(pipeline.frameUniforms); pipeline.uStreaks.value = this.rain.uStreaks.value; pipeline.afterDepth = (target) => this.rain.update(target);
    pipeline.effectScene.add(this.particles.mesh, this.motes.mesh, this.rain.drops, this.rain.splashes);
    this.effects = new WorldEffects(this.events, this.stage, this.particles, () => this.creature.view);
    this.sifting = new Sifting(this.events, this.creature, this.particles);
    this.ruin = new Ruin(this.events, this.stage, this.creature, this.player, this.particles, this.creatureVisual);
    this.practice = options.practiceStay ? new PracticeStay(options.practiceStay, this.creature, this.particles) : null;
    this.encounter = new Encounter(this.events, this.creature, this.player, this.creatureVisual, pipeline, options.places, this.practice, this.ruin);
    this.encounter.onTitle = (eyeOpen) => { const card = showTitleCard(eyeOpen); remember(eyeOpen ? 'leave' : 'remain'); setTimeout(() => card.hide(), eyeOpen ? 17000 : 8500); };
    const head = new Vector3(), moonHit: SurfaceHit = { point: new Vector3(), normal: new Vector3(), distance: 0, material: 'stone', grip: 0, frame: null };
    this.encounter.seesMoon = (feet) => { head.copy(feet).y += 1.9; return !physics.raycast(head, MOON_DIRECTION, 500, moonHit); };
    this.wildlife = new Wildlife(this.events, this.stage, this.creature, this.player);
    this.menu = createPauseMenu({ settings: this.settings, onResume: () => this.setPaused(false), onRestart: () => location.reload() });
    this.input.onPause(() => this.setPaused(!this.paused)); this.input.onDeviceChange((device) => this.menu.setDevice(device));
    this.input.onPhotoToggle(() => this.rig.setPhotoMode(!this.rig.photoMode));
    this.settings.subscribe(() => this.applySettings()); this.applySettings();
    this.placePlayer(options.places.spawn, options.places.spawnYaw);
    this.audioState = {
      dt: 0, time: 0, listenerPosition: new Vector3(), listenerForward: new Vector3(), listenerUp: new Vector3(), player: this.player.view, creature: this.creature.view,
      stage: 'arrival', wind: 1, grassNearby: 0, waterNearby: 0, world: physics, paused: false,
    };
    addEventListener('resize', () => this.resize()); this.resize();
    // Browsers allow sound only after a gesture. Every gesture asks again, which also recovers from a suspended context.
    if (!options.capture) for (const gesture of ['pointerdown', 'keydown', 'touchend']) addEventListener(gesture, () => this.wakeAudio());
  }
  private audioAsked = false; private leaving = false;
  private wakeAudio(): void { this.audioAsked = true; void this.audio.unlock().catch((error: unknown) => console.warn('sound is unavailable', error)); }

  async load(): Promise<void> { await Promise.all([this.stage.load(), this.creatureVisual.load(), this.playerVisual.load()]); this.ruin.prepare(this.stage.data.placements); this.sifting.prepare(); this.wildlife.prepare(this.options.roosts ?? []); this.practice?.show(this.creatureVisual, this.stage.pipeline.scene, this.stage.pipeline.shadows); }

  get camera(): PerspectiveCamera { return this.freeCamera ?? this.rig.camera; }

  placePlayer(position: Vector3, yaw: number, pitch = 0): void {
    this.player.teleport(position, yaw); this.player.render(1, 0); this.rig.reset(this.player.view, this.creature.view, yaw, pitch); this.stage.pipeline.cut();
  }

  fadeIn(seconds: number): void { this.encounter.arrival = 0; this.encounter.arrivalSeconds = seconds; }

  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused; this.menu.setOpen(paused); this.input.setPaused(paused);
    if (paused) this.input.exitPointerLock(); else this.input.requestPointerLock();
  }

  private applySettings(): void {
    const { quality, filmGrain, motionBlur, masterVolume, musicVolume, effectsVolume, renderScale } = this.settings.get(), { settings } = this.stage.pipeline;
    const scale: Record<QualityPreset, number> = { high: 1, medium: 0.8, low: 0.62 };
    settings.renderScale = renderScale * scale[quality] * this.resolution.scale; settings.volumetrics = quality !== 'low'; settings.occlusion = quality !== 'low'; settings.reflections = quality !== 'low'; settings.contactShadows = settings.localReflections = quality !== 'low';
    settings.grain = filmGrain === 'animated' ? 1 : filmGrain === 'still' ? -1 : 0;
    settings.motionBlur = motionBlur === 'full' ? 1 : motionBlur === 'low' ? 0.55 : 0;
    this.audio.setVolumes({ master: masterVolume, music: musicVolume, effects: effectsVolume });
    this.resize();
  }
  resize(): void {
    this.stage.pipeline.resize(innerWidth, innerHeight, this.options.capture ? 1 : Math.min(devicePixelRatio, 1.25));
    this.rig.setAspect(innerWidth / innerHeight); if (this.freeCamera) this.freeCamera.aspect = innerWidth / innerHeight;
  }

  /** One fixed step of the whole world, in dependency order: the giant moves, then what stands on it. */
  private step(dt: number): void {
    this.input.step(dt, this.frameInput); this.autopilot?.(this.frameInput, dt);
    this.lookInput.lookX += this.frameInput.lookX; this.lookInput.lookY += this.frameInput.lookY;
    windState.time += dt * (0.35 + 0.65 * Math.min(1, windState.strength));
    this.creature.step(dt);
    this.ruin.step(dt);
    this.player.step(dt, this.frameInput, this.rig.yaw);
    this.wildlife.step(dt, this.camera.position);
    this.encounter.step(dt, this.frameInput);
    this.time += dt;
    const p = this.player.view.position;
    if (p.y < -40 || Math.hypot(p.x, p.z) > 900) this.placePlayer(this.options.places.spawn, this.options.places.spawnYaw);
  }

  frame(realDelta: number): void {
    realDelta = Math.max(0, realDelta); // the time a browser gives a frame can lie before the clock that was read just now
    const dt = this.paused ? 0 : Math.min(0.1, realDelta) * this.timeScale;
    if (this.paused) for (const action of this.input.pollMenuNav(realDelta)) this.menu.handleNav(action);
    if (!this.options.capture && this.resolution.update(realDelta)) this.applySettings();
    const started = performance.now();
    this.accumulator += dt;
    let steps = 0;
    while (this.accumulator >= FIXED_STEP && steps < MAX_STEPS) { this.step(FIXED_STEP); this.accumulator -= FIXED_STEP; steps++; }
    if (steps === MAX_STEPS) this.accumulator = 0;
    this.stepSeconds = (performance.now() - started) / 1000;
    const { jump, grip, slide, interact } = this.frameInput; if (!this.options.capture && !this.audioAsked && (jump || grip || slide || interact)) this.wakeAudio();
    const alpha = this.accumulator / FIXED_STEP;
    this.creature.render(alpha, dt); this.player.render(alpha, dt);
    const { lookX, lookY } = this.lookInput; Object.assign(this.lookInput, this.frameInput); this.lookInput.lookX = lookX; this.lookInput.lookY = lookY;
    const { regard } = this.rig; regard.weight = this.encounter.regard; let toward = MOON_DIRECTION, raised = 0.62;
    if (this.encounter.regardsCreature) { toward = regarded.setFromMatrixPosition(this.creature.view.boneMatrix('chest')).sub(this.player.view.position).normalize(); raised = 0.55; }
    regard.yaw = Math.atan2(-toward.x, -toward.z); regard.pitch = Math.min(0.2, Math.asin(toward.y) * raised); // however tall it is, the Ringer stays in the picture
    if (this.rig.photoMode) this.rig.updatePhoto(realDelta, this.lookInput); else if (dt > 0) this.rig.update(dt, this.lookInput, this.player.view, this.creature.view);
    this.lookInput.lookX = this.lookInput.lookY = 0;
    this.encounter.render(dt, this.stage.pipeline.sky);
    const weatherDelta = dt * this.encounter.weather.state.fall;
    this.stage.disturbance.ringing = this.encounter.stage === 'remain';
    this.effects.update(dt, this.player.view.velocity); this.sifting.update(weatherDelta, this.camera.position);
    this.ruin.render(alpha);
    const camera = this.camera; camera.updateMatrixWorld();
    this.wildlife.render(alpha, camera.position);
    globals.uPlayerPosition.value.copy(this.player.view.renderPosition); globals.uHolding.value += ((this.player.view.support?.frame ? 1 : 0) - globals.uHolding.value) * (1 - Math.exp(-dt * 7)); globals.uSeeThrough.value = this.freeCamera || this.rig.photoMode ? 0 : this.rig.seeThrough;
    this.creatureVisual.update(camera.position, this.freeCamera || this.rig.photoMode ? [] : this.rig.fadedCreatureParts, dt);
    this.bodyShade.update((bone) => this.creature.view.boneRenderMatrix(bone), camera.position);
    this.shelter(dt, camera.position);
    this.particles.update(weatherDelta, camera.position); this.motes.uDrift.value += weatherDelta * windState.strength;
    this.haptics.update(realDelta, { player: this.player.view, paused: this.paused });
    this.updateAudio(dt, camera);
    this.playerVisual.beforeRender(dt); this.stage.render(camera, dt); this.creatureVisual.restoreDetail(); this.playerVisual.afterRender();
    if (this.encounter.finished && !this.leaving) { this.leaving = true; location.reload(); }
  }

  private readonly overhead: SurfaceHit = { point: new Vector3(), normal: new Vector3(), distance: 0, material: 'stone', grip: 0, frame: null };
  private sheltered = false; private shelterClock = 0;
  /** Under the creature, or under an arch, no drops fall past the lens. */
  private shelter(dt: number, eye: Vector3): void {
    if (this.encounter.weather.state.rain < 0.01) return;
    this.shelterClock -= dt; if (this.shelterClock <= 0) { this.shelterClock = 0.15; this.sheltered = this.stage.physics.raycast(eye, UP, 70, this.overhead); }
    this.rain.uShelter.value += ((this.sheltered ? 1 : 0) - this.rain.uShelter.value) * (1 - Math.exp(-dt * 6));
  }

  private updateAudio(dt: number, camera: PerspectiveCamera): void {
    const state = this.audioState, { physics } = this.stage, position = camera.position;
    state.dt = dt; state.time = this.time; state.stage = this.encounter.stage; state.wind = Math.min(1, windState.strength); state.paused = this.paused;
    state.stageTime = this.encounter.stageTime; state.endingFade = this.encounter.fade;
    state.listenerPosition.copy(position); camera.getWorldDirection(state.listenerForward); state.listenerUp.setFromMatrixColumn(camera.matrixWorld, 1);
    let grass = 0, water = 0;
    for (let i = 0; i < 8; i++) {
      const angle = i * 0.785, x = position.x + Math.cos(angle) * 9, z = position.z + Math.sin(angle) * 9, w = physics.waterHeight(x, z);
      if (w > physics.terrainHeight(x, z)) water++; else if (physics.terrainMaterial(x, z) === 'grass') grass++;
    }
    const near = 1 / (1 + Math.max(0, position.y - physics.terrainHeight(position.x, position.z) - 2) / 8);
    state.grassNearby += (grass / 8 * near - state.grassNearby) * Math.min(1, dt * 2); state.waterNearby += (water / 8 * near - state.waterNearby) * Math.min(1, dt * 2);
    this.audio.update(state);
  }
}

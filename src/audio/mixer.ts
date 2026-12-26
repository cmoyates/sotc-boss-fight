/**
 * The WebAudio graph and everything that plays through it. Plain nodes only: AudioWorklet needs a secure context and the
 * game may be served over plain http.
 *
 *   toll ------+--> air ---------------------------+
 *   creature --+--> body (lowpass, resonances) ----+--> effects --+
 *   inside --------------------------------------- +              +--> limiter --> clip guard --> master --> out
 *   player, world ----------------------------------+             |
 *   sends --> valley / ribcage convolvers ----------+    music ---+
 */
import type { Vector3 } from '../contracts';
import { Ducking, DUCKS, type DuckName } from './duck';
import type { SoundLibrary } from './library';
import { Muffle, OcclusionField, type SourceShape } from './occlusion';
import { airCutoff, approach, crossfade, decibels, distanceGain, OCCLUDED_LEVEL, propagationDelay, reverbSend } from './propagation';
import { LOOPS, SOUNDS, SPACES, type BusName, type LoopName, type LoopSpec, type SoundName, type SoundSpec } from './soundMap';
import { VariantPicker } from './variation';
import { VoicePool } from './voicePool';

export interface Point { x: number; y: number; z: number }

export interface PlayOptions {
  position?: Point;
  /** Follow something: writes its current position. */
  track?: (out: Point) => void;
  /** dB on top of the table. */
  gain?: number;
  /** Playback rate multiplier. */
  rate?: number;
  /** Extra seconds before it starts. */
  delay?: number;
  /** Skip this many seconds of the recording. */
  skip?: number;
  /** Structure-borne: ignore the speed of sound in air. */
  throughBody?: boolean;
  variant?: number;
  /** The bone that makes the sound, so that its own stone does not muffle it. */
  part?: string;
}

interface Voice {
  id: number;
  spec: SoundSpec;
  source: AudioBufferSourceNode;
  filter: BiquadFilterNode;
  gain: GainNode;
  send: GainNode;
  panner: PannerNode | null;
  position: Point;
  track?: (out: Point) => void;
  base: number;
  shape: SourceShape;
  muffle: Muffle;
}

/** One-shots and beds together. Beds are few and always matter, but they may not crowd out everything else. */
const CAPACITY = 32;
const MOST_RESERVED = 12;
/** The browser's limiter adds make-up gain of its own; this takes it back out. */
const LIMITER_TRIM = decibels(-1.7);

export class Mixer {
  readonly picker: VariantPicker;
  readonly ducking = new Ducking();
  readonly occlusion = new OcclusionField();
  readonly musicInput: GainNode;
  readonly listener: Point = { x: 0, y: 0, z: 0 };
  /** 0 = in the open, 1 = pressed against the creature. */
  contact = 0;
  /** 0..1 how far inside the chest the listener is. */
  insideChest = 0;
  /** 1 = the world sounds; 0 = it has stopped. */
  life = 1;
  private readonly buses: Record<BusName | 'inside', GainNode>;
  private readonly air: GainNode;
  private readonly body: GainNode;
  private readonly effects: GainNode;
  private readonly music: GainNode;
  private readonly master: GainNode;
  private readonly pauseGate: GainNode;
  private readonly spaces: Record<keyof typeof SPACES, { input: GainNode; convolver: ConvolverNode; output: GainNode }>;
  private readonly voices = new Map<number, Voice>();
  private readonly pool: VoicePool;
  private readonly loops = new Map<LoopName, Loop>();
  private readonly lastStart = new Map<SoundName, number>();
  private frame = 0;

  constructor(readonly context: BaseAudioContext, readonly library: SoundLibrary, random: () => number = Math.random) {
    this.picker = new VariantPicker(random);
    this.pool = new VoicePool(CAPACITY, (id) => this.silence(id, 0.06));
    const gain = (value = 1) => {
      const node = context.createGain();
      node.gain.value = value;
      return node;
    };

    this.master = gain(0.9);
    const guard = context.createWaveShaper();
    guard.curve = guardCurve();
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -3;
    limiter.knee.value = 2;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.22;
    const mix = gain(LIMITER_TRIM);
    limiter.connect(mix).connect(guard).connect(this.master).connect(context.destination);
    this.effects = gain();
    this.pauseGate = gain();
    this.effects.connect(this.pauseGate).connect(limiter);
    this.music = gain();
    this.musicInput = gain();
    this.musicInput.connect(this.music).connect(limiter);

    this.air = gain();
    this.air.connect(this.effects);
    this.body = gain(0);
    // Through stone: the top is gone, and the limb rings on the partials of the bell.
    let resonance: AudioNode = this.body;
    for (const [frequency, boost] of [[82.4, 5], [123.6, 4], [247, 6]] as const) {
      const peak = context.createBiquadFilter();
      peak.type = 'peaking';
      peak.frequency.value = frequency;
      peak.Q.value = 3.5;
      peak.gain.value = boost;
      resonance = resonance.connect(peak);
    }
    const stone = context.createBiquadFilter();
    stone.type = 'lowpass';
    stone.frequency.value = 520;
    stone.Q.value = 0.4;
    resonance.connect(stone).connect(this.effects);

    this.buses = { toll: gain(), creature: gain(), inside: gain(), player: gain(), world: gain() };
    for (const name of ['toll', 'creature'] as const) {
      this.buses[name].connect(this.air);
      this.buses[name].connect(this.body);
    }
    for (const name of ['inside', 'player', 'world'] as const) this.buses[name].connect(this.effects);

    const space = (level: number) => {
      const input = gain(), convolver = context.createConvolver(), output = gain(level);
      input.connect(convolver).connect(output).connect(this.effects);
      return { input, convolver, output };
    };
    this.spaces = { valley: space(1), ribcage: space(0) };
    this.body.connect(this.spaces.ribcage.input);
  }

  /** Call when the 'space' bank is decoded. */
  openSpaces(): void {
    for (const name of Object.keys(SPACES) as (keyof typeof SPACES)[]) {
      this.spaces[name].convolver.buffer = this.library.impulse(this.context, SPACES[name]);
    }
  }

  setVolumes({ master, music, effects }: { master: number; music: number; effects: number }): void {
    const now = this.context.currentTime;
    // Squared: a slider at half should sound like half.
    this.master.gain.setTargetAtTime(0.9 * master * master, now, 0.05);
    this.music.gain.setTargetAtTime(music * music, now, 0.05);
    this.effects.gain.setTargetAtTime(effects * effects, now, 0.05);
  }

  distanceTo(point: Point): number {
    return Math.hypot(point.x - this.listener.x, point.y - this.listener.y, point.z - this.listener.z);
  }

  /** Make room for something that owns the moment. `delay`: seconds until it is heard. */
  duck(name: DuckName, amount = 1, delay = 0): void {
    this.ducking.trigger(DUCKS[name], this.context.currentTime + delay, amount);
  }

  /** Start a one-shot. Returns a handle for stop(), or 0 if it was not worth playing. */
  play(name: SoundName, options: PlayOptions = {}): number {
    const spec: SoundSpec = SOUNDS[name];
    const now = this.context.currentTime;
    if (spec.cooldown && now - (this.lastStart.get(name) ?? -1e9) < spec.cooldown) return 0;
    const count = this.library.variants(spec.group);
    const clip = count ? this.library.clip(spec.group, options.variant ?? this.picker.next(spec.group, count)) : null;
    if (!clip) return 0;

    const position: Point = { x: 0, y: 0, z: 0 };
    if (options.track) options.track(position);
    else if (options.position) Object.assign(position, { x: options.position.x, y: options.position.y, z: options.position.z });
    const spatial = !!spec.space && !!(options.position || options.track);
    const distance = spatial ? this.distanceTo(position) : 0;
    const level = spec.loudness + (options.gain ?? 0) + this.picker.jitter(spec.level);
    const heard = level + (spatial ? 20 * Math.log10(distanceGain(distance, spec.space!.reference, spec.space!.rolloff, spec.space!.maximum) + 1e-9) : 0);
    const rate = (options.rate ?? 1) * 2 ** (this.picker.jitter(spec.pitch) / 12);
    const travel = spatial ? propagationDelay(distance, options.throughBody ? 1 : 0) : 0;
    const start = now + travel + (options.delay ?? 0);
    const skip = options.skip ?? 0;
    const duration = clip.info.duration - skip;
    const id = this.pool.request(
      { group: name, priority: spec.priority, loudness: heard, start, end: start + duration / rate, maxInGroup: spec.maxVoices, protected: spec.bus === 'toll' }, now);
    if (!id) return 0;
    this.lastStart.set(name, now);

    const { context } = this;
    const source = context.createBufferSource();
    source.buffer = clip.buffer;
    source.playbackRate.value = rate;
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.3;
    const gain = context.createGain();
    const send = context.createGain();
    const panner = spatial ? createPanner(context, !!spec.space!.hrtf) : null;
    source.connect(filter).connect(gain);
    if (panner) gain.connect(panner).connect(this.buses[spec.bus]);
    else gain.connect(this.buses[spec.bus]);
    gain.connect(send).connect(this.spaces.valley.input);
    // Loudness normalisation, with a ceiling so that very peaky clips cannot leap out.
    const base = Math.min(decibels(level - clip.info.lufs), 1.6 / clip.info.peak);
    const voice: Voice = { id, spec, source, filter, gain, send, panner, position, track: options.track, base, shape: shapeOf(spec, options.part), muffle: new Muffle() };
    this.voices.set(id, voice);
    this.placeVoice(voice, true);
    source.onended = () => this.forget(id);
    source.start(start, clip.offset + skip, duration);
    return id;
  }

  /** Fade a one-shot out early. */
  stop(id: number, fade = 0.15): void {
    this.pool.release(id);
    this.silence(id, fade);
  }

  /** A continuous sound. `level` 0..1 scales amplitude; it starts and stops itself. */
  loop(name: LoopName, level: number, options: LoopOptions = {}): void {
    let loop = this.loops.get(name);
    if (!loop) {
      if (level <= 0.001) return;
      loop = new Loop(this, LOOPS[name], this.buses[LOOPS[name].bus], this.spaces.valley.input);
      this.loops.set(name, loop);
    }
    loop.set(level, options);
  }

  /** Once per rendered frame, after the listener and mix parameters have been set. */
  update(dt: number, forward: Vector3, up: Vector3, paused: boolean): void {
    const now = this.context.currentTime;
    this.pool.expire(now);
    this.pool.reserved = Math.min(MOST_RESERVED, [...this.loops.values()].filter((loop) => loop.playing).length);
    this.frame++;
    this.ducking.forget(now);
    this.occlusion.beginFrame();
    Object.assign(this.occlusion.ear, this.listener);
    this.occlusion.strength = 1 - 0.6 * this.contact;
    setListener(this.context, this.listener, forward, up);

    const duck = (target: Parameters<Ducking['value']>[0]) => decibels(this.ducking.value(target, now));
    const [airLevel, bodyLevel] = crossfade(this.contact * 0.8);
    const glide = (param: AudioParam, value: number, time = 0.08) => {
      if (Math.abs(param.value - value) > 0.0005) param.setTargetAtTime(value, now, time);
    };
    glide(this.pauseGate.gain, paused ? 0 : 1, 0.12);
    glide(this.musicInput.gain, duck('music') * (paused ? 0.35 : 1), 0.03);
    glide(this.air.gain, airLevel);
    glide(this.body.gain, bodyLevel * 0.8);
    glide(this.buses.creature.gain, duck('creature') * this.life, 0.03);
    glide(this.buses.inside.gain, this.contact * duck('inside') * this.life, 0.03);
    glide(this.buses.player.gain, duck('player') * (1 - 0.15 * this.contact), 0.03);
    glide(this.buses.world.gain, duck('world') * this.life * (1 - 0.35 * this.contact), 0.03);
    // When the wind has stopped there is nothing left to carry an echo, only stone nearby.
    glide(this.spaces.valley.output.gain, (0.25 + 0.75 * this.life) * (1 - 0.55 * this.contact) * 0.5, 0.4);
    glide(this.spaces.ribcage.output.gain, 0.18 * Math.max(this.insideChest, this.contact * 0.35) * this.life, 0.2);

    // Twenty times a second is plenty for things that move at walking pace, however large they are.
    for (const voice of this.voices.values()) if ((voice.id + this.frame) % 3 === 0) this.placeVoice(voice, false);
    for (const loop of this.loops.values()) loop.update(dt);
  }

  dispose(): void {
    for (const id of [...this.voices.keys()]) this.silence(id, 0);
    for (const loop of this.loops.values()) loop.dispose();
    this.master.disconnect();
  }

  get activeVoices(): number { return this.voices.size; }
  activeSounds(): string[] {
    return [...this.voices.values()].map((voice) => voice.spec.group)
      .concat([...this.loops.values()].filter((loop) => loop.level > 0.02).map((loop) => `~${loop.spec.group} ${loop.level.toFixed(2)}`));
  }

  private placeVoice(voice: Voice, immediately: boolean): void {
    const { spec, position } = voice;
    if (!voice.panner) {
      if (!immediately) return;
      voice.gain.gain.value = voice.base;
      voice.filter.frequency.value = 20000;
      voice.send.gain.value = spec.reverb;
      return;
    }
    if (voice.track) voice.track(position);
    const distance = this.distanceTo(position);
    const space = spec.space!;
    const occlusion = voice.muffle.update(this.occlusion, position, voice.shape, this.context.currentTime);
    const level = voice.base * distanceGain(distance, space.reference, space.rolloff, space.maximum) * (1 - (1 - OCCLUDED_LEVEL) * occlusion);
    const cutoff = Math.min(airCutoff(distance, occlusion), this.context.sampleRate * 0.45);
    const now = this.context.currentTime;
    if (immediately) {
      voice.gain.gain.value = level;
      voice.filter.frequency.value = cutoff;
      voice.send.gain.value = reverbSend(distance, spec.reverb);
    } else {
      voice.gain.gain.setTargetAtTime(level, now, 0.07);
      voice.filter.frequency.setTargetAtTime(cutoff, now, 0.07);
      voice.send.gain.setTargetAtTime(reverbSend(distance, spec.reverb), now, 0.07);
    }
    setPosition(voice.panner, position, now, immediately);
  }

  private silence(id: number, fade: number): void {
    const voice = this.voices.get(id);
    if (!voice) return;
    this.voices.delete(id); // no more position updates: they would undo the fade
    const now = this.context.currentTime;
    voice.gain.gain.cancelScheduledValues(now);
    voice.gain.gain.setTargetAtTime(0, now, Math.max(0.005, fade / 4));
    voice.source.onended = () => disconnect(voice);
    voice.source.stop(now + fade + 0.02);
  }

  private forget(id: number): void {
    const voice = this.voices.get(id);
    if (!voice) return;
    this.voices.delete(id);
    this.pool.release(id);
    disconnect(voice);
  }
}

interface LoopOptions { rate?: number; position?: Point; cutoff?: number; time?: number; part?: string }

/** Anything the creature does is metres across; anything the player does is a hand's breadth. */
const shapeOf = (spec: { space?: { reference: number } }, part?: string): SourceShape => ({ part, clearance: part || (spec.space?.reference ?? 0) >= 14 ? 4 : 0.6 });

/** A looping bed whose level follows the game. The source exists only while it can be heard. */
class Loop {
  level = 0;
  private target = 0;
  private rate = 1;
  private cutoff = 20000;
  private time = 0.25;
  private readonly position: Point = { x: 0, y: 0, z: 0 };
  private source: AudioBufferSourceNode | null = null;
  private readonly filter: BiquadFilterNode;
  private readonly gain: GainNode;
  private readonly panner: PannerNode | null;
  private quietFor = 0;
  private shape: SourceShape;
  private readonly muffle = new Muffle();

  constructor(private readonly mixer: Mixer, readonly spec: LoopSpec, bus: AudioNode, reverb: AudioNode) {
    const { context } = mixer;
    this.shape = shapeOf(spec);
    this.filter = context.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.Q.value = 0.3;
    this.filter.frequency.value = 20000;
    this.gain = context.createGain();
    this.gain.gain.value = 0;
    this.panner = spec.space ? createPanner(context, !!spec.space.hrtf) : null;
    this.filter.connect(this.gain);
    if (this.panner) {
      this.gain.connect(this.panner).connect(bus);
      const send = context.createGain();
      send.gain.value = 0.25;
      this.gain.connect(send).connect(reverb);
    } else this.gain.connect(bus);
  }

  get playing(): boolean { return this.source !== null; }

  set(level: number, { rate = 1, position, cutoff = 20000, time = 0.25, part }: LoopOptions): void {
    if (part !== this.shape.part) this.shape = shapeOf(this.spec, part);
    this.target = level;
    this.rate = rate;
    this.cutoff = cutoff;
    this.time = time;
    if (position) Object.assign(this.position, { x: position.x, y: position.y, z: position.z });
  }

  update(dt: number): void {
    const { mixer, spec } = this;
    this.level = approach(this.level, this.target, dt, this.time);
    if (this.level < 0.002 && this.target < 0.002) {
      this.quietFor += dt;
      if (this.quietFor > 2 && this.source) this.halt();
      if (!this.source) return;
    } else this.quietFor = 0;
    const clip = mixer.library.clip(spec.group, spec.variant ?? 0);
    if (!clip) return;
    const { context } = mixer;
    const now = context.currentTime;
    if (!this.source) {
      this.source = context.createBufferSource();
      this.source.buffer = clip.buffer;
      this.source.loop = true;
      this.source.loopStart = clip.offset;
      this.source.loopEnd = clip.offset + clip.info.duration;
      this.source.connect(this.filter);
      // Never from the top: nobody should learn how a bed begins.
      this.source.start(now, clip.offset + mixer.picker.between(0, clip.info.duration * 0.95));
    }
    let level = this.level * decibels(spec.loudness - clip.info.lufs);
    let cutoff = this.cutoff;
    if (this.panner) {
      const distance = mixer.distanceTo(this.position);
      const occlusion = this.muffle.update(mixer.occlusion, this.position, this.shape, now);
      level *= distanceGain(distance, spec.space!.reference, spec.space!.rolloff, spec.space!.maximum) * (1 - (1 - OCCLUDED_LEVEL) * occlusion);
      cutoff = Math.min(cutoff, airCutoff(distance, occlusion));
      setPosition(this.panner, this.position, now, false);
    }
    this.gain.gain.setTargetAtTime(level, now, 0.05);
    this.filter.frequency.setTargetAtTime(Math.min(cutoff, context.sampleRate * 0.45), now, 0.08);
    this.source.playbackRate.setTargetAtTime(this.rate, now, 0.1);
  }

  dispose(): void {
    if (this.source) this.halt();
    this.gain.disconnect();
  }

  private halt(): void {
    this.source!.stop();
    this.source!.disconnect();
    this.source = null;
  }
}

function disconnect(voice: Voice): void {
  voice.source.disconnect();
  voice.filter.disconnect();
  voice.gain.disconnect();
  voice.send.disconnect();
  voice.panner?.disconnect();
}

/** Used for direction only: distance is modelled in propagation.ts, where it can be tested. */
function createPanner(context: BaseAudioContext, hrtf: boolean): PannerNode {
  const panner = context.createPanner();
  panner.panningModel = hrtf ? 'HRTF' : 'equalpower';
  panner.distanceModel = 'linear';
  panner.rolloffFactor = 0;
  return panner;
}

function setPosition(panner: PannerNode, { x, y, z }: Point, now: number, immediately: boolean): void {
  if (!panner.positionX) panner.setPosition(x, y, z);
  else if (immediately) {
    panner.positionX.value = x;
    panner.positionY.value = y;
    panner.positionZ.value = z;
  } else {
    panner.positionX.setTargetAtTime(x, now, 0.04);
    panner.positionY.setTargetAtTime(y, now, 0.04);
    panner.positionZ.setTargetAtTime(z, now, 0.04);
  }
}

function setListener(context: BaseAudioContext, position: Point, forward: Point, up: Point): void {
  const { listener } = context;
  if (!listener.positionX) { // Firefox
    listener.setPosition(position.x, position.y, position.z);
    listener.setOrientation(forward.x, forward.y, forward.z, up.x, up.y, up.z);
    return;
  }
  const now = context.currentTime;
  const set = (param: AudioParam, value: number) => param.setTargetAtTime(value, now, 0.02);
  set(listener.positionX, position.x);
  set(listener.positionY, position.y);
  set(listener.positionZ, position.z);
  set(listener.forwardX, forward.x);
  set(listener.forwardY, forward.y);
  set(listener.forwardZ, forward.z);
  set(listener.upX, up.x);
  set(listener.upY, up.y);
  set(listener.upZ, up.z);
}

/** Linear up to 0.8, then bends so that nothing can leave [-1, 1]. */
function guardCurve(): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(4097);
  for (let i = 0; i < curve.length; i++) {
    const x = i / 2048 - 1;
    const size = Math.abs(x);
    curve[i] = Math.sign(x) * (size < 0.8 ? size : 0.8 + 0.18 * Math.tanh((size - 0.8) / 0.18));
  }
  return curve;
}

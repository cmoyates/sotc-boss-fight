import { decodeAt, fetchChecked } from './library';
import type { ScoreManifest, StemId, StingerId } from './manifest';
import { MusicDirector, type BarPlan, type MusicInput } from './musicDirector';
import { placeholderScore, placeholderStem, placeholderStinger } from './placeholderScore';
import { Transport } from './transport';

/** Bars are planned this long before they begin, so a dropped frame cannot make the music late. */
const LOOKAHEAD = 0.25;
const STEM_RATE = 32000;

interface Stem { gain: GainNode; source: AudioBufferSourceNode | null; buffer: AudioBuffer | null; loopStart: number; loopEnd: number }

/** Carries out what the director decides, on the audio clock. */
export class MusicPlayer {
  director = new MusicDirector();
  transport = new Transport(66, 3);
  private score: ScoreManifest = placeholderScore();
  private usingPlaceholders = true;
  private readonly stems = new Map<StemId, Stem>();
  private readonly stingers = new Map<StingerId, Promise<AudioBuffer | null>>();
  private readonly sounding = new Set<{ source: AudioBufferSourceNode; gain: GainNode }>();
  private nextBar = 0;
  private quietBars = 0;
  private running = false;
  private plan: BarPlan | null = null;
  /** Raised by every cut: a stinger still loading for an earlier moment must not arrive late. */
  private epoch = 0;

  constructor(
    private readonly context: BaseAudioContext, private readonly output: AudioNode, private readonly baseUrl: string,
    private readonly random: () => number = Math.random,
  ) {}

  /** Reads the score. Missing manifest: plain placeholder tones. Missing single files: silence in their place. */
  async load(): Promise<void> {
    try {
      this.score = await (await fetchChecked(`${this.baseUrl}manifest.json`)).json() as ScoreManifest;
      this.usingPlaceholders = false;
    } catch {
      console.info('audio: no score yet, using placeholder tones');
    }
    const { score, context } = this;
    this.transport = new Transport(score.bpm, score.beatsPerBar, context.currentTime + 0.1);
    this.nextBar = 0;
    this.director = new MusicDirector(score.stems, this.random);
    for (const stem of score.stems) {
      const gain = context.createGain();
      gain.gain.value = 0;
      gain.connect(this.output);
      this.stems.set(stem.id, { gain, source: null, buffer: null, loopStart: stem.loopStart, loopEnd: stem.loopEnd });
    }
    await Promise.all(score.stems.map(async (stem) => {
      const slot = this.stems.get(stem.id)!;
      if (this.usingPlaceholders) slot.buffer = placeholderStem(context, stem, this.transport);
      else {
        slot.buffer = await this.fetchBuffer(stem.file);
        // It arrived while the others were already playing: join them in place.
        if (slot.buffer && this.running) this.startStem(slot, context.currentTime + 0.05, this.loopPosition(context.currentTime + 0.05));
      }
    }));
    for (const id of ['firstNotice', 'firstSight', 'firstGrab', 'nearMiss'] as const) void this.stinger(id);
  }

  /** Offline renders run faster than the network: have everything at hand first. */
  async preloadStingers(): Promise<void> {
    await Promise.all(this.score.stingers.map(({ id }) => this.stinger(id)));
  }

  update(input: MusicInput): void {
    this.director.update(input);
    const { context, transport } = this;
    while (transport.timeOfBar(this.nextBar) < context.currentTime + LOOKAHEAD) {
      const at = Math.max(context.currentTime, transport.timeOfBar(this.nextBar));
      this.nextBar++;
      this.applyPlan(this.director.planBar(), at);
    }
    for (const command of this.director.commands.splice(0)) {
      if (command.type === 'cut') this.cut(command.fade);
      else void this.playStinger(command.id, command.delay ?? 0);
    }
  }

  get state() {
    const levels = Object.fromEntries([...this.stems].map(([id, stem]) => [id, stem.source ? stem.gain.gain.value : 0]));
    return { section: this.director.section, intensity: this.director.intensity, bar: this.nextBar - 1, running: this.running, placeholders: this.usingPlaceholders, plan: this.plan, levels };
  }

  dispose(): void {
    this.cut(0.01);
  }

  private loopEntry = 0;
  private loopEpoch = 0;
  /** Where in the loop the stems are at a given moment. */
  private loopPosition(time: number): number {
    return this.loopEntry + (time - this.loopEpoch);
  }

  private applyPlan(plan: BarPlan, at: number): void {
    this.plan = plan;
    const wanted = Object.values(plan.layers).some((level) => level > 0);
    if (wanted && !this.running) {
      this.loopEntry = plan.entryBar * this.transport.barSeconds;
      this.loopEpoch = at;
      for (const stem of this.stems.values()) this.startStem(stem, at, this.loopEntry);
      this.running = true;
    }
    this.quietBars = wanted ? 0 : this.quietBars + 1;
    // Keep silent stems turning for a while: a layer that returns soon returns in place.
    if (this.running && this.quietBars > 5) this.stopStems(this.context.currentTime + 0.05);
    for (const [id, stem] of this.stems) {
      const level = plan.layers[id] ?? 0;
      stem.gain.gain.setTargetAtTime(level * level, at, plan.fade / 3);
    }
  }

  private startStem(stem: Stem, at: number, position: number): void {
    if (!stem.buffer) return;
    const length = stem.loopEnd - stem.loopStart;
    const source = this.context.createBufferSource();
    source.buffer = stem.buffer;
    source.loop = true;
    source.loopStart = stem.loopStart;
    source.loopEnd = stem.loopEnd;
    source.connect(stem.gain);
    source.start(at, stem.loopStart + (position % length));
    stem.source = source;
  }

  private stopStems(at: number): void {
    for (const stem of this.stems.values()) {
      stem.source?.stop(at);
      stem.source = null;
    }
    this.running = false;
  }

  private cut(fade: number): void {
    const now = this.context.currentTime;
    this.epoch++;
    for (const { gain } of this.stems.values()) {
      const level = gain.gain.value;
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(level, now);
      gain.gain.setTargetAtTime(0, now, fade / 5);
    }
    if (this.running) this.stopStems(now + fade * 1.6 + 0.02);
    for (const { source, gain } of this.sounding) {
      // A quick choice can interrupt the nine-second sky fade before it has peaked.
      const level = gain.gain.value;
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(level, now);
      gain.gain.setTargetAtTime(0, now, fade / 5);
      source.stop(now + fade * 1.6 + 0.02);
    }
    this.sounding.clear();
  }

  private async playStinger(id: StingerId, delay: number): Promise<void> {
    const asked = this.context.currentTime;
    const { epoch } = this;
    const buffer = await this.stinger(id);
    // Long ago is worse than never, except for the pieces that end the game.
    const late = this.context.currentTime - asked;
    if (!buffer || epoch !== this.epoch || (late > 1.5 && !['surrender', 'skyTone', 'remain', 'leave'].includes(id))) return;
    const { quantise = 'none', seconds = buffer.duration } = this.score.stingers.find((stinger) => stinger.id === id) ?? {};
    const at = this.transport.quantise(Math.max(asked + delay, this.context.currentTime + 0.02), quantise);
    const source = this.context.createBufferSource();
    const gain = this.context.createGain();
    source.buffer = buffer;
    source.loop = id === 'skyTone'; // it does not end, it is left
    source.loopEnd = Math.min(buffer.duration, seconds);
    source.connect(gain).connect(this.output);
    if (source.loop) {
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(0.35, at + 9);
    }
    if (id === 'leave' || id === 'surrender') gain.gain.value = 1.4;
    source.start(at);
    const entry = { source, gain };
    this.sounding.add(entry);
    source.onended = () => {
      this.sounding.delete(entry);
      gain.disconnect();
    };
  }

  private stinger(id: StingerId): Promise<AudioBuffer | null> {
    let pending = this.stingers.get(id);
    if (!pending) {
      const entry = this.score.stingers.find((stinger) => stinger.id === id);
      pending = !entry ? Promise.resolve(null)
        : this.usingPlaceholders ? Promise.resolve(placeholderStinger(this.context, entry)) : this.fetchBuffer(entry.file);
      this.stingers.set(id, pending);
    }
    return pending;
  }

  private async fetchBuffer(file: string): Promise<AudioBuffer | null> {
    try {
      const bytes = await (await fetchChecked(this.baseUrl + file)).arrayBuffer();
      return await decodeAt(bytes, STEM_RATE, this.context);
    } catch (error) {
      console.warn('audio: score file missing', file, error);
      return null;
    }
  }
}

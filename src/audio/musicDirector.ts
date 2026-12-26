/**
 * Decides what the score does. No WebAudio in here: it is fed a snapshot every frame and asked once per bar what the next
 * bar should sound like.
 *
 * The rule behind the rules: music is rare. The valley is wind. Layers arrive because something is at stake, they leave
 * when it is not, and every drawn stay takes one of them away for good.
 */
import type { GameStage } from '../contracts';
import { STEM_IDS, type ScoreStem, type StayVoice, type StemId, type StingerId } from './manifest';
import { approach, clamp01, ramp } from './propagation';

export interface MusicInput {
  dt: number;
  stage: GameStage;
  awareness: number;
  distress: number;
  /** 0..1, imminent harm. */
  danger: number;
  onCreature: boolean;
  /** Metres above the ground. */
  height: number;
  creatureDistance: number;
  drawn: Record<StayVoice, boolean>;
}

export type Section =
  | 'rest' | 'presence' | 'watched' | 'ascent' | 'struggle' | 'summit' // chosen by what is happening
  | 'subtraction' | 'mourning' // imposed silences after an event
  | 'surrender' | 'silent' | 'sky' | 'remain' | 'leave'; // imposed by the story

export type Layers = Record<StemId, number>;

export interface BarPlan {
  section: Section;
  layers: Layers;
  /** Seconds to reach the new levels. */
  fade: number;
  /** When the stems have been silent and start again: which bar of the loop to enter on. */
  entryBar: number;
}

export type MusicCommand =
  | { type: 'stinger'; id: StingerId; delay?: number }
  /** Outside the bar grid: everything playing is gone within `fade` seconds. */
  | { type: 'cut'; fade: number };

export type MusicEvent = 'firstSight' | 'firstNotice' | 'firstGrab' | 'nearMiss' | 'stayDrawn';

/** Used until a score says otherwise. */
export const DEFAULT_REMOVED_BY: Partial<Record<StemId, StayVoice>> = {
  bronze: 'knee', plucked: 'knee', viol: 'shoulder', highStrings: 'shoulder', choir: 'crown',
};

const PHRASE_BARS = 8;
const MIN_DWELL_BARS = 4;
/** Bars are about 3.6 s. Four minutes of unbroken music is enough for anyone. */
const LONGEST_STRETCH_BARS = 64;
const PLANNED_SILENCE_BARS = 12;
const PRESENCE_BARS = 8;
/** Seconds. The wind takes 22 to die, then there must be nothing at all while the eye opens (27 to 45). The tone fades in slowly. */
const SILENCE_BEFORE_SKY = 34;

const nothing = (): Layers => Object.fromEntries(STEM_IDS.map((id) => [id, 0])) as Layers;
/** Fader positions: the player squares them, so 0.7 is half as loud. */
const only = (levels: Partial<Layers>): Layers => ({ ...nothing(), ...levels });

export class MusicDirector {
  section: Section = 'rest';
  intensity = 0;
  readonly commands: MusicCommand[] = [];

  private stage: GameStage = 'arrival';
  private input: MusicInput | null = null;
  private bar = 0;
  private barsInSection = 0;
  private barsOfMusic = 0;
  private barsOfRest = 0;
  private imposedBars = 0;
  private fragmentBars = 0;
  private fragmentStem: StemId = 'viol';
  private nextFragmentAfter: number;
  private silenceClock = 0;
  private surrenderIn = -1;
  private peakHeight = 0;
  private nearMissCooldown = 0;
  private readonly heard = new Set<string>();
  private readonly removedBy: Partial<Record<StemId, StayVoice>>;

  constructor(stems: Pick<ScoreStem, 'id' | 'removedBy'>[] = [], private readonly random: () => number = Math.random) {
    this.removedBy = stems.some((stem) => stem.removedBy)
      ? Object.fromEntries(stems.filter((stem) => stem.removedBy).map((stem) => [stem.id, stem.removedBy]))
      : DEFAULT_REMOVED_BY;
    this.nextFragmentAfter = this.fragmentGap(true);
  }

  /** Every frame. */
  update(input: MusicInput): void {
    this.input = input;
    if (input.stage !== this.stage) this.enterStage(input.stage);
    const target = intensityOf(input);
    this.intensity = approach(this.intensity, target, input.dt, target > this.intensity ? 2.5 : 14);
    this.nearMissCooldown -= input.dt;

    if (this.section === 'silent' && (this.silenceClock += input.dt) > SILENCE_BEFORE_SKY) {
      this.section = 'sky';
      this.play('skyTone');
    }
    if (this.section === 'surrender' && this.surrenderIn > 0 && (this.surrenderIn -= input.dt) <= 0) this.play('surrender');
    if (input.onCreature) {
      this.peakHeight = Math.max(this.peakHeight, input.height);
      for (const mark of [30, 52]) {
        if (this.peakHeight >= mark && !this.storyBound() && this.once(`height${mark}`)) this.play('heightReached');
      }
    }
  }

  /** Something happened. The director decides whether music has anything to say about it. */
  notify(event: MusicEvent): void {
    if (this.storyBound()) return;
    if (event === 'stayDrawn') {
      const drawn = this.input ? Object.values(this.input.drawn).filter(Boolean).length : 0;
      // The event arrives before or after the view changes, depending on who emits: count each stay only once.
      const index = Math.min(3, Math.max(drawn, this.countHeard('stay') + 1));
      if (!this.once(`stay${index}`)) return;
      this.commands.push({ type: 'cut', fade: 0.5 });
      this.play(`stayDrawn${index}` as StingerId, 2.2); // a quiet instant first: the release itself must be heard
      this.impose('mourning', index === 3 ? 8 : 4);
    } else if (event === 'firstNotice') {
      if (!this.once(event)) return;
      // Subtraction: the moment it sees you, everything else stops.
      this.commands.push({ type: 'cut', fade: 0.12 });
      this.play('firstNotice');
      this.impose('subtraction', 3);
    } else if (event === 'nearMiss') {
      if (this.nearMissCooldown > 0) return;
      this.nearMissCooldown = 25;
      this.play('nearMiss');
    } else if (this.once(event)) this.play(event);
  }

  /** Called shortly before each bar line. */
  planBar(): BarPlan {
    this.bar++;
    this.barsInSection++;
    if (this.imposedBars > 0 && --this.imposedBars === 0) this.move('rest');
    if (!this.storyBound() && this.imposedBars === 0) this.choose();

    const layers = this.withoutLostVoices(this.layersFor(this.section));
    const sounding = STEM_IDS.some((id) => layers[id] > 0);
    if (sounding) {
      this.barsOfMusic++;
      this.barsOfRest = 0;
    } else {
      this.barsOfRest++;
      this.barsOfMusic = 0;
    }
    const urgent = this.section === 'struggle' && this.barsInSection <= 1;
    return { section: this.section, layers, fade: sounding ? (urgent ? 0.8 : 3.2) : 4.5, entryBar: this.entryBar() };
  }

  private choose(): void {
    const next = this.candidate();
    if (this.section === 'rest' && next === 'rest') {
      this.fragments();
      return;
    }
    if (next === this.section) return;
    if (next !== 'struggle' && this.section !== 'rest' && this.barsInSection < MIN_DWELL_BARS) return;
    this.move(next);
  }

  private candidate(): Section {
    const { input, intensity, section } = this;
    if (!input || input.stage === 'arrival') return 'rest';
    // Each threshold is lower on the way out than on the way in.
    if (intensity > (section === 'struggle' ? 0.52 : 0.62)) return 'struggle';
    if (this.barsOfMusic >= LONGEST_STRETCH_BARS) return 'rest';
    if (section === 'rest' && this.barsOfRest > 0 && this.barsOfRest < this.restOwed()) return 'rest';
    if (input.onCreature) return input.height > (section === 'summit' ? 38 : 46) ? 'summit' : 'ascent';
    if (input.awareness > (section === 'watched' ? 0.22 : 0.45)) return 'watched';
    if (section === 'presence') return input.creatureDistance < 130 && this.barsInSection < PRESENCE_BARS ? 'presence' : 'rest';
    return input.creatureDistance < 95 && this.barsOfRest > 20 ? 'presence' : 'rest';
  }

  private stretched = false;
  private restOwed(): number {
    return this.stretched ? PLANNED_SILENCE_BARS : 0;
  }

  private move(section: Section): void {
    if (section === 'rest') {
      this.stretched = this.barsOfMusic >= LONGEST_STRETCH_BARS;
      this.fragmentBars = 0;
      this.nextFragmentAfter = this.fragmentGap(false);
    }
    this.section = section;
    this.barsInSection = 0;
  }

  private impose(section: Section, bars: number): void {
    this.section = section;
    this.barsInSection = 0;
    this.imposedBars = bars;
  }

  private enterStage(stage: GameStage): void {
    this.stage = stage;
    if (['surrender', 'silence', 'choice', 'remain', 'leave'].includes(stage)) this.imposedBars = 0;
    if (stage === 'surrender') {
      // The last stay brings the surrender in the same instant. Let its cue and the breaking bell finish, then the
      // lullaby, once, with nothing under it.
      const justDrawn = this.section === 'mourning';
      if (!justDrawn) this.commands.push({ type: 'cut', fade: 4 });
      this.surrenderIn = justDrawn ? 15 : 3;
      this.section = 'surrender';
    } else if (stage === 'silence') {
      this.section = 'silent';
      this.silenceClock = 0;
      this.commands.push({ type: 'cut', fade: 0.9 });
    } else if (stage === 'choice') {
      // Back from ringing: the bell-ringer stopped, the eye opened again, and their song stops with them.
      if (this.section === 'remain') this.commands.push({ type: 'cut', fade: 6 });
      if (this.section !== 'sky') this.play('skyTone');
      this.section = 'sky';
    } else if (stage === 'remain' || stage === 'leave') {
      this.section = stage;
      this.commands.push({ type: 'cut', fade: stage === 'remain' ? 5 : 9 });
      this.play(stage, stage === 'remain' ? 4 : 2);
    }
  }

  private storyBound(): boolean {
    return ['surrender', 'silent', 'sky', 'remain', 'leave'].includes(this.section);
  }

  /** While exploring: now and then two or four bars of one voice, as if the wind had remembered something. */
  private fragments(): void {
    if (this.fragmentBars > 0) {
      if (--this.fragmentBars === 0) this.nextFragmentAfter = this.fragmentGap(false);
      return;
    }
    if (this.barsOfRest < this.nextFragmentAfter) return;
    const voices = (['viol', 'plucked', 'highStrings', 'choir'] as StemId[]).filter((id) => !this.lost(id));
    if (!voices.length) return;
    this.fragmentStem = voices[Math.floor(this.random() * voices.length)]!;
    this.fragmentBars = this.random() < 0.5 ? 2 : 4;
  }

  /** In bars, so roughly 45 to 110 seconds. The first one waits longer: arrive in silence. */
  private fragmentGap(first: boolean): number {
    return Math.round((first ? 26 : 14) + this.random() * 20);
  }

  private entryBar(): number {
    return this.section === 'struggle' ? 16 : this.section === 'rest' ? PHRASE_BARS * Math.floor(this.random() * 2) : 0;
  }

  private layersFor(section: Section): Layers {
    const i = this.intensity;
    // The melody speaks for one phrase and then listens for one.
    const phrase = Math.floor(this.bar / PHRASE_BARS) % 4;
    switch (section) {
      case 'rest':
        return this.fragmentBars > 0 ? only({ [this.fragmentStem]: 0.75 }) : nothing();
      case 'presence':
        return only({ drone: 0.85, bronze: 0.6 });
      case 'watched':
        return only({ drone: 0.9, lowStrings: 0.75 * ramp(i, 0.1, 0.28), drums: 0.6 * ramp(i, 0.28, 0.55), bronze: 0.55 });
      case 'ascent':
        return only({
          drone: 0.9, plucked: phrase === 3 ? 0 : 0.95, viol: phrase % 2 === 0 ? 1 : 0,
          lowStrings: 0.55 + 0.3 * ramp(i, 0.25, 0.55), highStrings: 0.85 * ramp(i, 0.24, 0.5), drums: 0.5 * ramp(i, 0.42, 0.6),
        });
      case 'summit':
        return only({
          drone: 0.95, choir: 0.85, highStrings: 0.9, viol: phrase % 2 === 1 ? 1 : 0, lowStrings: 0.7,
          drums: 0.55 * ramp(i, 0.42, 0.6),
        });
      case 'struggle':
        return only({
          drone: 0.9, lowStrings: 1, drums: 0.6 + 0.4 * ramp(i, 0.5, 0.8), bronze: 0.4 + 0.5 * ramp(i, 0.55, 0.85),
          highStrings: 0.75 * ramp(i, 0.45, 0.7), choir: 0.8 * ramp(i, 0.7, 0.92),
        });
      default:
        return nothing();
    }
  }

  private lost(id: StemId): boolean {
    const stay = this.removedBy[id];
    return !!stay && !!this.input?.drawn[stay];
  }

  private withoutLostVoices(layers: Layers): Layers {
    for (const id of STEM_IDS) if (this.lost(id)) layers[id] = 0;
    return layers;
  }

  private play(id: StingerId, delay = 0): void {
    this.commands.push({ type: 'stinger', id, delay });
  }

  private once(key: string): boolean {
    if (this.heard.has(key)) return false;
    this.heard.add(key);
    return true;
  }

  private countHeard(prefix: string): number {
    let count = 0;
    for (const key of this.heard) if (key.startsWith(prefix)) count++;
    return count;
  }
}

/** Being known about and hanging on is not a struggle: without danger or distress this must stay below the way out. */
export function intensityOf(input: MusicInput): number {
  const nearness = 0.1 * ramp(input.creatureDistance, 220, 30);
  const onBody = input.onCreature ? 0.12 + 0.1 * clamp01(input.height / 60) : 0;
  return clamp01(nearness + onBody + 0.08 * input.awareness + 0.26 * input.distress + 0.5 * input.danger);
}

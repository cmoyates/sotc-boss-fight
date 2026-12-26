export interface BankInfo { file: string; rate: number; channels: number; seconds: number; bytes: number }
export interface ClipInfo {
  /** Seconds from the start of the bank. */
  start: number;
  duration: number;
  /** Loudest 400 ms, LUFS. Playback gain is derived from it, so the mix is written in loudness, not in faders. */
  lufs: number;
  peak: number;
}
export interface GroupInfo { bank: string; loop?: boolean; clips: ClipInfo[] }
export interface SoundManifest {
  /** Where the alignment click sits in every bank. */
  marker: number;
  banks: Record<string, BankInfo>;
  groups: Record<string, GroupInfo>;
}

export type StayVoice = 'knee' | 'shoulder' | 'crown';
export const STEM_IDS = ['drone', 'lowStrings', 'highStrings', 'viol', 'choir', 'bronze', 'drums', 'plucked'] as const;
export type StemId = (typeof STEM_IDS)[number];
export const STINGER_IDS = [
  'firstSight', 'firstNotice', 'firstGrab', 'heightReached', 'nearMiss', 'stayDrawn1', 'stayDrawn2', 'stayDrawn3',
  'surrender', 'skyTone', 'remain', 'leave',
] as const;
export type StingerId = (typeof STINGER_IDS)[number];
export type Quantise = 'beat' | 'bar' | 'none';

export interface ScoreStem {
  id: StemId; file: string; bars: number; seconds: number; loopStart: number; loopEnd: number; role: string;
  removedBy?: StayVoice;
}
export interface ScoreStinger { id: StingerId; file: string; seconds: number; quantise: Quantise }
/** Written by the composer: public/assets/audio/score/manifest.json. */
export interface ScoreManifest { bpm: number; beatsPerBar: number; stems: ScoreStem[]; stingers: ScoreStinger[] }

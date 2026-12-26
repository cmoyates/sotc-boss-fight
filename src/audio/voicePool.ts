/** Decides which sounds may be heard at once. Knows nothing about WebAudio, so it can be tested. */
export interface VoiceRequest {
  group: string;
  /** Higher wins. */
  priority: number;
  /** Estimated level at the listener, dB. Decides between equals. */
  loudness: number;
  /** Seconds on the audio clock. */
  start: number;
  end: number;
  maxInGroup: number;
  /** Never cut short to make room: the tail of a toll. */
  protected?: boolean;
}
export interface PooledVoice extends VoiceRequest { id: number }

/** Below this at the ear, starting a voice is a waste. */
export const INAUDIBLE = -72;

export class VoicePool {
  private readonly voices: PooledVoice[] = [];
  private nextId = 1;

  /** Places taken by continuous sounds, which are not voices but cost the same. */
  reserved = 0;

  constructor(readonly capacity: number, private readonly evict: (id: number) => void) {}

  get size() { return this.voices.length; }

  /** Returns a voice id, or 0 when the sound should not be played. May evict one weaker voice. */
  request(wanted: VoiceRequest, now: number): number {
    this.expire(now);
    if (wanted.loudness < INAUDIBLE) return 0;
    let inGroup = 0;
    let oldestInGroup: PooledVoice | undefined;
    let weakest: PooledVoice | undefined;
    for (const voice of this.voices) {
      if (voice.group === wanted.group) {
        inGroup++;
        if (!oldestInGroup || voice.start < oldestInGroup.start) oldestInGroup = voice;
      }
      if (!voice.protected && (!weakest || rank(voice, now) < rank(weakest, now))) weakest = voice;
    }
    if (inGroup >= wanted.maxInGroup) {
      if (oldestInGroup!.protected) return 0;
      this.remove(oldestInGroup!);
    } else if (this.voices.length >= this.capacity - this.reserved) {
      if (!weakest || rank(weakest, now) >= rank(wanted, now)) return 0;
      this.remove(weakest);
    }
    const id = this.nextId++;
    this.voices.push({ ...wanted, id });
    return id;
  }

  release(id: number): void {
    const index = this.voices.findIndex((voice) => voice.id === id);
    if (index >= 0) this.voices.splice(index, 1);
  }

  expire(now: number): void {
    for (let i = this.voices.length - 1; i >= 0; i--) if (this.voices[i]!.end <= now) this.voices.splice(i, 1);
  }

  private remove(voice: PooledVoice): void {
    this.release(voice.id);
    this.evict(voice.id);
  }
}

/** Priority first, then loudness; a sound that has mostly rung out is worth less than one that has just begun. */
function rank(voice: VoiceRequest, now: number): number {
  const age = Math.max(0, now - voice.start) / Math.max(0.05, voice.end - voice.start);
  return voice.priority * 30 + voice.loudness - 24 * Math.min(1, age);
}

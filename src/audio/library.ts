import type { ClipInfo, SoundManifest } from './manifest';

export interface Clip {
  buffer: AudioBuffer;
  /** Seconds into the buffer, corrected for this browser's decoder delay. */
  offset: number;
  info: ClipInfo;
  loop: boolean;
}

/** Decode at a chosen rate: memory follows the rate, and most of these sounds have nothing in the top octave. */
export async function decodeAt(bytes: ArrayBuffer, rate: number, fallback: BaseAudioContext): Promise<AudioBuffer> {
  if (rate !== fallback.sampleRate) {
    try {
      return await new OfflineAudioContext(1, 1, rate).decodeAudioData(bytes.slice(0));
    } catch { /* some browsers refuse unusual rates */ }
  }
  return fallback.decodeAudioData(bytes);
}

/** Fetches and decodes the sound banks and finds clips in them. */
export class SoundLibrary {
  manifest: SoundManifest | null = null;
  private readonly buffers = new Map<string, { buffer: AudioBuffer; shift: number }>();
  private readonly downloads = new Map<string, Promise<ArrayBuffer>>();
  private manifestDownload: Promise<SoundManifest> | null = null;

  constructor(private readonly baseUrl: string) {}

  /** Network only; safe before the first user gesture. */
  prefetch(banks: readonly string[]): void {
    void this.loadManifest().then(() => banks.forEach((bank) => this.download(bank))).catch(() => {});
  }

  async load(context: BaseAudioContext, banks: readonly string[]): Promise<void> {
    await this.loadManifest();
    await Promise.all(banks.map((bank) => this.loadBank(context, bank)));
  }

  clip(group: string, variant: number): Clip | null {
    const info = this.manifest?.groups[group];
    const bank = info && this.buffers.get(info.bank);
    if (!info || !bank) return null;
    const clip = info.clips[variant % info.clips.length]!;
    return { buffer: bank.buffer, offset: clip.start + bank.shift, info: clip, loop: !!info.loop };
  }

  variants(group: string): number {
    return this.manifest?.groups[group]?.clips.length ?? 0;
  }

  /** ConvolverNode wants a buffer of its own at the context's rate. */
  impulse(context: BaseAudioContext, group: string): AudioBuffer | null {
    const clip = this.clip(group, 0);
    if (!clip) return null;
    const { buffer, offset, info } = clip;
    const length = Math.round(info.duration * buffer.sampleRate);
    const start = Math.round(offset * buffer.sampleRate);
    const out = context.createBuffer(buffer.numberOfChannels, length, buffer.sampleRate);
    for (let c = 0; c < buffer.numberOfChannels; c++) out.copyToChannel(buffer.getChannelData(c).subarray(start, start + length), c);
    return out;
  }

  private loadManifest(): Promise<SoundManifest> {
    this.manifestDownload ??= fetchChecked(`${this.baseUrl}manifest.json`).then((r) => r.json()).then((manifest: SoundManifest) => (this.manifest = manifest));
    return this.manifestDownload;
  }

  private download(bank: string): Promise<ArrayBuffer> {
    let pending = this.downloads.get(bank);
    if (!pending) {
      const info = this.manifest!.banks[bank]!;
      // The size in the address keeps a stale cached bank from being read with a new manifest.
      pending = fetchChecked(`${this.baseUrl}${info.file}?v=${info.bytes}`).then((r) => r.arrayBuffer());
      this.downloads.set(bank, pending);
    }
    return pending;
  }

  private async loadBank(context: BaseAudioContext, bank: string): Promise<void> {
    if (this.buffers.has(bank)) return;
    const { rate } = this.manifest!.banks[bank]!;
    const convolverBank = Object.entries(this.manifest!.groups).some(([name, group]) => group.bank === bank && name.startsWith('space/'));
    const buffer = await decodeAt(await this.download(bank), convolverBank ? context.sampleRate : rate, context);
    this.downloads.delete(bank);
    this.buffers.set(bank, { buffer, shift: markerShift(buffer.getChannelData(0), buffer.sampleRate, this.manifest!.marker) });
  }
}

/** Every bank opens with a click at a known time. Where it really is tells us how much delay this decoder left in. */
export function markerShift(samples: Float32Array, rate: number, expected: number): number {
  const limit = Math.min(samples.length, Math.floor(rate * (expected + 0.15)));
  let best = 0;
  for (let i = 1; i < limit; i++) if (Math.abs(samples[i]!) > Math.abs(samples[best]!)) best = i;
  return Math.abs(samples[best] ?? 0) > 0.2 ? best / rate - expected : 0;
}

async function fetchChecked(url: string): Promise<Response> {
  const response = await fetch(url);
  // Vite's dev server answers a missing file with index.html and status 200.
  if (!response.ok || response.headers.get('content-type')?.includes('text/html')) throw new Error(`audio: cannot load ${url}`);
  return response;
}
export { fetchChecked };

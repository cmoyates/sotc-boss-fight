export type QualityPreset = 'high' | 'medium' | 'low';
export type FilmGrainMotion = 'animated' | 'still' | 'off';
export type MotionBlur = 'off' | 'low' | 'full';
export type HoldOrToggle = 'hold' | 'toggle';
export type AutoAlignMode = 'gamepad' | 'always' | 'off';

export interface GameSettings {
  // Sound
  masterVolume: number; // 0..1
  musicVolume: number; // 0..1
  effectsVolume: number; // 0..1

  // Camera & controls
  sensitivity: number; // 0.25..2.5
  invertY: boolean;
  shake: number; // 0..1 comfort scale
  fovOffset: number; // -8..+12 degrees
  autoAlign: AutoAlignMode;
  sprintMode: HoldOrToggle;
  gripMode: HoldOrToggle;
  hapticsIntensity: number; // 0..1

  // Picture
  quality: QualityPreset;
  renderScale: number; // 0.5..1.0
  filmGrain: FilmGrainMotion;
  motionBlur: MotionBlur;
}

export const DEFAULT_SETTINGS: Readonly<GameSettings> = Object.freeze({
  masterVolume: 0.85,
  musicVolume: 0.75,
  effectsVolume: 0.9,

  sensitivity: 1.0,
  invertY: false,
  shake: 1.0,
  fovOffset: 0,
  autoAlign: 'gamepad',
  sprintMode: 'hold',
  gripMode: 'hold',
  hapticsIntensity: 0.85,

  quality: 'high',
  renderScale: 1.0,
  filmGrain: 'animated',
  motionBlur: globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'off' : 'low',
});

export interface SettingsChangeEvent {
  settings: Readonly<GameSettings>;
  changed: ReadonlyArray<keyof GameSettings>;
}

export type SettingsListener = (event: SettingsChangeEvent) => void;

export interface SettingsStore {
  get(): Readonly<GameSettings>;
  set(patch: Partial<GameSettings>): void;
  reset(): void;
  subscribe(listener: SettingsListener): () => void;
}

const DEFAULT_STORAGE_KEY = 'toll.settings.v1';

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

function sanitize(raw: Partial<GameSettings>): GameSettings {
  const quality: QualityPreset =
    raw.quality === 'high' || raw.quality === 'medium' || raw.quality === 'low'
      ? raw.quality
      : DEFAULT_SETTINGS.quality;
  const filmGrain: FilmGrainMotion =
    raw.filmGrain === 'animated' || raw.filmGrain === 'still' || raw.filmGrain === 'off'
      ? raw.filmGrain
      : DEFAULT_SETTINGS.filmGrain;
  const sprintMode: HoldOrToggle =
    raw.sprintMode === 'hold' || raw.sprintMode === 'toggle'
      ? raw.sprintMode
      : DEFAULT_SETTINGS.sprintMode;
  const gripMode: HoldOrToggle =
    raw.gripMode === 'hold' || raw.gripMode === 'toggle'
      ? raw.gripMode
      : DEFAULT_SETTINGS.gripMode;
  const autoAlign: AutoAlignMode =
    raw.autoAlign === 'gamepad' || raw.autoAlign === 'always' || raw.autoAlign === 'off'
      ? raw.autoAlign
      : DEFAULT_SETTINGS.autoAlign;

  return {
    masterVolume: clamp(Number.isFinite(raw.masterVolume) ? raw.masterVolume! : DEFAULT_SETTINGS.masterVolume, 0, 1),
    musicVolume: clamp(Number.isFinite(raw.musicVolume) ? raw.musicVolume! : DEFAULT_SETTINGS.musicVolume, 0, 1),
    effectsVolume: clamp(Number.isFinite(raw.effectsVolume) ? raw.effectsVolume! : DEFAULT_SETTINGS.effectsVolume, 0, 1),

    sensitivity: clamp(Number.isFinite(raw.sensitivity) ? raw.sensitivity! : DEFAULT_SETTINGS.sensitivity, 0.25, 2.5),
    invertY: typeof raw.invertY === 'boolean' ? raw.invertY : DEFAULT_SETTINGS.invertY,
    shake: clamp(Number.isFinite(raw.shake) ? raw.shake! : DEFAULT_SETTINGS.shake, 0, 1),
    fovOffset: clamp(Number.isFinite(raw.fovOffset) ? raw.fovOffset! : DEFAULT_SETTINGS.fovOffset, -8, 12),
    autoAlign,
    sprintMode,
    gripMode,
    hapticsIntensity: clamp(
      Number.isFinite(raw.hapticsIntensity) ? raw.hapticsIntensity! : DEFAULT_SETTINGS.hapticsIntensity,
      0,
      1,
    ),

    quality,
    renderScale: clamp(Number.isFinite(raw.renderScale) ? raw.renderScale! : DEFAULT_SETTINGS.renderScale, 0.5, 1.0),
    filmGrain,
    motionBlur: raw.motionBlur === 'off' || raw.motionBlur === 'low' || raw.motionBlur === 'full'
      ? raw.motionBlur : DEFAULT_SETTINGS.motionBlur,
  };
}

function loadPersisted(storageKey: string): Partial<GameSettings> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const text = localStorage.getItem(storageKey);
    if (!text) return {};
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? (parsed as Partial<GameSettings>) : {};
  } catch {
    return {};
  }
}

function savePersisted(storageKey: string, value: GameSettings): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(storageKey, JSON.stringify(value));
  } catch {
    // Storage may be unavailable in private browsing or headless environments.
  }
}

export interface CreateSettingsOptions {
  storageKey?: string;
  initial?: Partial<GameSettings>;
  persist?: boolean;
}

export function createSettings(options: CreateSettingsOptions = {}): SettingsStore {
  const storageKey = options.storageKey ?? DEFAULT_STORAGE_KEY;
  const persist = options.persist ?? true;
  const persisted = persist ? loadPersisted(storageKey) : {};
  let current: GameSettings = sanitize({ ...DEFAULT_SETTINGS, ...persisted, ...options.initial });
  const listeners = new Set<SettingsListener>();

  const emit = (changed: Array<keyof GameSettings>) => {
    if (changed.length === 0) return;
    if (persist) savePersisted(storageKey, current);
    const event: SettingsChangeEvent = { settings: current, changed };
    for (const listener of listeners) listener(event);
  };

  return {
    get(): Readonly<GameSettings> {
      return current;
    },
    set(patch: Partial<GameSettings>): void {
      const next = sanitize({ ...current, ...patch });
      const changed: Array<keyof GameSettings> = [];
      for (const key of Object.keys(DEFAULT_SETTINGS) as Array<keyof GameSettings>) {
        if (next[key] !== current[key]) changed.push(key);
      }
      current = next;
      emit(changed);
    },
    reset(): void {
      this.set({ ...DEFAULT_SETTINGS });
    },
    subscribe(listener: SettingsListener): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/**
 * The mix, written down. `loudness` is what the sound measures at its reference distance (loudest 400 ms, LUFS), so
 * levels can be compared across the table. Landmarks: a toll at 40 m is -10, a footstep of the creature at 30 m -15,
 * your own footstep -38, the wind on an ordinary afternoon -31.
 */
export type BusName = 'toll' | 'creature' | 'player' | 'world';

export interface SoundSpec {
  /** Group in public/assets/audio/manifest.json. */
  group: string;
  bus: BusName;
  loudness: number;
  /** Metres: reference distance, how quickly it falls beyond it, and where it is gone. Absent = at the listener. */
  space?: { reference: number; rolloff: number; maximum: number; hrtf?: boolean };
  /**
   * When places run out: 5 toll, voice, a stay coming free; 4 grip and breath; 3 the feet; 2 joints; 1 debris, cloth, birds.
   */
  priority: number;
  /** Random spread: semitones and dB either side. */
  pitch: number;
  level: number;
  reverb: number;
  maxVoices: number;
  /** Seconds before the same sound may start again. */
  cooldown?: number;
}

const HUGE = { reference: 40, rolloff: 0.55, maximum: 900 };
const LARGE = { reference: 30, rolloff: 1.1, maximum: 650 };
const BODY = { reference: 14, rolloff: 1, maximum: 260 };
const JOINT = { reference: 10, rolloff: 1.1, maximum: 180, hrtf: true };
const SMALL = { reference: 4, rolloff: 1.2, maximum: 60, hrtf: true };

const toll = (group: string): SoundSpec =>
  ({ group: `bell/toll/${group}`, bus: 'toll', loudness: -10, space: HUGE, priority: 5, pitch: 0, level: 0, reverb: 0.5, maxVoices: 4 });
const creature = (group: string, loudness: number, space: SoundSpec['space'], priority: number, more: Partial<SoundSpec> = {}): SoundSpec =>
  ({ group: `creature/${group}`, bus: 'creature', loudness, space, priority, pitch: 1, level: 1.5, reverb: 0.35, maxVoices: 3, ...more });
const player = (group: string, loudness: number, more: Partial<SoundSpec> = {}): SoundSpec =>
  ({ group: `player/${group}`, bus: 'player', loudness, priority: 3, pitch: 0.7, level: 1.5, reverb: 0.05, maxVoices: 3, ...more });

export const SOUNDS = {
  tollStrike: toll('strike'),
  tollCore: toll('core'),
  tollKnee: toll('knee'),
  tollShoulder: toll('shoulder'),
  tollCrown: toll('crown'),
  tollWound: toll('wound'),
  tollDistant: { group: 'bell/distant', bus: 'toll', loudness: -23, priority: 5, pitch: 0, level: 0, reverb: 0.1, maxVoices: 1, space: { reference: 300, rolloff: 0.6, maximum: 1200 } },
  bellClink: { group: 'bell/clink', bus: 'toll', loudness: -27, space: BODY, priority: 2, pitch: 0.3, level: 3, reverb: 0.4, maxVoices: 3, cooldown: 1.2 },
  bellBroken: { group: 'bell/broken', bus: 'toll', loudness: -10, space: HUGE, priority: 5, pitch: 0, level: 0, reverb: 0.4, maxVoices: 1 },
  bellHuman: { group: 'bell/human', bus: 'toll', loudness: -14, space: LARGE, priority: 5, pitch: 0, level: 0.5, reverb: 0.65, maxVoices: 6 },

  stepThump: creature('step/thump', -15, LARGE, 3, { maxVoices: 4, pitch: 1.2 }),
  stepCrack: creature('step/crack', -20, LARGE, 3),
  stepDebris: creature('step/debris', -27, BODY, 1, { pitch: 2 }),
  stepAir: creature('step/air', -32, BODY, 2),
  stepWater: creature('step/water', -17, LARGE, 3),
  footLift: creature('lift', -23, BODY, 2, { maxVoices: 2 }),
  handImpact: creature('hand', -15, LARGE, 4),
  handSweep: creature('sweep', -20, { ...BODY, reference: 8 }, 3, { cooldown: 1.1, maxVoices: 2 }),
  grind: creature('grind', -25, JOINT, 2, { pitch: 1.5, level: 2.5, maxVoices: 3, cooldown: 0.45 }),
  bronze: creature('bronze', -26, JOINT, 2, { pitch: 0.4, level: 3, maxVoices: 2 }),
  root: creature('root', -29, JOINT, 1, { pitch: 2.5, level: 3, maxVoices: 3 }),
  groan: creature('voice/groan', -18, LARGE, 5, { maxVoices: 1 }),
  curious: creature('voice/curious', -19, LARGE, 5, { maxVoices: 1, pitch: 0.2 }),
  alarm: creature('voice/alarm', -15, LARGE, 5, { maxVoices: 1 }),
  pain: creature('voice/pain', -12, LARGE, 5, { maxVoices: 1 }),
  sigh: creature('voice/sigh', -20, LARGE, 5, { maxVoices: 1 }),
  lament: creature('voice/lament', -15, LARGE, 5, { maxVoices: 1, pitch: 0, level: 0 }),
  plateBreak: creature('plate', -13, LARGE, 4),
  collapse: creature('collapse', -9, HUGE, 5, { maxVoices: 1, pitch: 0, level: 0 }),
  structureBreak: { group: 'world/structure', bus: 'world', loudness: -18, space: LARGE, priority: 3, pitch: 1, level: 1, reverb: 0.4, maxVoices: 2, cooldown: 0.22 },
  masonry: { group: 'world/debris', bus: 'world', loudness: -24, space: BODY, priority: 1, pitch: 1.8, level: 1, reverb: 0.25, maxVoices: 3, cooldown: 0.105 },
  plunge: { group: 'world/plunge', bus: 'world', loudness: -22, space: BODY, priority: 1, pitch: 1, level: 1, reverb: 0.2, maxVoices: 2, cooldown: 0.25 },

  stepGrass: player('step/grass', -40),
  stepEarth: player('step/earth', -38),
  stepSand: player('step/sand', -40),
  stepRock: player('step/rock', -37),
  stepPaving: player('step/paving', -36, { reverb: 0.12 }),
  stepMoss: player('step/moss', -40),
  stepWood: player('step/wood', -37),
  stepBronze: player('step/bronze', -35, { reverb: 0.16 }),
  stepShallows: player('step/water', -35),
  cloth: player('cloth', -38, { priority: 1, pitch: 2, level: 3, cooldown: 0.25 }),
  breathGentleIn: player('breath/gentle/in', -47, { priority: 2, maxVoices: 1, pitch: 0.4 }),
  breathGentleOut: player('breath/gentle/out', -46, { priority: 2, maxVoices: 1, pitch: 0.4 }),
  breathEffortIn: player('breath/effort/in', -38, { priority: 4, maxVoices: 1, pitch: 0.4 }),
  breathEffortOut: player('breath/effort/out', -37, { priority: 4, maxVoices: 1, pitch: 0.4 }),
  breathExhaustedIn: player('breath/exhausted/in', -33, { priority: 4, maxVoices: 1, pitch: 0.4 }),
  breathExhaustedOut: player('breath/exhausted/out', -31, { priority: 4, maxVoices: 1, pitch: 0.4 }),
  effort: player('effort', -31, { priority: 4, maxVoices: 1, pitch: 0.6, cooldown: 0.8 }),
  grabStone: player('grab/stone', -29, { priority: 4 }),
  grabSoft: player('grab/soft', -31, { priority: 4 }),
  grabBronze: player('grab/bronze', -28, { reverb: 0.16, priority: 4 }),
  slip: player('slip', -27, { priority: 4, maxVoices: 1 }),
  landLight: player('land/light', -31),
  landHeavy: player('land/heavy', -23, { priority: 4 }),
  roll: player('roll', -26),
  jump: player('jump', -33),
  splash: player('splash', -25, { cooldown: 0.25 }),
  heave: player('heave', -23, { priority: 5, maxVoices: 2, pitch: 0.4, level: 0.7 }),
  spikeFree: player('spike/free', -14, { priority: 5, pitch: 0.2, level: 0, reverb: 0.4, maxVoices: 1 }),

  rustle: { group: 'world/rustle', bus: 'player', loudness: -41, priority: 1, pitch: 2, level: 3, reverb: 0, maxVoices: 3 },
  bird: { group: 'world/bird', bus: 'world', loudness: -30, space: { reference: 25, rolloff: 0.9, maximum: 260, hrtf: true }, priority: 1, pitch: 0.8, level: 4, reverb: 0.5, maxVoices: 3 },
  wings: { group: 'world/wings', bus: 'world', loudness: -23, space: BODY, priority: 3, pitch: 1.5, level: 1, reverb: 0.25, maxVoices: 2 },
  unease: { group: 'world/unease', bus: 'world', loudness: -47, space: { reference: 300, rolloff: 0.5, maximum: 1200 }, priority: 1, pitch: 0.5, level: 2, reverb: 0.3, maxVoices: 1 },
} satisfies Record<string, SoundSpec>;
export type SoundName = keyof typeof SOUNDS;

/** Continuous sounds. Level, rate and place are driven every frame. */
export const LOOPS = {
  windOpen: { group: 'world/wind/open', bus: 'world', loudness: -29 },
  windGrass: { group: 'world/wind/grass', bus: 'world', loudness: -30 },
  windHigh: { group: 'world/wind/high', bus: 'world', loudness: -25 },
  windRuins: { group: 'world/wind/ruins', bus: 'world', loudness: -31 },
  windBody: { group: 'world/wind/body', bus: 'world', loudness: -28 },
  water: { group: 'world/water', bus: 'world', loudness: -32 },
  breathIn: { group: 'creature/breath/in', bus: 'creature', loudness: -27, space: LARGE },
  breathOut: { group: 'creature/breath/out', bus: 'creature', loudness: -25, space: LARGE },
  grindHuge: { group: 'creature/grindLoop', variant: 0, bus: 'creature', loudness: -32, space: JOINT },
  grindLarge: { group: 'creature/grindLoop', variant: 1, bus: 'creature', loudness: -33, space: JOINT },
  grindSmall: { group: 'creature/grindLoop', variant: 2, bus: 'creature', loudness: -35, space: JOINT },
  insideHeart: { group: 'creature/inside/heart', bus: 'inside', loudness: -27 },
  insideResonance: { group: 'creature/inside/resonance', bus: 'inside', loudness: -37 },
  insideTension: { group: 'creature/inside/tension', bus: 'inside', loudness: -33 },
  clothStream: { group: 'player/clothLoop', bus: 'player', loudness: -34 },
  slideStone: { group: 'player/slide/stone', bus: 'player', loudness: -26 },
  slideGrass: { group: 'player/slide/grass', bus: 'player', loudness: -27 },
  slideSoft: { group: 'player/slide/soft', bus: 'player', loudness: -29 },
  slideWater: { group: 'player/slide/water', bus: 'player', loudness: -26 },
  spikeSlide: { group: 'player/spike/slide', bus: 'player', loudness: -27 },
} satisfies Record<string, LoopSpec>;
export type LoopName = keyof typeof LOOPS;

export interface LoopSpec {
  group: string;
  variant?: number;
  bus: BusName | 'inside';
  loudness: number;
  space?: SoundSpec['space'];
}

export const SPACES = { valley: 'space/valley', ribcage: 'space/ribcage' } as const;

/** Needed before the first frame can sound right; everything else may arrive later. */
export const ESSENTIAL_BANKS = ['player', 'wind', 'space', 'bell'];
export const LATER_BANKS = ['creature', 'world'];

import type { AudioEngine, AudioState, CreatureMood, EventBus } from '../contracts';
import { BONE_BY_NAME } from '../creature/anatomy';
import { CreatureSounds } from './creatureSounds';
import { SoundLibrary } from './library';
import { Mixer } from './mixer';
import { MusicPlayer } from './musicPlayer';
import { PlayerSounds } from './playerSounds';
import { approach, clamp01, ramp } from './propagation';
import { ESSENTIAL_BANKS, LATER_BANKS } from './soundMap';
import { WorldSounds } from './worldSounds';

export interface AudioOptions {
  /** Folder with manifest.json and the banks, ending in a slash. */
  baseUrl?: string;
  /** For offline renders. Defaults to a new AudioContext made in unlock(). */
  context?: BaseAudioContext;
  random?: () => number;
}

const DANGEROUS: Partial<Record<CreatureMood, number>> = { shake: 0.75, stomp: 0.7, scrape: 0.65, reach: 0.65, brush: 0.4, wary: 0.12, stagger: 0.35 };

/** Seconds into 'silence' between which the world goes completely quiet. The encounter stops the wind over 3 to 22. */
const DYING_AWAY = [9, 22] as const;

export class Engine implements AudioEngine {
  mixer: Mixer | null = null;
  music: MusicPlayer | null = null;
  readonly library: SoundLibrary;
  private context: BaseAudioContext | null = null;
  private parts: { creature: CreatureSounds; player: PlayerSounds; world: WorldSounds } | null = null;
  private unlocking: Promise<void> | null = null;
  private volumes = { master: 1, music: 1, effects: 1 };
  private readonly baseUrl: string;
  private readonly off: (() => void)[] = [];
  private danger = 0;
  private stageTime = 0;
  private stage: AudioState['stage'] = 'arrival';
  private lookedAtItFor = 0;
  private wasOnCreature = false;
  private disposed = false;

  constructor(private readonly events: EventBus, private readonly options: AudioOptions = {}) {
    this.baseUrl = options.baseUrl ?? `${import.meta.env?.BASE_URL ?? '/'}assets/audio/`;
    this.library = new SoundLibrary(this.baseUrl);
    if (typeof window !== 'undefined') this.library.prefetch([...ESSENTIAL_BANKS, ...LATER_BANKS]);
  }

  unlock(): Promise<void> {
    // Safari only accepts resume() in the gesture itself, so it comes before anything asynchronous, every time.
    this.context ??= this.options.context ?? new AudioContext({ latencyHint: 'interactive' });
    this.resume();
    this.unlocking ??= this.start(this.context);
    return this.unlocking;
  }

  update(state: AudioState): void {
    const { mixer, music, parts } = this;
    if (!mixer || !parts || !music) return;
    const { creature, player, dt, stage } = state;
    Object.assign(mixer.listener, { x: state.listenerPosition.x, y: state.listenerPosition.y, z: state.listenerPosition.z });

    const frame = player.support?.frame;
    const onCreature = !!frame && frame.id in BONE_BY_NAME;
    mixer.occlusion.world = state.world;
    mixer.occlusion.held = onCreature ? frame.id : null;
    // A leap from limb to limb should not drop the listener out of the body.
    mixer.contact = approach(mixer.contact, onCreature ? 1 : 0, dt, onCreature ? 0.35 : 1.1);
    mixer.insideChest = approach(mixer.insideChest, parts.creature.chestAmount(mixer.listener), dt, 0.5);

    this.stageTime = state.stageTime ?? (this.stage === stage ? this.stageTime + dt : 0);
    this.stage = stage;
    // Nothing sounds after the end, until the last breath, which is drawn the other way.
    const life = stage === 'leave' ? clamp01(-state.wind * 1.5) : stage === 'choice' ? 0 :
      stage === 'silence' ? ramp(this.stageTime, DYING_AWAY[1], DYING_AWAY[0]) : 1;
    mixer.life = approach(mixer.life, life, dt, stage === 'remain' ? 4 : 0.8);
    if (mixer.life < 0.001) mixer.life = 0;

    if (!state.paused) {
      parts.creature.update(state);
      parts.player.update(state);
      parts.world.update(state);
      this.conduct(state, onCreature);
    }
    // Close the whole effects path, including pre-fader echo sends, as the eye opens.
    // The last intake of wind ends at black. The title belongs to the score alone.
    const effects = stage === 'silence' ? ramp(this.stageTime, 24, 20) : stage === 'leave' ? ramp(this.stageTime, 13, 11) : 1;
    mixer.update(dt, state.listenerForward, state.listenerUp, state.paused, effects, stage === 'remain' ? state.endingFade : 0);
  }

  setVolumes(volumes: { master: number; music: number; effects: number }): void {
    this.volumes = volumes;
    this.mixer?.setVolumes(volumes);
  }

  dispose(): void {
    this.disposed = true;
    this.off.splice(0).forEach((off) => off());
    this.parts?.creature.dispose();
    this.parts?.player.dispose();
    this.parts?.world.dispose();
    this.music?.dispose();
    this.mixer?.dispose();
    this.parts = this.mixer = this.music = null;
    if (this.context instanceof AudioContext && !this.options.context) void this.context.close();
    this.context = null;
  }

  private async start(context: BaseAudioContext): Promise<void> {
    if (typeof document !== 'undefined') {
      const wake = () => { if (!document.hidden) this.resume(); };
      document.addEventListener('visibilitychange', wake);
      this.off.push(() => document.removeEventListener('visibilitychange', wake));
    }
    await this.library.load(context, ESSENTIAL_BANKS);
    if (this.disposed) return;
    const mixer = new Mixer(context, this.library, this.options.random);
    mixer.openSpaces();
    mixer.setVolumes(this.volumes);
    const music = new MusicPlayer(context, mixer.musicInput, `${this.baseUrl}score/`, this.options.random);
    const creature = new CreatureSounds(mixer, this.events);
    this.parts = { creature, player: new PlayerSounds(mixer, this.events), world: new WorldSounds(mixer, this.events) };
    this.mixer = mixer;
    this.music = music;
    creature.onNearMiss = () => music.director.notify('nearMiss');
    this.off.push(
      this.events.on('creature/notice', ({ first }) => {
        if (!first) return;
        music.director.notify('firstNotice');
        mixer.duck('firstNotice', 1, 0.1);
      }),
      this.events.on('creature/stayDrawn', ({ name }) => { if (name !== 'tongue') music.director.notify('stayDrawn'); }),
      this.events.on('game/title', () => music.director.notify('title')),
    );
    // The creature is 200 m away when the game begins: its sounds and the score can arrive a moment later.
    const rest = Promise.all([this.library.load(context, LATER_BANKS), music.load()]);
    if (this.options.context) {
      await rest;
      await music.preloadStingers();
    } else rest.catch((error) => console.warn('audio: some sounds did not load', error));
  }

  private conduct(state: AudioState, onCreature: boolean): void {
    const { creature, player, dt } = state;
    const { director } = this.music!;
    const mood = onCreature || this.mixer!.distanceTo(creature.centreOfMass) < 70 ? DANGEROUS[creature.mood] ?? 0 : 0;
    const falling = player.mode === 'air' || player.mode === 'tumble' ? ramp(-player.velocity.y, 12, 26) : 0;
    const danger = clamp01(Math.max(mood, this.parts!.creature.danger * 0.8, falling, onCreature ? player.strain * 0.6 : 0));
    this.danger = approach(this.danger, danger, dt, danger > this.danger ? 0.4 : 3);

    if (onCreature && !this.wasOnCreature) director.notify('firstGrab');
    this.wasOnCreature = onCreature;
    this.watchForFirstSight(state);

    this.music!.update({
      dt, stage: state.stage, awareness: creature.awareness, distress: creature.distress, danger: this.danger, onCreature,
      height: player.heightAboveGround, creatureDistance: this.mixer!.distanceTo(creature.centreOfMass), drawn: creature.drawn,
    });
  }

  /** First sight is not an event: it is the player keeping the thing in view for a breath. */
  private watchForFirstSight({ time, dt, creature, listenerForward }: AudioState): void {
    if (this.lookedAtItFor < 0 || time < 4) return;
    const { listener } = this.mixer!;
    const dx = creature.centreOfMass.x - listener.x, dy = creature.centreOfMass.y - listener.y, dz = creature.centreOfMass.z - listener.z;
    const facing = (dx * listenerForward.x + dy * listenerForward.y + dz * listenerForward.z) / (Math.hypot(dx, dy, dz) || 1);
    this.lookedAtItFor = facing > 0.93 ? this.lookedAtItFor + dt : 0;
    if (this.lookedAtItFor > 1.6) {
      this.lookedAtItFor = -1;
      this.music!.director.notify('firstSight');
    }
  }

  private resume(): void {
    const { context } = this;
    if (typeof AudioContext !== 'undefined' && context instanceof AudioContext && context.state !== 'running' && context.state !== 'closed') {
      void context.resume().catch(() => {});
    }
  }
}

/** Plain DOM tuning panel. */
import type { Player } from '../../player';
import type { Course, courseSettings as CourseSettings, Station } from './course';
import type { DebugOverlay } from './debug';

interface Recorder { start(): void; stop(): unknown; play(data: never): void; readonly active: boolean; readonly playing: boolean }
interface Context {
  player: Player; course: Course; courseSettings: typeof CourseSettings; overlay: DebugOverlay; recorder: Recorder; step(): void;
  settings: { timeScale: number; paused: boolean; freeCamera: boolean; impulse: number };
}
const STYLE = `.pg{position:fixed;top:10px;right:10px;width:290px;max-height:calc(100vh - 20px);overflow:auto;background:#15161ae0;color:#ddd6c8;font:12px/1.5 ui-sans-serif,system-ui;padding:12px;border-radius:6px}
.pg label{display:grid;grid-template-columns:118px 1fr 44px;gap:8px;align-items:center}.pg input[type=range]{width:100%;accent-color:#dd4426}.pg button,.pg select{background:#2a2c33;color:inherit;border:0;border-radius:4px;padding:5px 9px;margin:0 4px 5px 0;font:inherit}
.pg summary{cursor:pointer;padding:5px 0;color:#f0b49f}.pg-help{position:fixed;left:12px;bottom:10px;color:#2b2a2e;font:12px/1.6 ui-sans-serif,system-ui}.pg-state{white-space:pre;font:11px/1.45 ui-monospace,monospace;margin:4px 0 8px}`;

export class Panel {
  station: Station;
  private readonly root = document.createElement('div'); private readonly state = document.createElement('div');
  constructor(private readonly context: Context) {
    const { player, course, courseSettings, settings, overlay, recorder } = context;
    this.station = course.stations[0]!;
    const style = document.createElement('style'); style.textContent = STYLE; document.head.append(style);
    this.root.className = 'pg'; this.root.hidden = true; this.state.className = 'pg-state'; this.root.append(this.state);
    const help = document.createElement('div'); help.className = 'pg-help';
    help.innerHTML = 'WASD move &nbsp; Shift sprint &nbsp; Space jump &nbsp; Ctrl/C slide, roll &nbsp; Mouse or E grip &nbsp; Alt walk &nbsp; F shove &nbsp; R reset &nbsp; Tab panel'; document.body.append(help, this.root);

    const go = document.createElement('select'); for (const s of course.stations) go.add(new Option(s.name)); go.onchange = () => { this.station = course.stations[go.selectedIndex]!; player.teleport(this.station.position, this.station.yaw); go.blur(); }; this.root.append(go);
    this.button('Skeleton', () => { overlay.object.visible = !overlay.object.visible; if (player.model) player.model.body.material = Object.assign(player.model.body.material, { transparent: overlay.object.visible, opacity: overlay.object.visible ? 0.45 : 1 }); });
    this.button('Pause', () => { settings.paused = !settings.paused; }); this.button('Step', () => { settings.paused = true; context.step(); }); this.button('Free camera', () => { settings.freeCamera = !settings.freeCamera; });
    this.button('Shove', () => player.applyImpulse(player.view.facing.clone().multiplyScalar(-settings.impulse).setY(settings.impulse * 0.3)));
    this.button('Record', (b) => {
      if (!recorder.active) { recorder.start(); b.textContent = 'Stop'; return; }
      b.textContent = 'Record'; const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob([JSON.stringify(recorder.stop())], { type: 'application/json' })); link.download = 'player-input.json'; link.click();
    });
    const file = document.createElement('input'); file.type = 'file'; file.accept = '.json'; file.hidden = true; file.onchange = async () => { const f = file.files?.[0]; if (f) recorder.play(JSON.parse(await f.text()) as never); file.value = ''; }; this.root.append(file);
    this.button('Replay', () => file.click());
    const time = this.group('Time and course', true);
    this.slider(time, 'speed of time', settings, 'timeScale', 0.05, 1.5); this.slider(time, 'shove', settings, 'impulse', 1, 20);
    this.slider(time, 'slope', courseSettings, 'slopeDegrees', 8, 48, () => course.reshapeGround()); this.slider(time, 'movers', courseSettings, 'moverSpeed', 0, 3); this.slider(time, 'limb speed', courseSettings, 'limbSpeed', 0, 3); this.slider(time, 'limb swing', courseSettings, 'limbSwing', 0, 1.3);
    const tuning = this.group('Player', false), params = player.params as unknown as Record<string, number>;
    for (const [name, value] of Object.entries(params)) this.slider(tuning, name, params, name, value < 0 ? value * 2 : 0, value < 0 ? 0 : value * 2.5 || 1);
    window.addEventListener('keydown', (e) => { if (e.code === 'Tab') { e.preventDefault(); this.root.hidden = !this.root.hidden; } });
  }
  private button(text: string, action: (button: HTMLButtonElement) => void): void { const b = document.createElement('button'); b.textContent = text; b.onclick = () => { action(b); b.blur(); }; this.root.append(b); }
  private group(title: string, open: boolean): HTMLElement { const d = document.createElement('details'); d.open = open; const s = document.createElement('summary'); s.textContent = title; d.append(s); this.root.append(d); return d; }
  private slider<T extends object>(parent: HTMLElement, name: string, object: T, key: keyof T, min: number, max: number, changed?: () => void): void {
    const label = document.createElement('label'), input = document.createElement('input'), shown = document.createElement('span'), show = () => { shown.textContent = (+Number(object[key]).toPrecision(3)).toString(); };
    input.type = 'range'; input.min = String(min); input.max = String(max); input.step = String((max - min) / 400); input.value = String(object[key]); show();
    input.oninput = () => { (object as Record<keyof T, number>)[key] = Number(input.value); show(); changed?.(); }; label.append(name, input, shown); parent.append(label);
  }
  update(dt: number): void {
    if (this.root.hidden) return;
    const { controller: c, animator: a } = this.context.player;
    this.state.textContent = `${(1 / Math.max(dt, 1e-3)).toFixed(0).padStart(3)} fps   ${c.mode}${c.mode === 'air' ? '/' + c.airKind : ''}\nspeed ${c.relativeVelocity.length().toFixed(1)}  stamina ${c.stamina.toFixed(2)}  strain ${c.strain.toFixed(2)}\nstride ${a.stride.toFixed(2)}  duty ${a.duty.toFixed(2)}  phase ${a.phase.toFixed(2)}`;
  }
}

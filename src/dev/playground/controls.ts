/** Minimal keyboard, mouse and gamepad input for the playground only. */
import { Vector2, Vector3, type PerspectiveCamera } from 'three';
import type { InputFrame } from '../../contracts';

export const neutralInput = (): InputFrame => ({
  moveX: 0, moveY: 0, lookX: 0, lookY: 0, jump: false, grip: false, slide: false, sprint: false, focus: false, interact: false,
});
const shaped = (x: number, y: number) => { // radial dead zone, gentle curve
  const size = Math.hypot(x, y); if (size < 0.14) return [0, 0] as const;
  const scale = Math.min(1, (size - 0.14) / 0.8) ** 1.25 / size; return [x * scale, y * scale] as const;
};

export class Controls {
  readonly frame = neutralInput();
  readonly look = new Vector2();
  pressedImpulse = false; pressedReset = false;
  private readonly keys = new Set<string>(); private readonly hits = new Set<string>(); private readonly buttons = new Set<number>();
  private mouseX = 0; private mouseY = 0; private walking = false;
  constructor(element: HTMLElement) {
    window.addEventListener('keydown', (e) => { if ((e.target as HTMLElement).tagName === 'INPUT') return; if (!e.repeat) this.hits.add(e.code); this.keys.add(e.code); if (['Space', 'Tab', 'ControlLeft', 'AltLeft'].includes(e.code)) e.preventDefault(); });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => { this.keys.clear(); this.buttons.clear(); });
    element.addEventListener('mousedown', (e) => { if (document.pointerLockElement !== element) void element.requestPointerLock(); else this.buttons.add(e.button); });
    window.addEventListener('mouseup', (e) => this.buttons.delete(e.button)); element.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('mousemove', (e) => { if (document.pointerLockElement === element) { this.mouseX += e.movementX; this.mouseY += e.movementY; } });
  }
  poll(dt: number, flying: boolean): void {
    const key = (code: string) => this.keys.has(code), f = this.frame;
    if (this.hits.has('AltLeft')) this.walking = !this.walking;
    let x = Number(key('KeyD')) - Number(key('KeyA')), y = Number(key('KeyW')) - Number(key('KeyS')); const size = Math.hypot(x, y);
    if (size > 0) { const scale = (this.walking ? 0.45 : 1) / size; x *= scale; y *= scale; }
    let lookX = this.mouseX * 0.0023, lookY = -this.mouseY * 0.0021; this.mouseX = this.mouseY = 0;
    let jump = key('Space'), grip = this.buttons.has(0) || key('KeyE'), slide = key('ControlLeft') || key('KeyC'), sprint = key('ShiftLeft'), focus = this.buttons.has(2);
    for (const pad of navigator.getGamepads?.() ?? []) {
      if (!pad?.connected || pad.mapping !== 'standard') continue;
      const [mx, my] = shaped(pad.axes[0]!, pad.axes[1]!), [lx, ly] = shaped(pad.axes[2]!, pad.axes[3]!);
      if (mx || my) { x = mx; y = -my; }
      lookX += lx * dt * 3.4; lookY -= ly * dt * 2.4;
      const down = (i: number) => pad.buttons[i]?.pressed ?? false;
      jump ||= down(0); slide ||= down(1); grip ||= (pad.buttons[7]?.value ?? 0) > 0.3; focus ||= (pad.buttons[6]?.value ?? 0) > 0.3; sprint ||= down(10) || Math.hypot(mx, my) > 0.97;
    }
    this.look.set(flying ? 0 : lookX, flying ? 0 : lookY); this.flight.set(x, Number(key('Space')) - Number(key('ControlLeft')), y); this.flightLook.set(lookX, lookY); this.fast = sprint;
    Object.assign(f, flying ? neutralInput() : { moveX: x, moveY: y, lookX, lookY, jump, grip, slide, sprint, focus, interact: false });
    this.pressedImpulse = this.hits.has('KeyF'); this.pressedReset = this.hits.has('KeyR'); this.hits.clear();
  }
  private readonly flight = new Vector3(); private readonly flightLook = new Vector2(); private fast = false; private readonly move = new Vector3();
  fly(camera: PerspectiveCamera, dt: number): void {
    camera.rotation.order = 'YXZ'; camera.rotation.y -= this.flightLook.x; camera.rotation.x += this.flightLook.y; camera.rotation.z = 0;
    this.move.set(this.flight.x, 0, -this.flight.z).applyQuaternion(camera.quaternion); this.move.y += this.flight.y; camera.position.addScaledVector(this.move, dt * (this.fast ? 14 : 4));
  }
}

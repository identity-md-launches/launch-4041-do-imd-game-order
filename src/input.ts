// Keyboard, mouse and touch, reduced to one set of intentions the game reads each frame.
import { clamp } from './math.ts';

export type Press = 'jump' | 'fling' | 'detonate' | 'menu' | 'mute' | 'next' | 'prev' | 'tool1' | 'tool2' | 'tool3' | 'tool4' | 'tool5' | 'tool6';

const KEYS: Record<string, Press> = {
  Space: 'jump', KeyF: 'fling', KeyG: 'detonate', Escape: 'menu', Tab: 'menu', KeyM: 'mute',
  Digit1: 'tool1', Digit2: 'tool2', Digit3: 'tool3', Digit4: 'tool4', Digit5: 'tool5', Digit6: 'tool6',
};
const MOVES = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight', 'ShiftLeft', 'ShiftRight'];

/** Browsers refuse a capture while the mouse is locked. Touches stay with the element they started on anyway. */
function capture(el: HTMLElement, e: PointerEvent): void { try { el.setPointerCapture(e.pointerId); } catch { /* locked */ } }

export class Input {
  playing = false;
  /** True while the player's last press was a touch. A device can have both, so this changes with every press. */
  touch = false;
  fire = false;
  /** Set by every press and cleared once a frame has seen it, so quick taps count on slow devices. */
  private tapped = false;
  lookX = 0; lookY = 0;
  onPress: (p: Press) => void = () => {};
  onTouch: () => void = () => {};
  onLockLost: () => void = () => {};
  private canvas: HTMLCanvasElement;
  private keys = new Set<string>();
  private stick = { id: -1, x: 0, y: 0, cx: 0, cy: 0 };
  private look = { id: -1, x: 0, y: 0 };
  private hadLock = false;
  /** What the newest pointer event came from. Browsers repeat a tap as mouse events, and those must not count as a mouse. */
  private pointer = '';
  /** Set when the frame around the game refuses pointer lock. Mouse movement then steers directly. */
  private free = false;
  private edge = 0;
  private skip = 0;
  private wheel = 0;

  constructor(canvas: HTMLCanvasElement, stickEl: HTMLElement, knob: HTMLElement) {
    this.canvas = canvas;
    if (matchMedia('(pointer: coarse)').matches) this.touch = true;
    addEventListener('keydown', (e) => {
      const p = KEYS[e.code];
      if (!this.playing) return;
      if (p || MOVES.includes(e.code)) e.preventDefault();
      if (p && !e.repeat) this.onPress(p);
      this.keys.add(e.code);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.reset());
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    for (const n of ['pointerdown', 'pointermove', 'pointerup'] as const) addEventListener(n, (e) => { this.pointer = e.pointerType; }, { capture: true, passive: true });
    addEventListener('pointerdown', (e) => { this.touch = e.pointerType !== 'mouse'; if (this.touch) this.onTouch(); }, { capture: true, passive: true });
    // Mouse events rather than pointer events for the buttons: a second button pressed while the first is held only shows up here.
    canvas.addEventListener('mousedown', (e) => {
      if (!this.playing || this.pointer !== 'mouse') return;
      if (!document.pointerLockElement) this.lock();
      if (e.button === 0) this.fire = this.tapped = true;
      if (e.button === 2) this.onPress('fling');
    });
    addEventListener('mouseup', (e) => { if (e.button === 0 && this.pointer === 'mouse') this.fire = false; });
    addEventListener('mousemove', (e) => {
      if (!this.playing || this.pointer !== 'mouse') return;
      const locked = document.pointerLockElement === canvas;
      if (!locked && !this.free) return;
      // The first event after locking can carry the jump from where the cursor was.
      if (this.skip > 0) { this.skip--; return; }
      this.lookX += clamp(e.movementX, -150, 150) * 0.0022; this.lookY += clamp(e.movementY, -150, 150) * 0.0022;
      const side = e.clientX / innerWidth;
      this.edge = locked ? 0 : side < 0.06 ? -1 : side > 0.94 ? 1 : 0;
    });
    addEventListener('wheel', (e) => {
      if (!this.playing) return;
      this.wheel += e.deltaY;
      if (Math.abs(this.wheel) > 40) { this.onPress(this.wheel > 0 ? 'next' : 'prev'); this.wheel = 0; }
    }, { passive: true });
    document.addEventListener('pointerlockchange', () => {
      const has = document.pointerLockElement === canvas;
      if (this.hadLock && !has && this.playing) this.onLockLost();
      this.hadLock = has;
      if (has) { this.free = false; this.skip = 2; }
    });

    stickEl.addEventListener('pointerdown', (e) => {
      const r = stickEl.getBoundingClientRect();
      this.stick = { id: e.pointerId, x: 0, y: 0, cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
      capture(stickEl, e); drag(e);
    });
    const drag = (e: PointerEvent): void => {
      const s = this.stick;
      if (e.pointerId !== s.id) return;
      const x = (e.clientX - s.cx) / 48, y = (e.clientY - s.cy) / 48, l = Math.max(1, Math.hypot(x, y));
      s.x = x / l; s.y = y / l;
      knob.style.transform = `translate(${s.x * 36}px, ${s.y * 36}px)`;
    };
    const drop = (e: PointerEvent): void => { if (e.pointerId === this.stick.id) { this.stick.id = -1; this.stick.x = this.stick.y = 0; knob.style.transform = ''; } };
    stickEl.addEventListener('pointermove', drag);
    stickEl.addEventListener('pointerup', drop);
    stickEl.addEventListener('pointercancel', drop);
    canvas.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse' && this.look.id < 0) { this.look = { id: e.pointerId, x: e.clientX, y: e.clientY }; capture(canvas, e); } });
    canvas.addEventListener('pointermove', (e) => this.dragLook(e));
    for (const n of ['pointerup', 'pointercancel'] as const) canvas.addEventListener(n, (e) => { if (e.pointerId === this.look.id) this.look.id = -1; });
  }

  private dragLook(e: PointerEvent): void {
    const l = this.look;
    if (e.pointerId !== l.id || !this.playing) return;
    this.lookX += (e.clientX - l.x) * 0.0055; this.lookY += (e.clientY - l.y) * 0.0045;
    l.x = e.clientX; l.y = e.clientY;
  }

  /** A touch button that acts while held, and also steers the view when the thumb slides. */
  bindFire(el: HTMLElement): void {
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); this.fire = this.tapped = true; capture(el, e); if (this.look.id < 0) this.look = { id: e.pointerId, x: e.clientX, y: e.clientY }; });
    el.addEventListener('pointermove', (e) => this.dragLook(e));
    for (const n of ['pointerup', 'pointercancel'] as const) el.addEventListener(n, (e) => { this.fire = false; if (e.pointerId === this.look.id) this.look.id = -1; });
  }

  lock(): void {
    if (this.touch || document.pointerLockElement === this.canvas) return;
    try {
      const r = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      r?.catch?.((e: unknown) => { if (e instanceof DOMException && e.name !== 'AbortError') this.free = true; });
    } catch { this.free = true; }
  }
  /** True while the mouse does not steer yet, for example right after closing the menu with Escape. */
  needsClick(): boolean { return !this.touch && !this.free && document.pointerLockElement !== this.canvas; }
  unlock(): void { this.hadLock = false; if (document.pointerLockElement) document.exitPointerLock(); }
  reset(): void { this.keys.clear(); this.fire = this.tapped = false; this.lookX = this.lookY = 0; this.edge = 0; }

  /** Movement on the ground plane: x to the right, y forward, both from -1 to 1. */
  move(): { x: number; y: number; sprint: boolean } {
    const k = (a: string, b: string): number => (this.keys.has(a) || this.keys.has(b) ? 1 : 0);
    let x = k('KeyD', 'ArrowRight') - k('KeyA', 'ArrowLeft') + this.stick.x, y = k('KeyW', 'ArrowUp') - k('KeyS', 'ArrowDown') - this.stick.y;
    const l = Math.hypot(x, y);
    if (l > 1) { x /= l; y /= l; }
    return { x, y, sprint: this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || Math.hypot(this.stick.x, this.stick.y) > 0.97 };
  }
  takeFire(): boolean { const f = this.fire || this.tapped; this.tapped = false; return f; }
  takeLook(dt: number): [number, number] {
    const r: [number, number] = [this.lookX + this.edge * dt * 2.2, this.lookY];
    this.lookX = this.lookY = 0;
    return r;
  }
}

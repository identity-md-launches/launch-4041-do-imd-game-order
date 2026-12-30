// The round: a list of tasks from the level file, one at a time, each against the clock.
import type { Cause, Dummy, Flight, Mode } from './dummy.ts';

export type TaskType = 'knock' | 'pop' | 'launch' | 'drop' | 'throw' | 'longshot' | 'blast' | 'bowl' | 'ring' | 'pad' | 'crush';
export interface Task { type: TaskType; count: number; seconds: number; meters?: number; tool?: string }
export interface Level {
  format: 1; id: string; name: string; about: string; map: 'arena' | 'city'; light: string; dummies: number; strikes: number;
  phases: { from: number; mode: Mode }[]; start: [number, number]; spawns: [number, number][];
  ring: { x: number; z: number; radius: number } | null; pads: { x: number; z: number; power: number }[];
  crusher: { x: number; z: number; speed: number } | null; crates: { x: number; z: number; size: number; stack: number }[];
  blocks: { x: number; y: number; z: number; w: number; h: number; d: number; color: string }[]; tasks: Task[];
}

const TOOL_NAME: Record<string, string> = { hammer: 'the sledgehammer', pistol: 'the pistol', shotgun: 'the shotgun', charge: 'a charge', grab: 'something you fling' };
const some = (n: number, one: string, many: string): string => (n === 1 ? one : `${n} ${many}`);

export function describe(t: Task): string {
  const n = t.count, who = some(n, 'a dummy', 'dummies'), tool = t.tool && t.tool !== 'any' ? ` with ${TOOL_NAME[t.tool]}` : '', m = `${t.meters}\u00a0m`;
  switch (t.type) {
    case 'knock': return `Knock down ${who}${tool}`;
    case 'pop': return `Pop off ${some(n, 'a limb', 'limbs')}${tool}`;
    case 'launch': return `Launch ${who} ${m} up${n > 1 ? ' each' : ''}`;
    case 'drop': return `Drop ${who} from ${m} up`;
    case 'throw': return `Fling ${who} ${m} across the yard`;
    case 'longshot': return `Hit ${who} with the pistol from ${m} away`;
    case 'blast': return `Catch ${n} dummies in one blast`;
    case 'bowl': return `Knock down ${who} by flinging something at ${n === 1 ? 'it' : 'them'}`;
    case 'ring': return `Put ${who} in the blue ring`;
    case 'pad': return `Bounce ${who} on a spring pad`;
    case 'crush': return `Feed ${who} to the crusher`;
  }
}
/** How to do it, naming the key or the touch button to use. On touch the tool number is something to tap. */
export function hint(t: Task, touch = false): string {
  const text = howTo(t, touch);
  return touch ? text.replace(/^Tool (\d)\./, 'Tap $1.') : text;
}
function howTo(t: Task, touch: boolean): string {
  const fling = touch ? 'tap Fling' : 'press F', boom = touch ? 'tap Detonate' : 'press G';
  const use: Record<string, string> = {
    any: 'Any tool counts. Hit hard, legs go first.', hammer: touch ? 'Tap 2, get close, then tap Swing.' : 'Tool 2. Get close and swing.', pistol: 'Tool 3. Aim for the legs or hit twice.',
    shotgun: 'Tool 4. Get close before you fire.', charge: `Tool 5. Throw one, then ${boom}.`, grab: `Tool 1. Hold something, then ${fling}.`,
  };
  switch (t.type) {
    case 'knock': return use[t.tool ?? 'any']!;
    case 'pop': return t.tool === 'any' ? 'One spot needs a few hits. Tool 4 is quickest up close.' : use[t.tool ?? 'any']!.replace(' or hit twice', '');
    case 'launch': return `Tool 1. Hold one, look up and ${fling}.`;
    case 'drop': return 'Tool 1. Hold one, look up to lift it and let go.';
    case 'throw': return `Tool 1. Hold one, aim a little up and ${fling}.`;
    case 'longshot': return 'Tool 3. The number under the crosshair is your distance.';
    case 'blast': return `Tool 5. Throw charges at several, then ${boom}.`;
    case 'bowl': return `Tool 1. Hold a dummy or crate, aim at another and ${fling}.`;
    case 'ring': return 'Tool 1. Hold one, carry it to the ring and let go.';
    case 'pad': return 'Tool 1. Let one go over a pad with an arrow.';
    case 'crush': return `Tool 1. Hold one, face the spinning beams and ${fling}.`;
  }
}
export const MODE_NOTE: Record<Mode, string> = {
  passive: 'The dummies are calm', brawl: 'The dummies start fighting each other', hostile: 'The dummies turn on you',
};

export interface TaskHooks { step(): void; done(points: number): void; missed(): void; end(won: boolean): void }

export class TaskBook {
  index = 0; done = 0; missed = 0; score = 0; streak = 0; progress = 0;
  left: number; gap = 0; over = false;
  /** 'done' or 'missed' while the result of the last task is on screen. */
  result: 'done' | 'missed' | null = null;
  private tasks: Task[]; private strikes: number; private hooks: TaskHooks;
  private seen = new Set<unknown>(); private throws = new Map<number, Set<Dummy>>();

  constructor(tasks: Task[], strikes: number, hooks: TaskHooks) {
    this.tasks = tasks; this.strikes = strikes; this.hooks = hooks; this.left = tasks[0]!.seconds;
  }
  get task(): Task { return this.tasks[Math.min(this.index, this.tasks.length - 1)]!; }
  get total(): number { return this.tasks.length; }

  /** The clock runs in real time, so slow motion helps your aim but not your time. */
  tick(dt: number): void {
    if (this.over) return;
    if (this.result) {
      this.gap -= dt;
      if (this.gap > 0) return;
      this.result = null; this.index++;
      if (this.index >= this.tasks.length) { this.finish(true); return; }
      this.left = this.task.seconds; this.progress = 0; this.seen.clear(); this.throws.clear();
      return;
    }
    this.left = Math.max(0, this.left - dt);
    if (this.left > 0) return;
    this.missed++; this.streak = 0; this.result = 'missed'; this.gap = 2;
    this.hooks.missed();
    if (this.missed >= this.strikes) this.finish(false);
  }
  finish(won: boolean): void { if (this.over) return; this.over = true; this.hooks.end(won); }

  private active(type: TaskType): boolean { return !this.over && !this.result && this.task.type === type; }
  /** Count something once per dummy or limb, so the same one never pays twice within a task. */
  private count(key: unknown): void {
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.set(this.progress + 1);
  }
  private set(n: number): void {
    if (n <= this.progress) return;
    this.progress = Math.min(n, this.task.count);
    if (this.progress < this.task.count) { this.hooks.step(); return; }
    const points = Math.round((100 + 100 * (this.left / this.task.seconds)) * (1 + Math.min(this.streak, 10) * 0.1));
    this.done++; this.streak++; this.score += points; this.result = 'done'; this.gap = 2;
    this.hooks.done(points);
  }
  private tool(c: Cause): boolean { const t = this.task.tool ?? 'any'; return c.player && (t === 'any' || t === c.by); }

  downed(d: Dummy, c: Cause): void {
    if (this.active('knock') && this.tool(c)) this.count(d);
    if (this.active('bowl') && c.player && c.throwId) {
      const hit = this.throws.get(c.throwId) ?? new Set<Dummy>();
      hit.add(d); this.throws.set(c.throwId, hit);
      this.count(d);
    }
  }
  popped(d: Dummy, part: number, c: Cause): void { if (this.active('pop') && this.tool(c)) this.count(`${d.chest.id}:${part}`); }
  flight(d: Dummy, f: Flight): void {
    const m = this.task.meters ?? 0;
    if (this.active('launch') && f.rise >= m) this.count(d);
    if (this.active('drop') && f.landed && f.drop >= m) this.count(d);
    if (this.active('throw') && f.landed && f.dist >= m) this.count(d);
  }
  shot(d: Dummy, dist: number): void { if (this.active('longshot') && dist >= (this.task.meters ?? 0)) this.count(d); }
  /** One press of the detonator, however many charges went off. */
  blast(n: number): void { if (this.active('blast')) this.set(n); }
  ring(d: Dummy): void { if (this.active('ring')) this.count(d); }
  pad(d: Dummy): void { if (this.active('pad')) this.count(d); }
  crush(d: Dummy): void { if (this.active('crush')) this.count(d); }
}

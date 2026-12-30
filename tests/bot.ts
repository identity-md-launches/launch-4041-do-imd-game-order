// A scripted player that plays a level through the real game code, without a browser.
// It shows that every task type can be finished inside its time limit.
// node tests/bot.ts first-shift [rounds]
import { readFileSync } from 'node:fs';
import { Game } from '../src/game.ts';
import { TaskBook, describe, type Level } from '../src/tasks.ts';
import { clamp, wrapAngle } from '../src/math.ts';
import type { Dummy, Tool } from '../src/dummy.ts';
import type { Sound } from '../src/audio.ts';

const quiet = { at() {}, play() {}, listen() {} } as unknown as Sound;
export interface Report { done: number; missed: number; total: number; score: number; won: boolean; seconds: number; health: number; log: string[]; worstStep: number; meanStep: number }

export function playLevel(id: string): Report {
  const level = JSON.parse(readFileSync(new URL(`../levels/${id}.json`, import.meta.url), 'utf8')) as Level, g = new Game(quiet, false), log: string[] = [];
  g.load(level.map, level);
  g.playerUp = true;
  let clock = 0, over = false, won = false, from = 0, worst = 0, sum = 0, n = 0;
  const book = new TaskBook(level.tasks, level.strikes, {
    step() {}, end(w) { over = true; won = w; },
    done() { log.push(`  done   ${(clock - from).toFixed(0).padStart(3)}s of ${book.task.seconds}  ${describe(book.task)}`); },
    missed() { log.push(`  MISSED ${book.progress}/${book.task.count} in ${book.task.seconds}s  ${describe(book.task)}`); },
  });
  g.tasks = book;
  g.onOut = () => { over = true; log.push(`  knocked out during: ${describe(book.task)}`); };
  let fire = false, holdFor = 0, stuck = 0, side = 1, last = [0, 0], sideFor = 0, target: Dummy | null = null, wait = 0, seen = -1, aimed = 0;
  const p = g.playerBody;
  const look = (x: number, y: number, z: number, dt: number): number => {
    const e = g.eyePos(), dx = x - e[0], dy = y - e[1], dz = z - e[2], yaw = Math.atan2(-dx, -dz), pitch = Math.atan2(dy, Math.hypot(dx, dz));
    // Turn no faster than a person would.
    const a = wrapAngle(yaw - g.yaw), b = pitch - g.pitch, step = 5 * dt;
    g.yaw += clamp(a, -step, step); g.pitch += clamp(b, -step, step);
    return Math.hypot(a, b);
  };
  while (!over && clock < 1500) {
    const dt = 1 / 60;
    clock += dt; wait -= dt; sideFor -= dt;
    const t = book.task, move = { x: 0, y: 0, sprint: false };
    if (seen !== book.index) { seen = book.index; from = clock; target = null; holdFor = 0; fire = false; }
    const d2 = (d: Dummy): number => Math.hypot(d.chest.px - p.px, d.chest.pz - p.pz) + Math.abs(d.chest.py - p.py) * 3;
    const near = (ok: (d: Dummy) => boolean): Dummy | null => g.dummies.filter(ok).sort((a, b) => d2(a) - d2(b))[0] ?? null;
    const goTo = (x: number, z: number, stop: number): boolean => {
      const l = Math.hypot(x - p.px, z - p.pz);
      if (l < stop) return true;
      // Move in the world direction whatever the view is, sliding sideways when blocked.
      const a = Math.atan2(-(x - p.px), -(z - p.pz)) - g.yaw;
      move.y = Math.cos(a); move.x = -Math.sin(a); move.sprint = true;
      if (sideFor > 0) { const q = move.x; move.x = move.y * side; move.y = -q * side; }
      return false;
    };
    const lines = (d: Dummy): boolean => { const e = g.eyePos(), x = d.chest.px - e[0], y = d.chest.py - e[1], z = d.chest.pz - e[2], l = Math.hypot(x, y, z); return !g.world.ray(e[0], e[1], e[2], x / l, y / l, z / l, l, -1, false); };
    const click = (every: number): void => { fire = wait <= 0; if (fire) wait = every; };
    const holding = g.dummies.find((d) => d.held) ?? null;
    /** Pick up a dummy, then hand over to use(). */
    const carry = (use: (d: Dummy) => void, ok: (d: Dummy) => boolean = () => true): void => {
      g.setTool('grab');
      if (holding) { holdFor += dt; fire = true; use(holding); return; }
      holdFor = 0; fire = false;
      const d = near((q) => q.credit <= 0.5 && ok(q)) ?? near(ok);
      if (!d) return;
      const off = look(d.chest.px, d.chest.py, d.chest.pz, dt);
      if (goTo(d.chest.px, d.chest.pz, 6) && off < 0.08 && lines(d)) click(0.4); else if (!lines(d)) goTo(d.chest.px, d.chest.pz, 1);
    };
    const attack = (tool: Tool, part: number, range: number, every: number, min = 0): void => {
      g.setTool(tool);
      const clear = (d: Dummy): boolean => (t.type === 'pop' || d.upright) && d.attached[part]! && Math.abs(d.chest.py - p.py) < (tool === 'pistol' ? 6 : 1.6);
      if (!target || !g.dummies.includes(target) || !clear(target)) target = near(clear);
      fire = false;
      if (!target) return;
      const b = target.parts[part]!, off = look(b.px, b.py, b.pz, dt), l = Math.hypot(b.px - p.px, b.pz - p.pz);
      if (l < min) { const h = level.map === 'city' ? 25 : 18, a = Math.atan2(p.px - b.px, p.pz - b.pz) + (sideFor > 0 ? side : 0); goTo(clamp(p.px + Math.sin(a) * 4, -h, h), clamp(p.pz + Math.cos(a) * 4, -h, h), 0.2); }
      else if (!lines(target)) goTo(b.px, b.pz, 1);
      else if (goTo(b.px, b.pz, range) && off < 0.05) click(every);
    };
    if (book.result) { fire = false; } else if (g.reloading > 0) fire = false;
    else switch (t.type) {
      case 'knock': case 'pop': {
        const tool = (t.tool === 'any' ? 'shotgun' : t.tool) as Tool;
        if (tool === 'hammer') attack('hammer', t.type === 'pop' ? 6 : 0, 2, 0.1);
        else if (tool === 'pistol') attack('pistol', t.type === 'pop' ? 13 : 10, 9, 0.25);
        else attack('shotgun', t.type === 'pop' ? 10 : 0, 4.5, 0.85);
        break;
      }
      case 'longshot': attack('pistol', 0, t.meters! + 6, 0.5, t.meters! + 1); break;
      case 'launch': case 'drop': carry(() => { g.pitch = Math.min(1.35, g.pitch + dt * 3); if (holdFor > 1) { g.fling(); fire = false; wait = 1.5; } }); break;
      case 'throw': carry(() => {
        const e = Math.atan2(p.px, p.pz); g.yaw += clamp(wrapAngle(e - g.yaw), -dt * 4, dt * 4); g.pitch += clamp(0.5 - g.pitch, -dt * 3, dt * 3);
        if (holdFor > 1.2) { g.fling(); fire = false; wait = 1.5; }
      }); break;
      case 'bowl': carry((h) => {
        const d = near((q) => q !== h && q.upright && lines(q));
        if (!d) return;
        const l = Math.hypot(d.chest.px - p.px, d.chest.pz - p.pz), off = look(d.chest.px, d.chest.py + l * 0.02 - 0.1, d.chest.pz, dt);
        if (goTo(d.chest.px, d.chest.pz, 5.5) && off < 0.06 && holdFor > 0.6) { g.fling(); fire = false; wait = 0.8; }
      }); break;
      case 'ring': case 'pad': case 'crush': {
        const spot = t.type === 'ring' ? level.ring! : t.type === 'pad' ? level.pads.slice().sort((a, b) => Math.hypot(a.x - p.px, a.z - p.pz) - Math.hypot(b.x - p.px, b.z - p.pz))[0]! : level.crusher!;
        const free = (d: Dummy): boolean => t.type !== 'ring' || Math.hypot(d.hips.px - spot.x, d.hips.pz - spot.z) > level.ring!.radius;
        carry((h) => {
          const off = look(spot.x, t.type === 'crush' ? 1 : 0.9, spot.z, dt), there = goTo(spot.x, spot.z, t.type === 'crush' ? 6.5 : 2.9);
          if (there && off < 0.1) aimed += dt; else aimed = 0;
          if (aimed > 0.25 && t.type === 'crush') { g.fling(); fire = false; wait = 1; }
          else if (aimed > 0.25 && Math.hypot(h.hips.px - spot.x, h.hips.pz - spot.z) < 1.5) { fire = false; wait = 1.2; }
        }, free);
        break;
      }
      case 'blast': {
        g.setTool('charge'); fire = false;
        const on = new Set(g.charges.filter((c) => c.host).map((c) => c.host!.owner)), d = near((q) => !on.has(q) && q.chest.py < 4);
        if (on.size >= t.count + 1 || g.charges.length >= 6 || (on.size >= t.count && !d)) { if (holdFor > 0.6) { g.detonate(); holdFor = 0; } holdFor += dt; break; }
        if (!d) break;
        const l = d2(d), off = look(d.chest.px, d.chest.py + l * 0.02, d.chest.pz, dt);
        if (goTo(d.chest.px, d.chest.pz, 4) && off < 0.07 && lines(d)) click(0.55); else if (!lines(d)) goTo(d.chest.px, d.chest.pz, 1);
        break;
      }
    }
    if (Math.hypot(move.x, move.y) > 0.3 && Math.hypot(p.px - last[0]!, p.pz - last[1]!) < 0.02) stuck += dt; else stuck = Math.max(0, stuck - dt * 2);
    if (stuck > 0.25 && sideFor <= -0.4) { stuck = 0; side = Math.random() < 0.5 ? 1 : -1; sideFor = 0.8; g.jump(); }
    last = [p.px, p.pz];
    const s = performance.now();
    g.update(dt, { ...move, fire });
    const e = performance.now() - s;
    worst = Math.max(worst, e); sum += e; n++;
    book.tick(dt);
    if (g.dummies.some((d) => d.parts.some((b) => !Number.isFinite(b.px + b.qx + b.vx)))) throw new Error('the solver blew up');
  }
  return { done: book.done, missed: book.missed, total: book.total, score: book.score, won, seconds: clock, health: Math.round(g.health), log, worstStep: worst, meanStep: sum / n };
}

if (process.argv[1]?.endsWith('bot.ts')) {
  const id = process.argv[2] ?? 'first-shift';
  for (let i = 0; i < Number(process.argv[3] ?? 1); i++) {
    const r = playLevel(id);
    console.log(`${id}: ${r.won ? 'won' : 'lost'}, ${r.done} of ${r.total} done, ${r.missed} missed, score ${r.score}, ${Math.round(r.seconds)} s, health ${r.health}, step ${r.meanStep.toFixed(2)} ms mean ${r.worstStep.toFixed(1)} ms worst`);
    if (!process.argv.includes('--short')) console.log(r.log.join('\n'));
  }
}

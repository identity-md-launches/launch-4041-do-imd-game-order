// The yard while it runs: player, tools, machines and the glue between physics and effects.
import { Body, World, type Contact } from './physics.ts';
import { Dummy, PARTS, nextThrow, type Cause, type Flight, type Mode, type Tool, type Yard } from './dummy.ts';
import { Effects } from './fx.ts';
import { Batch, MAT, type Camera, type Look } from './render.ts';
import { Builder, PAINT, buildMap, lookFor, type MapId } from './maps.ts';
import { approach, clamp, pick, qAxis, qEuler, qMul, rand, rotate, type Q4, type V3 } from './math.ts';
import type { Sound } from './audio.ts';
import type { Level, TaskBook } from './tasks.ts';

export const TOOLS: Tool[] = ['grab', 'hammer', 'pistol', 'shotgun', 'charge', 'spawn'];
export interface Intent { x: number; y: number; sprint: boolean; fire: boolean }
interface Pad { x: number; y: number; z: number; power: number; kick: number }
interface Charge { body: Body; host: Body | null; stuck: boolean; at: V3; rot: Q4 }
const GUNS = { pistol: { mag: 12, wait: 0.2, reload: 0.9 }, shotgun: { mag: 5, wait: 0.75, reload: 1.3 } };
const CRATE = (h: number): number[] => {
  const r = 0.05, e = h - r, s: number[] = [];
  for (const x of [-e, e]) for (const y of [-e, e]) for (const z of [-e, e]) s.push(x, y, z, r);
  return s;
};

export class Game implements Yard {
  world = new World();
  fx: Effects;
  dummies: Dummy[] = [];
  mode: Mode = 'passive';
  time = 0;
  playerBody: Body;
  playerUp = false;
  health = 100;
  yaw = 0; pitch = 0;
  tool: Tool = 'grab';
  ammo = { pistol: 12, shotgun: 5 };
  reloading = 0;
  charges: Charge[] = [];
  tasks: TaskBook | null = null;
  look: Look = lookFor('noon');
  statics = new Batch(); staticTubes = new Batch();
  ring: { x: number; y: number; z: number; r: number } | null = null;
  shake = 0;
  hitstop = 0;
  /** Off when the visitor prefers reduced motion. */
  shakes = true;
  limit: number;
  keep = 0;
  /** Seconds until the yard next checks whether it needs new dummies. */
  refill = 0;
  /** Distance to the dummy under the crosshair, for the long shot task. */
  aimDist = 0;
  onHit: (hard: boolean) => void = () => {};
  onHurt: () => void = () => {};
  onNote: (text: string) => void = () => {};
  onOut: () => void = () => {};
  sfx: Sound;
  assist = 0.02;
  private crates: Body[] = [];
  private crateHue = new Map<Body, readonly [number, number, number]>();
  private pads: Pad[] = [];
  private crusher: Body[] = [];
  private spawns: [number, number][] = [];
  private start: [number, number] = [0, 0];
  private half = 20;
  private grabbed: { body: Body; dummy: Dummy | null; group: Body[]; dist: number } | null = null;
  private wait = 0; private swing = 0; private swung = false; private kick = 0; private bob = 0;
  private grounded = false; private air = 0; private eye = 1.6; private steps = 0; private hurtAt = -9;
  private fired = false; private queued = 0; private padWait = new Map<number, number>();

  constructor(sfx: Sound, small: boolean) {
    this.sfx = sfx; this.limit = small ? 11 : 15;
    this.fx = new Effects(this.world, small);
    this.playerBody = new Body('player', 80, 0.3, 0.85, 0.3, [0, -0.13, 0, 0.32, 0, 0.2, 0, 0.32, 0, 0.5, 0, 0.32]);
    this.playerBody.ii = 0; this.playerBody.friction = 0; this.playerBody.drag = 0;
    this.world.onImpact = (c) => this.impact(c);
  }

  /** Build a yard. Without a level this is free play on a map with everything switched on. */
  load(map: MapId, level: Level | null): void {
    const w = this.world;
    w.clear(); this.fx.clear();
    this.dummies = []; this.crates = []; this.crateHue.clear(); this.charges = []; this.pads = []; this.crusher = []; this.grabbed = null;
    this.tasks = null; this.time = 0; this.health = 100; this.ammo = { pistol: 12, shotgun: 5 }; this.reloading = 0; this.hitstop = 0; this.shake = 0; this.wait = 0.25;
    const b = new Builder(w), info = buildMap(map, b);
    for (const k of level?.blocks ?? []) b.box(k.x, k.y, k.z, k.w, k.h, k.d, PAINT[k.color as keyof typeof PAINT], MAT.concrete);
    this.half = info.half; this.start = level?.start ?? info.start; this.spawns = level?.spawns ?? info.spawns;
    this.look = lookFor(level?.light ?? (map === 'city' ? 'golden' : 'noon'));
    const arena = map === 'arena';
    const pads = level?.pads ?? (arena ? [{ x: 9, z: 9, power: 11 }, { x: -15, z: -9, power: 13 }] : [{ x: 5.6, z: 5.6, power: 13 }, { x: -16.6, z: -5.4, power: 12 }]);
    for (const p of pads) {
      const y = w.floorAt(p.x, p.z, 50);
      this.pads.push({ x: p.x, y, z: p.z, power: p.power, kick: 0 });
      b.box(p.x, y, p.z, 1.7, 0.1, 1.7, [0.16, 0.19, 0.22], MAT.metal, false);
    }
    const cr = level ? level.crusher : arena ? { x: 0, z: -4, speed: 1.8 } : { x: 17, z: 19, speed: 2.2 };
    if (cr) {
      const y = w.floorAt(cr.x, cr.z, 50);
      b.box(cr.x, y, cr.z, 5.6, 0.012, 5.6, PAINT.yellow, MAT.hazard, false); b.box(cr.x, y, cr.z, 5, 0.018, 5, [0.62, 0.65, 0.66], MAT.concrete, false);
      b.tube(cr.x, y, cr.z, 0.42, 1.5, [0.24, 0.27, 0.3], MAT.metal);
      for (let i = 0; i < 2; i++) {
        const m = new Body('machine', 0, 2.25, 0.2, 0.2, []);
        m.solid = true; m.px = cr.x; m.py = y + 0.55 + i * 0.52; m.pz = cr.z; m.qy = i ? Math.SQRT1_2 : 0; m.qw = i ? Math.SQRT1_2 : 1; m.wy = cr.speed; m.friction = 0.3;
        this.crusher.push(w.add(m));
      }
    }
    const crates = level?.crates ?? (arena
      ? [{ x: 5, z: 12, size: 0.8, stack: 3 }, { x: -5, z: 12, size: 0.8, stack: 2 }, { x: 14, z: -4, size: 0.9, stack: 3 }, { x: -14, z: 3, size: 0.7, stack: 3 }]
      : [{ x: -5.2, z: 1, size: 0.8, stack: 3 }, { x: 8, z: -4.8, size: 0.8, stack: 2 }, { x: 16, z: 20, size: 0.7, stack: 3 }]);
    for (const c of crates) {
      const y = w.floorAt(c.x, c.z, 50), h = c.size / 2;
      for (let i = 0; i < c.stack; i++) {
        const k = new Body('crate', 26 * c.size ** 3 + 8, h, h, h, CRATE(h));
        k.solid = true; k.px = c.x + (i % 2) * 0.03; k.py = y + h + i * (c.size + 0.01); k.pz = c.z; k.friction = 0.6;
        this.crates.push(w.add(k)); this.crateHue.set(k, pick([[0.86, 0.66, 0.4], [0.8, 0.58, 0.36], [0.72, 0.6, 0.44]] as const));
      }
    }
    this.ring = level?.ring ? { x: level.ring.x, z: level.ring.z, r: level.ring.radius, y: w.floorAt(level.ring.x, level.ring.z, 50) } : null;
    this.statics = b.solids; this.staticTubes = b.tubes;
    this.keep = level?.dummies ?? 6;
    this.mode = level?.phases[0]?.mode ?? 'passive';
    const p = this.playerBody;
    p.vx = p.vy = p.vz = 0; p.group = 1; p.px = this.start[0]; p.pz = this.start[1]; p.py = w.floorAt(p.px, p.pz, 50) + 0.9;
    w.add(p);
    this.yaw = Math.atan2(p.px, p.pz); this.pitch = -0.04; this.eye = p.py + 0.72;
    const order = [...this.spawns].sort(() => Math.random() - 0.5);
    for (let i = 0; i < this.keep; i++) { const s = order[i % order.length]!; this.addDummy(s[0] + (i >= order.length ? 1 : 0), s[1], true); }
  }

  // ---- Yard, as the dummies see it ----
  hurtPlayer(amount: number, dx: number, dz: number): void {
    if (!this.playerUp || this.health <= 0) return;
    this.health -= amount; this.hurtAt = this.time; this.shake = Math.min(1, this.shake + amount / 26);
    this.playerBody.push(dx * 190, 60, dz * 190);
    this.sfx.play('hurt'); this.onHurt();
    if (this.health <= 0) { this.health = 0; this.onOut(); }
  }
  sound(name: string, x: number, y: number, z: number, volume = 1): void { this.sfx.at(name, x, y, z, volume); }
  spray(x: number, y: number, z: number, dx: number, dy: number, dz: number, amount: number): void { this.fx.spray(x, y, z, dx, dy, dz, amount); }
  popped(d: Dummy, part: number, cause: Cause): void {
    const b = d.parts[part]!;
    this.sfx.at('pop', b.px, b.py, b.pz, 1); this.fx.spray(b.px, b.py, b.pz, 0, 1, 0, 40);
    this.tasks?.popped(d, part, cause);
  }
  downed(d: Dummy, cause: Cause): void {
    this.tasks?.downed(d, cause);
    for (const o of this.dummies) if (o !== d && Math.hypot(o.chest.px - d.chest.px, o.chest.pz - d.chest.pz) < 5 && cause.player) o.scare(d.chest.px, d.chest.pz);
  }
  flight(d: Dummy, f: Flight): void { this.tasks?.flight(d, f); }

  private impact(c: Contact): void {
    const { a, b } = c;
    for (let i = 0; i < 2; i++) {
      const me = i ? b : a, other = i ? a : b, s = i ? -1 : 1;
      const spin = this.crusher.includes(other);
      if (me === this.playerBody) { if (spin && this.time - this.hurtAt > 0.6) this.hurtPlayer(16, c.nx * s, c.nz * s); continue; }
      const d = me.owner as Dummy | null;
      if (d) {
        if (spin && d.credit > 0) this.tasks?.crush(d);
        if (other.thrown > 0 && other.owner !== d && d.upright && c.speed > 2.4) {
          d.drop(1.6, { by: 'grab', player: true, throwId: other.throwId });
          d.chest.push(c.nx * s * 60, 20, c.nz * s * 60); this.onHit(false);
        }
        const heavy = other.kind === 'part' ? 0.45 : other.kind === 'player' ? 0 : other.kind === 'crate' ? 1.2 : 1;
        if (heavy > 0) d.impact(me.part, c.speed, other, heavy, c.nx * s, c.ny * s, c.nz * s);
      } else if (me.kind === 'crate' && c.speed > 3) this.sfx.at('thud', me.px, me.py, me.pz, clamp(c.speed / 12, 0.15, 0.7));
    }
  }

  // ---- Dummies ----
  addDummy(x: number, z: number, quiet = false, top = 50): Dummy | null {
    if (this.dummies.length >= this.limit) {
      const old = this.dummies.find((d) => !d.alive);
      if (!old) return null;
      this.removeDummy(old);
    }
    const y = this.world.floorAt(x, z, top, 0.1);
    if (!Number.isFinite(y)) return null;
    const d = new Dummy(this, x, y, z);
    this.dummies.push(d);
    if (!quiet) { this.fx.puff(x, y + 0.9, z, 10, 0.3); this.sfx.at('spawn', x, y + 1, z); }
    return d;
  }
  private removeDummy(d: Dummy): void {
    if (this.grabbed?.dummy === d) this.letGo();
    if (!d.chest.asleep || d.deadFor > 0) this.fx.puff(d.chest.px, d.chest.py, d.chest.pz, 6, 0.25);
    const set = new Set(d.parts);
    this.charges = this.charges.filter((c) => !c.host || !set.has(c.host));
    this.world.remove(set);
    this.dummies = this.dummies.filter((o) => o !== d);
  }
  spawnMany(n: number): number {
    let made = 0;
    for (let i = 0; i < n; i++) { const s = pick(this.spawns); if (this.addDummy(s[0] + rand(-1, 1), s[1] + rand(-1, 1))) made++; }
    return made;
  }
  clearDummies(): void { for (const d of [...this.dummies]) this.removeDummy(d); this.fx.clearPaint(); this.takeCharges(); this.refill = 4; }
  /** Empty the charge list. A charge in flight is also a body in the world, a stuck one is not. */
  private takeCharges(): Charge[] {
    const list = this.charges;
    this.charges = [];
    this.world.remove(new Set(list.filter((c) => !c.stuck).map((c) => c.body)));
    return list;
  }

  // ---- Player ----
  forward(): V3 { const c = Math.cos(this.pitch); return [-Math.sin(this.yaw) * c, Math.sin(this.pitch), -Math.cos(this.yaw) * c]; }
  eyePos(): V3 { return [this.playerBody.px, this.eye, this.playerBody.pz]; }

  private floorUnder(x: number, z: number, top: number): number {
    let y = this.world.floorAt(x, z, top, 0.2);
    for (const c of this.crates) if (c !== this.grabbed?.body && Math.abs(c.px - x) < c.hx + 0.15 && Math.abs(c.pz - z) < c.hz + 0.15 && c.py + c.hy <= top) y = Math.max(y, c.py + c.hy);
    return y;
  }
  private walk(dt: number, i: Intent): void {
    const p = this.playerBody, feet = p.py - 0.9, floor = this.floorUnder(p.px, p.pz, feet + 0.46), gap = feet - floor;
    this.air = Math.max(0, this.air - dt);
    const was = this.grounded;
    this.grounded = this.air <= 0 && gap < (was ? 0.42 : 0.04) && p.vy < 3;
    if (this.grounded && !was && p.vy < -5) { this.sfx.play('thud', clamp(-p.vy / 16, 0, 0.7)); this.shake = Math.max(this.shake, clamp(-p.vy / 40, 0, 0.4)); }
    const speed = i.sprint ? 7.4 : 4.7, s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    const wx = (i.x * c - i.y * s) * speed, wz = (-i.x * s - i.y * c) * speed, grip = (this.grounded ? 60 : 16) * dt;
    const ex = wx - p.vx, ez = wz - p.vz, e = Math.hypot(ex, ez), k = e > grip ? grip / e : 1;
    p.vx += ex * k; p.vz += ez * k;
    p.gravity = this.grounded ? 0 : 1;
    if (this.grounded) p.vy = clamp((floor - feet) * 16, -6, 6);
    const v = Math.hypot(p.vx, p.vz);
    this.bob += v * dt;
    if (this.grounded && v > 1 && (this.steps += v * dt) > 2.1) { this.steps = 0; this.sfx.play('step', i.sprint ? 1 : 0.6); }
    if (this.time - this.hurtAt > 7 && this.health > 0) this.health = Math.min(100, this.health + dt * 3);
    if (p.py < -8) { p.px = this.start[0]; p.pz = this.start[1]; p.py = 3; p.vy = 0; }
  }
  jump(): void {
    if (!this.playerUp || (!this.grounded && this.air <= 0)) return;
    if (!this.grounded) return;
    this.playerBody.vy = 6.7; this.playerBody.gravity = 1; this.grounded = false; this.air = 0.2; this.sfx.play('jump');
  }

  // ---- Tools ----
  setTool(t: Tool): void {
    if (this.tool === t) return;
    if (this.grabbed) this.letGo();
    this.tool = t; this.kick = -0.6; this.swing = 0; this.reloading = 0; this.sfx.play('click', 0.7);
  }
  /** What the crosshair is on. Falls back to the closest body near the line, more forgiving on touch. */
  private aim(max: number, spread: number): { body: Body; x: number; y: number; z: number; t: number } | null {
    const o = this.eyePos(), f = this.forward(), h = this.world.ray(o[0], o[1], o[2], f[0], f[1], f[2], max);
    if (h?.body && h.body.kind !== 'machine') return { body: h.body, x: h.x, y: h.y, z: h.z, t: h.t };
    let best: Body | null = null, bs = spread;
    for (const b of this.world.bodies) {
      if (b.kind !== 'part' && b.kind !== 'crate') continue;
      const x = b.px - o[0], y = b.py - o[1], z = b.pz - o[2], l = Math.hypot(x, y, z);
      if (l > max || l < 0.2) continue;
      const a = Math.acos(clamp((x * f[0] + y * f[1] + z * f[2]) / l, -1, 1)) - Math.max(b.hx, b.hy) * 0.5 / l;
      if (a < bs) {
        const w = this.world.ray(o[0], o[1], o[2], x / l, y / l, z / l, l, -1, false);
        if (!w) { bs = a; best = b; }
      }
    }
    return best ? { body: best, x: best.px, y: best.py, z: best.pz, t: Math.hypot(best.px - o[0], best.py - o[1], best.pz - o[2]) } : null;
  }

  private grab(): void {
    const h = this.aim(14, 0.05 + this.assist * 2);
    if (!h) { this.sfx.play('empty'); this.wait = 0.25; return; }
    const d = h.body.owner as Dummy | null, group = this.world.bodies.filter((b) => b.group === h.body.group), held = d && d.attached[h.body.part] ? d : null;
    if (held) held.lift();
    this.world.wakeNear(h.body.px, h.body.py, h.body.pz, 1.6);
    for (const b of group) b.wake();
    this.grabbed = { body: h.body, dummy: held, group, dist: clamp(h.t, 1.9, 6) };
    this.sfx.play('grab');
  }
  private carry(dt: number): void {
    const g = this.grabbed!, o = this.eyePos(), f = this.forward();
    if (!g.body.alive) { this.grabbed = null; return; }
    g.dist = approach(g.dist, g.dummy ? 2.9 : 2.5, dt * 5);
    let y = o[1] + f[1] * g.dist - 0.1;
    y = Math.max(y, this.world.floorAt(g.body.px, g.body.pz, g.body.py) + 0.35);
    let vx = (o[0] + f[0] * g.dist - g.body.px) * 13, vy = (y - g.body.py) * 13, vz = (o[2] + f[2] * g.dist - g.body.pz) * 13;
    const l = Math.hypot(vx, vy, vz), m = l > 15 ? 15 / l : 1;
    vx *= m; vy *= m; vz *= m;
    if (Math.hypot(g.body.px - o[0], g.body.py - o[1], g.body.pz - o[2]) > 16) { this.letGo(); return; }
    for (const b of g.group) {
      const k = b === g.body ? Math.min(1, dt * 30) : Math.min(1, dt * 6);
      b.wake();
      b.vx += (vx - b.vx) * k; b.vy += (vy - b.vy) * k + 14 * dt; b.vz += (vz - b.vz) * k;
      b.wx *= 1 - Math.min(1, dt * 4); b.wy *= 1 - Math.min(1, dt * 4); b.wz *= 1 - Math.min(1, dt * 4);
    }
  }
  private letGo(speed = 0): void {
    const g = this.grabbed;
    if (!g) return;
    this.grabbed = null;
    const f = this.forward(), id = nextThrow();
    for (const b of g.group) {
      if (speed) { b.vx = f[0] * speed; b.vy = f[1] * speed + 2.4; b.vz = f[2] * speed; }
      b.thrown = 2.2; b.throwId = id;
    }
    if (g.dummy) { g.dummy.credit = 5; g.dummy.release(); }
  }
  /** F, right click or the Fling button. With a charge in hand it is the detonator. */
  fling(): void {
    if (!this.playerUp) return;
    if (this.tool === 'charge') { this.detonate(); return; }
    if (this.grabbed) { this.letGo(this.grabbed.dummy ? 16 : 18); this.kick = 1; this.wait = 0.35; this.sfx.play('fling'); this.shake = Math.max(this.shake, 0.15); return; }
    if (this.tool !== 'grab') { this.onNote('Fling works with the grab gun. Hold something first.'); return; }
    // An empty fling is a push of air.
    const h = this.aim(5, 0.1);
    this.kick = 0.8; this.sfx.play('fling', 0.6);
    if (h) { const f = this.forward(), d = h.body.owner as Dummy | null; h.body.push(f[0] * 90, 30, f[2] * 90); if (d) { d.blame({ by: 'grab', player: true }); d.chest.push(f[0] * 150, 40, f[2] * 150); } }
  }

  private smash(): void {
    const o = this.eyePos(), f = this.forward(), cause: Cause = { by: 'hammer', player: true };
    const hits: { d: number; b: Body }[] = [], best = new Map<Dummy, { d: number; b: Body }>();
    for (const b of this.world.bodies) {
      if (b.kind !== 'part' && b.kind !== 'crate') continue;
      const x = b.px - o[0], y = b.py - o[1], z = b.pz - o[2], l = Math.hypot(x, y, z), dot = (x * f[0] + y * f[1] + z * f[2]) / (l || 1);
      if (l > 2.9 || dot < 0.72) continue;
      const score = l * 0.4 + (1 - dot) * 9, d = b.owner as Dummy | null;
      if (!d) { hits.push({ d: score, b }); continue; }
      const was = best.get(d);
      if (!was || score < was.d) best.set(d, { d: score, b });
    }
    hits.push(...best.values());
    hits.sort((p, q) => p.d - q.d);
    for (const { b } of hits.slice(0, 3)) {
      const d = b.owner as Dummy | null;
      this.world.wakeNear(b.px, b.py, b.pz, 1.6);
      if (!d) { b.push(f[0] * 150, f[1] * 90 + 60, f[2] * 150); this.fx.puff(b.px, b.py, b.pz, 3, 0.15, [0.8, 0.65, 0.45]); continue; }
      d.hurt(b.part, 34, cause, f[0] * 40, 14, f[2] * 40);
      d.drop(rand(1.6, 2.6), cause);
      b.push(f[0] * 60, f[1] * 30 + 24, f[2] * 60);
      if (d.attached[b.part]) { d.chest.push(f[0] * 210, f[1] * 120 + 100, f[2] * 210); d.hips.push(f[0] * 110, 60, f[2] * 110); }
      this.onHit(true);
    }
    if (hits.length) { this.hitstop = 0.075; this.shake = Math.min(1, this.shake + 0.4); this.sfx.play('hammer'); return; }
    const w = this.world.ray(o[0], o[1], o[2], f[0], f[1], f[2], 2.7, -1, false);
    if (w) { this.fx.sparks(w.x, w.y, w.z, w.nx, w.ny, w.nz, 8); this.sfx.play('thud', 0.8); this.shake = Math.max(this.shake, 0.2); }
  }

  private shoot(kind: 'pistol' | 'shotgun'): void {
    const g = GUNS[kind];
    if (this.reloading > 0) return;
    this.ammo[kind]--; this.wait = g.wait; this.kick = kind === 'pistol' ? 0.7 : 1.3; this.shake = Math.min(1, this.shake + (kind === 'pistol' ? 0.1 : 0.35));
    this.sfx.play(kind); this.pitch = clamp(this.pitch + (kind === 'pistol' ? 0.008 : 0.028), -1.5, 1.5);
    const o = this.eyePos(), f = this.forward(), q = qEuler(this.yaw, this.pitch), n = kind === 'pistol' ? 1 : 9, dealt = new Map<Dummy, number>(), m: V3 = [0, 0, 0];
    rotate(m, q[0], q[1], q[2], q[3], 0.16, -0.13, -0.7);
    this.fx.emit(o[0] + m[0], o[1] + m[1], o[2] + m[2], 0, 0, 0, 0.05, kind === 'pistol' ? 0.16 : 0.3, 1, [1, 0.8, 0.45], 1, 2, 0);
    // Help thumbs a little: bend the pistol towards a body that is almost under the crosshair.
    const near = n === 1 ? this.aim(60, this.assist) : null;
    for (let i = 0; i < n; i++) {
      const a = rand(6.283), r = n > 1 ? Math.sqrt((i + 0.5) / n) * 0.062 : 0, d: V3 = [0, 0, 0];
      rotate(d, q[0], q[1], q[2], q[3], Math.cos(a) * r, Math.sin(a) * r, -1);
      if (near) { d[0] = near.x - o[0]; d[1] = near.y - o[1]; d[2] = near.z - o[2]; }
      const l = Math.hypot(d[0], d[1], d[2]), x = d[0] / l, y = d[1] / l, z = d[2] / l, h = this.world.ray(o[0], o[1], o[2], x, y, z, 70), end = h?.t ?? 50;
      for (let s = 2; s < Math.min(end, 22); s += 3.4) this.fx.emit(o[0] + x * s, o[1] + y * s - 0.03, o[2] + z * s, x * 14, y * 14, z * 14, 0.05, 0.014, 0, [1, 0.9, 0.6], 0.7, 2, 0);
      if (!h) continue;
      const b = h.body, dummy = b?.owner as Dummy | null | undefined;
      if (b && b.kind !== 'machine') this.world.wakeGroup(b);
      if (b && dummy) {
        const fall = n > 1 ? clamp(1.25 - h.t / 16, 0.2, 1) : 1, power = n > 1 ? 32 * fall : 44;
        b.push(x * power, y * power + 5, z * power, h.x, h.y, h.z);
        const dmg = (n > 1 ? 11 : 18) * fall * (b.part === 2 ? 1.4 : 1), cause: Cause = { by: kind, player: true, dist: h.t };
        dummy.hurt(b.part, dmg, cause, x * 20, y * 20, z * 20);
        dealt.set(dummy, (dealt.get(dummy) ?? 0) + dmg);
        if (kind === 'pistol') this.tasks?.shot(dummy, h.t);
      } else if (b) { b.push(x * 40, y * 40, z * 40, h.x, h.y, h.z); this.fx.sparks(h.x, h.y, h.z, h.nx, h.ny, h.nz, 3); }
      else { this.fx.sparks(h.x, h.y, h.z, h.nx, h.ny, h.nz, n > 1 ? 2 : 5); this.fx.decal(h.x, h.y, h.z, h.nx, h.ny, h.nz, 0.05, [0.03, 0.03, 0.03], 0.9); }
    }
    for (const [d, amount] of dealt) {
      this.onHit(amount > 30);
      if (amount > 24) { d.drop(rand(1.4, 2.4), { by: kind, player: true }); d.chest.push(f[0] * amount * 2.4, 40, f[2] * amount * 2.4); }
    }
    if (dealt.size) this.sfx.play('hit');
    if (kind === 'shotgun') { const p = this.playerBody; p.vx -= f[0] * 1.6; p.vz -= f[2] * 1.6; if (dealt.size) this.hitstop = 0.035; }
    for (const d of this.dummies) if (Math.hypot(d.chest.px - o[0], d.chest.pz - o[2]) < 11) d.scare(o[0], o[2]);
  }

  private toss(): void {
    if (this.charges.length >= 6) { this.onNote('Six charges are out. Detonate them first.'); this.wait = 0.4; return; }
    const o = this.eyePos(), f = this.forward(), b = new Body('charge', 0.8, 0.08, 0.045, 0.06, [0, 0, 0, 0.06]);
    b.px = o[0] + f[0] * 0.5; b.py = o[1] + f[1] * 0.5 - 0.08; b.pz = o[2] + f[2] * 0.5; b.group = 1;
    b.vx = f[0] * 14 + this.playerBody.vx * 0.5; b.vy = f[1] * 14 + 1.6; b.vz = f[2] * 14 + this.playerBody.vz * 0.5; b.wx = rand(-9, 9); b.wz = rand(-9, 9);
    this.world.add(b); this.charges.push({ body: b, host: null, stuck: false, at: [0, 0, 0], rot: [0, 0, 0, 1] });
    this.wait = 0.32; this.kick = 0.9; this.sfx.play('toss');
  }
  private stick(): void {
    for (const c of this.charges) {
      if (c.stuck) {
        const h = c.host, b = c.body;
        if (h) { const p: V3 = [0, 0, 0]; h.toWorld(p, c.at[0], c.at[1], c.at[2]); b.px = p[0]; b.py = p[1]; b.pz = p[2]; [b.qx, b.qy, b.qz, b.qw] = qMul([h.qx, h.qy, h.qz, h.qw], c.rot); }
        continue;
      }
      for (let i = 0; i < this.world.count; i++) {
        const k = this.world.contacts[i]!;
        if ((k.a !== c.body && k.b !== c.body) || k.jn <= 0) continue;
        const o = k.a === c.body ? k.b : k.a, b = c.body;
        c.stuck = true; c.host = o === this.world.ground ? null : o;
        if (c.host) {
          o.toLocal(c.at, b.px, b.py, b.pz); c.rot = qMul([-o.qx, -o.qy, -o.qz, o.qw], [b.qx, b.qy, b.qz, b.qw]);
          (o.owner as Dummy | null)?.blame({ by: 'charge', player: true });
        }
        this.sfx.at('stick', b.px, b.py, b.pz); this.world.remove(new Set([b]));
        break;
      }
    }
  }
  detonate(): void {
    if (!this.playerUp) return;
    if (!this.charges.length) { this.sfx.play('empty'); this.onNote('Throw a charge first. It is tool 5.'); return; }
    const list = this.takeCharges(), caught = new Set<Dummy>();
    for (const c of list) this.explode(c.body.px, c.body.py, c.body.pz, caught);
    this.tasks?.blast(caught.size);
    if (caught.size) this.onHit(true);
  }
  private explode(x: number, y: number, z: number, caught: Set<Dummy>): void {
    const R = 6, w = this.world, cause: Cause = { by: 'charge', player: true };
    this.sfx.at('boom', x, y, z, 1.6);
    const floor = w.floorAt(x, z, y + 0.1);
    if (y - floor < 1) this.fx.scorch(x, floor, z, 0, 1, 0);
    w.wakeNear(x, y, z, R + 1);
    for (const d of this.dummies) {
      const dx = d.chest.px - x, dy = d.chest.py - y, dz = d.chest.pz - z, l = Math.hypot(dx, dy, dz) || 1;
      if (l > R) { if (l < 13) d.scare(x, z); continue; }
      const wall = w.ray(x, y + 0.15, z, dx / l, dy / l, dz / l, l, -1, false), block = wall ? 0.3 : 1;
      if (!wall) caught.add(d);
      d.drop(rand(1.6, 3), cause);
      for (let i = 0; i < 15; i++) {
        const b = d.parts[i]!, bx = b.px - x, by = b.py - y, bz = b.pz - z, r = Math.hypot(bx, by, bz) || 0.3, f = clamp(1 - r / R, 0, 1) * block, v = 13 * f;
        b.wake(); b.vx += (bx / r) * v; b.vy += (by / r) * v * 0.5 + 6.5 * f; b.vz += (bz / r) * v; b.wx += rand(-6, 6) * f; b.wz += rand(-6, 6) * f;
        const dmg = 44 * f * f * rand(0.35, 1.2);
        if (dmg > 3) d.hurt(i, dmg, cause, (bx / r) * 20, 10, (bz / r) * 20);
      }
    }
    for (const b of this.crates) {
      const bx = b.px - x, by = b.py - y, bz = b.pz - z, r = Math.hypot(bx, by, bz) || 0.3, f = clamp(1 - r / R, 0, 1);
      if (f > 0) { b.wake(); b.vx += (bx / r) * 12 * f; b.vy += 7 * f; b.vz += (bz / r) * 12 * f; b.wx += rand(-5, 5) * f; b.wz += rand(-5, 5) * f; b.thrown = 1.5; b.throwId = nextThrow(); }
    }
    // After the paint, so a small particle pool never drops the fireball.
    this.fx.blast(x, y, z);
    const p = this.playerBody, px = p.px - x, py = p.py - y, pz = p.pz - z, r = Math.hypot(px, py, pz) || 0.3, f = clamp(1 - r / 5, 0, 1);
    this.shake = Math.min(1, this.shake + clamp(1.3 - r / 16, 0, 1));
    if (f > 0) { this.hurtPlayer(46 * f * f, 0, 0); p.vx += (px / r) * 9 * f; p.vy += 6 * f; p.vz += (pz / r) * 9 * f; this.air = 0.15; this.grounded = false; }
  }

  private useTool(dt: number, fire: boolean): void {
    const t = this.tool;
    // A press during the cooldown waits its turn for a moment instead of being lost.
    if (fire && !this.fired) this.queued = 0.22; else this.queued = Math.max(0, this.queued - dt);
    this.fired = fire;
    this.wait = Math.max(0, this.wait - dt); this.kick *= Math.exp(-dt * 9);
    if (this.reloading > 0 && (this.reloading -= dt) <= 0) { this.reloading = 0; if (t === 'pistol' || t === 'shotgun') this.ammo[t] = GUNS[t].mag; }
    const press = this.queued > 0 && this.wait <= 0;
    if (press) this.queued = 0;
    if (t === 'grab') {
      if (this.grabbed) { if (!fire) this.letGo(); else this.carry(dt); } else if (press && fire) this.grab();
    } else if (t === 'hammer') {
      if (this.swing > 0) { this.swing += dt; if (this.swing > 0.17 && !this.swung) { this.swung = true; this.smash(); } if (this.swing > 0.46) this.swing = 0; }
      else if (fire && this.wait <= 0) { this.swing = 0.001; this.swung = false; this.sfx.play('swing'); }
    } else if (t === 'pistol' || t === 'shotgun') {
      if (press && this.reloading <= 0) this.shoot(t);
      if (this.ammo[t] <= 0 && this.reloading <= 0 && this.wait <= 0.05) { this.reloading = GUNS[t].reload; this.sfx.play('reload'); }
    } else if (t === 'charge') { if (press) this.toss(); }
    else if (press) {
      this.wait = 0.25; this.kick = 0.6;
      const o = this.eyePos(), f = this.forward(), h = this.world.ray(o[0], o[1], o[2], f[0], f[1], f[2], 22, -1, false);
      const x = h ? h.x + h.nx * 0.5 : o[0] + f[0] * 6, z = h ? h.z + h.nz * 0.5 : o[2] + f[2] * 6;
      if (!this.addDummy(x, z, false, h ? h.y + 0.3 : o[1])) this.onNote('The yard is full. Clear some dummies first.');
    }
  }

  private machines(dt: number): void {
    for (const p of this.pads) {
      p.kick *= Math.exp(-dt * 7);
      for (const b of this.world.bodies) {
        if (b.im === 0 || Math.abs(b.px - p.x) > 0.85 || Math.abs(b.pz - p.z) > 0.85 || b.vy > 3) continue;
        const low = b.kind === 'player' ? b.py - 0.9 : b.py - b.rad;
        if (low > p.y + 0.14 || low < p.y - 0.5 || (this.padWait.get(b.group) ?? 0) > this.time) continue;
        if (this.grabbed?.group.includes(b)) continue;
        this.padWait.set(b.group, this.time + 0.5); p.kick = 1;
        this.sfx.at('spring', p.x, p.y, p.z);
        if (b.kind === 'player') { b.vy = p.power; b.gravity = 1; this.grounded = false; this.air = 0.25; continue; }
        const d = b.owner as Dummy | null, all = d && d.attached[b.part] ? d.parts.filter((_, i) => d.attached[i]) : [b];
        for (const q of all) { q.wake(); q.vy = p.power + rand(-0.5, 0.5); }
        if (d && d.attached[b.part]) {
          const mine = d.credit > 0;
          d.drop(1.6, { by: 'pad', player: mine });
          if (mine) this.tasks?.pad(d);
        }
      }
    }
    if (this.ring && this.tasks) for (const d of this.dummies) {
      if (!d.held && d.credit > 0 && d.credit < 4.6 && Math.hypot(d.hips.px - this.ring.x, d.hips.pz - this.ring.z) < this.ring.r && Math.abs(d.hips.py - this.ring.y) < 1.5) this.tasks.ring(d);
    }
  }

  /** Advance the yard by dt seconds of game time. */
  update(dt: number, intent: Intent | null): void {
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt * 1.9);
    if (intent) { this.useTool(dt, intent.fire); this.walk(dt, intent); }
    for (const d of this.dummies) d.update(dt);
    this.machines(dt);
    for (const b of this.world.bodies) if (b.thrown > 0) b.thrown -= dt;
    this.world.step(dt);
    this.stick();
    const H = this.half - 0.2;
    for (const d of [...this.dummies]) {
      const c = d.chest;
      if (c.py < -6 || Math.abs(c.px) > H + 4 || Math.abs(c.pz) > H + 4 || (!d.alive && d.deadFor > 9)) { this.removeDummy(d); continue; }
      // Pools form under anything that lies still and leaks.
      if (!d.upright && !d.counted.has('pool') && d.life < 45 && c.speed() < 0.6 && d.hp.some((h, i) => h <= 0 || (i < 3 && h < PARTS[i]!.hp * 0.5))) {
        d.counted.add('pool');
        this.fx.pool(c.px, this.world.floorAt(c.px, c.pz, c.py), c.pz, rand(0.6, 1.1));
      }
    }
    for (const c of this.crates) if (c.py < -6 || Math.abs(c.px) > H + 4 || Math.abs(c.pz) > H + 4) { c.px = this.spawns[0]![0]; c.pz = this.spawns[0]![1]; c.py = 4; c.vx = c.vy = c.vz = 0; }
    this.refill -= dt;
    if (this.refill <= 0) {
      this.refill = 0.7;
      if (this.tasks && this.dummies.filter((d) => d.alive).length < this.keep) {
        const p = this.playerBody, s = [...this.spawns].sort(() => Math.random() - 0.5).find((q) => Math.hypot(q[0] - p.px, q[1] - p.pz) > 6) ?? this.spawns[0]!;
        this.addDummy(s[0] + rand(-0.6, 0.6), s[1] + rand(-0.6, 0.6));
      }
    }
    this.fx.update(dt);
    const h = this.tool === 'pistol' && this.tasks?.task.type === 'longshot' && intent ? this.aim(60, this.assist) : null;
    this.aimDist = h?.body.owner ? h.t : 0;
  }

  camera(dt: number): Camera {
    const p = this.playerBody, want = p.py + 0.72, f = Math.abs(want - this.eye) > 1 ? 1 : Math.min(1, dt * 18);
    this.eye += (want - this.eye) * f;
    const s = this.shakes ? this.shake * this.shake * 0.05 : 0, bob = this.grounded && this.shakes ? Math.sin(this.bob * 1.5) * 0.02 * clamp(Math.hypot(p.vx, p.vz) / 5, 0, 1) : 0;
    return { p: [p.px, this.eye + bob, p.pz], q: qEuler(this.yaw + rand(-s, s), this.pitch + rand(-s, s), rand(-s, s) * 0.6), fov: 1.22 };
  }

  // ---- Drawing ----
  draw(boxes: Batch, tubes: Batch): void {
    boxes.n = 0; tubes.n = this.staticTubes.n;
    if (tubes.data.length < this.staticTubes.data.length) tubes.data = new Float32Array(this.staticTubes.data.length);
    tubes.data.set(this.staticTubes.data.subarray(0, this.staticTubes.n * 17));
    const p: V3 = [0, 0, 0], bone = this.fx.gore > 0, cap = bone ? [0.72, 0.1, 0.12] : [0.93, 0.9, 0.8];
    for (const d of this.dummies) {
      const c = d.coat, dark = [c[0] * 0.5, c[1] * 0.5, c[2] * 0.52], mid = [c[0] * 0.86, c[1] * 0.86, c[2] * 0.88];
      for (let i = 0; i < 15; i++) {
        const b = d.parts[i]!, end = i === 5 || i === 8 || i === 11 || i === 14, stain = bone ? d.stain[i]! * (this.fx.gore === 2 ? 1 : i === 2 ? 0 : 0.3) : 0;
        boxes.add(b.px, b.py, b.pz, b.qx, b.qy, b.qz, b.qw, b.hx, b.hy, b.hz, Math.min(b.hx, b.hy, b.hz) * (i === 2 ? 0.34 : 0.42), i === 2 ? [0.95, 0.82, 0.62] : end ? dark : i === 1 || i === 4 || i === 7 || i === 10 || i === 13 ? mid : c,
          i === 2 ? MAT.face : MAT.dummy, d.bruise[i], stain);
      }
      if (d.attached[2]) { d.chest.toWorld(p, 0, 0.215, 0); const b = d.chest; tubes.add(p[0], p[1], p[2], b.qx, b.qy, b.qz, b.qw, 0.062, 0.05, 0.062, 0, [0.2, 0.22, 0.24]); }
      for (const s of d.stumps) {
        const b = s.body, side = s.dir[0] !== 0;
        b.toWorld(p, s.at[0], s.at[1], s.at[2]);
        const q = side ? qMul([b.qx, b.qy, b.qz, b.qw], [0, 0, Math.SQRT1_2, Math.SQRT1_2]) : [b.qx, b.qy, b.qz, b.qw] as Q4;
        tubes.add(p[0], p[1], p[2], q[0], q[1], q[2], q[3], s.size, 0.016, s.size, 0, cap);
        if (bone) tubes.add(p[0], p[1], p[2], q[0], q[1], q[2], q[3], s.size * 0.36, 0.036, s.size * 0.36, 0, [0.95, 0.92, 0.84]);
      }
    }
    for (const b of this.crates) boxes.add(b.px, b.py, b.pz, b.qx, b.qy, b.qz, b.qw, b.hx, b.hy, b.hz, 0.02, this.crateHue.get(b)!, MAT.wood);
    for (const m of this.crusher) {
      boxes.add(m.px, m.py, m.pz, m.qx, m.qy, m.qz, m.qw, m.hx, m.hy, m.hz, 0.05, PAINT.yellow, MAT.metal);
      for (const s of [-1, 1]) { m.toWorld(p, s * 2.02, 0, 0); boxes.add(p[0], p[1], p[2], m.qx, m.qy, m.qz, m.qw, 0.27, 0.25, 0.25, 0.06, [0.3, 0.33, 0.36], MAT.metal); }
    }
    for (const q of this.pads) {
      const y = q.y + 0.13 + q.kick * 0.55;
      boxes.add(q.x, y, q.z, 0, 0, 0, 1, 0.76, 0.05, 0.76, 0.04, [0.2, 0.62, 0.66], MAT.metal);
      const a = qAxis(0, 1, 0, Math.PI / 4);
      boxes.add(q.x - 0.13, y + 0.055, q.z, a[0], a[1], a[2], a[3], 0.07, 0.008, 0.27, 0, [0.96, 0.96, 0.94]); boxes.add(q.x + 0.13, y + 0.055, q.z, -a[0], -a[1], -a[2], a[3], 0.07, 0.008, 0.27, 0, [0.96, 0.96, 0.94]);
      if (q.kick > 0.03) tubes.add(q.x, q.y + 0.1 + q.kick * 0.27, q.z, 0, 0, 0, 1, 0.2, q.kick * 0.27, 0.2, 0, [0.6, 0.63, 0.66], MAT.metal);
    }
    if (this.ring && this.tasks) { const on = this.tasks.task.type === 'ring'; tubes.add(this.ring.x, this.ring.y + 0.02, this.ring.z, 0, 0, 0, 1, this.ring.r, 0.012, this.ring.r, 0, on ? [0.2, 0.62, 0.98] : [0.42, 0.56, 0.66], MAT.ring); }
    for (const k of this.charges) {
      const b = k.body;
      boxes.add(b.px, b.py, b.pz, b.qx, b.qy, b.qz, b.qw, 0.09, 0.045, 0.065, 0.015, [0.86, 0.84, 0.72]);
      b.toWorld(p, 0, 0.045, 0);
      boxes.add(p[0], p[1], p[2], b.qx, b.qy, b.qz, b.qw, 0.022, 0.014, 0.022, 0.01, Math.sin(this.time * 12) > 0 ? [1, 0.16, 0.1] : [0.3, 0.06, 0.05], MAT.glow);
    }
    if (this.grabbed && this.playerUp) { // The beam between the grab gun and what it holds.
      const o = this.eyePos(), q = qEuler(this.yaw, this.pitch), g = this.grabbed.body, m: V3 = [0, 0, 0];
      rotate(m, q[0], q[1], q[2], q[3], 0.16, -0.13, -0.6);
      for (let i = 0; i < 14; i++) {
        const t = (i + ((this.time * 6) % 1)) / 14, w = Math.sin(t * 9 + this.time * 20) * 0.04 * t * (1 - t) * 4;
        boxes.add(o[0] + m[0] + (g.px - o[0] - m[0]) * t, o[1] + m[1] + (g.py - o[1] - m[1]) * t + w, o[2] + m[2] + (g.pz - o[2] - m[2]) * t, 0, 0, 0, 1, 0.016, 0.016, 0.016, 0.014, [0.35, 0.85, 1], MAT.glow);
      }
    }
  }

  /** The tool in the player's hand, placed in front of the camera. */
  drawTool(boxes: Batch, tubes: Batch, cam: Camera, aspect: number): void {
    boxes.n = 0; tubes.n = 0;
    if (!this.playerUp) return;
    const k = this.kick, side = clamp(aspect * 0.2, 0.1, 0.24), sway = Math.sin(this.bob * 1.5) * 0.006, t = this.tool;
    let base = qMul(cam.q, qEuler(0, k * 0.16)), ox = side + sway, oy = -0.2 - Math.max(0, -k) * 0.4 + k * 0.01 + Math.abs(sway), oz = -0.56 + Math.max(0, k) * 0.09;
    if (this.reloading > 0) { base = qMul(base, qEuler(0, -0.6, 0.3)); oy -= 0.05; }
    if (t === 'hammer') {
      const s = this.swing, a = s <= 0 ? 0.35 : s < 0.12 ? 0.35 + (s / 0.12) * 0.75 : s < 0.2 ? 1.1 - ((s - 0.12) / 0.08) * 2.3 : -1.2 + ((s - 0.2) / 0.26) * 1.55;
      base = qMul(cam.q, qEuler(0.22, a, -0.12)); ox = side; oy = -0.3 + (s > 0 && s < 0.2 ? 0.1 : 0); oz = -0.52;
    }
    const v: V3 = [0, 0, 0], o: V3 = [0, 0, 0], Z = t === 'hammer' ? 0.85 : t === 'charge' ? 0.55 : 0.72;
    rotate(o, cam.q[0], cam.q[1], cam.q[2], cam.q[3], ox, oy, oz);
    const put = (batch: Batch, x: number, y: number, z: number, hx: number, hy: number, hz: number, r: number, c: readonly number[], mat = 0, turn: Q4 | null = null): void => {
      rotate(v, base[0], base[1], base[2], base[3], x * Z, y * Z, z * Z);
      const q = turn ? qMul(base, turn) : base;
      batch.add(cam.p[0] + o[0] + v[0], cam.p[1] + o[1] + v[1], cam.p[2] + o[2] + v[2], q[0], q[1], q[2], q[3], hx * Z, hy * Z, hz * Z, r * Z, c, mat);
    };
    const lie = qAxis(1, 0, 0, Math.PI / 2), iron = [0.3, 0.33, 0.37], ink = [0.15, 0.17, 0.2], wood = [0.7, 0.48, 0.29], glove = [0.95, 0.72, 0.16];
    if (t === 'pistol') {
      put(boxes, 0, 0.03, -0.06, 0.018, 0.022, 0.12, 0.007, iron, MAT.metal); put(boxes, 0, 0, -0.03, 0.015, 0.014, 0.09, 0.005, ink);
      put(boxes, 0, -0.055, 0.035, 0.017, 0.055, 0.026, 0.01, ink, 0, qAxis(1, 0, 0, 0.22)); put(boxes, 0, 0.057, -0.165, 0.004, 0.007, 0.006, 0, glove);
      put(boxes, 0, -0.065, 0.045, 0.034, 0.036, 0.04, 0.016, glove);
    } else if (t === 'shotgun') {
      put(tubes, 0, 0.035, -0.2, 0.015, 0.26, 0.015, 0, iron, MAT.metal, lie); put(tubes, 0, 0.004, -0.16, 0.013, 0.2, 0.013, 0, ink, 0, lie);
      put(boxes, 0, 0.004, -0.2, 0.026, 0.023, 0.07, 0.01, wood, MAT.metal); put(boxes, 0, 0.012, 0.06, 0.023, 0.034, 0.08, 0.008, iron, MAT.metal);
      put(boxes, 0, -0.035, 0.2, 0.021, 0.036, 0.09, 0.012, wood, MAT.metal, qAxis(1, 0, 0, 0.28)); put(boxes, 0, -0.03, 0.1, 0.034, 0.032, 0.04, 0.016, glove); put(boxes, -0.012, -0.016, -0.2, 0.036, 0.028, 0.045, 0.016, glove);
    } else if (t === 'grab') {
      put(boxes, 0, 0.01, 0, 0.034, 0.04, 0.1, 0.014, [0.9, 0.91, 0.9], MAT.metal); put(tubes, 0, 0.012, -0.12, 0.022, 0.05, 0.022, 0, ink, 0, lie);
      const open = this.grabbed ? 0.7 : 1;
      for (let i = 0; i < 3; i++) { const a = (i / 3) * 6.283 + 0.52; put(boxes, Math.cos(a) * 0.038 * open, 0.012 + Math.sin(a) * 0.038 * open, -0.19, 0.007, 0.007, 0.04, 0.004, [0.2, 0.62, 0.66], MAT.metal); }
      put(boxes, 0, 0.012, -0.172, 0.012, 0.012, 0.012, 0.011, this.grabbed ? [0.5, 0.95, 1] : [0.2, 0.55, 0.7], MAT.glow);
      put(boxes, 0, -0.06, 0.05, 0.034, 0.036, 0.04, 0.016, glove);
    } else if (t === 'hammer') {
      put(tubes, 0, 0.12, 0, 0.014, 0.3, 0.014, 0, wood, MAT.metal); put(boxes, 0, 0.42, 0, 0.05, 0.05, 0.11, 0.012, iron, MAT.metal);
      for (const s of [-1, 1]) put(boxes, 0, 0.42, s * 0.105, 0.054, 0.054, 0.016, 0.008, ink, MAT.metal);
      put(boxes, 0, -0.02, 0, 0.034, 0.034, 0.036, 0.015, glove); put(boxes, 0, -0.12, 0, 0.034, 0.034, 0.036, 0.015, glove);
    } else if (t === 'charge') {
      put(boxes, -0.02, 0, -0.02, 0.07, 0.034, 0.05, 0.012, [0.86, 0.84, 0.72]); put(boxes, -0.02, 0.034, -0.02, 0.022, 0.009, 0.026, 0.004, ink);
      put(boxes, -0.03, 0.046, -0.02, 0.007, 0.005, 0.007, 0.003, [1, 0.2, 0.12], MAT.glow); put(boxes, 0.01, -0.045, 0.01, 0.045, 0.028, 0.05, 0.016, glove);
    } else {
      put(boxes, 0, 0, 0, 0.055, 0.04, 0.075, 0.014, [0.2, 0.62, 0.66], MAT.metal); put(boxes, 0, 0.042, 0.01, 0.036, 0.004, 0.035, 0.002, ink);
      const y = 0.09 + Math.sin(this.time * 3) * 0.006;
      put(boxes, 0, y, 0, 0.015, 0.018, 0.01, 0.006, glove, MAT.glow); put(boxes, 0, y + 0.033, 0, 0.012, 0.012, 0.011, 0.005, [0.95, 0.82, 0.62], MAT.glow); put(boxes, 0, -0.055, 0.04, 0.036, 0.032, 0.04, 0.016, glove);
    }
  }
}

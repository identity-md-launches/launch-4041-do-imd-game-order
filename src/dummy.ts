// A dummy: fifteen boxes, fourteen joints, muscles that hold a pose, and a small state machine.
// Nothing is animated by hand. Walking, swinging and standing up are targets the muscles chase.
import { Body, Joint, type World } from './physics.ts';
import { clamp, pick, rand, rotate, wrapAngle, type V3 } from './math.ts';

export type State = 'idle' | 'wander' | 'panic' | 'fight' | 'stumble' | 'ragdoll' | 'dead';
export type Mode = 'passive' | 'brawl' | 'hostile';
export type Tool = 'grab' | 'hammer' | 'pistol' | 'shotgun' | 'charge' | 'spawn';
/** What hurt a dummy. player is true when the person playing set it in motion. */
export interface Cause { by: Tool | 'machine' | 'pad' | 'dummy' | 'fall'; player: boolean; throwId?: number; dist?: number }
export interface Flight { rise: number; drop: number; dist: number; landed: boolean }

/** What a dummy needs from the game around it. */
export interface Yard {
  world: World;
  dummies: Dummy[];
  mode: Mode;
  time: number;
  playerBody: Body;
  playerUp: boolean;
  hurtPlayer(amount: number, dx: number, dz: number): void;
  sound(name: string, x: number, y: number, z: number, volume?: number): void;
  spray(x: number, y: number, z: number, dx: number, dy: number, dz: number, amount: number): void;
  popped(d: Dummy, part: number, cause: Cause): void;
  downed(d: Dummy, cause: Cause): void;
  flight(d: Dummy, f: Flight): void;
}

interface PartSpec {
  name: string; parent: number; mass: number; half: V3; at: V3; pivot: V3; hp: number; vital: number;
  lo: V3; hi: V3; torque: number;
}
const CHEST = 0, HIPS = 1, HEAD = 2;
const limbs = (s: number): PartSpec[] => {
  const z = (lo: number, hi: number): [number, number] => (s > 0 ? [lo, hi] : [-hi, -lo]);
  const [a0, a1] = z(-0.25, 2.1), [t0, t1] = z(-0.15, 0.8);
  const base = s < 0 ? 3 : 6, leg = s < 0 ? 9 : 12;
  return [
    { name: 'upper arm', parent: CHEST, mass: 2.4, half: [0.062, 0.145, 0.066], at: [0.262 * s, 1.25, 0], pivot: [0.25 * s, 1.38, 0], hp: 30, vital: 0.45, lo: [-2.7, -0.8, a0], hi: [1, 0.8, a1], torque: 26 },
    { name: 'forearm', parent: base, mass: 1.7, half: [0.056, 0.125, 0.06], at: [0.262 * s, 0.995, 0], pivot: [0.262 * s, 1.115, 0], hp: 24, vital: 0.4, lo: [-2.4, -0.3, -0.1], hi: [0.02, 0.3, 0.1], torque: 18 },
    { name: 'hand', parent: base + 1, mass: 0.9, half: [0.056, 0.062, 0.062], at: [0.262 * s, 0.815, 0], pivot: [0.262 * s, 0.87, 0], hp: 16, vital: 0.25, lo: [-0.8, -0.4, -0.5], hi: [0.8, 0.4, 0.5], torque: 5 },
    { name: 'thigh', parent: HIPS, mass: 6.5, half: [0.085, 0.2, 0.09], at: [0.1 * s, 0.665, 0], pivot: [0.1 * s, 0.855, 0], hp: 40, vital: 0.5, lo: [-1.9, -0.4, t0], hi: [0.6, 0.4, t1], torque: 95 },
    { name: 'shin', parent: leg, mass: 3.8, half: [0.07, 0.19, 0.076], at: [0.1 * s, 0.275, 0], pivot: [0.1 * s, 0.465, 0], hp: 30, vital: 0.4, lo: [-0.02, -0.15, -0.1], hi: [2.4, 0.15, 0.1], torque: 70 },
    { name: 'foot', parent: leg + 1, mass: 1.5, half: [0.075, 0.045, 0.13], at: [0.1 * s, 0.045, 0.045], pivot: [0.1 * s, 0.09, 0], hp: 20, vital: 0.25, lo: [-0.6, -0.2, -0.2], hi: [0.7, 0.2, 0.2], torque: 24 },
  ];
};
const L = limbs(-1), R = limbs(1);
export const PARTS: PartSpec[] = [
  { name: 'chest', parent: -1, mass: 17, half: [0.195, 0.205, 0.125], at: [0, 1.235, 0], pivot: [0, 0, 0], hp: 95, vital: 1, lo: [0, 0, 0], hi: [0, 0, 0], torque: 0 },
  { name: 'hips', parent: CHEST, mass: 11, half: [0.165, 0.095, 0.115], at: [0, 0.93, 0], pivot: [0, 1.03, 0], hp: 80, vital: 0.9, lo: [-0.8, -0.6, -0.4], hi: [0.5, 0.6, 0.4], torque: 110 },
  { name: 'head', parent: CHEST, mass: 5, half: [0.15, 0.165, 0.15], at: [0, 1.63, 0], pivot: [0, 1.455, 0], hp: 38, vital: 1.5, lo: [-0.7, -1, -0.5], hi: [0.7, 1, 0.5], torque: 26 },
  ...L.slice(0, 3), ...R.slice(0, 3), ...L.slice(3), ...R.slice(3),
];
const ARM = [3, 6], LEG = [9, 12];
const STAND = 0.93;

function shape(i: number): number[] {
  const [x, y, z] = PARTS[i]!.half;
  if (i === HEAD) return [0, 0, 0, 0.158];
  if (i === CHEST) return [-0.09, 0.1, 0, 0.12, 0.09, 0.1, 0, 0.12, -0.08, -0.1, 0, 0.115, 0.08, -0.1, 0, 0.115];
  if (i === HIPS) return [-0.07, 0, 0, 0.1, 0.07, 0, 0, 0.1];
  if (i === 5 || i === 8) return [0, 0, 0, 0.062];
  if (i === 11 || i === 14) return [0, 0, -0.08, y, 0, 0, 0.08, y];
  const r = Math.max(x, z);
  return [0, y - r, 0, r, 0, r - y, 0, r];
}

/** Where a limb came off: a stump on one body, with paint running from it for a while. */
export interface Stump { body: Body; at: V3; dir: V3; size: number; flow: number }

export const COATS: V3[] = [[0.96, 0.66, 0.1], [0.12, 0.55, 0.6], [0.88, 0.87, 0.82], [0.36, 0.42, 0.78], [0.45, 0.66, 0.26], [0.86, 0.5, 0.62]];
let throwSeq = 1;
export const nextThrow = (): number => throwSeq++;

export class Dummy {
  parts: Body[] = [];
  joints: (Joint | null)[] = [];
  hp: number[] = PARTS.map((p) => p.hp);
  bruise: number[] = PARTS.map(() => 0);
  stain: number[] = PARTS.map(() => 0);
  attached: boolean[] = PARTS.map(() => true);
  stumps: Stump[] = [];
  life = 100;
  state: State = 'idle';
  coat: V3 = pick(COATS);
  yaw = rand(-3, 3);
  support = 1;
  timer = rand(0.5, 2.5);
  held = false;
  /** Seconds in which what happens to this dummy still counts as the player's doing. */
  credit = 0;
  lastCause: Cause = { by: 'fall', player: false };
  deadFor = 0;
  counted = new Set<string>();
  private yard: Yard;
  private phase = rand(0, 6);
  private goal = 0;
  private speed = 0;
  private foe: Dummy | 'player' | null = null;
  private attack: { type: 'punch' | 'shove' | 'trip'; t: number; side: number; done: boolean } | null = null;
  private cool = rand(0.3, 1.2);
  private hurtCool: number[] = PARTS.map(() => 0);
  private flail = rand(0, 9);
  private air = { on: false, x: 0, y: 0, z: 0, top: 0, time: 0 };

  constructor(yard: Yard, x: number, y: number, z: number, yaw = rand(-3, 3)) {
    this.yard = yard; this.yaw = yaw; this.goal = yaw;
    const group = 100000 + Math.floor(Math.random() * 1e9), s = Math.sin(yaw / 2), c = Math.cos(yaw / 2), p: V3 = [0, 0, 0];
    PARTS.forEach((spec, i) => {
      const b = new Body('part', spec.mass, spec.half[0], spec.half[1], spec.half[2], shape(i));
      rotate(p, 0, s, 0, c, spec.at[0], spec.at[1], spec.at[2]);
      b.px = x + p[0]; b.py = y + p[1] + 0.02; b.pz = z + p[2]; b.qy = s; b.qw = c;
      b.group = group; b.owner = this; b.part = i; b.friction = i === 11 || i === 14 ? 0.35 : 0.75;
      this.parts.push(yard.world.add(b));
      if (spec.parent < 0) { this.joints.push(null); return; }
      const q = PARTS[spec.parent]!, v = spec.pivot;
      const j = new Joint(this.parts[spec.parent]!, b,
        [v[0] - q.at[0], v[1] - q.at[1], v[2] - q.at[2]], [v[0] - spec.at[0], v[1] - spec.at[1], v[2] - spec.at[2]], spec.lo, spec.hi);
      this.joints.push(j);
      yard.world.joints.push(j);
    });
  }

  get chest(): Body { return this.parts[CHEST]!; }
  get hips(): Body { return this.parts[HIPS]!; }
  get upright(): boolean { return this.state !== 'ragdoll' && this.state !== 'dead'; }
  get alive(): boolean { return this.state !== 'dead'; }

  private tilt(): number {
    const c = this.chest;
    return Math.acos(clamp(1 - 2 * (c.qx * c.qx + c.qz * c.qz), -1, 1));
  }

  wake(): void { this.yard.world.wakeGroup(this.chest); }

  blame(cause: Cause): void {
    if (cause.player || this.credit <= 0) this.lastCause = cause;
    if (cause.player) this.credit = 5;
  }

  /** Picked up with the grab gun. Being lifted is not a knock-down, so it is not reported as one. */
  lift(): void {
    this.held = true; this.credit = 5; this.lastCause = { by: 'grab', player: true };
    if (this.state !== 'dead') { this.state = 'ragdoll'; this.support = 0; this.attack = null; this.timer = 1.2; }
    this.wake();
  }

  /** Go limp for a while. */
  drop(seconds: number, cause: Cause): void {
    if (this.state === 'dead') return;
    this.blame(cause);
    const was = this.upright;
    this.state = 'ragdoll'; this.support = 0; this.attack = null;
    this.timer = Math.max(this.timer, seconds);
    this.wake();
    if (was) this.yard.downed(this, this.lastCause);
  }

  die(cause: Cause): void {
    if (this.state === 'dead') return;
    this.blame(cause);
    const was = this.upright;
    this.state = 'dead'; this.support = 0; this.life = 0; this.deadFor = 0;
    this.wake();
    if (was) this.yard.downed(this, this.lastCause);
  }

  /** Hurt one part. Hard hits bruise it, then take it off. */
  hurt(part: number, amount: number, cause: Cause, ix = 0, iy = 0, iz = 0): void {
    const b = this.parts[part]!, spec = PARTS[part]!;
    this.blame(cause);
    this.wake();
    this.hp[part]! -= amount;
    this.bruise[part] = clamp(this.bruise[part]! + (amount / spec.hp) * 0.8, 0, 1);
    if (this.attached[part]) this.life -= amount * spec.vital;
    if (amount > 7) {
      const n = Math.hypot(ix, iy, iz) || 1;
      this.stain[part] = clamp(this.stain[part]! + amount / 60, 0, 1);
      this.yard.spray(b.px, b.py, b.pz, ix / n, iy / n + 0.3, iz / n, amount);
    }
    if (this.hp[part]! <= 0 && part > HIPS && this.joints[part] && !this.joints[part]!.broken) this.detach(part, cause, ix, iy, iz);
    if (this.hp[CHEST]! <= 0 || this.hp[HIPS]! <= 0 || this.life <= 0) this.die(cause);
    else if (this.upright && amount > 4) {
      if (amount > 22 || part >= 9 || (part === HEAD && amount > 12) || (this.state === 'stumble' && amount > 10)) this.drop(rand(1.2, 2.4), cause);
      else this.stagger();
    }
  }

  private stagger(): void {
    if (!this.upright) return;
    this.state = 'stumble'; this.timer = rand(0.5, 1); this.support = Math.min(this.support, 0.55);
  }

  detach(part: number, cause: Cause, ix = 0, iy = 0, iz = 0): void {
    const j = this.joints[part];
    if (!j || j.broken) return;
    j.broken = true;
    this.yard.world.joints = this.yard.world.joints.filter((o) => o !== j);
    const chain = PARTS.map((_, i) => i).filter((i) => { let k = i; while (k > 0) { if (k === part) return true; k = PARTS[k]!.parent; } return false; });
    const group = j.b.id + 5000000;
    for (const i of chain) if (!this.joints[i]!.broken || i === part) if (this.parts[i]!.group === j.a.group) this.parts[i]!.group = group;
    const live = this.attached[part]!;
    for (const i of chain) this.attached[i] = false;
    const size = Math.min(PARTS[part]!.half[0], 0.085) * 0.86, up = Math.sign(j.lb[1]) || 1;
    this.stumps.push({ body: j.a, at: [...j.la], dir: [part === 3 ? -1 : part === 6 ? 1 : 0, part === HEAD ? 1 : part === 3 || part === 6 ? 0 : -1, 0], size, flow: 3.2 });
    this.stumps.push({ body: j.b, at: [...j.lb], dir: [0, up, 0], size, flow: 1.4 });
    j.b.push(ix * 0.5 + rand(-3, 3), iy * 0.5 + rand(2, 7), iz * 0.5 + rand(-3, 3));
    this.stain[part] = 1; this.stain[PARTS[part]!.parent] = Math.max(this.stain[PARTS[part]!.parent]!, 0.7);
    this.yard.popped(this, part, cause);
    if (!live) return;
    if (part === HEAD) this.die(cause);
    else if (part >= 9) this.drop(3, cause);
    else this.life -= 8;
  }

  /** Contact report from the solver: part hit something at this closing speed. */
  impact(part: number, speed: number, other: Body, heavy: number, nx: number, ny: number, nz: number): void {
    if (this.hurtCool[part]! > 0 || this.held) return;
    const machine = other.kind === 'machine' && other.ii === 0 && other.group !== this.yard.world.ground.group;
    const limit = machine ? 2.6 : 6.4;
    if (speed < limit) return;
    this.hurtCool[part] = 0.25;
    // Hands and feet always land first, so ordinary falls are gentle on them.
    const tip = !machine && PARTS[part]!.vital < 0.3 ? 0.3 : 1;
    const amount = Math.min(machine ? 30 : 24, (speed - limit) * (machine ? 5 : 3.6) * heavy * tip);
    const cause: Cause = this.credit > 0 && !machine ? { ...this.lastCause, player: true }
      : { by: machine ? 'machine' : other.kind === 'part' ? 'dummy' : 'fall', player: this.credit > 0 };
    this.yard.sound(amount > 10 ? 'crunch' : 'thud', this.parts[part]!.px, this.parts[part]!.py, this.parts[part]!.pz, clamp(speed / 14, 0.2, 1));
    if (this.upright && speed > limit + 1.5) this.drop(rand(1, 2), cause);
    this.hurt(part, amount, cause, nx * amount, ny * amount, nz * amount);
  }

  /** A loud thing happened nearby. */
  scare(x: number, z: number): void {
    if (!this.upright || this.state === 'fight') return;
    if (this.yard.mode === 'hostile' && Math.random() < 0.75) return;
    this.state = 'panic'; this.timer = rand(2.5, 4.5); this.wake();
    this.goal = Math.atan2(this.chest.px - x, this.chest.pz - z) + rand(-0.5, 0.5);
  }

  private strike(): void {
    const a = this.attack!, y = this.yard, foe = this.foe, c = this.chest;
    if (!foe) return;
    const t = foe === 'player' ? y.playerBody : foe.chest;
    const dx = t.px - c.px, dz = t.pz - c.pz, d = Math.hypot(dx, dz) || 1, ux = dx / d, uz = dz / d;
    if (d > 1.25 || Math.abs(t.py - c.py) > 1.1) return;
    y.sound(a.type === 'punch' ? 'punch' : 'shove', t.px, t.py, t.pz, 0.7);
    if (foe === 'player') { y.hurtPlayer(a.type === 'punch' ? 9 : 6, ux, uz); return; }
    const cause: Cause = { by: 'dummy', player: false };
    if (a.type === 'punch') {
      const part = pick([HEAD, HEAD, CHEST, 3, 6]), b = foe.parts[part]!;
      b.push(ux * 26, 9, uz * 26);
      foe.hurt(part, rand(4, 8), cause, ux * 8, 2, uz * 8);
    } else if (a.type === 'shove') {
      foe.chest.push(ux * 95, 18, uz * 95);
      foe.stagger(); foe.blame(cause);
    } else {
      for (const i of LEG) if (foe.attached[i + 1]) foe.parts[i + 1]!.push(-ux * 26, 14, -uz * 26);
      foe.chest.push(ux * 45, 0, uz * 45);
      foe.drop(rand(1, 1.8), cause);
    }
    if (foe.state === 'idle' || foe.state === 'wander') {
      if (y.mode !== 'passive' || Math.random() < 0.4) { foe.state = 'fight'; foe.foe = this; foe.timer = 6; }
      else foe.scare(c.px, c.pz);
    }
  }

  private think(dt: number): void {
    const y = this.yard, c = this.chest;
    this.timer -= dt; this.cool -= dt;
    this.speed = 0;
    if (this.state === 'stumble') {
      this.support = Math.min(1, this.support + dt * 0.9);
      if (this.timer <= 0 && this.support > 0.9 && this.tilt() < 0.6) { this.state = 'idle'; this.timer = rand(0.2, 1); this.goal = this.yaw; }
      return;
    }
    // Pick a fight according to the yard's mode.
    if (this.state !== 'panic' && this.state !== 'fight') {
      if (y.mode === 'hostile' && y.playerUp && y.dummies.filter((o) => o.state === 'fight' && o.foe === 'player').length < 3) { this.state = 'fight'; this.foe = 'player'; this.timer = 9; }
      else if (y.mode === 'brawl' && this.timer <= 0) {
        let best: Dummy | null = null, bd = 14;
        for (const o of y.dummies) if (o !== this && o.alive) {
          const d = Math.hypot(o.chest.px - c.px, o.chest.pz - c.pz) + (o.upright ? 0 : 6) + rand(3);
          if (d < bd && Math.abs(o.chest.py - c.py) < 2) { bd = d; best = o; }
        }
        if (best) { this.state = 'fight'; this.foe = best; this.timer = rand(5, 9); }
      }
    }
    if (this.state === 'fight') {
      const foe = this.foe, t = foe === 'player' ? y.playerBody : foe?.chest;
      const gone = !t || (foe === 'player' ? !y.playerUp || y.mode === 'passive' : !(foe as Dummy).alive || !(foe as Dummy).upright);
      if (gone || this.timer <= 0) { this.state = 'idle'; this.foe = null; this.timer = rand(0.3, 1.2); return; }
      const dx = t.px - c.px, dz = t.pz - c.pz, d = Math.hypot(dx, dz);
      this.goal = Math.atan2(dx, dz);
      const near = 0.95;
      if (d > near) this.speed = foe === 'player' ? 3.9 : 2.4;
      if (this.attack) {
        this.attack.t += dt;
        if (this.attack.t > 0.24 && !this.attack.done) { this.attack.done = true; this.strike(); }
        if (this.attack.t > 0.5) { this.attack = null; this.cool = foe === 'player' ? rand(0.2, 0.7) : rand(0.35, 1.1); }
      } else if (d < 1.2 && this.cool <= 0) {
        const r = Math.random(), arms = this.attached[5] || this.attached[8];
        this.attack = { type: !arms || r > 0.85 ? 'trip' : r > 0.62 ? 'shove' : 'punch', t: 0, side: this.attached[8] && (Math.random() < 0.5 || !this.attached[5]) ? 1 : 0, done: false };
      }
    } else if (this.state === 'panic') {
      this.speed = 4.2;
      if (this.timer <= 0) { this.state = 'idle'; this.timer = rand(0.5, 1.5); }
    } else if (this.state === 'wander') {
      this.speed = 1.35;
      if (this.timer <= 0) { this.state = 'idle'; this.timer = rand(1, 3.5); }
    } else if (this.timer <= 0) {
      this.state = 'wander'; this.timer = rand(2, 5); this.goal = this.yaw + rand(-2, 2);
    }
    // Look where you are going: turn away from walls and drops.
    if (this.speed > 0) {
      const ux = Math.sin(this.goal), uz = Math.cos(this.goal), reach = 0.5 + this.speed * 0.22;
      const feet = this.hips.py - STAND, w = y.world;
      const wall = w.ray(c.px, feet + 0.62, c.pz, ux, 0, uz, reach, c.group, false);
      const floor = w.floorAt(c.px + ux * reach, c.pz + uz * reach, feet + 0.6);
      if (wall || feet - floor > 1.1) {
        if (this.state === 'panic' && !wall && Math.random() < 0.3) return;
        this.goal += (Math.sin(this.flail) > 0 ? 1 : -1) * dt * 7;
        this.speed *= this.state === 'fight' ? 0.5 : 0.25;
      }
    }
  }

  private pose(): void {
    const t = this.yard.time, limp = this.limp(), set = (i: number, x: number, z = 0, y = 0): void => {
      const j = this.joints[i];
      if (j) { j.target[0] = x; j.target[1] = y; j.target[2] = z; }
    };
    let power = this.support;
    if (this.state === 'ragdoll') power = this.life > 0 ? 0.05 : 0;
    if (this.state === 'dead') power = 0;
    if (this.held && this.alive) power = 0.12;
    for (let i = 1; i < PARTS.length; i++) if (this.joints[i]) this.joints[i]!.torque = PARTS[i]!.torque * power;
    if (power === 0) return;
    if (!this.upright) {
      const k = t * 7 + this.flail;
      ARM.forEach((a, s) => { set(a, -1 + Math.sin(k + s * 2) * 1.2, (s ? 1 : -1) * 0.7); set(a + 1, -0.8 + Math.sin(k * 1.3 + s) * 0.6); });
      LEG.forEach((l, s) => { set(l, -0.5 + Math.sin(k + s * 3) * 0.7); set(l + 1, 0.8 + Math.sin(k * 1.2 + s * 3) * 0.6); });
      return;
    }
    const v = Math.hypot(this.chest.vx, this.chest.vz), stride = clamp(v * 0.3, 0, 0.85), breathe = Math.sin(t * 2 + this.flail) * 0.03;
    set(HIPS, 0); set(HEAD, breathe + (v > 3 ? 0.12 : 0));
    LEG.forEach((l, s) => {
      const p = this.phase + s * Math.PI, bad = limp === s + 1 ? 0.45 : 1;
      set(l, -Math.sin(p) * stride * bad - stride * 0.15);
      set(l + 1, Math.max(0, Math.cos(p)) * stride * 1.5 * bad + 0.04);
      set(l + 2, Math.sin(p) * 0.2 * stride);
    });
    ARM.forEach((a, s) => {
      const sign = s ? 1 : -1, p = this.phase + s * Math.PI;
      if (this.state === 'panic') { set(a, -2.5 + Math.sin(t * 13 + s * 2) * 0.35, sign * 0.35); set(a + 1, -0.35); return; }
      if (this.state === 'stumble') { set(a, Math.sin(t * 9 + s * 3) * 0.6 - 0.4, sign * 1.15); set(a + 1, -0.4); return; }
      if (this.state === 'fight') {
        set(a, -0.75, sign * 0.12); set(a + 1, -1.9);
        const k = this.attack;
        if (k && k.type !== 'trip' && (k.type === 'shove' || k.side === s)) {
          if (k.t < 0.14) { set(a, 0.2, sign * 0.2); set(a + 1, -2.1); } else if (k.t < 0.36) { set(a, -1.55, sign * -0.05); set(a + 1, -0.05); }
        }
        return;
      }
      set(a, Math.sin(p) * stride * 0.9, sign * 0.1); set(a + 1, -0.25 - stride * 0.5);
    });
    const k = this.attack;
    if (k && k.type === 'trip' && k.t > 0.1 && k.t < 0.35) { set(LEG[1]!, -1.1); set(LEG[1]! + 1, 0.1); }
  }

  /** 0 for sound legs, 1 or 2 for the side that is hurt. */
  limp(): number {
    for (let s = 0; s < 2; s++) {
      const l = LEG[s]!;
      for (let i = l; i < l + 3; i++) if (!this.attached[i] || this.hp[i]! < PARTS[i]!.hp * 0.55) return s + 1;
    }
    return 0;
  }

  update(dt: number): void {
    const { chest, hips } = this, w = this.yard.world;
    this.credit = Math.max(0, this.credit - dt);
    for (let i = 0; i < 15; i++) if (this.hurtCool[i]! > 0) this.hurtCool[i]! -= dt;
    for (const s of this.stumps) if (s.flow > 0) {
      s.flow -= dt;
      if (Math.random() < dt * 22 && s.body.alive) {
        const p: V3 = [0, 0, 0], d: V3 = [0, 0, 0], b = s.body;
        b.toWorld(p, s.at[0], s.at[1], s.at[2]);
        rotate(d, b.qx, b.qy, b.qz, b.qw, s.dir[0], s.dir[1], s.dir[2]);
        this.yard.spray(p[0], p[1], p[2], d[0], d[1] + 0.2, d[2], 2 + s.flow * 2);
      }
    }
    const floor = w.floorAt(hips.px, hips.pz, hips.py - (this.upright && this.tilt() < 0.7 ? 0.3 : 0), 0.05), high = hips.py - floor;
    this.track(floor, high, dt);
    if (this.state === 'dead') { this.deadFor += dt; if (!chest.asleep) this.pose(); return; }
    if (this.state === 'ragdoll') {
      this.timer -= dt;
      if (!this.attached[LEG[0]!] || !this.attached[LEG[1]!] || !this.attached[LEG[0]! + 1] || !this.attached[LEG[1]! + 1]) this.life -= dt * 6;
      if (this.life <= 0) { this.die(this.lastCause); return; }
      const canStand = this.attached[10] && this.attached[13];
      if (this.timer <= 0 && !this.held && canStand && high < 1.2 && chest.speed() < 1.6) {
        this.state = 'stumble'; this.support = 0.06; this.timer = 0.6; this.wake();
        const f: V3 = [0, 0, 0];
        rotate(f, chest.qx, chest.qy, chest.qz, chest.qw, 0, 0, 1);
        if (Math.hypot(f[0], f[2]) > 0.3) this.yaw = Math.atan2(f[0], f[2]);
        this.goal = this.yaw;
      } else if (this.timer <= 0) this.timer = 0.3;
      this.pose();
      return;
    }
    if (this.held) { this.drop(1, { by: 'grab', player: true }); return; }
    this.think(dt);
    // Balance. All forces go through the torso, so shoves and weight still show.
    const tilt = this.tilt(), s = this.support;
    if ((tilt > 1.15 && s > 0.75) || (high > 1.9 && hips.vy < -5)) { this.drop(rand(0.9, 1.8), this.credit > 0 ? this.lastCause : { by: 'fall', player: false }); return; }
    if (chest.asleep) this.wake();
    const limp = this.limp(), mass = 64;
    this.yaw += clamp(wrapAngle(this.goal - this.yaw), -dt * 6, dt * 6);
    this.phase += dt * (2.2 + Math.hypot(chest.vx, chest.vz) * 2.7);
    if (high < 1.35) {
      const dip = limp ? 0.05 + Math.max(0, Math.sin(this.phase + (limp - 1) * Math.PI)) * 0.09 : 0;
      const want = clamp((floor + STAND - 0.015 - dip - hips.py) * 9, -2.5, 3.2);
      const lift = clamp((want - hips.vy) * 0.5 + 14 * dt, 0, (14 + 34 * s) * dt * Math.min(1, 0.45 + s)) * mass;
      hips.push(0, lift * 0.45, 0); chest.push(0, lift * 0.55, 0);
      const speed = this.speed * (limp ? 0.5 : 1), gx = Math.sin(this.yaw) * speed, gz = Math.cos(this.yaw) * speed;
      const ex = gx - chest.vx, ez = gz - chest.vz, e = Math.hypot(ex, ez), max = (this.state === 'stumble' ? 5 : 11) * s * dt;
      // Moving much faster than intended means something shoved this dummy.
      if (e > 3.2 + speed && this.state !== 'stumble' && this.state !== 'panic') this.stagger();
      const k = e > max ? max / e : 1;
      hips.push(ex * k * mass * 0.5, 0, ez * k * mass * 0.5); chest.push(ex * k * mass * 0.5, 0, ez * k * mass * 0.5);
    }
    const up: V3 = [0, 0, 0], f: V3 = [0, 0, 0], lean = clamp(this.speed * 0.03, 0, 0.14);
    for (const b of [chest, hips]) {
      rotate(up, b.qx, b.qy, b.qz, b.qw, 0, 1, 0);
      rotate(f, b.qx, b.qy, b.qz, b.qw, 0, 0, 1);
      const tx = Math.sin(this.yaw) * lean, tz = Math.cos(this.yaw) * lean;
      let ex = up[1] * tz - up[2], ez = up[0] - up[1] * tx;
      const ey = clamp(wrapAngle(this.yaw - Math.atan2(f[0], f[2])), -1.2, 1.2) * (up[1] > 0.4 ? 1 : 0);
      if (up[1] < 0) { const n = Math.hypot(ex, ez) || 1; ex /= n; ez /= n; }
      const gain = 9 * (0.35 + s), grip = clamp(dt * 22 * s, 0, 0.6);
      b.wx += (ex * gain - b.wx) * grip; b.wy += (ey * gain - b.wy) * grip; b.wz += (ez * gain - b.wz) * grip;
    }
    this.pose();
  }

  /** Start measuring a flight from here, for example when the player lets go. */
  release(): void {
    const h = this.hips;
    this.held = false;
    this.air = { on: true, x: h.px, y: h.py, z: h.pz, top: h.py, time: 0 };
  }

  private track(floor: number, high: number, dt: number): void {
    const a = this.air, h = this.hips;
    if (this.held) { a.on = false; return; }
    const low = high < (this.upright ? 1.3 : 0.5);
    if (!a.on) {
      if (low || this.upright) { a.x = h.px; a.y = h.py; a.z = h.pz; if (!low && h.vy > 2) this.drop(1.2, this.lastCause); }
      if (!low && !this.upright) { a.on = true; a.top = h.py; a.time = 0; }
      return;
    }
    a.time += dt;
    a.top = Math.max(a.top, h.py);
    const landed = a.time > 0.12 && (low || this.chest.asleep || (a.time > 0.5 && h.speed() < 0.6));
    if (this.credit > 0) this.yard.flight(this, {
      rise: a.top - a.y, drop: landed ? a.top - Math.max(floor + 0.2, h.py) : 0, dist: Math.hypot(h.px - a.x, h.pz - a.z), landed,
    });
    if (landed) a.on = false; else if (this.credit > 0) this.credit = Math.max(this.credit, 1.5);
  }

  stainAll(amount: number): void { for (let i = 0; i < 15; i++) this.stain[i] = clamp(this.stain[i]! + rand(amount), 0, 1); }
}

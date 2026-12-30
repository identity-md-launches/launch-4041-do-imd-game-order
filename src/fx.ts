// Pooled particles and decals. Both live in fixed arrays: the oldest entry is reused when full.
import { DECAL, PART } from './render.ts';
import { clamp, rand } from './math.ts';
import type { World } from './physics.ts';

/** 0 off (foam shreds), 1 low, 2 full. */
export type Gore = 0 | 1 | 2;
const RED = [0.42, 0.012, 0.025] as const;
// px py pz vx vy vz life span size grow r g b a kind gravity wet (1 red drop that splats, -1 red mist, 0 anything else)
const N = 17;

export class Effects {
  parts: Float32Array; decals: Float32Array;
  partCount = 0; decalCount = 0;
  gore: Gore = 0;
  private world: World;
  private max: number; private maxDecals: number; private next = 0; private nextDecal = 0;
  private p: Float32Array; private pools: { i: number; to: number }[] = [];

  constructor(world: World, small: boolean) {
    this.world = world;
    this.max = small ? 320 : 700; this.maxDecals = small ? 150 : 340;
    this.p = new Float32Array(this.max * N);
    this.parts = new Float32Array(this.max * PART); this.decals = new Float32Array(this.maxDecals * DECAL);
  }
  clear(): void { this.p.fill(0); this.partCount = 0; this.clearPaint(); }
  /** Off means foam only, from the next frame on: red that is still in the air goes too. */
  setGore(g: Gore): void {
    this.gore = g;
    if (g > 0) return;
    this.clearPaint();
    for (let i = 0; i < this.p.length; i += N) if (this.p[i + 16] !== 0) this.p[i + 6] = 0;
    this.update(0);
  }
  clearPaint(): void { this.decalCount = 0; this.nextDecal = 0; this.pools = []; }

  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, span: number, size: number, grow: number,
    c: readonly number[], a: number, kind: number, gravity: number, wet = 0): void {
    const i = this.next * N, p = this.p;
    this.next = (this.next + 1) % this.max;
    p[i] = x; p[i + 1] = y; p[i + 2] = z; p[i + 3] = vx; p[i + 4] = vy; p[i + 5] = vz; p[i + 6] = span; p[i + 7] = span; p[i + 8] = size; p[i + 9] = grow;
    p[i + 10] = c[0]!; p[i + 11] = c[1]!; p[i + 12] = c[2]!; p[i + 13] = a; p[i + 14] = kind; p[i + 15] = gravity; p[i + 16] = wet;
  }

  /** Paint, or foam when gore is off. */
  spray(x: number, y: number, z: number, dx: number, dy: number, dz: number, amount: number): void {
    if (this.gore === 0) {
      for (let i = 0, n = Math.min(9, Math.ceil(amount / 6)); i < n; i++) this.emit(x, y, z, dx * 2.5 + rand(-1.8, 1.8), dy * 2 + rand(0.5, 3), dz * 2.5 + rand(-1.8, 1.8), rand(0.7, 1.6), rand(0.018, 0.05), 0, [0.95, 0.93, 0.85], 1, 3, 5);
      return;
    }
    const full = this.gore === 2, n = Math.min(full ? 14 : 5, Math.ceil(amount * (full ? 0.5 : 0.18)));
    for (let i = 0; i < n; i++) {
      const s = rand(1.5, 5.5);
      this.emit(x, y, z, dx * s + rand(-1.3, 1.3), dy * s + rand(-0.4, 2), dz * s + rand(-1.3, 1.3), 1.6, rand(0.012, 0.036), 0, [0.72, 0.05, 0.08], 1, 0, 13, 1);
    }
    if (full && amount > 12) for (let i = 0; i < 2; i++) this.emit(x, y, z, dx + rand(-0.5, 0.5), dy, dz + rand(-0.5, 0.5), 0.35, 0.1, 0.9, [0.6, 0.05, 0.08], 0.45, 1, 2, -1);
  }
  sparks(x: number, y: number, z: number, nx: number, ny: number, nz: number, n = 6): void {
    for (let i = 0; i < n; i++) this.emit(x, y, z, nx * 3 + rand(-2.5, 2.5), ny * 3 + rand(-1, 3), nz * 3 + rand(-2.5, 2.5), rand(0.12, 0.3), 0.022, 0, [1, 0.8, 0.4], 1, 2, 9);
    this.emit(x, y, z, nx * 0.6, 0.5, nz * 0.6, 0.5, 0.06, 0.5, [0.8, 0.8, 0.78], 0.4, 1, -0.3);
  }
  puff(x: number, y: number, z: number, n: number, size: number, c: readonly number[] = [0.86, 0.86, 0.84]): void {
    for (let i = 0; i < n; i++) this.emit(x + rand(-0.2, 0.2), y + rand(-0.1, 0.2), z + rand(-0.2, 0.2), rand(-1.4, 1.4), rand(0.2, 1.4), rand(-1.4, 1.4), rand(0.4, 0.9), size, size * 2, c, 0.5, 1, -0.4);
  }
  blast(x: number, y: number, z: number): void {
    // Smoke first, so the fire is drawn over it while it lasts.
    for (let i = 0; i < 12; i++) this.emit(x, y, z, rand(-4, 4), rand(1, 5), rand(-4, 4), rand(0.8, 1.6), 0.2, 1.7, [0.5, 0.48, 0.46], 0.42, 1, -1);
    for (let i = 0; i < 22; i++) { const h = rand(1); this.emit(x, y, z, rand(-7, 7), rand(-1, 8), rand(-7, 7), rand(0.28, 0.6), rand(0.3, 0.7), 1.5, [1, 0.42 + h * 0.4, 0.1 + h * 0.22], 1, 1, 1); }
    this.emit(x, y, z, 0, 0, 0, 0.12, 2.6, 8, [1, 0.8, 0.45], 0.9, 2, 0);
    for (let i = 0; i < 16; i++) this.emit(x, y, z, rand(-10, 10), rand(3, 12), rand(-10, 10), rand(0.4, 0.9), 0.03, 0, [1, 0.75, 0.3], 1, 2, 14);
  }
  /** A blot on a surface. The size shrinks near the edge of the box it sits on. */
  decal(x: number, y: number, z: number, nx: number, ny: number, nz: number, size: number, c: readonly number[], alpha: number, room = 9): number {
    const at = this.nextDecal, s = clamp(Math.min(size, room), 0.03, 3), i = at * DECAL, d = this.decals;
    this.nextDecal = (at + 1) % this.maxDecals; this.decalCount = Math.max(this.decalCount, at + 1);
    this.pools = this.pools.filter((q) => q.i !== at);
    d[i] = x; d[i + 1] = y; d[i + 2] = z; d[i + 3] = nx; d[i + 4] = ny; d[i + 5] = nz; d[i + 6] = s; d[i + 7] = s; d[i + 8] = Math.random();
    d[i + 9] = c[0]!; d[i + 10] = c[1]!; d[i + 11] = c[2]!; d[i + 12] = alpha;
    return at;
  }
  private room(x: number, z: number, y: number): number {
    for (const s of this.world.solids) if (Math.abs(s.y1 - y) < 0.02 && x > s.x0 && x < s.x1 && z > s.z0 && z < s.z1) return Math.min(x - s.x0, s.x1 - x, z - s.z0, s.z1 - z) + 0.04;
    return 0.1;
  }
  /** An expanding pool under something that leaks. */
  pool(x: number, floor: number, z: number, size: number): void {
    if (this.gore === 0 || !Number.isFinite(floor)) return;
    const to = Math.min(size * (this.gore === 2 ? 1 : 0.5), this.room(x, z, floor));
    this.pools.push({ i: this.decal(x, floor, z, 0, 1, 0, 0.06, RED, 1), to });
  }
  scorch(x: number, y: number, z: number, nx: number, ny: number, nz: number): void {
    this.decal(x, y, z, nx, ny, nz, 1.8, [0.05, 0.045, 0.04], -0.85, ny > 0.5 ? this.room(x, z, y) : 0.7);
  }

  update(dt: number): void {
    const p = this.p, o = this.parts;
    let n = 0;
    for (const q of this.pools) {
      const i = q.i * DECAL, s = this.decals[i + 6]!;
      if (s < q.to) this.decals[i + 6] = this.decals[i + 7] = Math.min(q.to, s + dt * 0.66 * (q.to - s + 0.08));
    }
    for (let k = 0; k < this.max; k++) {
      const i = k * N;
      if (p[i + 6]! <= 0) continue;
      p[i + 6]! -= dt;
      const life = p[i + 6]!, kind = p[i + 14]!;
      if (life <= 0) continue;
      p[i + 4]! -= p[i + 15]! * dt;
      const drag = kind === 0 ? 1 : 1 / (1 + dt * 2.2);
      p[i + 3]! *= drag; p[i + 4]! *= drag; p[i + 5]! *= drag;
      const x = (p[i]! += p[i + 3]! * dt), y = (p[i + 1]! += p[i + 4]! * dt), z = (p[i + 2]! += p[i + 5]! * dt);
      p[i + 8]! += p[i + 9]! * dt;
      if (p[i + 16]! > 0 || kind > 2.5) for (const s of this.world.solids) {
        if (y > s.y1 || y < s.y0 || x < s.x0 || x > s.x1 || z < s.z0 || z > s.z1) continue;
        if (kind > 2.5) { p[i + 1] = s.y1 + 0.01; p[i + 3] = p[i + 4] = p[i + 5] = 0; break; }
        const e = [x - s.x0, s.x1 - x, y - s.y0, s.y1 - y, z - s.z0, s.z1 - z];
        let f = 0;
        for (let q = 1; q < 6; q++) if (e[q]! < e[f]!) f = q;
        const room = Math.min(f < 2 ? 9 : Math.min(e[0]!, e[1]!), f === 2 || f === 3 ? 9 : Math.min(e[2]!, e[3]!), f > 3 ? 9 : Math.min(e[4]!, e[5]!)) + 0.03;
        this.decal(f === 0 ? s.x0 : f === 1 ? s.x1 : x, f === 2 ? s.y0 : f === 3 ? s.y1 : y, f === 4 ? s.z0 : f === 5 ? s.z1 : z,
          f === 0 ? -1 : f === 1 ? 1 : 0, f === 2 ? -1 : f === 3 ? 1 : 0, f === 4 ? -1 : f === 5 ? 1 : 0, rand(0.05, 0.15) * (this.gore === 2 ? 1.5 : 1), RED, 1, room);
        p[i + 6] = 0;
        break;
      }
      if (p[i + 6]! <= 0) continue;
      const j = n++ * PART, fade = Math.min(1, (life / p[i + 7]!) * (kind === 0 || kind > 2.5 ? 6 : 1.5));
      o[j] = p[i]!; o[j + 1] = p[i + 1]!; o[j + 2] = p[i + 2]!; o[j + 3] = p[i + 8]!; o[j + 4] = p[i + 10]!; o[j + 5] = p[i + 11]!; o[j + 6] = p[i + 12]!; o[j + 7] = p[i + 13]! * fade; o[j + 8] = kind;
    }
    this.partCount = n;
  }
}

// A small rigid-body solver written for this game: ball joints with per-axis limits and muscles,
// sphere-set bodies against boxes, soft constraints and four substeps per tick.
// Bodies use one scalar inertia. That keeps thin limbs stable and the solver short.
import { rotate, clamp, type V3 } from './math.ts';

export type BodyKind = 'part' | 'crate' | 'charge' | 'player' | 'machine';

/** An immovable axis-aligned box. */
export interface Solid {
  x0: number; y0: number; z0: number; x1: number; y1: number; z1: number;
}

export interface Contact {
  a: Body; b: Body;
  nx: number; ny: number; nz: number;
  ax: number; ay: number; az: number;
  bx: number; by: number; bz: number;
  sep: number; mu: number; mass: number; tmass: number;
  /** Inverse masses for this tick. A sleeping body counts as immovable. */
  ma: number; ia: number; mb: number; ib: number;
  jn: number; tx: number; ty: number; tz: number;
  speed: number;
  /** Which sphere touched what, so the next tick can start from this tick's impulse. */
  key: number;
}

export interface RayHit {
  t: number; x: number; y: number; z: number; nx: number; ny: number; nz: number;
  body: Body | null; solid: Solid | null;
}

let nextId = 1;
const tmp: V3 = [0, 0, 0], tmp2: V3 = [0, 0, 0], axis: V3 = [0, 0, 0];

export class Body {
  id = nextId++;
  px = 0; py = 0; pz = 0;
  qx = 0; qy = 0; qz = 0; qw = 1;
  vx = 0; vy = 0; vz = 0;
  wx = 0; wy = 0; wz = 0;
  /** Movement since contacts were built, used to refresh separations inside the substeps. */
  dx = 0; dy = 0; dz = 0; ax = 0; ay = 0; az = 0;
  im: number; ii: number;
  hx: number; hy: number; hz: number;
  /** x, y, z, radius for each collision sphere in local space. */
  spheres: number[];
  rad = 0;
  /** Boxes that other spheres collide with exactly. */
  solid = false;
  group = 0;
  friction = 0.7;
  gravity = 1;
  drag = 0.05;
  spin = 0.8;
  asleep = false;
  still = 0;
  alive = true;
  kind: BodyKind;
  /** Free slot for the game layer: the dummy a part belongs to. */
  owner: unknown = null;
  part = -1;
  /** Seconds this body still counts as thrown by the player, and the throw it belongs to. */
  thrown = 0; throwId = 0;

  constructor(kind: BodyKind, mass: number, hx: number, hy: number, hz: number, spheres: number[]) {
    this.kind = kind; this.hx = hx; this.hy = hy; this.hz = hz; this.spheres = spheres;
    this.im = mass > 0 ? 1 / mass : 0;
    const s = [hx * hx, hy * hy, hz * hz].sort((p, q) => q - p);
    const inertia = mass * Math.max(0.012, ((s[0]! + s[1]!) / 3) * 1.2);
    this.ii = mass > 0 ? 1 / inertia : 0;
    for (let i = 0; i < spheres.length; i += 4)
      this.rad = Math.max(this.rad, Math.hypot(spheres[i]!, spheres[i + 1]!, spheres[i + 2]!) + spheres[i + 3]!);
    this.rad = Math.max(this.rad, kind === 'machine' || kind === 'crate' ? Math.hypot(hx, hy, hz) : 0);
  }
  wake(): void { this.asleep = false; this.still = 0; }
  /** Apply an impulse at a world point. */
  push(ix: number, iy: number, iz: number, x = this.px, y = this.py, z = this.pz): void {
    this.wake();
    this.vx += ix * this.im; this.vy += iy * this.im; this.vz += iz * this.im;
    const rx = x - this.px, ry = y - this.py, rz = z - this.pz;
    this.wx += (ry * iz - rz * iy) * this.ii; this.wy += (rz * ix - rx * iz) * this.ii; this.wz += (rx * iy - ry * ix) * this.ii;
  }
  speed(): number { return Math.hypot(this.vx, this.vy, this.vz); }
  toWorld(out: V3, x: number, y: number, z: number): V3 {
    rotate(out, this.qx, this.qy, this.qz, this.qw, x, y, z);
    out[0] += this.px; out[1] += this.py; out[2] += this.pz;
    return out;
  }
  toLocal(out: V3, x: number, y: number, z: number): V3 {
    return rotate(out, -this.qx, -this.qy, -this.qz, this.qw, x - this.px, y - this.py, z - this.pz);
  }
}

export class Joint {
  a: Body; b: Body; la: V3; lb: V3; lo: V3; hi: V3;
  /** Pose the muscle pulls towards (rotation vector in the parent frame) and its torque limit. */
  target: V3 = [0, 0, 0];
  torque = 0;
  broken = false;
  jx = 0; jy = 0; jz = 0; mx = 0; my = 0; mz = 0;
  lim: V3 = [0, 0, 0];
  // Refreshed every substep.
  rax = 0; ray = 0; raz = 0; rbx = 0; rby = 0; rbz = 0;
  cx = 0; cy = 0; cz = 0; k: number[] = [0, 0, 0, 0, 0, 0];
  ex = 0; ey = 0; ez = 0; am = 0; viol: V3 = [0, 0, 0]; axes: number[] = [0, 0, 0, 0, 0, 0, 0, 0, 0];

  constructor(a: Body, b: Body, la: V3, lb: V3, lo: V3, hi: V3) {
    this.a = a; this.b = b; this.la = la; this.lb = lb; this.lo = lo; this.hi = hi;
  }

  prepare(): void {
    const { a, b } = this;
    rotate(tmp, a.qx, a.qy, a.qz, a.qw, this.la[0], this.la[1], this.la[2]);
    this.rax = tmp[0]; this.ray = tmp[1]; this.raz = tmp[2];
    rotate(tmp, b.qx, b.qy, b.qz, b.qw, this.lb[0], this.lb[1], this.lb[2]);
    this.rbx = tmp[0]; this.rby = tmp[1]; this.rbz = tmp[2];
    this.cx = b.px + this.rbx - a.px - this.rax;
    this.cy = b.py + this.rby - a.py - this.ray;
    this.cz = b.pz + this.rbz - a.pz - this.raz;
    const m = a.im + b.im, ia = a.ii, ib = b.ii;
    const { rax, ray, raz, rbx, rby, rbz } = this;
    const xx = m + ia * (ray * ray + raz * raz) + ib * (rby * rby + rbz * rbz);
    const yy = m + ia * (rax * rax + raz * raz) + ib * (rbx * rbx + rbz * rbz);
    const zz = m + ia * (rax * rax + ray * ray) + ib * (rbx * rbx + rby * rby);
    const xy = -ia * rax * ray - ib * rbx * rby, xz = -ia * rax * raz - ib * rbx * rbz, yz = -ia * ray * raz - ib * rby * rbz;
    const c0 = yy * zz - yz * yz, c1 = xz * yz - xy * zz, c2 = xy * yz - xz * yy;
    const det = 1 / (xx * c0 + xy * c1 + xz * c2), k = this.k;
    k[0] = c0 * det; k[1] = c1 * det; k[2] = c2 * det;
    k[3] = (xx * zz - xz * xz) * det; k[4] = (xy * xz - xx * yz) * det; k[5] = (xx * yy - xy * xy) * det;
    this.am = 1 / (ia + ib);

    // Rotation of b relative to a, as a rotation vector in a's frame.
    let x = a.qw * b.qx - a.qx * b.qw - a.qy * b.qz + a.qz * b.qy;
    let y = a.qw * b.qy + a.qx * b.qz - a.qy * b.qw - a.qz * b.qx;
    let z = a.qw * b.qz - a.qx * b.qy + a.qy * b.qx - a.qz * b.qw;
    let w = a.qw * b.qw + a.qx * b.qx + a.qy * b.qy + a.qz * b.qz;
    if (w < 0) { x = -x; y = -y; z = -z; w = -w; }
    const s = Math.sqrt(x * x + y * y + z * z), f = s < 1e-5 ? 2 : (2 * Math.atan2(s, w)) / s;
    x *= f; y *= f; z *= f;
    rotate(tmp, a.qx, a.qy, a.qz, a.qw, x - this.target[0], y - this.target[1], z - this.target[2]);
    this.ex = tmp[0]; this.ey = tmp[1]; this.ez = tmp[2];
    const r = tmp2; r[0] = x; r[1] = y; r[2] = z;
    for (let i = 0; i < 3; i++) {
      const lo = this.lo[i]!, hi = this.hi[i]!, v = r[i]! < lo ? r[i]! - lo : r[i]! > hi ? r[i]! - hi : 0;
      this.viol[i] = v;
      if (v === 0) { this.lim[i] = 0; continue; }
      rotate(axis, a.qx, a.qy, a.qz, a.qw, i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0);
      this.axes[i * 3] = axis[0]; this.axes[i * 3 + 1] = axis[1]; this.axes[i * 3 + 2] = axis[2];
    }
  }

  linear(ix: number, iy: number, iz: number): void {
    const { a, b } = this;
    a.vx -= ix * a.im; a.vy -= iy * a.im; a.vz -= iz * a.im;
    a.wx -= (this.ray * iz - this.raz * iy) * a.ii; a.wy -= (this.raz * ix - this.rax * iz) * a.ii; a.wz -= (this.rax * iy - this.ray * ix) * a.ii;
    b.vx += ix * b.im; b.vy += iy * b.im; b.vz += iz * b.im;
    b.wx += (this.rby * iz - this.rbz * iy) * b.ii; b.wy += (this.rbz * ix - this.rbx * iz) * b.ii; b.wz += (this.rbx * iy - this.rby * ix) * b.ii;
  }
  angular(ix: number, iy: number, iz: number): void {
    const { a, b } = this;
    a.wx -= ix * a.ii; a.wy -= iy * a.ii; a.wz -= iz * a.ii;
    b.wx += ix * b.ii; b.wy += iy * b.ii; b.wz += iz * b.ii;
  }
  warm(): void {
    this.linear(this.jx, this.jy, this.jz);
    this.angular(this.mx, this.my, this.mz);
    for (let i = 0; i < 3; i++) if (this.viol[i] !== 0) {
      const l = this.lim[i]!;
      this.angular(this.axes[i * 3]! * l, this.axes[i * 3 + 1]! * l, this.axes[i * 3 + 2]! * l);
    }
  }
  solve(h: number, soft: Soft, muscle: Soft, bias: boolean): void {
    const { a, b } = this;
    if (this.torque > 0) {
      const ms = this.am * muscle.mass, max = this.torque * h, ox = this.mx, oy = this.my, oz = this.mz;
      let nx = ox - ms * (b.wx - a.wx + muscle.rate * this.ex) - muscle.leak * ox;
      let ny = oy - ms * (b.wy - a.wy + muscle.rate * this.ey) - muscle.leak * oy;
      let nz = oz - ms * (b.wz - a.wz + muscle.rate * this.ez) - muscle.leak * oz;
      const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
      if (l > max) { const s = max / l; nx *= s; ny *= s; nz *= s; }
      this.mx = nx; this.my = ny; this.mz = nz;
      this.angular(nx - ox, ny - oy, nz - oz);
    } else { this.mx = this.my = this.mz = 0; }
    for (let i = 0; i < 3; i++) {
      const v = this.viol[i]!;
      if (v === 0) continue;
      const ux = this.axes[i * 3]!, uy = this.axes[i * 3 + 1]!, uz = this.axes[i * 3 + 2]!;
      const w = (b.wx - a.wx) * ux + (b.wy - a.wy) * uy + (b.wz - a.wz) * uz, old = this.lim[i]!;
      let j = bias ? old - this.am * soft.mass * (w + soft.rate * clamp(v, -0.4, 0.4)) - soft.leak * old : old - this.am * w;
      j = v > 0 ? Math.min(j, 0) : Math.max(j, 0);
      this.lim[i] = j;
      this.angular(ux * (j - old), uy * (j - old), uz * (j - old));
    }
    const { rax, ray, raz, rbx, rby, rbz, k } = this;
    let vx = b.vx + b.wy * rbz - b.wz * rby - a.vx - a.wy * raz + a.wz * ray;
    let vy = b.vy + b.wz * rbx - b.wx * rbz - a.vy - a.wz * rax + a.wx * raz;
    let vz = b.vz + b.wx * rby - b.wy * rbx - a.vz - a.wx * ray + a.wy * rax;
    let ms = 1, leak = 0;
    if (bias) { vx += soft.rate * this.cx; vy += soft.rate * this.cy; vz += soft.rate * this.cz; ms = soft.mass; leak = soft.leak; }
    const ix = -ms * (k[0]! * vx + k[1]! * vy + k[2]! * vz) - leak * this.jx;
    const iy = -ms * (k[1]! * vx + k[3]! * vy + k[4]! * vz) - leak * this.jy;
    const iz = -ms * (k[2]! * vx + k[4]! * vy + k[5]! * vz) - leak * this.jz;
    this.jx += ix; this.jy += iy; this.jz += iz;
    this.linear(ix, iy, iz);
  }
}

/** Coefficients of a soft constraint: position feedback rate, mass scale and impulse leak. */
interface Soft { rate: number; mass: number; leak: number }
function softness(hertz: number, damping: number, h: number): Soft {
  const w = 2 * Math.PI * hertz, a1 = 2 * damping + h * w, a2 = h * w * a1, a3 = 1 / (1 + a2);
  return { rate: w / a1, mass: a2 * a3, leak: a3 };
}

/** A set of bodies that never collide with each other: one dummy, one crate, one loose limb. */
interface Cluster { bodies: Body[]; x: number; y: number; z: number; r: number; asleep: boolean; fast: number }

export class World {
  bodies: Body[] = [];
  joints: Joint[] = [];
  solids: Solid[] = [];
  contacts: Contact[] = [];
  count = 0;
  substeps = 4;
  readonly ground = new Body('machine', 0, 1, 1, 1, []);
  /** Called once per tick for each contact that closed faster than the threshold. */
  onImpact: (c: Contact) => void = () => {};
  impactSpeed = 2.6;
  private clusters = new Map<number, Cluster>();
  private near: Solid[] = [];
  private memory = new Map<number, number[]>();
  private feature = 0;
  private lastDt = 1 / 60;

  add(b: Body): Body { if (!b.group) b.group = b.id; this.bodies.push(b); return b; }
  addSolid(x: number, y: number, z: number, w: number, h: number, d: number): Solid {
    const s = { x0: x - w / 2, y0: y, z0: z - d / 2, x1: x + w / 2, y1: y + h, z1: z + d / 2 };
    this.solids.push(s);
    return s;
  }
  remove(dead: Set<Body>): void {
    for (const b of dead) b.alive = false;
    this.bodies = this.bodies.filter((b) => !dead.has(b));
    this.joints = this.joints.filter((j) => !dead.has(j.a) && !dead.has(j.b));
  }
  clear(): void { this.memory.clear(); this.bodies = []; this.joints = []; this.solids = []; this.count = 0; }
  /** Wake everything near a point so nothing hangs in the air when its support goes away. */
  wakeNear(x: number, y: number, z: number, r: number): void {
    for (const b of this.bodies) if (b.asleep && Math.abs(b.px - x) < r && Math.abs(b.py - y) < r + 1 && Math.abs(b.pz - z) < r) this.wakeGroup(b);
  }
  wakeGroup(b: Body): void {
    b.wake();
    const c = this.clusters.get(b.group);
    if (c && c.asleep) { c.asleep = false; for (const o of c.bodies) o.wake(); }
  }

  private contact(a: Body, b: Body, x: number, y: number, z: number, nx: number, ny: number, nz: number, sep: number): void {
    const old = this.memory.get(this.feature);
    let c = this.contacts[this.count];
    if (!c) { c = {} as Contact; this.contacts.push(c); }
    this.count++;
    c.a = a; c.b = b; c.nx = nx; c.ny = ny; c.nz = nz; c.sep = sep;
    c.ax = x - a.px; c.ay = y - a.py; c.az = z - a.pz;
    c.bx = x - b.px; c.by = y - b.py; c.bz = z - b.pz;
    c.mu = Math.sqrt(a.friction * b.friction);
    const aa = (c.ay * nz - c.az * ny) ** 2 + (c.az * nx - c.ax * nz) ** 2 + (c.ax * ny - c.ay * nx) ** 2;
    const bb = (c.by * nz - c.bz * ny) ** 2 + (c.bz * nx - c.bx * nz) ** 2 + (c.bx * ny - c.by * nx) ** 2;
    c.ma = a.asleep ? 0 : a.im; c.ia = a.asleep ? 0 : a.ii; c.mb = b.asleep ? 0 : b.im; c.ib = b.asleep ? 0 : b.ii;
    if (c.ma + c.mb === 0) { this.count--; return; }
    c.mass = 1 / (c.ma + c.mb + c.ia * aa + c.ib * bb);
    c.tmass = 1 / (c.ma + c.mb + c.ia * (c.ax ** 2 + c.ay ** 2 + c.az ** 2) + c.ib * (c.bx ** 2 + c.by ** 2 + c.bz ** 2));
    c.key = this.feature;
    if (old && old[4]! * nx + old[5]! * ny + old[6]! * nz > 0.95) { c.jn = old[0]!; c.tx = old[1]!; c.ty = old[2]!; c.tz = old[3]!; } else { c.jn = 0; c.tx = 0; c.ty = 0; c.tz = 0; }
    c.speed = -((a.vx + a.wy * c.az - a.wz * c.ay - b.vx - b.wy * c.bz + b.wz * c.by) * nx
      + (a.vy + a.wz * c.ax - a.wx * c.az - b.vy - b.wz * c.bx + b.wx * c.bz) * ny
      + (a.vz + a.wx * c.ay - a.wy * c.ax - b.vz - b.wx * c.by + b.wy * c.bx) * nz);
  }

  /** One sphere of body a against a box given in the frame of b (or world space for solids). */
  private sphereBox(a: Body, b: Body | null, cx: number, cy: number, cz: number, r: number, m: number,
    x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): void {
    const qx = clamp(cx, x0, x1), qy = clamp(cy, y0, y1), qz = clamp(cz, z0, z1);
    let nx = cx - qx, ny = cy - qy, nz = cz - qz, sep: number;
    let px = qx, py = qy, pz = qz;
    const d2 = nx * nx + ny * ny + nz * nz;
    if (d2 > (r + m) * (r + m)) return;
    if (d2 > 1e-10) {
      const d = Math.sqrt(d2);
      nx /= d; ny /= d; nz /= d; sep = d - r;
    } else {
      const e = [cx - x0, x1 - cx, cy - y0, y1 - cy, cz - z0, z1 - cz];
      let best = 0;
      for (let i = 1; i < 6; i++) if (e[i]! < e[best]!) best = i;
      nx = best === 0 ? -1 : best === 1 ? 1 : 0; ny = best === 2 ? -1 : best === 3 ? 1 : 0; nz = best === 4 ? -1 : best === 5 ? 1 : 0;
      sep = -e[best]! - r;
      px = cx + nx * e[best]!; py = cy + ny * e[best]!; pz = cz + nz * e[best]!;
    }
    if (!b) { this.contact(a, this.ground, px, py, pz, nx, ny, nz, sep); return; }
    b.toWorld(tmp, px, py, pz);
    rotate(tmp2, b.qx, b.qy, b.qz, b.qw, nx, ny, nz);
    this.contact(a, b, tmp[0], tmp[1], tmp[2], tmp2[0], tmp2[1], tmp2[2], sep);
  }

  private spheresVsBox(a: Body, b: Body, m: number): void {
    const p: V3 = [0, 0, 0];
    for (let i = 0; i < a.spheres.length; i += 4) {
      a.toWorld(p, a.spheres[i]!, a.spheres[i + 1]!, a.spheres[i + 2]!);
      b.toLocal(p, p[0], p[1], p[2]);
      this.feature = (a.id * 32 + (i >> 2)) * 1048576 + (b.id % 1048576);
      this.sphereBox(a, b, p[0], p[1], p[2], a.spheres[i + 3]!, m, -b.hx, -b.hy, -b.hz, b.hx, b.hy, b.hz);
    }
  }

  private pair(a: Body, b: Body, dt: number): void {
    if (a.im === 0 && b.im === 0) return;
    const m = 0.02 + dt * Math.hypot(a.vx - b.vx, a.vy - b.vy, a.vz - b.vz) + (a.kind === 'machine' || b.kind === 'machine' ? 0.15 : 0);
    const dx = a.px - b.px, dy = a.py - b.py, dz = a.pz - b.pz, r = a.rad + b.rad + m;
    if (dx * dx + dy * dy + dz * dz > r * r) return;
    if (b.solid) this.spheresVsBox(a, b, m);
    if (a.solid) this.spheresVsBox(b, a, m);
    if (a.solid || b.solid) return;
    const p: V3 = [0, 0, 0], q: V3 = [0, 0, 0];
    for (let i = 0; i < a.spheres.length; i += 4) {
      a.toWorld(p, a.spheres[i]!, a.spheres[i + 1]!, a.spheres[i + 2]!);
      const ra = a.spheres[i + 3]!;
      for (let k = 0; k < b.spheres.length; k += 4) {
        b.toWorld(q, b.spheres[k]!, b.spheres[k + 1]!, b.spheres[k + 2]!);
        const rb = b.spheres[k + 3]!, x = p[0] - q[0], y = p[1] - q[1], z = p[2] - q[2], d2 = x * x + y * y + z * z, s = ra + rb + m;
        if (d2 > s * s || d2 < 1e-9) continue;
        const d = Math.sqrt(d2), nx = x / d, ny = y / d, nz = z / d;
        this.feature = (a.id * 32 + (i >> 2)) * 1048576 + ((b.id * 32 + (k >> 2)) % 1048576);
        this.contact(a, b, q[0] + nx * rb, q[1] + ny * rb, q[2] + nz * rb, nx, ny, nz, d - ra - rb);
      }
    }
  }

  private collide(dt: number): void {
    this.count = 0;
    const cl = this.clusters;
    cl.clear();
    for (const b of this.bodies) {
      let c = cl.get(b.group);
      if (!c) { c = { bodies: [], x: 0, y: 0, z: 0, r: 0, asleep: true, fast: 0 }; cl.set(b.group, c); }
      c.bodies.push(b);
      if (!b.asleep) c.asleep = false;
    }
    const list = [...cl.values()];
    for (const c of list) {
      let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9;
      for (const b of c.bodies) {
        const r = b.rad, v = Math.hypot(b.vx, b.vy, b.vz) * dt + 0.05;
        if (v > c.fast) c.fast = v;
        x0 = Math.min(x0, b.px - r - v); x1 = Math.max(x1, b.px + r + v);
        y0 = Math.min(y0, b.py - r - v); y1 = Math.max(y1, b.py + r + v);
        z0 = Math.min(z0, b.pz - r - v); z1 = Math.max(z1, b.pz + r + v);
      }
      c.x = (x0 + x1) / 2; c.y = (y0 + y1) / 2; c.z = (z0 + z1) / 2;
      c.r = Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2;
      if (c.asleep || c.bodies[0]!.im === 0) continue;
      const near = this.near;
      near.length = 0;
      const nearId: number[] = [];
      for (const [i, s] of this.solids.entries()) if (s.x0 < x1 && s.x1 > x0 && s.y0 < y1 && s.y1 > y0 && s.z0 < z1 && s.z1 > z0) { near.push(s); nearId.push(i); }
      if (!near.length) continue;
      const p: V3 = [0, 0, 0];
      for (const b of c.bodies) {
        const m = 0.02 + dt * Math.hypot(b.vx, b.vy, b.vz);
        for (let i = 0; i < b.spheres.length; i += 4) {
          b.toWorld(p, b.spheres[i]!, b.spheres[i + 1]!, b.spheres[i + 2]!);
          const r = b.spheres[i + 3]!, rm = r + m;
          for (const [n, s] of near.entries()) {
            if (p[0] < s.x0 - rm || p[0] > s.x1 + rm || p[1] < s.y0 - rm || p[1] > s.y1 + rm || p[2] < s.z0 - rm || p[2] > s.z1 + rm) continue;
            this.feature = -((b.id * 32 + (i >> 2)) * 4096 + nearId[n]!) - 1;
            this.sphereBox(b, null, p[0], p[1], p[2], r, m, s.x0, s.y0, s.z0, s.x1, s.y1, s.z1);
          }
        }
      }
    }
    for (let i = 0; i < list.length; i++) for (let k = i + 1; k < list.length; k++) {
      const a = list[i]!, b = list[k]!;
      if (a.asleep && b.asleep) continue;
      const x = a.x - b.x, y = a.y - b.y, z = a.z - b.z, r = a.r + b.r;
      if (x * x + y * y + z * z > r * r) continue;
      const before = this.count;
      for (const p of a.bodies) for (const q of b.bodies) this.pair(p, q, dt);
      if (this.count === before || (!a.asleep && !b.asleep)) continue;
      // Something moving reached a sleeper: wake it if the touch is more than a resting one.
      const s = a.asleep ? a : b;
      let hard = false;
      for (let n = before; n < this.count; n++) if (this.contacts[n]!.speed > 0.35) hard = true;
      if (!hard) continue;
      s.asleep = false;
      for (const o of s.bodies) o.wake();
      this.count = before;
      for (const p of a.bodies) for (const q of b.bodies) this.pair(p, q, dt);
    }
  }

  private solveContacts(h: number, soft: Soft, bias: boolean): void {
    for (let i = 0; i < this.count; i++) {
      const c = this.contacts[i]!, a = c.a, b = c.b, { nx, ny, nz, ax, ay, az, bx, by, bz, ma, ia, mb, ib } = c;
      let vx = a.vx + a.wy * az - a.wz * ay - b.vx - b.wy * bz + b.wz * by;
      let vy = a.vy + a.wz * ax - a.wx * az - b.vy - b.wz * bx + b.wx * bz;
      let vz = a.vz + a.wx * ay - a.wy * ax - b.vz - b.wx * by + b.wy * bx;
      const sep = c.sep + nx * (a.dx + a.ay * az - a.az * ay - b.dx - b.ay * bz + b.az * by)
        + ny * (a.dy + a.az * ax - a.ax * az - b.dy - b.az * bx + b.ax * bz)
        + nz * (a.dz + a.ax * ay - a.ay * ax - b.dz - b.ax * by + b.ay * bx);
      const vn = vx * nx + vy * ny + vz * nz;
      let add = 0, ms = 1, leak = 0;
      if (sep > 0) add = sep / h;
      else if (bias) { add = Math.max(soft.rate * (sep + 0.004), -3); if (add > 0) add = 0; ms = soft.mass; leak = soft.leak; }
      const jn = Math.max(0, c.jn - c.mass * ms * (vn + add) - leak * c.jn), dj = jn - c.jn;
      c.jn = jn;
      let ix = nx * dj, iy = ny * dj, iz = nz * dj;
      if (jn > 0 || c.tx || c.ty || c.tz) {
        vx -= vn * nx; vy -= vn * ny; vz -= vn * nz;
        let tx = c.tx - c.tmass * vx, ty = c.ty - c.tmass * vy, tz = c.tz - c.tmass * vz;
        const l = Math.sqrt(tx * tx + ty * ty + tz * tz), max = c.mu * jn;
        if (l > max) { const s = l > 0 ? max / l : 0; tx *= s; ty *= s; tz *= s; }
        ix += tx - c.tx; iy += ty - c.ty; iz += tz - c.tz;
        c.tx = tx; c.ty = ty; c.tz = tz;
      }
      a.vx += ix * ma; a.vy += iy * ma; a.vz += iz * ma;
      a.wx += (ay * iz - az * iy) * ia; a.wy += (az * ix - ax * iz) * ia; a.wz += (ax * iy - ay * ix) * ia;
      b.vx -= ix * mb; b.vy -= iy * mb; b.vz -= iz * mb;
      b.wx -= (by * iz - bz * iy) * ib; b.wy -= (bz * ix - bx * iz) * ib; b.wz -= (bx * iy - by * ix) * ib;
    }
  }

  step(dt: number): void {
    if (dt <= 0) return;
    // Carry contact impulses over from the last tick, scaled to this one. Stacks lean over without it.
    const scale = Math.min(1.5, dt / this.lastDt);
    this.lastDt = dt;
    this.memory.clear();
    for (let i = 0; i < this.count; i++) { const c = this.contacts[i]!; if (c.jn > 0) this.memory.set(c.key, [c.jn * scale, c.tx * scale, c.ty * scale, c.tz * scale, c.nx, c.ny, c.nz]); }
    this.collide(dt);
    const h = dt / this.substeps, rate = 1 / h;
    const joint = softness(Math.min(60, rate * 0.25), 2, h), touch = softness(Math.min(30, rate * 0.25), 8, h);
    const muscle = softness(5, 1, h);
    const active = this.bodies.filter((b) => !b.asleep);
    const joints = this.joints.filter((j) => !j.broken && !j.a.asleep);
    for (const b of active) { b.dx = b.dy = b.dz = b.ax = b.ay = b.az = 0; }
    for (let s = 0; s < this.substeps; s++) {
      for (const b of active) {
        if (b.im === 0) continue;
        b.vy -= 14 * b.gravity * h;
        const l = 1 / (1 + b.drag * h), w = 1 / (1 + b.spin * h);
        b.vx *= l; b.vy *= l; b.vz *= l; b.wx *= w; b.wy *= w; b.wz *= w;
      }
      for (const j of joints) { j.prepare(); j.warm(); }
      for (let i = 0; i < this.count; i++) {
        const c = this.contacts[i]!;
        if (c.jn === 0) continue;
        const { a, b } = c, ix = c.nx * c.jn + c.tx, iy = c.ny * c.jn + c.ty, iz = c.nz * c.jn + c.tz;
        a.vx += ix * c.ma; a.vy += iy * c.ma; a.vz += iz * c.ma;
        a.wx += (c.ay * iz - c.az * iy) * c.ia; a.wy += (c.az * ix - c.ax * iz) * c.ia; a.wz += (c.ax * iy - c.ay * ix) * c.ia;
        b.vx -= ix * c.mb; b.vy -= iy * c.mb; b.vz -= iz * c.mb;
        b.wx -= (c.by * iz - c.bz * iy) * c.ib; b.wy -= (c.bz * ix - c.bx * iz) * c.ib; b.wz -= (c.bx * iy - c.by * ix) * c.ib;
      }
      for (const j of joints) j.solve(h, joint, muscle, true);
      this.solveContacts(h, touch, true);
      for (const b of active) {
        const v = b.vx * b.vx + b.vy * b.vy + b.vz * b.vz, w = b.wx * b.wx + b.wy * b.wy + b.wz * b.wz;
        if (b.im > 0 && v > 1600) { const k = 40 / Math.sqrt(v); b.vx *= k; b.vy *= k; b.vz *= k; }
        if (b.im > 0 && w > 625) { const k = 25 / Math.sqrt(w); b.wx *= k; b.wy *= k; b.wz *= k; }
        b.px += b.vx * h; b.py += b.vy * h; b.pz += b.vz * h;
        b.dx += b.vx * h; b.dy += b.vy * h; b.dz += b.vz * h;
        b.ax += b.wx * h; b.ay += b.wy * h; b.az += b.wz * h;
        const x = b.wx * h * 0.5, y = b.wy * h * 0.5, z = b.wz * h * 0.5, { qx, qy, qz, qw } = b;
        b.qx += x * qw + y * qz - z * qy; b.qy += y * qw + z * qx - x * qz; b.qz += z * qw + x * qy - y * qx; b.qw -= x * qx + y * qy + z * qz;
        const n = 1 / Math.sqrt(b.qx * b.qx + b.qy * b.qy + b.qz * b.qz + b.qw * b.qw);
        b.qx *= n; b.qy *= n; b.qz *= n; b.qw *= n;
      }
      for (const j of joints) j.solve(h, joint, muscle, false);
      this.solveContacts(h, touch, false);
    }
    for (let i = 0; i < this.count; i++) {
      const c = this.contacts[i]!;
      if (c.jn > 0 && c.speed > this.impactSpeed) this.onImpact(c);
    }
    for (const c of this.clusters.values()) {
      if (c.asleep || c.bodies[0]!.im === 0 || c.bodies[0]!.kind === 'player') continue;
      let calm = true;
      for (const b of c.bodies) {
        if (b.vx * b.vx + b.vy * b.vy + b.vz * b.vz + 0.1 * (b.wx * b.wx + b.wy * b.wy + b.wz * b.wz) > 0.06) { b.still = 0; calm = false; }
        else if ((b.still += dt) < 0.7) calm = false;
      }
      if (calm) for (const b of c.bodies) { b.asleep = true; b.vx = b.vy = b.vz = b.wx = b.wy = b.wz = 0; }
    }
  }

  /** Highest walkable surface at (x,z) that is not above top. Returns -Infinity over nothing. */
  floorAt(x: number, z: number, top: number, r = 0): number {
    let y = -Infinity;
    for (const s of this.solids) if (s.y1 <= top && s.y1 > y && x > s.x0 - r && x < s.x1 + r && z > s.z0 - r && z < s.z1 + r) y = s.y1;
    return y;
  }

  /** Nearest hit along a unit ray. Bodies in the skip group are ignored. */
  ray(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max: number, skip = -1, bodies = true): RayHit | null {
    let best = max, bs: Solid | null = null, bb: Body | null = null, ax = 0;
    const slab = (px: number, py: number, pz: number, ux: number, uy: number, uz: number,
      x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): boolean => {
      let lo = 0, hi = best, face = 0;
      const o = [px, py, pz], u = [ux, uy, uz], a = [x0, y0, z0], b = [x1, y1, z1];
      for (let i = 0; i < 3; i++) {
        if (Math.abs(u[i]!) < 1e-9) { if (o[i]! < a[i]! || o[i]! > b[i]!) return false; continue; }
        let t0 = (a[i]! - o[i]!) / u[i]!, t1 = (b[i]! - o[i]!) / u[i]!, f = -(i + 1);
        if (t0 > t1) { const t = t0; t0 = t1; t1 = t; f = i + 1; }
        if (t0 > lo) { lo = t0; face = f; }
        if (t1 < hi) hi = t1;
        if (lo > hi) return false;
      }
      if (face === 0) return false;
      best = lo; ax = face;
      return true;
    };
    for (const s of this.solids) if (slab(ox, oy, oz, dx, dy, dz, s.x0, s.y0, s.z0, s.x1, s.y1, s.z1)) { bs = s; bb = null; }
    if (bodies) {
      const p: V3 = [0, 0, 0], d: V3 = [0, 0, 0];
      for (const b of this.bodies) {
        if (b.group === skip || b.kind === 'player') continue;
        const rx = b.px - ox, ry = b.py - oy, rz = b.pz - oz, along = rx * dx + ry * dy + rz * dz, rr = Math.hypot(b.hx, b.hy, b.hz);
        if (along < -rr || along > best + rr || rx * rx + ry * ry + rz * rz - along * along > rr * rr) continue;
        b.toLocal(p, ox, oy, oz);
        rotate(d, -b.qx, -b.qy, -b.qz, b.qw, dx, dy, dz);
        if (slab(p[0], p[1], p[2], d[0], d[1], d[2], -b.hx, -b.hy, -b.hz, b.hx, b.hy, b.hz)) { bb = b; bs = null; }
      }
    }
    if (!bs && !bb) return null;
    const n: V3 = [Math.abs(ax) === 1 ? Math.sign(ax) : 0, Math.abs(ax) === 2 ? Math.sign(ax) : 0, Math.abs(ax) === 3 ? Math.sign(ax) : 0];
    if (bb) rotate(n, bb.qx, bb.qy, bb.qz, bb.qw, n[0], n[1], n[2]);
    return { t: best, x: ox + dx * best, y: oy + dy * best, z: oz + dz * best, nx: n[0], ny: n[1], nz: n[2], body: bb, solid: bs };
  }
}

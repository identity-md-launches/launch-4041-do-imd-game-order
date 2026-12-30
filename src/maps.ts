// The two yards, built from boxes. Everything solid is axis-aligned, so collision stays exact.
import { Batch, MAT, type Look } from './render.ts';
import type { World } from './physics.ts';

export type MapId = 'arena' | 'city';
export interface MapInfo { half: number; start: [number, number]; spawns: [number, number][] }
type C = readonly [number, number, number];

export const PAINT = {
  yellow: [0.95, 0.72, 0.16], blue: [0.16, 0.42, 0.72], red: [0.8, 0.26, 0.2], green: [0.3, 0.58, 0.38], white: [0.92, 0.92, 0.9], grey: [0.55, 0.58, 0.6],
} as const;
const looks: Record<string, Look> = {
  noon: { sun: [0.42, 0.8, 0.43], sunColor: [1.95, 1.8, 1.5], sky: [0.13, 0.4, 0.78], horizon: [0.62, 0.8, 0.9], ambient: [0.46, 0.56, 0.68], fog: 0.0075 },
  golden: { sun: [-0.62, 0.55, 0.56], sunColor: [2.5, 1.62, 0.9], sky: [0.2, 0.38, 0.66], horizon: [0.95, 0.72, 0.5], ambient: [0.5, 0.5, 0.6], fog: 0.009 },
  dusk: { sun: [0.66, 0.42, -0.62], sunColor: [1.7, 0.95, 0.75], sky: [0.09, 0.12, 0.28], horizon: [0.5, 0.34, 0.42], ambient: [0.4, 0.42, 0.62], fog: 0.012 },
};
export function lookFor(name: string): Look {
  const k = looks[name] ?? looks.noon!, l = Math.hypot(k.sun[0], k.sun[1], k.sun[2]);
  return { ...k, sun: [k.sun[0] / l, k.sun[1] / l, k.sun[2] / l] };
}

export class Builder {
  solids = new Batch();
  tubes = new Batch();
  world: World;
  constructor(world: World) { this.world = world; }
  /** A box standing on y. */
  box(x: number, y: number, z: number, w: number, h: number, d: number, c: C, mat = 0, solid = true): void {
    this.solids.add(x, y + h / 2, z, 0, 0, 0, 1, w / 2, h / 2, d / 2, 0, c, mat);
    if (solid) this.world.addSolid(x, y, z, w, h, d);
  }
  tube(x: number, y: number, z: number, r: number, h: number, c: C, mat = 0, solid = true): void {
    this.tubes.add(x, y + h / 2, z, 0, 0, 0, 1, r, h / 2, r, 0, c, mat);
    if (solid) this.world.addSolid(x, y, z, r * 1.7, h, r * 1.7);
  }
  wheel(x: number, y: number, z: number, r: number, w: number, alongX: boolean): void {
    const s = Math.SQRT1_2;
    this.tubes.add(x, y, z, alongX ? s : 0, 0, alongX ? 0 : s, s, r, w / 2, r, 0, [0.12, 0.12, 0.13], 0);
    this.tubes.add(x, y, z, alongX ? s : 0, 0, alongX ? 0 : s, s, r * 0.55, w / 2 + 0.015, r * 0.55, 0, [0.72, 0.74, 0.76], MAT.metal);
  }
  stairs(x: number, z: number, w: number, steps: number, rise: number, run: number, dir: 1 | -1, c: C): void {
    for (let i = 0; i < steps; i++) {
      const h = rise * (i + 1);
      this.box(x, 0, z + dir * run * (i + 0.5), w, h, run, c, MAT.concrete);
      this.box(x, h, z + dir * run * i + dir * 0.03, w, 0.012, 0.06, PAINT.yellow, 0, false);
    }
  }
  car(x: number, z: number, alongX: boolean, c: C): void {
    const L = 3.9, W = 1.75, b = (dx: number, y: number, dz: number, l: number, h: number, w: number, col: C, mat = 0, solid = false): void =>
      alongX ? this.box(x + dx, y, z + dz, l, h, w, col, mat, solid) : this.box(x + dz, y, z + dx, w, h, l, col, mat, solid);
    b(0, 0.3, 0, L, 0.5, W, c, MAT.metal, true);
    b(-0.2, 0.8, 0, 2.1, 0.52, W - 0.24, [0.14, 0.2, 0.25], MAT.metal, true);
    b(-0.2, 1.3, 0, 1.75, 0.06, W - 0.2, c, MAT.metal);
    for (const dx of [-1.1, -0.2, 0.72]) b(dx, 0.8, 0, 0.09, 0.52, W - 0.2, c, MAT.metal);
    for (const s of [-1, 1]) {
      b(L / 2, 0.5, 0.58 * s, 0.04, 0.16, 0.34, [1, 0.95, 0.75], MAT.glow);
      b(-L / 2, 0.52, 0.6 * s, 0.04, 0.12, 0.34, [0.75, 0.1, 0.08], MAT.glow);
      b((s * L) / 2, 0.28, 0, 0.12, 0.16, W, [0.2, 0.21, 0.22]);
    }
    for (const dx of [-1.2, 1.2]) for (const dz of [-0.8, 0.8]) this.wheel(alongX ? x + dx : x + dz, 0.32, alongX ? z + dz : z + dx, 0.32, 0.2, alongX);
  }
}

function arena(b: Builder): MapInfo {
  const wall: C = [0.78, 0.8, 0.78], deck: C = [0.7, 0.74, 0.75], trim: C = [0.13, 0.36, 0.42], q = Math.SQRT1_2;
  b.box(0, -1, 0, 44, 1, 44, [0.62, 0.7, 0.71], MAT.tiles);
  for (const [x, z, w, d] of [[0, -20.5, 42, 1], [0, 20.5, 42, 1], [-20.5, 0, 1, 40], [20.5, 0, 1, 40]] as const) {
    b.box(x, 0, z, w, 5.4, d, wall, MAT.concrete);
    const ix = -Math.sign(x) * 0.51, iz = -Math.sign(z) * 0.51;
    b.box(x + ix, 1, z + iz, x === 0 ? 40 : 0.03, 0.5, z === 0 ? 40 : 0.03, trim, 0, false);
    b.box(x, 5.4, z, w + 0.3, 0.2, d + 0.3, trim);
    for (let i = -16; i <= 16; i += 8) b.box(x === 0 ? i : x + ix * 0.6, 1.5, z === 0 ? i : z + iz * 0.6, 0.5, 3.9, 0.5, [0.7, 0.74, 0.74], MAT.concrete);
  }
  // Drop balcony along the north wall, reached by the tall stairs. The rail has a gap to push things through.
  b.box(-0.5, 3.95, -17.5, 27, 0.25, 5, deck, MAT.metal);
  b.box(-0.5, 3.85, -15.03, 27, 0.35, 0.1, PAINT.yellow, MAT.hazard, false);
  for (const x of [-13.6, -7, 0, 7, 12.6]) b.tube(x, 0, -15.5, 0.2, 3.95, trim);
  for (const [x, w] of [[-10.2, 7.6], [5.6, 7.8]] as const) {
    b.box(x, 5.05, -15.12, w, 0.08, 0.08, trim, 0, false);
    b.box(x, 4.65, -15.12, w, 0.05, 0.05, trim, 0, false);
    b.world.addSolid(x, 4.2, -15.12, w, 0.93, 0.08);
    for (let i = 0; i <= 5; i++) b.box(x - w / 2 + (w / 5) * i, 4.2, -15.12, 0.07, 0.9, 0.07, trim, 0, false);
  }
  b.stairs(11.2, -9.96, 3, 12, 0.35, 0.42, -1, deck);
  for (const x of [9.6, 12.8]) for (let i = 0; i < 12; i++) b.box(x, 0.35 * i, -9.96 - 0.42 * (i + 0.5), 0.12, 1, 0.42, trim);
  // Side platforms with painted fronts.
  b.box(-17.4, 0, 14.5, 5, 1.1, 7, PAINT.blue, MAT.concrete); b.box(-14.6, 0, 14.5, 0.6, 0.55, 3, deck, MAT.concrete);
  b.box(17.6, 0, 15.6, 4.6, 0.55, 5, PAINT.green, MAT.concrete); b.box(18.4, 0.55, 16.4, 3, 0.55, 3.4, PAINT.green, MAT.concrete);
  // Floor markings and a round target on the south wall.
  for (const x of [-9, 9]) b.box(x, 0, 1, 0.14, 0.008, 24, PAINT.white, 0, false);
  for (let i = 0; i < 5; i++) b.box(-9 + i * 4.5, 0, 13, 0.14, 0.008, 2, PAINT.white, 0, false);
  for (let i = 0; i < 4; i++) b.tubes.add(0, 2.9, 19.96 - i * 0.012, q, 0, 0, q, 1.7 - i * 0.42, 0.02, 1.7 - i * 0.42, 0, i % 2 ? PAINT.white : PAINT.red, 0);
  for (const x of [-12, 12]) { b.box(x, 0.02, 19.9, 2.6, 3, 0.12, [0.34, 0.38, 0.4], MAT.metal, false); b.box(x, 3.05, 19.85, 3, 0.2, 0.2, PAINT.yellow, MAT.hazard, false); }
  return { half: 20, start: [0, 14], spawns: [[-10, 6], [10, 6], [-6, -4], [6, -6], [-14, -2], [14, 2], [0, 6], [-3, -17], [5, -17]] };
}

function city(b: Builder): MapInfo {
  const walk: C = [0.74, 0.74, 0.72], stripe: C = [0.9, 0.9, 0.87], pane: C = [0.2, 0.33, 0.4], iron: C = [0.18, 0.21, 0.24], step: C = [0.6, 0.63, 0.64];
  b.box(0, -1, 0, 62, 1, 62, [0.37, 0.38, 0.4], MAT.asphalt);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box(sx * 16.5, 0, sz * 16.5, 24.6, 0.14, 24.6, walk, MAT.tiles);
  b.box(14.5, 0.14, 17.5, 15.5, 0.03, 17, [0.5, 0.66, 0.36], MAT.grass);
  for (let i = -26; i <= 26; i += 3.2) if (Math.abs(i) > 7) { b.box(0, 0, i, 0.16, 0.01, 1.6, [0.92, 0.72, 0.2], 0, false); b.box(i, 0, 0, 1.6, 0.01, 0.16, [0.92, 0.72, 0.2], 0, false); }
  for (const s of [-1, 1]) for (let i = 0; i < 7; i++) {
    b.box(-3.3 + i * 1.1, 0, s * 5.4, 0.6, 0.012, 1.7, stripe, 0, false); b.box(s * 5.4, 0, -3.3 + i * 1.1, 1.7, 0.012, 0.6, stripe, 0, false);
  }
  const house = (x: number, z: number, w: number, d: number, h: number, c: C, mat: number, roof = true): void => {
    b.box(x, 0, z, w, h, d, c, mat);
    // Windows on brick are real boxes, so the wall pattern stays plain brick.
    if (mat === MAT.brick) for (let y = 1; y + 1.2 < h; y += 1.8) for (const s of [-1, 1]) {
      for (let i = 1; i < w - 0.6; i += 1.7) {
        b.box(x - w / 2 + i + 0.2, y, z + s * (d / 2 + 0.01), 0.9, 1.1, 0.05, pane, MAT.metal, false);
        b.box(x - w / 2 + i + 0.2, y - 0.1, z + s * (d / 2 + 0.05), 1.05, 0.1, 0.14, stripe, 0, false);
      }
      for (let i = 1; i < d - 0.6; i += 1.7) {
        b.box(x + s * (w / 2 + 0.01), y, z - d / 2 + i + 0.2, 0.05, 1.1, 0.9, pane, MAT.metal, false);
        b.box(x + s * (w / 2 + 0.05), y - 0.1, z - d / 2 + i + 0.2, 0.14, 0.1, 1.05, stripe, 0, false);
      }
    }
    b.box(x, h, z, w - 0.1, 0.02, d - 0.1, [0.45, 0.47, 0.48], MAT.concrete, false);
    if (roof) for (const s of [-1, 1]) { b.box(x + s * (w / 2 - 0.12), h, z, 0.24, 0.4, d, stripe, MAT.concrete); b.box(x, h, z + s * (d / 2 - 0.12), w - 0.48, 0.4, 0.24, stripe, MAT.concrete); }
  };
  house(11, -11.3, 8.6, 9, 5.2, [0.72, 0.42, 0.33], MAT.brick, false);
  house(22.4, -10.5, 9, 9.4, 8.6, [0.8, 0.76, 0.68], MAT.windows);
  house(15.5, -23.2, 22, 9, 7, [0.52, 0.62, 0.68], MAT.windows);
  house(-12.2, -11.6, 9, 9.4, 4.2, [0.86, 0.68, 0.4], MAT.brick, false);
  house(-23, -11, 8, 10, 7.4, [0.62, 0.72, 0.68], MAT.windows);
  house(-15, -23.4, 22, 9, 9.5, [0.84, 0.8, 0.74], MAT.windows);
  house(-12.4, 11.4, 9, 8.4, 4.8, [0.58, 0.36, 0.36], MAT.brick);
  house(-23.2, 16, 8, 18, 8, [0.76, 0.6, 0.54], MAT.windows);
  house(25.2, 10.5, 5, 8, 6, [0.88, 0.84, 0.74], MAT.windows);
  // Outside stairs up to two of the roofs.
  b.stairs(-6.75, -5.2, 1.6, 12, 0.35, 0.5, -1, step); b.box(-6.75, 3.95, -13.4, 1.6, 0.25, 4.4, step, MAT.metal);
  b.stairs(5.75, -4.9, 1.6, 15, 0.347, 0.5, -1, step); b.box(5.75, 4.95, -14, 1.6, 0.25, 3.2, step, MAT.metal);
  for (const [x, y, z] of [[13, 5.22, -13], [-14, 4.22, -14], [-13, 4.82, 12]] as const) { b.box(x, y, z, 1.8, 1, 1.4, [0.66, 0.68, 0.7], MAT.metal); b.tube(x, y + 1, z, 0.45, 0.12, [0.3, 0.32, 0.34], MAT.metal, false); }
  b.box(9.5, 5.22, -9, 2.4, 0.5, 0.7, [0.62, 0.45, 0.3], MAT.wood);
  // Cars, bins, lamps, trees and benches.
  b.car(2.1, -13, false, [0.8, 0.24, 0.2]); b.car(-2.1, 12, false, [0.2, 0.48, 0.66]); b.car(13, 2.1, true, [0.92, 0.75, 0.22]); b.car(-14, -2.1, true, [0.86, 0.87, 0.86]);
  b.car(-6.4, 21, true, [0.34, 0.56, 0.42]); b.car(-12.4, 21, true, [0.62, 0.36, 0.52]); b.car(21, -2.2, true, [0.3, 0.33, 0.4]);
  for (const [x, z] of [[-17.6, -8], [16.9, -14.4], [-17.6, 13]] as const) { b.box(x, 0.14, z, 1.2, 1.1, 2, [0.2, 0.42, 0.36], MAT.metal); b.box(x, 1.24, z, 1.28, 0.08, 2.08, [0.14, 0.28, 0.25], MAT.metal, false); }
  for (const [x, z] of [[5, 8], [-5, -20], [-5, 9], [5, -20.5], [9.5, 5], [-9.5, 5.2], [20, 5], [-20, -5]] as const) {
    b.tube(x, 0.14, z, 0.07, 4.2, iron);
    const ix = Math.abs(x) <= 5.1 ? -Math.sign(x) * 0.5 : 0, iz = Math.abs(x) <= 5.1 ? 0 : -Math.sign(z) * 0.5;
    b.box(x + ix, 4.3, z + iz, ix ? 1.1 : 0.18, 0.09, iz ? 1.1 : 0.18, iron, 0, false); b.box(x + ix * 1.6, 4.22, z + iz * 1.6, 0.36, 0.09, 0.36, [1, 0.93, 0.74], MAT.glow, false);
  }
  for (const [x, z, s] of [[10, 22, 1], [18, 13, 1.15], [20.5, 23, 0.95], [8.5, 11.6, 0.9]] as const) {
    b.tube(x, 0.14, z, 0.16 * s, 1.9 * s, [0.44, 0.33, 0.25]);
    b.box(x, 1.8 * s, z, 2.1 * s, 1.2 * s, 2.1 * s, [0.36, 0.56, 0.3], MAT.grass); b.box(x + 0.2, 2.9 * s, z - 0.1, 1.4 * s, 0.9 * s, 1.4 * s, [0.42, 0.62, 0.33], MAT.grass, false);
  }
  for (const [x, z] of [[12.2, 19.6], [15.8, 10.6]] as const) { b.box(x, 0.45, z, 1.8, 0.1, 0.5, [0.66, 0.46, 0.28], MAT.wood); b.box(x - 0.7, 0.14, z, 0.1, 0.32, 0.45, iron); b.box(x + 0.7, 0.14, z, 0.1, 0.32, 0.45, iron); }
  // Edge of the block.
  for (const [x, z, w, d] of [[0, -28.7, 58.4, 1], [0, 28.7, 58.4, 1], [-28.7, 0, 1, 56.4], [28.7, 0, 1, 56.4]] as const) {
    b.box(x, 0, z, w, 3.4, d, [0.66, 0.66, 0.64], MAT.concrete); b.box(x, 3.4, z, w + 0.2, 0.14, d + 0.2, stripe, 0);
    if (x === 0) b.box(0, 0.5, z - Math.sign(z) * 0.52, 8, 1, 0.05, PAINT.yellow, MAT.hazard, false); else b.box(x - Math.sign(x) * 0.52, 0.5, 0, 0.05, 1, 8, PAINT.yellow, MAT.hazard, false);
  }
  return { half: 28, start: [0, 16], spawns: [[0, 0], [-2, -8], [2, 8], [10, 1], [-10, -1], [14, 16], [-5, 6], [5, -6], [18, 2], [-18, 0], [10, 10]] };
}

export function buildMap(id: MapId, b: Builder): MapInfo { return id === 'city' ? city(b) : arena(b); }

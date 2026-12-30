// Small vector and quaternion helpers. Everything here is allocation-light because it runs
// several thousand times per frame.
export type V3 = [number, number, number];
export type Q4 = [number, number, number, number];

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const rand = (lo = 1, hi?: number): number => (hi === undefined ? Math.random() * lo : lo + Math.random() * (hi - lo));
export const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)] as T;
export const wrapAngle = (a: number): number => {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
};
export const approach = (v: number, target: number, step: number): number =>
  v < target ? Math.min(v + step, target) : Math.max(v - step, target);

/** Rotate (x,y,z) by a quaternion and write the result to out. */
export function rotate(out: V3, qx: number, qy: number, qz: number, qw: number, x: number, y: number, z: number): V3 {
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  out[0] = x + qw * tx + qy * tz - qz * ty;
  out[1] = y + qw * ty + qz * tx - qx * tz;
  out[2] = z + qw * tz + qx * ty - qy * tx;
  return out;
}

export function qMul(a: Q4, b: Q4): Q4 {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

export function qAxis(x: number, y: number, z: number, angle: number): Q4 {
  const s = Math.sin(angle / 2);
  return [x * s, y * s, z * s, Math.cos(angle / 2)];
}

/** Camera style orientation: yaw about Y, then pitch about X, then roll about Z. */
export const qEuler = (yaw: number, pitch: number, roll = 0): Q4 =>
  qMul(qMul(qAxis(0, 1, 0, yaw), qAxis(1, 0, 0, pitch)), qAxis(0, 0, 1, roll));

export function perspective(fovY: number, aspect: number, near: number, far: number): Float32Array {
  const f = 1 / Math.tan(fovY / 2), m = new Float32Array(16);
  m[0] = f / aspect; m[5] = f; m[10] = (far + near) / (near - far); m[11] = -1; m[14] = (2 * far * near) / (near - far);
  return m;
}

export function ortho(w: number, h: number, near: number, far: number): Float32Array {
  const m = new Float32Array(16);
  m[0] = 1 / w; m[5] = 1 / h; m[10] = -2 / (far - near); m[14] = -(far + near) / (far - near); m[15] = 1;
  return m;
}

/** View matrix of a camera at p with orientation q, looking down its own -Z. */
export function viewMatrix(p: V3, q: Q4): Float32Array {
  const x: V3 = [0, 0, 0], y: V3 = [0, 0, 0], z: V3 = [0, 0, 0], m = new Float32Array(16);
  rotate(x, q[0], q[1], q[2], q[3], 1, 0, 0);
  rotate(y, q[0], q[1], q[2], q[3], 0, 1, 0);
  rotate(z, q[0], q[1], q[2], q[3], 0, 0, 1);
  for (let i = 0; i < 3; i++) { m[i * 4] = x[i]!; m[i * 4 + 1] = y[i]!; m[i * 4 + 2] = z[i]!; }
  m[12] = -(x[0] * p[0] + x[1] * p[1] + x[2] * p[2]);
  m[13] = -(y[0] * p[0] + y[1] * p[1] + y[2] * p[2]);
  m[14] = -(z[0] * p[0] + z[1] * p[1] + z[2] * p[2]);
  m[15] = 1;
  return m;
}

export function mat4Mul(a: Float32Array, b: Float32Array): Float32Array {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += a[k * 4 + r]! * b[c * 4 + k]!;
    o[c * 4 + r] = s;
  }
  return o;
}

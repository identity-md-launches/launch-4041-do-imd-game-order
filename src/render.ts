// WebGL2 renderer. The whole yard is drawn with instanced rounded boxes and cylinders, one shadow
// map, procedural surface patterns in the fragment shader, instanced decals and one particle batch.
import { mat4Mul, ortho, perspective, viewMatrix, qEuler, rotate, type Q4, type V3 } from './math.ts';

/** Surface patterns, drawn by the fragment shader. */
export const MAT = { plain: 0, concrete: 1, asphalt: 2, brick: 3, windows: 4, wood: 5, hazard: 6, grass: 7, dummy: 8, metal: 9, tiles: 10, glow: 11, face: 12, ring: 13 } as const;

const STRIDE = 17;
/** A growable list of box instances: position, orientation, half size, corner radius, colour, pattern, bruise, stain. */
export class Batch {
  data = new Float32Array(STRIDE * 256);
  n = 0;
  add(px: number, py: number, pz: number, qx: number, qy: number, qz: number, qw: number, hx: number, hy: number, hz: number, r: number,
    c: readonly number[], mat = 0, bruise = 0, stain = 0): void {
    if ((this.n + 1) * STRIDE > this.data.length) { const d = new Float32Array(this.data.length * 2); d.set(this.data); this.data = d; }
    const d = this.data;
    let i = this.n++ * STRIDE;
    d[i++] = px; d[i++] = py; d[i++] = pz; d[i++] = qx; d[i++] = qy; d[i++] = qz; d[i++] = qw;
    d[i++] = hx; d[i++] = hy; d[i++] = hz; d[i++] = r; d[i++] = c[0]!; d[i++] = c[1]!; d[i++] = c[2]!;
    d[i++] = mat; d[i++] = bruise; d[i] = stain;
  }
}

export interface Look { sun: V3; sunColor: V3; sky: V3; horizon: V3; ambient: V3; fog: number }
export interface Camera { p: V3; q: Q4; fov: number }
export interface Frame {
  camera: Camera; look: Look; time: number;
  boxes: Batch; tubes: Batch; toolBoxes: Batch; toolTubes: Batch;
  decals: Float32Array; decalCount: number; parts: Float32Array; partCount: number;
}
/** Floats per decal and per particle in the buffers above. */
export const DECAL = 13;
export const PART = 9;

const LIGHT = `
uniform vec3 uSun, uSunColor, uSky, uHorizon, uAmbient, uEye; uniform float uFog;
uniform highp sampler2DShadow uShadow; uniform mat4 uLight;
float shade(vec3 p, vec3 n){
  vec4 s = uLight * vec4(p + n * 0.05, 1.0); vec3 c = s.xyz * 0.5 + 0.5;
  if(any(lessThan(c, vec3(0.001))) || any(greaterThan(c, vec3(0.999)))) return 1.0;
  float t = 1.0 / float(textureSize(uShadow, 0).x), r = 0.0;
  for(int x = -1; x <= 1; x++) for(int y = -1; y <= 1; y++) r += texture(uShadow, vec3(c.xy + vec2(x, y) * t, c.z - 0.0006));
  return r / 9.0;
}
vec3 light(vec3 albedo, vec3 p, vec3 n, float gloss){
  float d = max(dot(n, uSun), 0.0), s = d > 0.0 ? shade(p, n) : 0.0;
  vec3 v = normalize(uEye - p), h = normalize(v + uSun);
  vec3 amb = mix(uAmbient * vec3(0.62, 0.58, 0.55), uAmbient, n.y * 0.5 + 0.5);
  vec3 c = albedo * (amb + uSunColor * d * s) + uSunColor * s * gloss * pow(max(dot(n, h), 0.0), 40.0);
  float f = 1.0 - exp(-pow(length(uEye - p) * uFog, 1.6));
  return mix(c, uHorizon, f);
}
vec3 tone(vec3 c){ c = c * (1.0 + c * 0.16) / (1.0 + c * 0.46); return pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2)); }
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
`;

const BOX_VS = `#version 300 es
layout(location=0) in vec3 aCorner; layout(location=1) in vec3 aNormal;
layout(location=2) in vec3 iPos; layout(location=3) in vec4 iRot; layout(location=4) in vec4 iHalf; layout(location=5) in vec3 iColor; layout(location=6) in vec3 iMat;
uniform mat4 uViewProj; uniform float uTube;
out vec3 vWorld, vNormal, vLocal, vColor, vLN; flat out vec3 vMat; flat out vec3 vHalf;
vec3 turn(vec4 q, vec3 v){ return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
void main(){
  vec3 l = uTube > 0.5 ? aCorner * iHalf.xyz : aCorner * (iHalf.xyz - iHalf.w) + aNormal * iHalf.w;
  vLocal = l; vLN = aNormal; vWorld = iPos + turn(iRot, l); vNormal = turn(iRot, aNormal); vColor = iColor; vMat = iMat; vHalf = iHalf.xyz;
  gl_Position = uViewProj * vec4(vWorld, 1.0);
}`;

const BOX_FS = `#version 300 es
precision highp float;
in vec3 vWorld, vNormal, vLocal, vColor, vLN; flat in vec3 vMat; flat in vec3 vHalf; out vec4 o;
uniform float uTime;
${LIGHT}
float line(float x, float w){ float f = fwidth(x) + 1e-5, d = abs(fract(x - 0.5) - 0.5); return 1.0 - smoothstep(w, w + f * 1.5, d); }
void main(){
  vec3 n = normalize(vNormal), a = vColor, an = abs(vLN); int m = int(vMat.x + 0.5); float gloss = 0.03;
  vec2 uv = abs(n.y) > 0.6 ? vWorld.xz : (abs(n.x) > abs(n.z) ? vWorld.zy : vWorld.xy);
  vec2 lv = an.y > 0.6 ? vLocal.xz : (an.x > an.z ? vLocal.zy : vLocal.xy);
  float far = smoothstep(14.0, 46.0, length(uEye - vWorld));
  if(m == 1){ a *= 0.93 + 0.1 * noise(uv * 2.3) + 0.05 * noise(uv * 19.0) * (1.0 - far); }
  else if(m == 2){ a *= 0.86 + 0.16 * noise(uv * 1.1) + 0.18 * (hash(floor(uv * 34.0)) - 0.5) * (1.0 - far); }
  else if(m == 3){ vec2 b = uv * vec2(1.9, 4.6); b.x += 0.5 * mod(floor(b.y), 2.0); float g = max(line(b.x, 0.03), line(b.y, 0.05)) * (1.0 - far);
    a *= 0.86 + 0.24 * hash(floor(b)); a = mix(a, vec3(0.62, 0.58, 0.52), g * 0.55); }
  else if(m == 4){ if(abs(n.y) < 0.5){ vec2 w = uv / vec2(1.7, 1.75), c = fract(w); float inside = step(0.2, c.x) * step(c.x, 0.8) * step(0.26, c.y) * step(c.y, 0.8);
      float mull = step(0.47, c.x) * step(c.x, 0.53); float lit = hash(floor(w));
      vec3 glass = mix(vec3(0.09, 0.17, 0.23), vec3(0.26, 0.42, 0.5), lit * 0.8 + 0.2 * c.y);
      float sill = step(0.17, c.x) * step(c.x, 0.83) * step(0.2, c.y) * step(c.y, 0.26);
      a = mix(a * (0.94 + 0.08 * noise(uv * 3.0)), glass, inside * (1.0 - mull)); a = mix(a, vec3(0.86), sill * 0.8); gloss = 0.03 + inside * 0.25; }
    else a = vec3(0.36, 0.37, 0.38) * (0.9 + 0.2 * noise(uv * 3.0)); }
  else if(m == 5){ vec2 h = an.y > 0.6 ? vHalf.xz : (an.x > an.z ? vHalf.zy : vHalf.xy); vec2 e = h - abs(lv);
    float frame = 1.0 - step(0.075, min(e.x, e.y)); float brace = 1.0 - step(0.06, abs(lv.x / h.x - lv.y / h.y) * h.x * 0.7);
    a *= 0.72 + 0.12 * noise(lv * vec2(3.0, 30.0)) - 0.12 * line(lv.x * 5.0, 0.04); a = mix(a, vColor * (0.98 + 0.12 * noise(lv.yx * vec2(4.0, 40.0))), max(frame, brace)); }
  else if(m == 6){ float s = fract((uv.x + uv.y) * 1.3); a = mix(vec3(0.96, 0.7, 0.05), vec3(0.09), smoothstep(0.5, 0.5 + fwidth(s), s)); }
  else if(m == 7){ a *= 0.8 + 0.25 * noise(uv * 1.7) + 0.2 * noise(uv * 11.0) * (1.0 - far); }
  else if(m == 8 || m == 12){ a *= 0.95 + 0.08 * noise(lv * 60.0) * (1.0 - far);
    if(vHalf.x > 0.18 && vLN.z > 0.5){ float r = length(vLocal.xy - vec2(0.0, 0.03)); float q = step(0.0, vLocal.x) == step(0.0, vLocal.y - 0.03) ? 1.0 : 0.0;
      if(r < 0.085) a = mix(vec3(0.95), vec3(0.06), q); if(r > 0.085 && r < 0.1) a = vec3(0.06); }
    if(m == 12 && vLN.z > 0.5){ vec2 f = vLocal.xy; f.x = abs(f.x); float ex = min(abs(f.x - 0.062 + (f.y - 0.03)), abs(f.x - 0.062 - (f.y - 0.03)));
      if(ex < 0.011 && abs(f.x - 0.062) < 0.03) a = vec3(0.07); if(abs(f.y + 0.075) < 0.008 && f.x < 0.05) a = vec3(0.07); }
    if(m == 12 && vLN.x * vLN.x > 0.5){ float r = length(vLocal.zy); if(r < 0.055) a = mix(vec3(0.95), vec3(0.06), step(0.0, vLocal.z * vLocal.y)); }
    a = mix(a, a * vec3(0.52, 0.36, 0.6), vMat.y * 0.75 * smoothstep(0.25, 0.75, noise(lv * 14.0 + vHalf.xy * 91.0) + vMat.y * 0.35));
    float st = noise(lv * 17.0 + vHalf.yz * 57.0) + 0.4 * noise(lv * 45.0); if(vMat.z > 0.01) { float k = smoothstep(1.12 - vMat.z, 1.2 - vMat.z, st); a = mix(a, vec3(0.5, 0.015, 0.03), k); gloss = mix(0.05, 0.4, k); } }
  else if(m == 9){ a *= 0.9 + 0.12 * noise(lv * vec2(2.0, 50.0)); gloss = 0.35; }
  else if(m == 10){ float g = max(line(uv.x * 0.5, 0.006), line(uv.y * 0.5, 0.006)); a *= 0.95 + 0.07 * noise(uv * 1.3) + 0.04 * hash(floor(uv * 0.5)); a = mix(a, a * 0.72, g * (1.0 - far * 0.6)); gloss = 0.05; }
  if(m == 11){ o = vec4(tone(a * (1.5 + 0.2 * sin(uTime * 5.0))), 1.0); return; }
  if(m == 13){ float r = length(vLocal.xz) / vHalf.x; float k = smoothstep(0.8, 0.84, r); if(k < 0.5 && fract((vLocal.x + vLocal.z) * 1.2 + uTime * 0.4) > 0.25) discard; a = mix(a * 0.9, a * 1.3, k); }
  o = vec4(tone(light(a * a, vWorld, n, gloss)), 1.0);
}`;

const DEPTH_FS = `#version 300 es
precision mediump float; void main(){}`;

const SKY_VS = `#version 300 es
out vec2 v; void main(){ v = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0); gl_Position = vec4(v, 0.99999, 1.0); }`;
const SKY_FS = `#version 300 es
precision highp float; in vec2 v; out vec4 o; uniform mat3 uCam; uniform vec2 uTan;
${LIGHT}
void main(){ vec3 d = normalize(uCam * vec3(v * uTan, -1.0)); float h = max(d.y, 0.0); vec3 c = mix(uHorizon, uSky, pow(h, 0.55));
  vec2 p = d.xz / (h + 0.18) * 1.6; float cl = smoothstep(0.52, 0.8, noise(p) * 0.6 + noise(p * 2.3) * 0.3 + noise(p * 5.1) * 0.12); c = mix(c, vec3(1.0, 0.98, 0.95), cl * 0.55 * smoothstep(0.02, 0.25, h));
  c += uSunColor * (pow(max(dot(d, uSun), 0.0), 600.0) * 2.0 + pow(max(dot(d, uSun), 0.0), 12.0) * 0.08); o = vec4(tone(c), 1.0); }`;

// Decals: a quad on a surface with a procedural blot, or a scorch mark.
const DECAL_VS = `#version 300 es
layout(location=0) in vec2 aQuad; layout(location=1) in vec3 iPos; layout(location=2) in vec3 iNormal; layout(location=3) in vec2 iSize; layout(location=4) in float iSeed; layout(location=5) in vec4 iColor;
uniform mat4 uViewProj; out vec2 v; out vec3 vWorld; flat out vec3 vN; flat out float vSeed; flat out vec4 vColor;
void main(){ vec3 n = normalize(iNormal), t = normalize(abs(n.y) > 0.9 ? cross(n, vec3(1, 0, 0)) : cross(vec3(0, 1, 0), n)), b = cross(n, t);
  float a = iSeed * 6.283; vec2 r = abs(n.y) > 0.9 ? vec2(aQuad.x * cos(a) - aQuad.y * sin(a), aQuad.x * sin(a) + aQuad.y * cos(a)) : aQuad;
  v = aQuad; vN = n; vSeed = iSeed; vColor = iColor; vWorld = iPos + n * (0.006 + 0.008 * fract(iSeed * 13.7)) + (t * r.x * iSize.x + b * r.y * iSize.y);
  gl_Position = uViewProj * vec4(vWorld, 1.0); }`;
const DECAL_FS = `#version 300 es
precision highp float; in vec2 v; in vec3 vWorld; flat in vec3 vN; flat in float vSeed; flat in vec4 vColor; out vec4 o;
${LIGHT}
void main(){ float r = length(v), a = atan(v.y, v.x); vec2 s = vec2(vSeed * 71.0, vSeed * 37.0);
  float edge = 0.52 + 0.2 * noise(vec2(cos(a), sin(a)) * 2.2 + s) + 0.2 * noise(vec2(cos(a), sin(a)) * 5.0 + s.yx);
  float k = 1.0 - smoothstep(edge - 0.05, edge, r); k = max(k, step(0.72, noise(v * 9.0 + s)) * (1.0 - smoothstep(0.75, 1.0, r)));
  if(vColor.a < 0.0){ k = (1.0 - smoothstep(0.2, 1.0, r + 0.25 * noise(v * 6.0 + s))) * 0.85; o = vec4(tone(light(vColor.rgb, vWorld, vN, 0.0)), k * -vColor.a); return; }
  if(k < 0.02) discard; float rim = smoothstep(edge - 0.2, edge, r);
  o = vec4(tone(light(vColor.rgb * mix(1.0, 0.7, rim), vWorld, vN, 0.5)), k * min(vColor.a, 0.96)); }`;

const PART_VS = `#version 300 es
layout(location=0) in vec2 aQuad; layout(location=1) in vec3 iPos; layout(location=2) in float iSize; layout(location=3) in vec4 iColor; layout(location=4) in float iKind;
uniform mat4 uViewProj; uniform vec3 uRight, uUp; out vec2 v; out vec4 c; flat out float k;
void main(){ v = aQuad; c = iColor; k = iKind; gl_Position = uViewProj * vec4(iPos + (uRight * aQuad.x + uUp * aQuad.y) * iSize, 1.0); }`;
// Kind 0 is a hard blob, 1 is soft smoke, 2 adds light, 3 is a square shred of foam.
const PART_FS = `#version 300 es
precision mediump float; in vec2 v; in vec4 c; flat in float k; out vec4 o;
void main(){ float r = length(v); float a = k < 0.5 ? 1.0 - smoothstep(0.8, 1.0, r) : k > 2.5 ? 1.0 : pow(max(1.0 - r, 0.0), 1.3); if(a < 0.01) discard;
  float l = k < 0.5 || k > 2.5 ? 0.8 + 0.35 * v.y : 1.0; a *= c.a; o = vec4(c.rgb * l * a, k > 1.5 && k < 2.5 ? 0.0 : a); }`;

interface Prog { p: WebGLProgram; u: Record<string, WebGLUniformLocation | null> }
interface Mesh { vao: WebGLVertexArrayObject; inst: WebGLBuffer; count: number; size: number }

export class Renderer {
  gl: WebGL2RenderingContext;
  canvas: HTMLCanvasElement;
  scale = 1;
  drawn = 0;
  private box: Prog; private depth: Prog; private sky: Prog; private decal: Prog; private part: Prog;
  private round: Mesh; private tube: Mesh; private decalMesh: Mesh; private partMesh: Mesh; private statics: Mesh; private staticCount = 0;
  private shadow: WebGLFramebuffer; private shadowTex: WebGLTexture; private shadowSize: number;
  private empty: WebGLVertexArrayObject;

  constructor(canvas: HTMLCanvasElement, small: boolean) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL2 is not available');
    this.gl = gl; this.canvas = canvas; this.shadowSize = small ? 1024 : 2048;
    this.box = this.program(BOX_VS, BOX_FS); this.depth = this.program(BOX_VS, DEPTH_FS); this.sky = this.program(SKY_VS, SKY_FS);
    this.decal = this.program(DECAL_VS, DECAL_FS); this.part = this.program(PART_VS, PART_FS);
    const layout = [3, 4, 4, 3, 3];
    this.round = this.mesh(roundedCube(3), layout); this.statics = this.mesh(roundedCube(1), layout); this.tube = this.mesh(cylinder(20), layout);
    const quad = { v: new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]), i: new Uint16Array([0, 1, 2, 0, 2, 3]) };
    this.decalMesh = this.mesh(quad, [3, 3, 2, 1, 4], 1); this.partMesh = this.mesh(quad, [3, 1, 4, 1], 1);
    this.empty = gl.createVertexArray()!;
    this.shadowTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, this.shadowSize, this.shadowSize);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.LINEAR);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
    this.shadow = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadow);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.shadowTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  private program(vs: string, fs: string): Prog {
    const gl = this.gl, p = gl.createProgram()!;
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('Shader: ' + gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('Link: ' + gl.getProgramInfoLog(p));
    const u: Prog['u'] = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) as number;
    for (let i = 0; i < n; i++) { const name = gl.getActiveUniform(p, i)!.name; u[name] = gl.getUniformLocation(p, name); }
    return { p, u };
  }

  private mesh(m: { v: Float32Array; i: Uint16Array }, inst: number[], attrs = 2): Mesh {
    const gl = this.gl, vao = gl.createVertexArray()!, size = attrs === 2 ? 3 : 2;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, m.v, gl.STATIC_DRAW);
    for (let i = 0; i < attrs; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, size, gl.FLOAT, false, size * attrs * 4, i * size * 4); }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.i, gl.STATIC_DRAW);
    const b = gl.createBuffer()!, stride = inst.reduce((p, q) => p + q, 0) * 4;
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    let off = 0;
    inst.forEach((n, i) => { const a = attrs + i; gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, n, gl.FLOAT, false, stride, off); gl.vertexAttribDivisor(a, 1); off += n * 4; });
    gl.bindVertexArray(null);
    return { vao, inst: b, count: m.i.length, size: 0 };
  }

  private upload(m: Mesh, data: Float32Array, floats: number): void {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, m.inst);
    if (floats > m.size) { m.size = Math.max(floats, data.length); gl.bufferData(gl.ARRAY_BUFFER, m.size * 4, gl.DYNAMIC_DRAW); }
    if (floats) gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, floats);
  }
  private draw(m: Mesh, n: number): void {
    if (!n) return;
    this.gl.bindVertexArray(m.vao);
    this.gl.drawElementsInstanced(this.gl.TRIANGLES, m.count, this.gl.UNSIGNED_SHORT, 0, n);
    this.drawn++;
  }

  /** Boxes that never move, uploaded once per map. */
  setStatics(b: Batch): void { this.staticCount = b.n; this.statics.size = 0; this.upload(this.statics, b.data, b.n * STRIDE); }

  resize(width: number, height: number, ratio: number): void {
    const w = Math.max(1, Math.round(width * ratio * this.scale)), h = Math.max(1, Math.round(height * ratio * this.scale));
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
  }

  render(f: Frame): void {
    const gl = this.gl, { camera: cam, look } = f, w = this.canvas.width, h = this.canvas.height;
    this.drawn = 0;
    const aspect = w / h, view = viewMatrix(cam.p, cam.q), fov = aspect < 1 ? Math.min(1.75, cam.fov * (1 + (1 - aspect) * 0.45)) : cam.fov;
    const proj = perspective(fov, aspect, 0.04, 220), vp = mat4Mul(proj, view);
    // The shadow box follows the camera and snaps to texels so edges do not crawl.
    const yaw = Math.atan2(look.sun[0], look.sun[2]), pitch = Math.asin(look.sun[1]), lq = qEuler(yaw, -pitch), span = 26, ahead: V3 = [0, 0, 0];
    rotate(ahead, cam.q[0], cam.q[1], cam.q[2], cam.q[3], 0, 0, -1);
    const al = Math.hypot(ahead[0], ahead[2]) || 1, focus: V3 = [cam.p[0] + (ahead[0] / al) * span * 0.62, 0, cam.p[2] + (ahead[2] / al) * span * 0.62];
    const texel = (span * 2) / this.shadowSize, lv: V3 = [0, 0, 0];
    rotate(lv, -lq[0], -lq[1], -lq[2], lq[3], focus[0], focus[1], focus[2]);
    lv[0] = Math.round(lv[0] / texel) * texel; lv[1] = Math.round(lv[1] / texel) * texel;
    rotate(lv, lq[0], lq[1], lq[2], lq[3], lv[0], lv[1], lv[2]);
    const lvp = mat4Mul(ortho(span, span, 1, 120), viewMatrix([lv[0] + look.sun[0] * 60, lv[1] + look.sun[1] * 60, lv[2] + look.sun[2] * 60], lq));

    this.upload(this.round, f.boxes.data, f.boxes.n * STRIDE);
    this.upload(this.tube, f.tubes.data, f.tubes.n * STRIDE);
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE); gl.disable(gl.BLEND); gl.depthMask(true);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadow);
    gl.viewport(0, 0, this.shadowSize, this.shadowSize);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.5, 3);
    gl.useProgram(this.depth.p);
    gl.uniformMatrix4fv(this.depth.u.uViewProj!, false, lvp);
    const scene = (p: Prog): void => {
      gl.uniform1f(p.u.uTube!, 0); this.draw(this.statics, this.staticCount); this.draw(this.round, f.boxes.n);
      gl.uniform1f(p.u.uTube!, 1); this.draw(this.tube, f.tubes.n);
    };
    scene(this.depth);
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.clear(gl.DEPTH_BUFFER_BIT | gl.COLOR_BUFFER_BIT);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);

    const lit = (p: Prog, m: Float32Array): void => {
      gl.useProgram(p.p);
      const u = p.u;
      if (u.uViewProj) gl.uniformMatrix4fv(u.uViewProj, false, m);
      if (u.uLight) gl.uniformMatrix4fv(u.uLight, false, lvp);
      if (u.uShadow) gl.uniform1i(u.uShadow, 0);
      if (u.uSun) gl.uniform3fv(u.uSun, look.sun);
      if (u.uSunColor) gl.uniform3fv(u.uSunColor, look.sunColor);
      if (u.uSky) gl.uniform3fv(u.uSky, look.sky);
      if (u.uHorizon) gl.uniform3fv(u.uHorizon, look.horizon);
      if (u.uAmbient) gl.uniform3fv(u.uAmbient, look.ambient);
      if (u.uEye) gl.uniform3fv(u.uEye, cam.p);
      if (u.uFog) gl.uniform1f(u.uFog, look.fog);
      if (u.uTime) gl.uniform1f(u.uTime, f.time);
    };
    lit(this.box, vp);
    scene(this.box);

    lit(this.sky, vp);
    const m3 = new Float32Array([view[0]!, view[4]!, view[8]!, view[1]!, view[5]!, view[9]!, view[2]!, view[6]!, view[10]!]);
    gl.uniformMatrix3fv(this.sky.u.uCam!, false, m3);
    gl.uniform2f(this.sky.u.uTan!, Math.tan(fov / 2) * aspect, Math.tan(fov / 2));
    gl.depthFunc(gl.LEQUAL); gl.bindVertexArray(this.empty); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.depthFunc(gl.LESS);

    gl.enable(gl.BLEND); gl.depthMask(false); gl.disable(gl.CULL_FACE);
    if (f.decalCount) {
      this.upload(this.decalMesh, f.decals, f.decalCount * DECAL);
      lit(this.decal, vp);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE);
      gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-1, -2);
      this.draw(this.decalMesh, f.decalCount);
      gl.disable(gl.POLYGON_OFFSET_FILL);
    }
    if (f.partCount) {
      this.upload(this.partMesh, f.parts, f.partCount * PART);
      gl.useProgram(this.part.p);
      gl.uniformMatrix4fv(this.part.u.uViewProj!, false, vp);
      gl.uniform3f(this.part.u.uRight!, view[0]!, view[4]!, view[8]!); gl.uniform3f(this.part.u.uUp!, view[1]!, view[5]!, view[9]!);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      this.draw(this.partMesh, f.partCount);
    }
    gl.disable(gl.BLEND); gl.depthMask(true); gl.enable(gl.CULL_FACE);
    // The held tool is drawn last over a cleared depth buffer so walls never cut into it.
    if (f.toolBoxes.n + f.toolTubes.n) {
      gl.clear(gl.DEPTH_BUFFER_BIT);
      lit(this.box, mat4Mul(perspective(0.95, aspect, 0.02, 10), view));
      this.upload(this.round, f.toolBoxes.data, f.toolBoxes.n * STRIDE); this.upload(this.tube, f.toolTubes.data, f.toolTubes.n * STRIDE);
      gl.uniform1f(this.box.u.uTube!, 0); this.draw(this.round, f.toolBoxes.n);
      gl.uniform1f(this.box.u.uTube!, 1); this.draw(this.tube, f.toolTubes.n);
    }
  }
}

/** Unit cube whose corners can be rounded per instance: each vertex keeps its corner and its normal apart. */
function roundedCube(seg: number): { v: Float32Array; i: Uint16Array } {
  const v: number[] = [], idx: number[] = [], line: [number, number][] = [];
  if (seg === 1) line.push([-1, 0], [1, 0]);
  else { for (let k = 0; k < seg; k++) line.push([-1, 1 - k / (seg - 1)]); for (let k = 0; k < seg; k++) line.push([1, k / (seg - 1)]); }
  for (let f = 0; f < 6; f++) {
    const ax = f >> 1, s = f & 1 ? 1 : -1, u = (ax + 1) % 3, w = (ax + 2) % 3, base = v.length / 6, n = line.length;
    for (const [cw, bw] of line) for (const [cu, bu] of line) {
      const c = [0, 0, 0], d = [0, 0, 0];
      c[ax] = s; c[u] = cu; c[w] = cw;
      const du = cu * Math.tan((bu * Math.PI) / 4), dw = cw * Math.tan((bw * Math.PI) / 4), l = Math.hypot(1, du, dw);
      d[ax] = s / l; d[u] = du / l; d[w] = dw / l;
      v.push(c[0]!, c[1]!, c[2]!, d[0]!, d[1]!, d[2]!);
    }
    for (let y = 0; y < n - 1; y++) for (let x = 0; x < n - 1; x++) {
      const a = base + y * n + x, b = a + 1, c = a + n, d = c + 1;
      if (s > 0) idx.push(a, b, d, a, d, c); else idx.push(a, d, b, a, c, d);
    }
  }
  return { v: new Float32Array(v), i: new Uint16Array(idx) };
}

function cylinder(n: number): { v: Float32Array; i: Uint16Array } {
  const v: number[] = [], idx: number[] = [];
  for (let k = 0; k <= n; k++) {
    const a = (k / n) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    v.push(c, -1, s, c, 0, s, c, 1, s, c, 0, s, c, 1, s, 0, 1, 0, c, -1, s, 0, -1, 0);
  }
  const top = v.length / 6;
  v.push(0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0);
  for (let k = 0; k < n; k++) {
    const a = k * 4, b = a + 4;
    idx.push(a, a + 1, b + 1, a, b + 1, b, a + 2, top, b + 2, a + 3, b + 3, top + 1);
  }
  return { v: new Float32Array(v), i: new Uint16Array(idx) };
}

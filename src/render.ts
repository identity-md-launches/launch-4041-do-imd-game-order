// Three.js renderer. The whole yard is drawn with instanced rounded boxes and cylinders, one shadow
// map, procedural surface patterns in the fragment shader, instanced decals and one particle batch.
import {
  BufferAttribute, BufferGeometry, DepthTexture, DoubleSide, DynamicDrawUsage, GLSL3, InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute,
  LessEqualCompare, LinearFilter, MathUtils, Matrix3, Matrix4, Mesh, OrthographicCamera, PerspectiveCamera, RawShaderMaterial, RedFormat, Scene, UnsignedIntType, Vector2, Vector3,
  WebGLRenderer, WebGLRenderTarget, type IUniform, type Texture,
} from 'three';
import { qEuler, rotate, type Q4, type V3 } from './math.ts';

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

const BOX_VS = `in vec3 aCorner; in vec3 aNormal;
in vec3 iPos; in vec4 iRot; in vec4 iHalf; in vec3 iColor; in vec3 iMat;
uniform mat4 projectionMatrix, viewMatrix; uniform float uTube;
out vec3 vWorld, vNormal, vLocal, vColor, vLN; flat out vec3 vMat; flat out vec3 vHalf;
vec3 turn(vec4 q, vec3 v){ return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
void main(){
  vec3 l = uTube > 0.5 ? aCorner * iHalf.xyz : aCorner * (iHalf.xyz - iHalf.w) + aNormal * iHalf.w;
  vLocal = l; vLN = aNormal; vWorld = iPos + turn(iRot, l); vNormal = turn(iRot, aNormal); vColor = iColor; vMat = iMat; vHalf = iHalf.xyz;
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`;

const BOX_FS = `precision highp float;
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

const DEPTH_FS = `precision mediump float; void main(){}`;

const SKY_VS = `in vec2 position; out vec2 v; void main(){ v = position; gl_Position = vec4(v, 0.99999, 1.0); }`;
const SKY_FS = `precision highp float; in vec2 v; out vec4 o; uniform mat3 uCam; uniform vec2 uTan;
${LIGHT}
void main(){ vec3 d = normalize(uCam * vec3(v * uTan, -1.0)); float h = max(d.y, 0.0); vec3 c = mix(uHorizon, uSky, pow(h, 0.55));
  vec2 p = d.xz / (h + 0.18) * 1.6; float cl = smoothstep(0.52, 0.8, noise(p) * 0.6 + noise(p * 2.3) * 0.3 + noise(p * 5.1) * 0.12); c = mix(c, vec3(1.0, 0.98, 0.95), cl * 0.55 * smoothstep(0.02, 0.25, h));
  c += uSunColor * (pow(max(dot(d, uSun), 0.0), 600.0) * 2.0 + pow(max(dot(d, uSun), 0.0), 12.0) * 0.08); o = vec4(tone(c), 1.0); }`;

// Decals: a quad on a surface with a procedural blot, or a scorch mark.
const DECAL_VS = `in vec2 aQuad; in vec3 iPos; in vec3 iNormal; in vec2 iSize; in float iSeed; in vec4 iColor;
uniform mat4 projectionMatrix, viewMatrix; out vec2 v; out vec3 vWorld; flat out vec3 vN; flat out float vSeed; flat out vec4 vColor;
void main(){ vec3 n = normalize(iNormal), t = normalize(abs(n.y) > 0.9 ? cross(n, vec3(1, 0, 0)) : cross(vec3(0, 1, 0), n)), b = cross(n, t);
  float a = iSeed * 6.283; vec2 r = abs(n.y) > 0.9 ? vec2(aQuad.x * cos(a) - aQuad.y * sin(a), aQuad.x * sin(a) + aQuad.y * cos(a)) : aQuad;
  v = aQuad; vN = n; vSeed = iSeed; vColor = iColor; vWorld = iPos + n * (0.006 + 0.008 * fract(iSeed * 13.7)) + (t * r.x * iSize.x + b * r.y * iSize.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0); }`;
const DECAL_FS = `precision highp float; in vec2 v; in vec3 vWorld; flat in vec3 vN; flat in float vSeed; flat in vec4 vColor; out vec4 o;
${LIGHT}
void main(){ float r = length(v), a = atan(v.y, v.x); vec2 s = vec2(vSeed * 71.0, vSeed * 37.0);
  float edge = 0.52 + 0.2 * noise(vec2(cos(a), sin(a)) * 2.2 + s) + 0.2 * noise(vec2(cos(a), sin(a)) * 5.0 + s.yx);
  float k = 1.0 - smoothstep(edge - 0.05, edge, r); k = max(k, step(0.72, noise(v * 9.0 + s)) * (1.0 - smoothstep(0.75, 1.0, r)));
  if(vColor.a < 0.0){ k = (1.0 - smoothstep(0.2, 1.0, r + 0.25 * noise(v * 6.0 + s))) * 0.85; o = vec4(tone(light(vColor.rgb, vWorld, vN, 0.0)), k * -vColor.a); return; }
  if(k < 0.02) discard; float rim = smoothstep(edge - 0.2, edge, r);
  o = vec4(tone(light(vColor.rgb * mix(1.0, 0.7, rim), vWorld, vN, 0.5)), k * min(vColor.a, 0.96)); }`;

const PART_VS = `in vec2 aQuad; in vec3 iPos; in float iSize; in vec4 iColor; in float iKind;
uniform mat4 projectionMatrix, viewMatrix; out vec2 v; out vec4 c; flat out float k;
void main(){ v = aQuad; c = iColor; k = iKind; vec4 p = viewMatrix * vec4(iPos, 1.0); p.xy += aQuad * iSize; gl_Position = projectionMatrix * p; }`;
// Kind 0 is a hard blob, 1 is soft smoke, 2 adds light, 3 is a square shred of foam.
const PART_FS = `precision mediump float; in vec2 v; in vec4 c; flat in float k; out vec4 o;
void main(){ float r = length(v); float a = k < 0.5 ? 1.0 - smoothstep(0.8, 1.0, r) : k > 2.5 ? 1.0 : pow(max(1.0 - r, 0.0), 1.3); if(a < 0.01) discard;
  float l = k < 0.5 || k > 2.5 ? 0.8 + 0.35 * v.y : 1.0; a *= c.a; o = vec4(c.rgb * l * a, k > 1.5 && k < 2.5 ? 0.0 : a); }`;

type Uniforms = Record<string, IUniform>;
type Shape = { v: Float32Array; i: Uint16Array };
/** Names and sizes of the instance attributes, in the order the batches store them. */
const BOX_PARTS: [string, number][] = [['iPos', 3], ['iRot', 4], ['iHalf', 4], ['iColor', 3], ['iMat', 3]];
const DECAL_PARTS: [string, number][] = [['iPos', 3], ['iNormal', 3], ['iSize', 2], ['iSeed', 1], ['iColor', 4]];
const PART_PARTS: [string, number][] = [['iPos', 3], ['iSize', 1], ['iColor', 4], ['iKind', 1]];

/** One instanced shape. Its instance data is the caller's own array, so nothing is copied on the way to the GPU. */
class Layer {
  geometry = new InstancedBufferGeometry();
  private meshes: Mesh[] = [];
  private data: InstancedInterleavedBuffer | null = null;
  private parts: [string, number][]; private stride: number;

  constructor(shape: Shape, corner: [string, number][], parts: [string, number][]) {
    const step = corner.reduce((n, [, size]) => n + size, 0), count = shape.v.length / step;
    let at = 0;
    for (const [name, size] of corner) {
      const own = new Float32Array(count * size);
      for (let i = 0; i < count; i++) for (let k = 0; k < size; k++) own[i * size + k] = shape.v[i * step + at + k]!;
      this.geometry.setAttribute(name, new BufferAttribute(own, size));
      at += size;
    }
    this.geometry.setIndex(new BufferAttribute(shape.i, 1));
    this.parts = parts; this.stride = parts.reduce((n, [, size]) => n + size, 0);
    this.fill(new Float32Array(this.stride), 0);
  }
  /** Add this layer to a scene. The instances carry world positions, so the mesh itself never moves and is never culled. */
  into(scene: Scene, material: RawShaderMaterial): this {
    const m = new Mesh(this.geometry, material);
    m.frustumCulled = false; m.matrixAutoUpdate = false;
    this.meshes.push(m); scene.add(m);
    return this;
  }
  fill(data: Float32Array, count: number): void {
    if (!this.data || this.data.array.length !== data.length) {
      this.geometry.dispose();
      this.data = new InstancedInterleavedBuffer(data, this.stride); this.data.setUsage(DynamicDrawUsage);
      let at = 0;
      for (const [name, size] of this.parts) { this.geometry.setAttribute(name, new InterleavedBufferAttribute(this.data, size, at)); at += size; }
    } else {
      this.data.array = data;
      this.data.clearUpdateRanges(); this.data.addUpdateRange(0, count * this.stride); this.data.needsUpdate = count > 0;
    }
    this.geometry.instanceCount = count;
    for (const m of this.meshes) m.visible = count > 0;
  }
}

const CORNER: [string, number][] = [['aCorner', 3], ['aNormal', 3]];
const SPAN = 26;

export class Renderer {
  scale = 1;
  /** Draw calls in the last frame. */
  drawn = 0;
  private three: WebGLRenderer;
  private yard = new Scene(); private casters = new Scene(); private hand = new Scene();
  private camera = new PerspectiveCamera(60, 1, 0.04, 220);
  private handCamera = new PerspectiveCamera(MathUtils.radToDeg(0.95), 1, 0.02, 10);
  private sun = new OrthographicCamera(-SPAN, SPAN, SPAN, -SPAN, 1, 120);
  private shadow: WebGLRenderTarget;
  private round: Layer; private tube: Layer; private statics: Layer; private decals: Layer; private parts: Layer; private handRound: Layer; private handTube: Layer;
  private u = {
    uSun: { value: new Vector3() }, uSunColor: { value: new Vector3() }, uSky: { value: new Vector3() }, uHorizon: { value: new Vector3() }, uAmbient: { value: new Vector3() }, uEye: { value: new Vector3() },
    uFog: { value: 0 }, uTime: { value: 0 }, uShadow: { value: null as Texture | null }, uLight: { value: new Matrix4() }, uCam: { value: new Matrix3() }, uTan: { value: new Vector2() },
  };

  /** Throws when the browser has no WebGL 2 or a shader does not compile, so the page can say so before a round starts. */
  constructor(canvas: HTMLCanvasElement, small: boolean) {
    this.three = new WebGLRenderer({ canvas, antialias: true, alpha: false, stencil: false, powerPreference: 'high-performance' });
    this.three.autoClear = false; this.three.sortObjects = false; this.three.info.autoReset = false;
    this.three.debug.onShaderError = (gl, program, vs, fs) => { throw new Error(`Shader: ${gl.getProgramInfoLog(program)} ${gl.getShaderInfoLog(vs)} ${gl.getShaderInfoLog(fs)}`); };

    const size = small ? 1024 : 2048, depth = new DepthTexture(size, size, UnsignedIntType);
    depth.compareFunction = LessEqualCompare; depth.minFilter = depth.magFilter = LinearFilter;
    this.shadow = new WebGLRenderTarget(size, size, { format: RedFormat, depthTexture: depth });
    this.u.uShadow.value = depth;

    const make = (vertexShader: string, fragmentShader: string, own: Uniforms = {}, more: Partial<RawShaderMaterial> = {}): RawShaderMaterial =>
      Object.assign(new RawShaderMaterial({ glslVersion: GLSL3, vertexShader, fragmentShader, uniforms: { ...this.u, ...own } }), more);
    const flat = { uTube: { value: 0 } }, tube = { uTube: { value: 1 } };
    const box = make(BOX_VS, BOX_FS, flat), pipe = make(BOX_VS, BOX_FS, tube);
    const bias = { colorWrite: false, polygonOffset: true, polygonOffsetFactor: 1.5, polygonOffsetUnits: 3 };
    const boxDepth = make(BOX_VS, DEPTH_FS, flat, bias), pipeDepth = make(BOX_VS, DEPTH_FS, tube, bias);
    const over = { transparent: true, depthWrite: false, side: DoubleSide, forceSinglePass: true };

    this.statics = new Layer(roundedCube(1), CORNER, BOX_PARTS).into(this.casters, boxDepth).into(this.yard, box);
    this.round = new Layer(roundedCube(3), CORNER, BOX_PARTS).into(this.casters, boxDepth).into(this.yard, box);
    this.tube = new Layer(cylinder(20), CORNER, BOX_PARTS).into(this.casters, pipeDepth).into(this.yard, pipe);
    const air = new Mesh(new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 3, -1, -1, 3]), 2)), make(SKY_VS, SKY_FS, {}, { depthWrite: false }));
    air.frustumCulled = false; this.yard.add(air);
    const quad: Shape = { v: new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]), i: new Uint16Array([0, 1, 2, 0, 2, 3]) };
    this.decals = new Layer(quad, [['aQuad', 2]], DECAL_PARTS).into(this.yard, make(DECAL_VS, DECAL_FS, {}, { ...over, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }));
    this.parts = new Layer(quad, [['aQuad', 2]], PART_PARTS).into(this.yard, make(PART_VS, PART_FS, {}, { ...over, premultipliedAlpha: true }));
    this.handRound = new Layer(roundedCube(3), CORNER, BOX_PARTS).into(this.hand, box);
    this.handTube = new Layer(cylinder(20), CORNER, BOX_PARTS).into(this.hand, pipe);
    this.passes(); // Compiles every shader now instead of in the first frame of play.
  }

  /** False while the browser has taken the graphics context away. Three.js restores its own resources when it comes back. */
  get ready(): boolean { return !this.three.getContext().isContextLost(); }

  /** Boxes that never move, uploaded once per map. */
  setStatics(b: Batch): void { this.statics.fill(b.data, b.n); }

  resize(width: number, height: number, ratio: number): void {
    const w = Math.max(1, Math.round(width * ratio * this.scale)), h = Math.max(1, Math.round(height * ratio * this.scale)), c = this.three.domElement;
    if (c.width !== w || c.height !== h) this.three.setSize(w, h, false);
  }

  render(f: Frame): void {
    const { camera: cam, look } = f, { width, height } = this.three.domElement, aspect = width / height, u = this.u;
    const fov = aspect < 1 ? Math.min(1.75, cam.fov * (1 + (1 - aspect) * 0.45)) : cam.fov;
    for (const c of [this.camera, this.handCamera]) { c.position.set(...cam.p); c.quaternion.set(...cam.q); c.aspect = aspect; }
    this.camera.fov = MathUtils.radToDeg(fov);
    this.camera.updateProjectionMatrix(); this.handCamera.updateProjectionMatrix(); this.camera.updateMatrixWorld();

    // The shadow box follows the camera and snaps to texels so edges do not crawl.
    const yaw = Math.atan2(look.sun[0], look.sun[2]), pitch = Math.asin(look.sun[1]), lq = qEuler(yaw, -pitch), ahead: V3 = [0, 0, 0];
    rotate(ahead, cam.q[0], cam.q[1], cam.q[2], cam.q[3], 0, 0, -1);
    const al = Math.hypot(ahead[0], ahead[2]) || 1, focus: V3 = [cam.p[0] + (ahead[0] / al) * SPAN * 0.62, 0, cam.p[2] + (ahead[2] / al) * SPAN * 0.62];
    const texel = (SPAN * 2) / this.shadow.width, lv: V3 = [0, 0, 0];
    rotate(lv, -lq[0], -lq[1], -lq[2], lq[3], focus[0], focus[1], focus[2]);
    lv[0] = Math.round(lv[0] / texel) * texel; lv[1] = Math.round(lv[1] / texel) * texel;
    rotate(lv, lq[0], lq[1], lq[2], lq[3], lv[0], lv[1], lv[2]);
    this.sun.position.set(lv[0] + look.sun[0] * 60, lv[1] + look.sun[1] * 60, lv[2] + look.sun[2] * 60); this.sun.quaternion.set(...lq); this.sun.updateMatrixWorld();

    u.uSun.value.set(...look.sun); u.uSunColor.value.set(...look.sunColor); u.uSky.value.set(...look.sky); u.uHorizon.value.set(...look.horizon); u.uAmbient.value.set(...look.ambient);
    u.uEye.value.set(...cam.p); u.uFog.value = look.fog; u.uTime.value = f.time;
    u.uLight.value.multiplyMatrices(this.sun.projectionMatrix, this.sun.matrixWorldInverse);
    u.uCam.value.setFromMatrix4(this.camera.matrixWorld); u.uTan.value.set(Math.tan(fov / 2) * aspect, Math.tan(fov / 2));

    this.round.fill(f.boxes.data, f.boxes.n); this.tube.fill(f.tubes.data, f.tubes.n);
    this.decals.fill(f.decals, f.decalCount); this.parts.fill(f.parts, f.partCount);
    this.handRound.fill(f.toolBoxes.data, f.toolBoxes.n); this.handTube.fill(f.toolTubes.data, f.toolTubes.n);
    this.passes();
  }

  private passes(): void {
    const t = this.three;
    t.info.reset();
    t.setRenderTarget(this.shadow); t.clear(); t.render(this.casters, this.sun);
    t.setRenderTarget(null); t.clear(); t.render(this.yard, this.camera);
    // The held tool is drawn last over a cleared depth buffer so walls never cut into it.
    t.clearDepth(); t.render(this.hand, this.handCamera);
    this.drawn = t.info.render.calls;
  }
}

/** Unit cube whose corners can be rounded per instance: each vertex keeps its corner and its normal apart. */
function roundedCube(seg: number): Shape {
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

function cylinder(n: number): Shape {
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

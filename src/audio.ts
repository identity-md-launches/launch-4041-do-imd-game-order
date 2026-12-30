// Every sound is synthesised here. The audio context is created on the first click or key press.
import { clamp, rand } from './math.ts';

type Voice = (t: number, out: AudioNode, v: number) => void;

export class Sound {
  muted = false;
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private last = new Map<string, number>();
  private ear = { x: 0, y: 0, z: 0, yaw: 0 };

  /** Call from a user gesture. */
  unlock(): void {
    if (this.ctx) { if (this.ctx.state === 'suspended') void this.ctx.resume(); return; }
    try {
      const ctx = new AudioContext(), comp = ctx.createDynamicsCompressor();
      this.master = ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.55;
      this.master.connect(comp).connect(ctx.destination);
      const b = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate), d = b.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      this.noiseBuffer = b; this.ctx = ctx;
    } catch { this.ctx = null; }
  }
  get started(): boolean { return this.ctx !== null; }
  setMuted(m: boolean): void {
    this.muted = m;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.55, this.ctx.currentTime, 0.01);
  }
  listen(x: number, y: number, z: number, yaw: number): void { this.ear = { x, y, z, yaw }; }

  private tone(t: number, out: AudioNode, type: OscillatorType, from: number, to: number, len: number, v: number, delay = 0): void {
    const c = this.ctx!, o = c.createOscillator(), g = c.createGain(), s = t + delay;
    o.type = type; o.frequency.setValueAtTime(from, s); o.frequency.exponentialRampToValueAtTime(Math.max(20, to), s + len);
    g.gain.setValueAtTime(0.0001, s); g.gain.exponentialRampToValueAtTime(v, s + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, s + len);
    o.connect(g).connect(out); o.start(s); o.stop(s + len + 0.02);
  }
  private noise(t: number, out: AudioNode, type: BiquadFilterType, from: number, to: number, len: number, v: number, q = 0.8, delay = 0): void {
    const c = this.ctx!, n = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(), s = t + delay;
    n.buffer = this.noiseBuffer; n.loop = true; f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(from, s); f.frequency.exponentialRampToValueAtTime(Math.max(30, to), s + len);
    g.gain.setValueAtTime(v, s); g.gain.exponentialRampToValueAtTime(0.0001, s + len);
    n.connect(f).connect(g).connect(out); n.start(s, rand(0.5)); n.stop(s + len + 0.02);
  }

  private voices: Record<string, Voice> = {
    pistol: (t, o, v) => { this.noise(t, o, 'lowpass', 5200, 300, 0.16, v); this.tone(t, o, 'triangle', 240, 50, 0.12, v * 0.8); },
    shotgun: (t, o, v) => { this.noise(t, o, 'lowpass', 3600, 130, 0.34, v * 1.2); this.tone(t, o, 'sine', 150, 34, 0.26, v); this.noise(t, o, 'bandpass', 1700, 1500, 0.04, v * 0.3, 3, 0.42); this.noise(t, o, 'bandpass', 1100, 1000, 0.05, v * 0.3, 3, 0.55); },
    empty: (t, o, v) => this.noise(t, o, 'bandpass', 2400, 2000, 0.03, v * 0.4, 4),
    reload: (t, o, v) => { this.noise(t, o, 'bandpass', 1800, 1500, 0.05, v * 0.4, 4); this.noise(t, o, 'bandpass', 2500, 1700, 0.05, v * 0.4, 4, 0.22); },
    swing: (t, o, v) => this.noise(t, o, 'bandpass', 300, 900, 0.2, v * 0.5, 1.4),
    hammer: (t, o, v) => { this.tone(t, o, 'sine', 170, 38, 0.24, v); this.noise(t, o, 'lowpass', 1500, 180, 0.12, v * 0.8); },
    thud: (t, o, v) => { this.tone(t, o, 'sine', rand(100, 140), 40, 0.14, v * 0.8); this.noise(t, o, 'lowpass', 520, 120, 0.08, v * 0.5); },
    crunch: (t, o, v) => { for (let i = 0; i < 3; i++) this.noise(t, o, 'bandpass', rand(500, 1700), 300, 0.05, v * 0.5, 2, i * 0.028); this.tone(t, o, 'sine', 110, 40, 0.14, v * 0.7); },
    punch: (t, o, v) => { this.noise(t, o, 'lowpass', 1100, 200, 0.07, v * 0.8); this.tone(t, o, 'triangle', 190, 70, 0.09, v * 0.6); },
    shove: (t, o, v) => this.noise(t, o, 'lowpass', 700, 180, 0.16, v * 0.7),
    pop: (t, o, v) => { this.tone(t, o, 'sine', 300, 900, 0.07, v * 0.7); this.noise(t, o, 'bandpass', 900, 300, 0.12, v * 0.6, 1.2, 0.04); },
    boom: (t, o, v) => { this.noise(t, o, 'lowpass', 2400, 60, 0.9, v * 1.4); this.tone(t, o, 'sine', 95, 24, 0.7, v * 1.3); this.noise(t, o, 'highpass', 3000, 1500, 0.09, v * 0.5); },
    spring: (t, o, v) => { this.tone(t, o, 'triangle', 170, 620, 0.2, v * 0.6); this.tone(t, o, 'sine', 640, 250, 0.26, v * 0.3, 0.12); },
    stick: (t, o, v) => { this.tone(t, o, 'square', 1250, 1250, 0.04, v * 0.16); this.tone(t, o, 'square', 1250, 1250, 0.04, v * 0.16, 0.09); },
    toss: (t, o, v) => this.noise(t, o, 'bandpass', 500, 1300, 0.12, v * 0.35, 1.2),
    grab: (t, o, v) => { this.tone(t, o, 'sine', 180, 420, 0.13, v * 0.45); this.tone(t, o, 'sine', 270, 630, 0.13, v * 0.25); },
    fling: (t, o, v) => { this.tone(t, o, 'sawtooth', 520, 90, 0.18, v * 0.28); this.noise(t, o, 'bandpass', 600, 1900, 0.2, v * 0.6, 1); },
    hit: (t, o, v) => this.tone(t, o, 'square', 1850, 1500, 0.035, v * 0.14),
    jump: (t, o, v) => this.tone(t, o, 'sine', 170, 290, 0.1, v * 0.25),
    step: (t, o, v) => this.noise(t, o, 'lowpass', rand(420, 620), 160, 0.05, v * 0.22),
    hurt: (t, o, v) => { this.tone(t, o, 'triangle', 210, 90, 0.18, v * 0.8); this.noise(t, o, 'lowpass', 800, 200, 0.1, v * 0.5); },
    spawn: (t, o, v) => { this.tone(t, o, 'sine', 300, 520, 0.1, v * 0.4); this.tone(t, o, 'sine', 520, 780, 0.1, v * 0.3, 0.07); },
    click: (t, o, v) => this.tone(t, o, 'triangle', 620, 480, 0.04, v * 0.3),
    progress: (t, o, v) => { this.tone(t, o, 'triangle', 660, 660, 0.09, v * 0.4); this.tone(t, o, 'triangle', 880, 880, 0.12, v * 0.4, 0.07); },
    done: (t, o, v) => [523, 659, 784, 1047].forEach((f, i) => this.tone(t, o, 'triangle', f, f, 0.2, v * 0.45, i * 0.075)),
    missed: (t, o, v) => { this.tone(t, o, 'sawtooth', 220, 160, 0.24, v * 0.25); this.tone(t, o, 'sawtooth', 165, 98, 0.36, v * 0.25, 0.2); },
    tick: (t, o, v) => this.tone(t, o, 'square', 980, 940, 0.03, v * 0.12),
    win: (t, o, v) => [523, 659, 784, 659, 784, 1047, 1319].forEach((f, i) => this.tone(t, o, 'triangle', f, f, 0.28, v * 0.45, i * 0.11)),
    lose: (t, o, v) => [392, 349, 311, 233].forEach((f, i) => this.tone(t, o, 'triangle', f, f * 0.98, 0.34, v * 0.45, i * 0.18)),
  };

  /** Play a sound at a place in the yard. */
  at(name: string, x: number, y: number, z: number, volume = 1): void {
    const e = this.ear, dx = x - e.x, dy = y - e.y, dz = z - e.z, d = Math.hypot(dx, dy, dz);
    if (d > 45) return;
    this.play(name, volume / (1 + d * 0.13), clamp((dx * Math.cos(e.yaw) - dz * Math.sin(e.yaw)) / Math.max(d, 2), -0.8, 0.8));
  }
  play(name: string, volume = 1, pan = 0): void {
    const c = this.ctx, v = this.voices[name];
    if (!c || !v || !this.master || this.muted || volume < 0.02) return;
    const t = c.currentTime;
    if (t - (this.last.get(name) ?? -1) < 0.035) return;
    this.last.set(name, t);
    const p = c.createStereoPanner();
    p.pan.value = pan; p.connect(this.master);
    v(t, p, clamp(volume, 0, 1.2));
  }
}

// App shell: screens, menu, round flow, the arcade's Play to Earn calls and the frame loop.
import { Batch, Renderer, type Camera } from './render.ts';
import { Game, TOOLS } from './game.ts';
import { Input, type Press } from './input.ts';
import { Sound } from './audio.ts';
import { TaskBook, MODE_NOTE, describe, hint, type Level } from './tasks.ts';
import { checkLevel } from '../tools/validate-level.mjs';
import { clamp, qEuler } from './math.ts';
import type { Gore } from './fx.ts';
import type { Mode, Tool } from './dummy.ts';
import type { MapId } from './maps.ts';

declare global { interface Window { PlayToEarn?: { start(): void; task(): void; end(): void } } }
declare const __TEST__: boolean;

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const put = (id: string, text: string): void => { const e = $(id); if (e.textContent !== text) e.textContent = text; };
/** Storage can be blocked inside a frame. The game then keeps its settings for this visit only. */
const store = {
  get(k: string): string | null { try { return localStorage.getItem('flopyard:' + k); } catch { return null; } },
  set(k: string, v: string): void { try { localStorage.setItem('flopyard:' + k, v); } catch { /* not available here */ } },
};

const NAMES: Record<Tool, string> = { grab: 'Grab gun', hammer: 'Hammer', pistol: 'Pistol', shotgun: 'Shotgun', charge: 'Charge', spawn: 'Spawn' };
const FIRE: Record<Tool, string> = { grab: 'Grab', hammer: 'Swing', pistol: 'Fire', shotgun: 'Fire', charge: 'Throw', spawn: 'Spawn' };
const ICONS: Record<Tool, string> = {
  grab: 'M3 12h6M9 8v8M9 8h6l4-3M9 16h6l4 3M15 12h2', hammer: 'M13 9L5 19M10 4l8 6 2-3-7-5zM18 10l-2 2-7-5',
  pistol: 'M3 7h17v4h-9l-1 3H8l-1 6H3l2-9H3z', shotgun: 'M2 15l4-4h16M6 11l-1 0-3 4v3l6-4h5M13 14h6',
  charge: 'M4 10h16v9H4zM9 14h6M12 10V6c0-2 3-3 5-2', spawn: 'M9 7a3 3 0 1 0 6 0 3 3 0 1 0-6 0M7 13h8M9 13v8M13 13v5M18 15v6M15 18h6',
};
const CONTROLS: [string, string][] = [
  ['W A S D', 'Move'], ['Mouse', 'Look'], ['Left click', 'Use the tool. Hold to carry with the grab gun.'], ['F or right click', 'Fling what you hold'],
  ['G', 'Detonate charges'], ['1 to 6 or wheel', 'Change tool'], ['Space', 'Jump'], ['Shift', 'Sprint'], ['Esc or Tab', 'Open menu'], ['M', 'Mute sound'],
  ['Touch', 'Left stick moves, drag to look, buttons on the right act.'],
];

type Screen = 'home' | 'play' | 'menu' | 'end';
const canvas = $<HTMLCanvasElement>('view');
const small = matchMedia('(pointer: coarse)').matches || Math.min(screen.width, screen.height) < 700;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const sound = new Sound();
const game = new Game(sound, small);
const input = new Input(canvas, $('stick'), $('knob'));
const boxes = new Batch(), tubes = new Batch(), toolBoxes = new Batch(), toolTubes = new Batch();
const menu = $<HTMLDialogElement>('menu'), end = $<HTMLDialogElement>('end');
let renderer: Renderer | null = null;
let view: Screen = 'home';
let entries: { id: string; name: string; note: string }[] = [];
let level: Level | null = null;
let freeMap: MapId = 'arena';
/** The level file on its way, if any. Leaving the screen it was asked from aborts it. */
let load: AbortController | null = null;
let slow = false, open = false, toastLeft = 0, hitLeft = 0, flashLeft = 0, lastTick = 0;

// ---- Round flow ----
function setView(v: Screen): void {
  setLoad(null);
  view = v;
  $('home').hidden = v !== 'home'; $('hud').hidden = v === 'home'; $('menu-open').hidden = v !== 'play';
  if (menu.open && v !== 'menu') menu.close();
  if (end.open && v !== 'end') end.close();
  if (v === 'menu') menu.showModal();
  if (v === 'end') end.showModal();
  input.playing = v === 'play';
  input.reset();
  if (v === 'play') { input.lock(); canvas.focus({ preventScroll: true }); } else input.unlock();
}
function setLoad(next: AbortController | null): void {
  load?.abort(); load = next;
  // Not the disabled property: that would drop keyboard focus from the button that was just pressed.
  for (const [id, label] of [['start', 'Start'], ['next', 'Play next level']] as const) { $(id).setAttribute('aria-disabled', String(next !== null)); put(id, next ? 'Loading level…' : label); }
}
/** A round needs a picture. Without one the player goes to the start screen, which says why. */
function canPlay(): boolean {
  if (renderer?.ready) return true;
  if (view !== 'home') goHome();
  showGraphics();
  return false;
}
function showGraphics(): void {
  const ok = renderer?.ready ?? false;
  $<HTMLButtonElement>('start').disabled = $<HTMLButtonElement>('free').disabled = !ok;
  put('home-error', ok ? '' : renderer ? 'The browser paused 3D graphics. You can play again as soon as they return.' : 'This game needs WebGL 2. Turn on hardware acceleration or try another browser.');
}
function openRenderer(): void {
  try { renderer = new Renderer(canvas, small); renderer.setStatics(game.statics); posed = false; } catch (e) { console.error(e); }
  showGraphics();
}
/** Tell the arcade a round is over. Safe to call twice: only an open round ends. */
function closeRound(): void { if (open) { open = false; window.PlayToEarn?.end(); } }

function begin(next: Level | null, map: MapId = next?.map ?? freeMap): void {
  if (!canPlay()) return;
  closeRound();
  sound.unlock();
  level = next; freeMap = map; slow = false;
  game.load(map, next);
  renderer?.setStatics(game.statics);
  game.playerUp = true; game.tool = 'grab';
  if (next) {
    const book = new TaskBook(next.tasks, next.strikes, {
      step: () => { sound.play('progress'); },
      done: (points) => { sound.play('done'); toast(`Task done. ${points} points`); window.PlayToEarn?.task(); },
      missed: () => { sound.play('missed'); toast('Out of time. Task missed'); },
      end: (won) => finish(won, won ? '' : 'You missed too many tasks.'),
    });
    game.tasks = book;
    open = true;
    window.PlayToEarn?.start();
  }
  for (const e of document.querySelectorAll<HTMLElement>('[data-round]')) e.hidden = !next;
  $('card').hidden = !next;
  taskShown = -1; modeShown = game.mode; toastLeft = 0;
  syncMenu(); setView('play');
  toast(next ? next.name : 'Play freely. No clock and no tasks');
}
function finish(won: boolean, why: string): void {
  const t = game.tasks;
  if (!t || !level) return;
  t.over = true;
  closeRound();
  const key = 'best:' + level.id, best = Number(store.get(key)) || 0, record = t.score > best;
  if (record) store.set(key, String(t.score));
  sound.play(won ? 'win' : 'lose');
  put('end-title', won ? 'Round won' : 'Round lost');
  put('end-why', `${why || `You got through ${level.name} with ${t.missed} missed.`}${record && t.score > 0 ? ' New best score.' : ''}`);
  put('e-done', `${t.done} of ${t.total}`); put('e-score', t.score.toLocaleString('en')); put('e-best', Math.max(best, t.score).toLocaleString('en'));
  $('next').hidden = entries.length < 2;
  game.playerUp = false;
  setView('end');
}
function goHome(): void {
  closeRound(); level = null; slow = false;
  backdrop(); listLevels(); setView('home');
  $('start').focus({ preventScroll: true });
}
function backdrop(): void { posed = false; game.load('arena', null); game.playerUp = false; game.mode = 'brawl'; game.playerBody.px = 0; game.playerBody.pz = 19;
  // A few extra dummies around the crusher, so something is always about to happen behind the start screen.
  for (const [x, z] of [[2.6, 1.6], [-2.4, 2.2], [0.4, 3.4], [3.4, -1], [-3.6, -0.6]] as const) game.addDummy(x, z, true);
  renderer?.setStatics(game.statics); }

/** Load one level. A file that is missing or fails the checks is skipped and the next one is tried. Only one load runs at a time. */
async function startLevel(id: string): Promise<void> {
  if (load || !canPlay()) return;
  const mine = new AbortController();
  setLoad(mine);
  const at = Math.max(0, entries.findIndex((e) => e.id === id)), skipped: string[] = [];
  put('home-error', '');
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[(at + i) % entries.length]!;
    try {
      const r = await fetch(`levels/${encodeURIComponent(entry.id)}.json`, { signal: mine.signal }), data: unknown = r.ok ? await r.json() : null, bad = data === null ? 'missing file' : checkLevel(data);
      if (mine.signal.aborted) return;
      if (!bad && (data as Level).id === entry.id) {
        begin(data as Level);
        if (skipped.length) toast(`Skipped ${skipped.join(', ')}. Playing ${entry.name}`);
        return;
      }
      console.warn(`Skipped level ${entry.id}: ${bad ?? 'id does not match the file name'}`);
    } catch { if (mine.signal.aborted) return; console.warn(`Skipped level ${entry.id}: unreadable`); }
    skipped.push(entry.name);
  }
  setLoad(null);
  if (view !== 'home') goHome();
  put('home-error', 'Unable to load a level. Check your connection and try again, or play freely.');
}

async function readIndex(): Promise<void> {
  try {
    const data = (await (await fetch('levels/index.json')).json()) as { levels?: unknown[] }, ok = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
    entries = (data.levels ?? []).map((v) => (v ?? {}) as Record<string, unknown>).filter((v) => ok(v.id) && /^[a-z0-9-]+$/.test(v.id as string))
      .map((v) => ({ id: v.id as string, name: ok(v.name) ? v.name : (v.id as string), note: ok(v.note) ? v.note : '' }));
  } catch { entries = []; }
  listLevels();
  if (!entries.length) put('levels-state', 'Unable to load the level list. Reload the page, or play freely.');
}
function listLevels(): void {
  const box = $('level-list'), chosen = store.get('level');
  box.querySelectorAll('.level').forEach((e) => e.remove());
  $('levels-state').hidden = entries.length > 0;
  entries.forEach((e, i) => {
    const row = document.createElement('label'), radio = document.createElement('input'), name = document.createElement('b'), best = document.createElement('span'), note = document.createElement('span');
    const score = Number(store.get('best:' + e.id)) || 0;
    row.className = 'level'; radio.type = 'radio'; radio.name = 'level'; radio.value = e.id; radio.checked = chosen ? chosen === e.id : i === 0;
    name.textContent = e.name; best.className = 'quiet num'; best.textContent = score ? `Best ${score.toLocaleString('en')}` : ''; note.className = 'quiet note'; note.textContent = e.note;
    row.append(radio, name, best, note); box.append(row);
  });
  const radios = [...box.querySelectorAll<HTMLInputElement>('input')];
  if (radios.length && !radios.some((r) => r.checked)) radios[0]!.checked = true;
  radios.find((r) => r.checked)?.closest('.level')?.scrollIntoView({ block: 'nearest' });
}

// ---- HUD ----
let posed = false;
let taskShown = -1, modeShown: Mode = 'passive', fps = 60;
function toast(text: string, seconds = 2.4): void { put('toast', text); $('toast').classList.add('show'); toastLeft = seconds; }
function hud(dt: number): void {
  const t = game.tasks;
  if ((toastLeft -= dt) <= 0) $('toast').classList.remove('show');
  if ((hitLeft -= dt) <= 0) $('hit').classList.remove('show', 'hard');
  if ((flashLeft -= dt) <= 0) $('flash').classList.remove('show');
  if (t) {
    const n = t.index + 1, k = t.task, card = $('card');
    if (taskShown !== t.index) {
      taskShown = t.index;
      let mode: Mode = game.mode;
      for (const p of level!.phases) if (n >= p.from) mode = p.mode;
      if (mode !== modeShown || (n === 1 && mode !== 'passive')) { game.mode = modeShown = mode; toast(MODE_NOTE[mode], 3); syncMenu(); }
    }
    put('task-hint', hint(k, input.touch));
    put('task-no', `Task ${Math.min(n, t.total)} of ${t.total}`);
    put('task-text', t.result === 'done' ? 'Task done' : t.result === 'missed' ? 'Task missed' : k.count > 1 ? `${describe(k)} (${t.progress} of ${k.count})` : describe(k));
    const secs = Math.ceil(t.left), low = t.left < 10 && !t.result;
    put('task-time', `${secs} s`);
    if (low && secs !== lastTick) { lastTick = secs; sound.play('tick'); }
    $('task-bar').style.transform = `scaleX(${(t.left / k.seconds).toFixed(3)})`;
    card.classList.toggle('low', low); card.classList.toggle('done', t.result === 'done'); card.classList.toggle('missed', t.result === 'missed');
    put('s-done', String(t.done)); put('s-missed', `${t.missed} of ${level!.strikes}`); put('s-score', t.score.toLocaleString('en'));
  }
  const h = Math.ceil(game.health);
  put('s-health-n', String(h)); $('s-health').style.transform = `scaleX(${h / 100})`; document.querySelector('.health')!.classList.toggle('low', h < 35);
  put('s-fps', String(Math.round(fps))); put('s-dummies', String(game.dummies.length)); put('s-mood', { passive: 'Calm', brawl: 'Brawl', hostile: 'Hostile' }[game.mode]);
  put('range', game.aimDist > 0 ? `${game.aimDist.toFixed(0)} m` : '');
  for (const [i, tool] of TOOLS.entries()) {
    const b = $('hotbar').children[i] as HTMLElement, on = String(game.tool === tool);
    if (b.getAttribute('aria-pressed') !== on) b.setAttribute('aria-pressed', on);
  }
  put('ammo-pistol', game.tool === 'pistol' && game.reloading > 0 ? '…' : String(game.ammo.pistol)); put('ammo-shotgun', game.tool === 'shotgun' && game.reloading > 0 ? '…' : String(game.ammo.shotgun));
  put('ammo-charge', game.charges.length ? String(game.charges.length) : ''); put('t-fire', FIRE[game.tool]);
  $('relock').hidden = !input.needsClick();
}

// ---- Menu ----
function syncMenu(): void {
  $<HTMLSelectElement>('map').value = level?.map ?? freeMap; $<HTMLSelectElement>('mode').value = game.mode;
  $<HTMLSelectElement>('map').disabled = $<HTMLSelectElement>('mode').disabled = level !== null; $('locked-note').hidden = level === null;
  put('restart', level ? 'Restart round' : 'Reset yard'); $<HTMLInputElement>('slow').checked = slow;
}
function setGore(v: number): void { game.fx.setGore(clamp(Math.round(v), 0, 2) as Gore); if (view === 'menu') draw(game.camera(0)); $<HTMLInputElement>('gore').value = String(game.fx.gore); put('gore-out', ['Off', 'Low', 'Full'][game.fx.gore]!); store.set('gore', String(game.fx.gore)); }
function setMuted(m: boolean): void { sound.setMuted(m); $('mute').setAttribute('aria-pressed', String(m)); store.set('muted', m ? '1' : '0'); }
const restart = (): void => begin(level, level?.map ?? freeMap);
const resume = (): void => { if (canPlay()) setView('play'); };
const on = (id: string, fn: () => void): void => $(id).addEventListener('click', () => { if ($(id).getAttribute('aria-disabled') === 'true') return; sound.unlock(); sound.play('click'); fn(); });

function press(p: Press): void {
  if (p === 'mute') { setMuted(!sound.muted); return; }
  if (view !== 'play') return;
  if (p === 'menu') { syncMenu(); setView('menu'); }
  else if (p === 'jump') game.jump();
  else if (p === 'fling') game.fling();
  else if (p === 'detonate') game.detonate();
  else if (p === 'next' || p === 'prev') game.setTool(TOOLS[(TOOLS.indexOf(game.tool) + (p === 'next' ? 1 : 5)) % 6]!);
  else game.setTool(TOOLS[Number(p.slice(4)) - 1]!);
}

function wire(): void {
  for (const [i, tool] of TOOLS.entries()) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'slot'; b.tabIndex = -1; b.setAttribute('aria-label', NAMES[tool]);
    b.innerHTML = `<kbd>${i + 1}</kbd><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[tool]}"/></svg><span>${NAMES[tool]}</span><em class="num" id="ammo-${tool}"></em>`;
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); game.setTool(tool); });
    $('hotbar').append(b);
  }
  for (const [k, v] of CONTROLS) { const d = document.createElement('div'), a = document.createElement('dt'), b = document.createElement('dd'); a.textContent = k; b.textContent = v; d.append(a, b); $('controls').append(d); }
  // Plain buttons instead of a form: frames without the allow-forms permission block submits.
  const start = (): void => {
    const id = document.querySelector<HTMLInputElement>('input[name=level]:checked')?.value;
    if (id) { store.set('level', id); void startLevel(id); } else put('home-error', 'No level to start yet. Reload the page, or play freely.');
  };
  on('start', start);
  $('levels').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('start').click(); } });
  $('level-list').addEventListener('change', () => setLoad(null));
  on('free', () => begin(null, freeMap));
  on('mute', () => setMuted(!sound.muted));
  on('menu-open', () => press('menu'));
  on('resume', resume);
  on('restart', restart); on('again', restart);
  on('leave', goHome); on('home-btn', goHome);
  on('next', () => { const i = entries.findIndex((e) => e.id === level?.id), n = entries[(i + 1) % entries.length]!; store.set('level', n.id); void startLevel(n.id); });
  on('spawn5', () => { const n = game.spawnMany(5); resume(); toast(n ? `Spawned ${n}` : 'The yard is full. Clear some dummies first.'); });
  on('clear', () => { game.clearDummies(); resume(); });
  menu.addEventListener('cancel', (e) => { e.preventDefault(); resume(); });
  end.addEventListener('cancel', (e) => e.preventDefault());
  $('gore').addEventListener('input', () => setGore(Number($<HTMLInputElement>('gore').value)));
  $('slow').addEventListener('change', () => { slow = $<HTMLInputElement>('slow').checked; });
  $('map').addEventListener('change', () => { if (!level) begin(null, $<HTMLSelectElement>('map').value as MapId); });
  $('mode').addEventListener('change', () => { if (!level) game.mode = $<HTMLSelectElement>('mode').value as Mode; });
  input.onPress = press;
  input.onLockLost = () => press('menu');
  input.onTouch = () => document.body.classList.add('is-touch');
  if (input.touch) input.onTouch();
  input.bindFire($('t-fire'));
  for (const [id, p] of [['t-jump', 'jump'], ['t-fling', 'fling'], ['t-detonate', 'detonate']] as const) $(id).addEventListener('pointerdown', (e) => { e.preventDefault(); press(p); });
  game.onHit = (hard) => { $('hit').classList.add('show'); $('hit').classList.toggle('hard', hard); hitLeft = 0.16; };
  game.onHurt = () => { $('flash').classList.add('show'); flashLeft = 0.18; };
  game.onNote = (text) => toast(text);
  game.onOut = () => { if (game.tasks) finish(false, 'The dummies knocked you out.'); else { game.health = 100; toast('Knocked out. Health restored'); } };
  document.addEventListener('visibilitychange', () => { if (document.hidden && view === 'play') press('menu'); });
  addEventListener('pagehide', closeRound);
  const motion = (): void => { game.shakes = !calm.matches; posed = false; };
  calm.addEventListener('change', motion); motion();
  addEventListener('resize', () => { posed = false; });
  setMuted(store.get('muted') === '1'); setGore(Number(store.get('gore') ?? 0));
}

// ---- Frame loop, capped at 60 per second ----
const STEP = 1000 / 60;
/** `due` is time owed to the next draw. What is left over carries on, so any display faster than 60 Hz still averages 60. */
let last = 0, drawnAt = 0, due = 0, meanGap = STEP, orbit = 0.7, heavy = 0;
function frame(now: number): void {
  requestAnimationFrame(frame);
  if (__TEST__ && (window as unknown as { hold?: boolean }).hold) return;
  due += now - last; last = now;
  if (due < STEP - 0.01 || !renderer) return;
  due -= STEP;
  if (due > STEP * 1.5) due %= STEP; // After a hitch, catch up by one frame at most.
  const gap = now - drawnAt;
  drawnAt = now;
  const real = Math.min(gap / 1000, 0.1);
  tick(real);
  if (view === 'menu' || view === 'end') return;
  meanGap += (Math.min(gap, 250) - meanGap) * 0.06; fps = 1000 / meanGap;
  // Drop resolution, never physics, when a device cannot keep up.
  if (!__TEST__) { heavy = clamp(heavy + (gap > 22 ? 1 : -1.5), 0, 60); if (heavy >= 60 && renderer.scale > 0.5) { renderer.scale *= 0.84; heavy = 0; } }
}
function tick(real: number): void {
  const playing = view === 'play', idle = view === 'home';
  let camera: Camera;
  if (playing) {
    const [lx, ly] = input.takeLook(real), m = input.move(), fire = input.takeFire();
    game.yaw -= lx; game.pitch = clamp(game.pitch - ly, -1.5, 1.5); game.assist = input.touch ? 0.05 : 0.012;
    let speed = slow ? 0.25 : 1;
    if (game.hitstop > 0) { game.hitstop -= real; speed *= 0.06; }
    // Long frames are split so the solver never sees a big step.
    const n = real > 0.021 ? Math.min(3, Math.ceil(real / 0.017)) : 1, dt = Math.min(real / n, 0.022) * speed;
    for (let i = 0; i < n && view === 'play'; i++) game.update(dt, { ...m, fire });
    game.tasks?.tick(real);
    sound.listen(game.playerBody.px, game.eyePos()[1], game.playerBody.pz, game.yaw);
    if (view === 'play') hud(real);
    camera = game.camera(real);
  } else if (idle) {
    // With reduced motion the start screen is one still picture, drawn again only when its size or the setting changes.
    if (calm.matches && posed) return;
    if (!calm.matches) for (let i = 0, n = Math.min(3, Math.ceil(real / 0.017)); i < n; i++) game.update(Math.min(real / n, 0.02), null);
    if (!calm.matches) orbit += real * 0.045;
    posed = true;
    const wide = innerWidth >= 760, r = wide ? 9.5 : 8.6, yaw = orbit;
    camera = { p: [Math.sin(yaw) * r, wide ? 3.1 : 3.6, Math.cos(yaw) * r], q: qEuler(yaw + (wide ? 0.26 : 0), wide ? -0.17 : -0.62), fov: 1.05 };
  } else return;
  draw(camera);
}
function draw(camera: Camera): void {
  if (!renderer) return;
  renderer.resize(innerWidth, innerHeight, Math.min(devicePixelRatio || 1, small ? 1.4 : 1.75));
  game.draw(boxes, tubes); game.drawTool(toolBoxes, toolTubes, camera, innerWidth / innerHeight);
  renderer.render({ camera, look: game.look, time: game.time, boxes, tubes, toolBoxes, toolTubes, decals: game.fx.decals, decalCount: game.fx.decalCount, parts: game.fx.parts, partCount: game.fx.partCount });
}

wire();
backdrop();
openRenderer();
void readIndex();
canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); if (view === 'play') press('menu'); else if (view === 'home') showGraphics(); });
canvas.addEventListener('webglcontextrestored', () => { posed = false; if (renderer) showGraphics(); else openRenderer(); });
// A browser that refused 3D graphics once may allow them after the player changed a setting and came back to this tab.
document.addEventListener('visibilitychange', () => { if (!document.hidden && !renderer) openRenderer(); });
requestAnimationFrame(frame);
if (__TEST__) (window as unknown as Record<string, unknown>).flop = { game, input, sound, tick, draw, press, begin, get view() { return view; }, get level() { return level; }, get renderer() { return renderer; } };

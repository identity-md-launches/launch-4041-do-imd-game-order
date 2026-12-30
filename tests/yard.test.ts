import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Game } from '../src/game.ts';
import { Body, World } from '../src/physics.ts';
import { TaskBook, describe, hint, type Level, type Task } from '../src/tasks.ts';
import type { Dummy } from '../src/dummy.ts';
import type { Sound } from '../src/audio.ts';

const quiet = { at() {}, play() {}, listen() {} } as unknown as Sound;
const level = (id: string): Level => JSON.parse(readFileSync(new URL(`../levels/${id}.json`, import.meta.url), 'utf8')) as Level;
const still = { x: 0, y: 0, sprint: false, fire: false };
const run = (g: Game, seconds: number, intent = still): void => { for (let i = 0; i < seconds * 60; i++) g.update(1 / 60, intent); };
const yard = (): Game => { const g = new Game(quiet, false); g.load('arena', null); g.playerUp = true; g.clearDummies(); g.refill = 1e9; return g; };
const hooks = (log: string[]) => ({ step: () => { log.push('step'); }, done: () => { log.push('done'); }, missed: () => { log.push('missed'); }, end: (w: boolean) => { log.push(w ? 'won' : 'lost'); } });

test('a dummy stands, joints hold together and nothing sinks into the floor', () => {
  const g = yard(), d = g.addDummy(4, 6, true)!;
  run(g, 3);
  assert.ok(d.upright); assert.ok(Math.abs(d.hips.py - 0.93) < 0.06, String(d.hips.py));
  for (const j of g.world.joints) { j.prepare(); assert.ok(Math.hypot(j.cx, j.cy, j.cz) < 0.02); }
});
test('a dropped dummy goes limp, then stands up again', () => {
  const g = yard(), d = g.addDummy(4, 6, true)!;
  d.drop(1, { by: 'hammer', player: true }); run(g, 0.8);
  assert.equal(d.state, 'ragdoll'); assert.ok(d.chest.py < 0.9);
  run(g, 5); assert.ok(d.upright && d.chest.py > 1.05, `${d.state} ${d.chest.py}`);
});
test('limbs come off at zero health and losing the head is final', () => {
  const g = yard(), d = g.addDummy(4, 6, true)!;
  d.hurt(7, 99, { by: 'shotgun', player: true }); assert.equal(d.attached[7], false); assert.equal(d.attached[8], false); assert.ok(d.alive);
  assert.notEqual(d.parts[7]!.group, d.chest.group); assert.equal(d.stumps.length, 2);
  d.hurt(2, 99, { by: 'shotgun', player: true }); assert.equal(d.state, 'dead');
});
test('a crate stack stays put and falls asleep', () => {
  for (const size of [0.4, 0.7, 0.8, 0.9, 1.2]) {
    const w = new World(), h = size / 2, e = h - 0.05, spheres: number[] = [], stack: Body[] = [];
    w.addSolid(0, -1, 0, 20, 1, 20);
    for (const x of [-e, e]) for (const y of [-e, e]) for (const z of [-e, e]) spheres.push(x, y, z, 0.05);
    for (let i = 0; i < 3; i++) { const b = new Body('crate', 20, h, h, h, spheres); b.solid = true; b.py = h + i * (size + 0.01); stack.push(w.add(b)); }
    for (let i = 0; i < 600; i++) w.step(1 / 60);
    stack.forEach((b, i) => assert.ok(b.asleep && Math.hypot(b.px, b.pz) < 0.06 && Math.abs(b.py - h - i * size) < 0.05, `size ${size}, crate ${i}: ${b.px.toFixed(3)} ${b.py.toFixed(3)} ${b.pz.toFixed(3)} ${b.asleep}`));
  }
});
test('the player climbs the tall stairs and is stopped by walls', () => {
  const g = yard(), p = g.playerBody; p.px = 11.2; p.pz = -7; g.yaw = 0;
  run(g, 3, { ...still, y: 1 }); assert.ok(p.py > 4.8, `height ${p.py}`);
  p.px = 0; p.pz = 0; p.py = 0.9; g.yaw = Math.PI; run(g, 6, { ...still, y: 1, sprint: true }); assert.ok(p.pz < 20 && p.pz > 19);
});
test('tools: grab holds, fling throws, charges stick and detonate', () => {
  const g = yard(), p = g.playerBody; p.px = 0; p.pz = 16; g.yaw = 0; g.pitch = -0.1;
  const d = g.addDummy(0, 13, true)!; run(g, 0.3); g.pitch = -0.12;
  run(g, 0.5, { ...still, fire: true }); assert.ok(d.held);
  g.pitch = 0.35; run(g, 0.4, { ...still, fire: true }); g.fling(); assert.ok(!d.held); run(g, 0.2); assert.ok(d.chest.speed() > 8);
  g.setTool('charge'); g.pitch = -0.6; run(g, 0.3); run(g, 0.05, { ...still, fire: true }); run(g, 1);
  assert.equal(g.charges.length, 1); assert.ok(g.charges[0]!.stuck); g.detonate(); assert.equal(g.charges.length, 0);
});
test('tasks count each dummy once, ignore what the player did not cause, and score', () => {
  const log: string[] = [], a = {} as Dummy, b = {} as Dummy, t = new TaskBook([{ type: 'knock', count: 2, tool: 'hammer', seconds: 30 }, { type: 'ring', count: 1, seconds: 30 }], 3, hooks(log));
  t.downed(a, { by: 'dummy', player: false }); t.downed(a, { by: 'pistol', player: true }); assert.equal(t.progress, 0);
  t.downed(a, { by: 'hammer', player: true }); t.downed(a, { by: 'hammer', player: true }); assert.equal(t.progress, 1);
  t.downed(b, { by: 'hammer', player: true }); assert.equal(t.done, 1); assert.equal(t.score, 200);
  t.ring(a); assert.equal(t.done, 1, 'nothing counts between tasks');
  t.tick(2.1); t.ring(a); assert.equal(t.done, 2); t.tick(2.1); assert.deepEqual(log, ['step', 'done', 'done', 'won']);
});
test('missing too many tasks loses the round, once', () => {
  const log: string[] = [], t = new TaskBook(Array.from({ length: 5 }, (_, i): Task => ({ type: i % 2 ? 'ring' : 'crush', count: 1, seconds: 15 })), 2, hooks(log));
  for (let i = 0; i < 60; i++) t.tick(1);
  assert.deepEqual(log, ['missed', 'missed', 'lost']);
});
test('every task has a sentence and a hint', () => {
  for (const id of ['first-shift', 'main-street', 'rush-order', 'last-train']) for (const t of level(id).tasks) { assert.ok(describe(t).length > 8); assert.ok(hint(t).length > 8); assert.doesNotMatch(describe(t), /undefined/); }
});
test('hostile dummies knock out a player who only stands there', () => {
  const l = level('last-train'), g = new Game(quiet, false); g.load(l.map, l); g.playerUp = true; g.mode = 'hostile';
  let out = false; g.onOut = () => { out = true; };
  for (let i = 0; i < 60 * 60 && !out; i++) g.update(1 / 60, still);
  assert.ok(out);
});
test('gore off removes the red that is still in the air and leaves foam only', () => {
  const g = yard(), red = (): number => { let n = 0; for (let i = 0; i < g.fx.partCount; i++) if (g.fx.parts[i * 9 + 4]! > 0.5 && g.fx.parts[i * 9 + 5]! < 0.2) n++; return n; };
  g.fx.setGore(2); g.fx.spray(0, 1, 0, 0, 0, 1, 40); g.fx.puff(0, 1, 0, 3, 0.2); g.fx.update(1 / 60); assert.ok(red() > 10);
  const other = g.fx.partCount - red();
  g.fx.setGore(0); assert.equal(red(), 0); assert.ok(other >= 3); assert.equal(g.fx.partCount, other, 'smoke stays');
  for (let i = 0; i < 60; i++) g.fx.update(1 / 60);
  assert.equal(g.fx.decalCount, 0);
  g.fx.spray(0, 1, 0, 0, 0, 1, 40); g.fx.update(1 / 60); assert.ok(g.fx.partCount > 0); assert.equal(red(), 0);
});
test('clearing the yard also removes a charge in flight', () => {
  const g = yard(), flying = (): number => g.world.bodies.filter((b) => b.kind === 'charge').length;
  g.setTool('charge'); g.pitch = 1.35; run(g, 0.4); run(g, 1 / 60, { ...still, fire: true });
  assert.equal(g.charges.length, 1); assert.equal(flying(), 1);
  g.clearDummies(); assert.equal(g.charges.length, 0); assert.equal(flying(), 0);
});
test('touch hints name something to tap', () => {
  assert.equal(hint({ type: 'knock', count: 2, tool: 'hammer', seconds: 30 }, true), 'Tap 2, get close, then tap Swing.');
  for (const id of ['first-shift', 'main-street', 'rush-order', 'last-train']) for (const t of level(id).tasks) assert.doesNotMatch(hint(t, true), /press|^Tool/);
});

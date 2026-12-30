import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkLevel } from '../tools/validate-level.mjs';

const root = fileURLToPath(new URL('..', import.meta.url)), read = (f) => readFileSync(join(root, f), 'utf8');
const good = () => JSON.parse(read('levels/first-shift.json'));
const index = JSON.parse(read('levels/index.json')).levels;

test('every listed level passes the command line check', () => {
  assert.ok(index.length >= 3);
  for (const { id } of index) assert.equal(execFileSync(process.execPath, ['tools/validate-level.mjs', `levels/${id}.json`], { cwd: root, encoding: 'utf8' }).trim(), 'ok');
});
test('the example in LEVELS.md is a valid level', () => {
  const example = JSON.parse(/```json\n([\s\S]*?)\n```/.exec(read('LEVELS.md'))[1]);
  assert.equal(checkLevel(example), null);
});
test('LEVELS.md names every field and task type', () => {
  const doc = read('LEVELS.md');
  for (const word of [...Object.keys(good()), 'knock', 'pop', 'launch', 'drop', 'throw', 'longshot', 'blast', 'bowl', 'ring', 'pad', 'crush']) assert.ok(doc.includes(`\`${word}\``), word);
});
test('a bad file exits with 1 and names the problem', () => {
  const dir = mkdtempSync(join(tmpdir(), 'level-')), run = (name, text) => { const f = join(dir, name); writeFileSync(f, text); return spawnSync(process.execPath, [join(root, 'tools/validate-level.mjs'), f], { encoding: 'utf8' }); };
  const a = run('x.json', '{ nope'); assert.equal(a.status, 1); assert.match(a.stderr, /not valid JSON/);
  const b = run('other.json', read('levels/first-shift.json')); assert.equal(b.status, 1); assert.match(b.stderr, /must be named first-shift\.json/);
  assert.equal(spawnSync(process.execPath, [join(root, 'tools/validate-level.mjs')]).status, 1);
});
const cases = [
  [(l) => { l.extra = 1; }, /unknown field "extra"/], [(l) => { l.format = 2; }, /format/], [(l) => { l.id = 'Bad Id'; }, /id must/], [(l) => { l.name = '<b>'; }, /name/],
  [(l) => { l.map = 'moon'; }, /map/], [(l) => { l.dummies = 13; }, /dummies/], [(l) => { l.strikes = 0; }, /strikes/], [(l) => { l.start = [0, 99]; }, /start/],
  [(l) => { l.spawns = []; }, /spawns/], [(l) => { l.phases[0].from = 2; }, /phases\[0\]/], [(l) => { l.phases[1].mode = 'angry'; }, /phases\[1\]\.mode/],
  [(l) => { l.ring = null; }, /needs a ring/], [(l) => { l.pads = []; }, /needs a spring pad/], [(l) => { l.crusher = null; }, /needs a crusher/],
  [(l) => { l.crusher.x = 0; l.crusher.z = 13; }, /at least 5 from start/], [(l) => { l.crates = Array(12).fill({ x: 0, z: 0, size: 1, stack: 3 }); }, /18 or fewer/],
  [(l) => { l.blocks = [{ x: 0, y: 0, z: 14, w: 2, h: 1, d: 2, color: 'red' }]; }, /covers start/], [(l) => { l.tasks = l.tasks.slice(0, 4); }, /5 to 20/],
  [(l) => { l.tasks[1] = { ...l.tasks[0] }; }, /repeats/], [(l) => { l.tasks[0].seconds = 5; }, /seconds/], [(l) => { l.tasks[0].count = 9; }, /count/],
  [(l) => { l.tasks[0].type = 'constructor'; }, /type must/], [(l) => { l.tasks[0].type = ['knock']; }, /tasks\[0\]\.type must/], [(l) => { l.tasks[1].meters = NaN; }, /meters/], [(l) => { l.tasks[0].tool = 'spoon'; }, /tool/],
];
test('each rule rejects a level that breaks it', () => {
  for (const [spoil, message] of cases) { const l = good(); spoil(l); assert.match(checkLevel(l) ?? 'accepted', message); }
  for (const junk of [null, 1, 'x', [], {}]) assert.equal(typeof checkLevel(junk), 'string');
});

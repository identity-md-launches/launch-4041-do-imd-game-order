#!/usr/bin/env node
// Checks one level file: node tools/validate-level.mjs levels/first-shift.json
// Prints "ok" and exits with 0, or names the problem and exits with 1.
// The game bundles checkLevel() from this file, so both apply exactly the same rules.

export const LEVEL_LIMITS = {
  reach: { arena: 18, city: 26 },
  maps: ['arena', 'city'],
  modes: ['passive', 'brawl', 'hostile'],
  lights: ['noon', 'golden', 'dusk'],
  tools: ['any', 'hammer', 'pistol', 'shotgun', 'charge', 'grab'],
  colors: ['yellow', 'blue', 'red', 'green', 'white', 'grey'],
  // task type: [highest count, needs meters: [low, high] or null, takes a tool]
  tasks: {
    knock: [8, null, true], pop: [8, null, true], launch: [4, [2, 8], false], drop: [4, [2, 8], false],
    throw: [4, [4, 20], false], longshot: [6, [6, 30], false], blast: [6, null, false], bowl: [4, null, false],
    ring: [6, null, false], pad: [5, null, false], crush: [5, null, false],
  },
};

/**
 * Returns null when the level is good, or one sentence that names the first problem.
 * @param {any} level
 * @returns {string | null}
 */
export function checkLevel(level) {
  const L = LEVEL_LIMITS;
  const obj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
  const num = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
  const int = (v, lo, hi) => num(v, lo, hi) && Number.isInteger(v);
  const text = (v, lo, hi) => typeof v === 'string' && v.trim().length >= lo && v.length <= hi && !/[<>\u0000-\u001f]/.test(v);
  const extra = (o, keys, where) => { const k = Object.keys(o).find((x) => !keys.includes(x)); return k === undefined ? null : `${where} has an unknown field "${k}"`; };
  if (!obj(level)) return 'the file must hold one JSON object';
  let bad = extra(level, ['format', 'id', 'name', 'about', 'map', 'light', 'dummies', 'strikes', 'phases', 'start', 'spawns', 'ring', 'pads', 'crusher', 'crates', 'blocks', 'tasks'], 'the level');
  if (bad) return bad;
  if (level.format !== 1) return 'format must be 1';
  if (typeof level.id !== 'string' || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(level.id) || level.id.length > 40) return 'id must be 1 to 40 lowercase letters, digits and single dashes';
  if (!text(level.name, 1, 28)) return 'name must be 1 to 28 characters of plain text';
  if (!text(level.about, 1, 90)) return 'about must be 1 to 90 characters of plain text';
  if (!L.maps.includes(level.map)) return `map must be one of ${L.maps.join(', ')}`;
  if (!L.lights.includes(level.light)) return `light must be one of ${L.lights.join(', ')}`;
  if (!int(level.dummies, 3, 12)) return 'dummies must be a whole number from 3 to 12';
  if (!int(level.strikes, 1, 5)) return 'strikes must be a whole number from 1 to 5';
  const reach = L.reach[level.map];
  const spot = (v) => Array.isArray(v) && v.length === 2 && num(v[0], -reach, reach) && num(v[1], -reach, reach);
  const list = (v, lo, hi) => Array.isArray(v) && v.length >= lo && v.length <= hi;
  if (!spot(level.start)) return `start must be [x, z] with both from -${reach} to ${reach} on the ${level.map} map`;
  if (!list(level.spawns, 3, 16)) return 'spawns must list 3 to 16 places';
  for (let i = 0; i < level.spawns.length; i++) if (!spot(level.spawns[i])) return `spawns[${i}] must be [x, z] with both from -${reach} to ${reach}`;

  if (!list(level.tasks, 5, 20)) return 'tasks must list 5 to 20 tasks';
  if (!list(level.phases, 1, 6)) return 'phases must list 1 to 6 phases';
  for (let i = 0; i < level.phases.length; i++) {
    const p = level.phases[i], w = `phases[${i}]`;
    if (!obj(p)) return `${w} must be an object`;
    if ((bad = extra(p, ['from', 'mode'], w))) return bad;
    if (!int(p.from, 1, level.tasks.length)) return `${w}.from must be a task number from 1 to ${level.tasks.length}`;
    if (i === 0 && p.from !== 1) return 'phases[0].from must be 1';
    if (i > 0 && p.from <= level.phases[i - 1].from) return `${w}.from must be higher than the phase before it`;
    if (!L.modes.includes(p.mode)) return `${w}.mode must be one of ${L.modes.join(', ')}`;
  }
  const place = (o, w) => (num(o.x, -reach, reach) && num(o.z, -reach, reach) ? null : `${w}.x and ${w}.z must be from -${reach} to ${reach}`);
  if (level.ring !== null) {
    if (!obj(level.ring)) return 'ring must be null or an object';
    if ((bad = extra(level.ring, ['x', 'z', 'radius'], 'ring') ?? place(level.ring, 'ring'))) return bad;
    if (!num(level.ring.radius, 1, 4)) return 'ring.radius must be from 1 to 4';
  }
  if (level.crusher !== null) {
    if (!obj(level.crusher)) return 'crusher must be null or an object';
    if ((bad = extra(level.crusher, ['x', 'z', 'speed'], 'crusher') ?? place(level.crusher, 'crusher'))) return bad;
    if (!num(level.crusher.speed, 0.5, 5)) return 'crusher.speed must be from 0.5 to 5';
    if (Math.hypot(level.crusher.x - level.start[0], level.crusher.z - level.start[1]) < 5) return 'crusher must be at least 5 from start';
  }
  if (!list(level.pads, 0, 8)) return 'pads must list 0 to 8 spring pads';
  for (let i = 0; i < level.pads.length; i++) {
    const p = level.pads[i], w = `pads[${i}]`;
    if (!obj(p)) return `${w} must be an object`;
    if ((bad = extra(p, ['x', 'z', 'power'], w) ?? place(p, w))) return bad;
    if (!num(p.power, 6, 18)) return `${w}.power must be from 6 to 18`;
  }
  if (!list(level.crates, 0, 12)) return 'crates must list 0 to 12 stacks';
  let crates = 0;
  for (let i = 0; i < level.crates.length; i++) {
    const c = level.crates[i], w = `crates[${i}]`;
    if (!obj(c)) return `${w} must be an object`;
    if ((bad = extra(c, ['x', 'z', 'size', 'stack'], w) ?? place(c, w))) return bad;
    if (!num(c.size, 0.4, 1.2)) return `${w}.size must be from 0.4 to 1.2`;
    if (!int(c.stack, 1, 3)) return `${w}.stack must be 1, 2 or 3`;
    crates += c.stack;
  }
  if (crates > 18) return 'crates must add up to 18 or fewer';
  if (!list(level.blocks, 0, 24)) return 'blocks must list 0 to 24 blocks';
  for (let i = 0; i < level.blocks.length; i++) {
    const b = level.blocks[i], w = `blocks[${i}]`;
    if (!obj(b)) return `${w} must be an object`;
    if ((bad = extra(b, ['x', 'y', 'z', 'w', 'h', 'd', 'color'], w) ?? place(b, w))) return bad;
    if (!num(b.y, 0, 10)) return `${w}.y must be from 0 to 10`;
    if (!num(b.w, 0.3, 12) || !num(b.d, 0.3, 12)) return `${w}.w and ${w}.d must be from 0.3 to 12`;
    if (!num(b.h, 0.2, 6)) return `${w}.h must be from 0.2 to 6`;
    if (!L.colors.includes(b.color)) return `${w}.color must be one of ${L.colors.join(', ')}`;
    if (Math.abs(b.x - level.start[0]) < b.w / 2 + 0.6 && Math.abs(b.z - level.start[1]) < b.d / 2 + 0.6) return `${w} covers start`;
  }
  for (let i = 0; i < level.tasks.length; i++) {
    const o = level.tasks[i], w = `tasks[${i}]`;
    if (!obj(o)) return `${w} must be an object`;
    const rule = typeof o.type === 'string' && Object.hasOwn(L.tasks, o.type) ? L.tasks[o.type] : null;
    if (!rule) return `${w}.type must be one of ${Object.keys(L.tasks).join(', ')}`;
    const keys = ['type', 'count', 'seconds', ...(rule[1] ? ['meters'] : []), ...(rule[2] ? ['tool'] : [])];
    if ((bad = extra(o, keys, w))) return bad;
    const low = o.type === 'blast' ? 2 : 1;
    if (!int(o.count, low, rule[0])) return `${w}.count must be a whole number from ${low} to ${rule[0]} for ${o.type}`;
    if (o.type === 'blast' && o.count > level.dummies) return `${w}.count must not be higher than dummies`;
    if (rule[1] && !num(o.meters, rule[1][0], rule[1][1])) return `${w}.meters must be from ${rule[1][0]} to ${rule[1][1]} for ${o.type}`;
    if (rule[2] && !L.tools.includes(o.tool)) return `${w}.tool must be one of ${L.tools.join(', ')}`;
    if (!int(o.seconds, 15, 120)) return `${w}.seconds must be a whole number from 15 to 120`;
    if (o.type === 'ring' && !level.ring) return `${w} needs a ring, but ring is null`;
    if (o.type === 'pad' && !level.pads.length) return `${w} needs a spring pad, but pads is empty`;
    if (o.type === 'crush' && !level.crusher) return `${w} needs a crusher, but crusher is null`;
    const before = level.tasks[i - 1];
    if (before && before.type === o.type && (before.tool ?? '') === (o.tool ?? '')) return `${w} repeats the task before it`;
  }
  return null;
}

async function main() {
  const file = process.argv[2];
  let problem = file ? null : 'usage: node tools/validate-level.mjs levels/<id>.json';
  if (file) {
    try {
      const { readFileSync } = await import('node:fs');
      const level = JSON.parse(readFileSync(file, 'utf8'));
      problem = checkLevel(level);
      const name = file.split(/[\\/]/).pop();
      if (!problem && name !== `${level.id}.json`) problem = `the file must be named ${level.id}.json to match its id`;
    } catch (e) { problem = e instanceof SyntaxError ? `not valid JSON: ${e.message}` : `cannot read ${file}`; }
  }
  if (problem) { console.error(problem); process.exit(1); }
  console.log('ok');
}
if (typeof process !== 'undefined' && process.argv?.[1]?.replaceAll('\\', '/').endsWith('/validate-level.mjs')) void main();

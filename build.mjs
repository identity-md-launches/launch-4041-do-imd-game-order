// Builds dist/ with plain Node and no packages: strips the types, wraps each module in its own
// scope, and inlines the script and styles into one HTML file next to the level data.
// node build.mjs            production build into dist/
// node build.mjs --test DIR the same build with a test handle on window, for browser checks
import { stripTypeScriptTypes } from 'node:module';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';
import { checkLevel } from './tools/validate-level.mjs';

const root = dirname(fileURLToPath(import.meta.url)), at = process.argv.indexOf('--test'), test = at > 0;
const out = test ? resolve(process.argv[at + 1]) : join(root, 'dist');
const order = [], seen = new Map(), exportsOf = new Map();

function visit(file) {
  if (seen.has(file)) { if (seen.get(file) === 'open') throw new Error(`Import cycle at ${relative(root, file)}`); return; }
  seen.set(file, 'open');
  let code = readFileSync(file, 'utf8').replace(/^#!.*/, '');
  if (file.endsWith('.ts')) code = stripTypeScriptTypes(code);
  const name = (f) => 'm_' + relative(root, f).replace(/\W/g, '_');
  code = code.replace(/^import\s*\{([^}]*)\}\s*from\s*'([^']+)';?/gm, (_, names, spec) => {
    const dep = resolve(dirname(file), spec);
    visit(dep);
    for (const n of names.split(',').map((x) => x.trim().split(/\s+as\s+/)[0]).filter(Boolean))
      if (!exportsOf.get(dep).includes(n)) throw new Error(`${relative(root, file)} imports ${n}, which ${relative(root, dep)} does not export`);
    return `const {${names.replace(/\s+as\s+/g, ': ')}} = ${name(dep)};`;
  });
  if (/^import\s/m.test(code)) throw new Error(`Unsupported import in ${relative(root, file)}`);
  const exported = [];
  code = code.replace(/^export\s+(const|let|class|function)\s+(\w+)/gm, (_, kind, id) => { exported.push(id); return `${kind} ${id}`; });
  if (/^export\s/m.test(code)) throw new Error(`Unsupported export in ${relative(root, file)}`);
  seen.set(file, 'done'); exportsOf.set(file, exported);
  const body = code.split('\n').map((l) => l.trimEnd()).filter((l) => l && !/^\s*\/\//.test(l)).join('\n');
  order.push(`const ${name(file)} = (() => {\n${body}\nreturn { ${exported.join(', ')} };\n})();`);
}

const levels = JSON.parse(readFileSync(join(root, 'levels/index.json'), 'utf8')).levels;
for (const { id } of levels) {
  const bad = checkLevel(JSON.parse(readFileSync(join(root, `levels/${id}.json`), 'utf8')));
  if (bad) throw new Error(`levels/${id}.json: ${bad}`);
}
visit(join(root, 'src/main.ts'));
const js = `'use strict';\n(() => {\nconst __TEST__ = ${test};\n${order.join('\n')}\n})();`;
new Script(js, { filename: 'flopyard.js' }); // Fails the build on a syntax error.
const css = readFileSync(join(root, 'src/styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\n\s*/g, '\n').replace(/\n+/g, '\n').trim();
const html = readFileSync(join(root, 'index.html'), 'utf8').replace('/*css*/', () => css).replace('/*js*/', () => js.replaceAll('</script', '<\\/script'));

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'index.html'), html);
cpSync(join(root, 'levels'), join(out, 'levels'), { recursive: true });
for (const f of ['favicon.svg', 'cover.webp']) if (existsSync(join(root, f))) cpSync(join(root, f), join(out, f)); else console.warn(`missing ${f}`);
const list = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? list(join(d, e.name)) : [join(d, e.name)]));
for (const f of list(out)) console.log(`${relative(root, f).padEnd(34)} ${(statSync(f).size / 1024).toFixed(1)} kB`);

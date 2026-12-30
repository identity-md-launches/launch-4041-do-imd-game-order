// Builds dist/: esbuild bundles the source with Three.js, and the script and styles are inlined
// into one HTML file next to the level data.
// node build.mjs            production build into dist/
// node build.mjs --test DIR the same build with a test handle on window, for browser checks
import { buildSync } from 'esbuild';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkLevel } from './tools/validate-level.mjs';

const root = dirname(fileURLToPath(import.meta.url)), at = process.argv.indexOf('--test'), test = at > 0;
const out = test ? resolve(process.argv[at + 1]) : join(root, 'dist');

const levels = JSON.parse(readFileSync(join(root, 'levels/index.json'), 'utf8')).levels;
for (const { id } of levels) {
  const bad = checkLevel(JSON.parse(readFileSync(join(root, `levels/${id}.json`), 'utf8')));
  if (bad) throw new Error(`levels/${id}.json: ${bad}`);
}
const { outputFiles } = buildSync({
  entryPoints: [join(root, 'src/main.ts')], bundle: true, write: false, format: 'iife', target: 'es2022', minify: !test, charset: 'utf8', legalComments: 'inline',
  define: { __TEST__: String(test) }, external: ['node:fs'], // Only the command line half of the level validator reads files.
});
const js = outputFiles[0].text.trim();
const css = readFileSync(join(root, 'src/styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\n\s*/g, '\n').replace(/\n+/g, '\n').trim();
const html = readFileSync(join(root, 'index.html'), 'utf8').replace('/*css*/', () => css).replace('/*js*/', () => js.replaceAll('</script', '<\\/script'));

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'index.html'), html);
cpSync(join(root, 'levels'), join(out, 'levels'), { recursive: true });
for (const f of ['favicon.svg', 'cover.webp']) if (existsSync(join(root, f))) cpSync(join(root, f), join(out, f)); else console.warn(`missing ${f}`);
const list = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? list(join(d, e.name)) : [join(d, e.name)]));
for (const f of list(out)) console.log(`${relative(root, f).padEnd(34)} ${(statSync(f).size / 1024).toFixed(1)} kB`);

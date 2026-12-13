// Biome through its WebAssembly build: the same rules as `biome check`, but it runs where the native biome.exe
// is blocked (Windows Application Control). Usage: node scripts/lint.mjs [--write]
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Biome } from '@biomejs/js-api/nodejs';

const root = fileURLToPath(new URL('..', import.meta.url));
const write = process.argv.includes('--write');
const SKIP = new Set(['node_modules', 'dist', '.cache', '.vitest', '.git', '.claude', 'docs', 'skill']);
const EXT = /\.(ts|tsx|js|mjs|json|css|html)$/;

const walk = (dir) =>
  readdirSync(dir).flatMap((name) => {
    if (SKIP.has(name) || name === 'package-lock.json') return [];
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : EXT.test(name) ? [p] : [];
  });

const config = JSON.parse(readFileSync(join(root, 'biome.json'), 'utf8'));
delete config.$schema;
const biome = new Biome();
const { projectKey } = biome.openProject(root);
biome.applyConfiguration(projectKey, config);

const plain = (s) =>
  s
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');

let errors = 0;
let warnings = 0;
let unformatted = 0;
for (const file of walk(root)) {
  const filePath = relative(root, file).split('\\').join('/');
  let source = readFileSync(file, 'utf8');
  const original = source;
  if (write) source = biome.lintContent(projectKey, source, { filePath, fixFileMode: 'safeFixes' }).content;
  const formatted = biome.formatContent(projectKey, source, { filePath }).content;
  if (write) {
    if (formatted !== original) writeFileSync(file, formatted);
    source = formatted;
  } else if (formatted !== source) {
    unformatted++;
    console.log(`${filePath}: not formatted (run npm run lint:fix)`);
  }
  // `biome check` fails on unsorted imports, which the API reports only as information.
  const found = biome
    .lintContent(projectKey, source, { filePath })
    .diagnostics.map((d) => (d.category.startsWith('assist/') ? { ...d, severity: 'error' } : d))
    .filter((d) => d.severity === 'error' || d.severity === 'warning');
  if (!found.length) continue;
  errors += found.filter((d) => d.severity === 'error').length;
  warnings += found.filter((d) => d.severity === 'warning').length;
  console.log(plain(biome.printDiagnostics(found, { filePath, fileSource: source })));
}
console.log(`Biome: ${errors} errors, ${warnings} warnings, ${unformatted} files not formatted.`);
if (errors || unformatted) process.exit(1);

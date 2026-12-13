import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const dir = new URL('../src/react/styles/', import.meta.url);
const files = [...readFileSync(new URL('index.css', dir), 'utf8').matchAll(/^@import (['"])\.\/([\w-]+\.css)\1;$/gm)].map((m) => m[2]);
if (!files.length) throw new Error('src/react/styles/index.css lists no files');
mkdirSync(new URL('../dist/react', import.meta.url), { recursive: true });
writeFileSync(new URL('../dist/react/styles.css', import.meta.url), files.map((f) => readFileSync(new URL(f, dir), 'utf8')).join('\n'));

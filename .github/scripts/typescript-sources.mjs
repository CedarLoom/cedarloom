// Fails on a tracked .mjs under plugins/*/ outside test/, and on a tracked .mjs and .mts of the same name side by side under
// plugins/. Node runs each .mts as it is, so a .mjs left beside it would be a second copy that nothing keeps equal.
// Usage: node .github/scripts/typescript-sources.mjs
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const tracked = new Set(execFileSync('/usr/bin/git', ['ls-files', '-z', '--', 'plugins'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean));
const scripts = [...tracked].filter((path) => /^plugins\/[^/]+\/.+\.mjs$/.test(path) && !path.split('/').includes('test'));
const twins = [...tracked].filter((path) => path.endsWith('.mjs') && tracked.has(path.replace(/\.mjs$/, '.mts')));
const errors = [
  ...scripts.filter((path) => !twins.includes(path)).map((path) => `${path}: a plugin script is written as .mts; rename it and type it`),
  ...twins.map((path) => `${path}: a .mts of the same name is beside it; keep only the .mts`),
];
for (const e of errors) console.log(`::error::${e}`);
console.log(`${scripts.length} plugin .mjs scripts found, ${errors.length} errors`);
process.exit(errors.length ? 1 : 0);

// Fails on a tracked .mjs of the packages, the plugin or the CLI: Node runs each .mts as it is.
// Usage: node .github/scripts/typescript-sources.mjs
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const scripts = execFileSync('/usr/bin/git', ['ls-files', '-z', '--', 'packages/*.mjs', 'plugins/*.mjs', 'cli/*.mjs'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
for (const path of scripts) console.log(`::error::${path}: a script here is written as .mts; rename it and type it`);
process.exit(scripts.length ? 1 : 0);

// Publishes the schemas core holds for each capability an extension may provide (plugins/cedarloom/providers/<capability>/
// extension.schema.json) as cli/contract/providers/<capability>.schema.json, beside the CLI's JSON contract and in its version
// (contract-bump.mjs).
// Usage: node .github/scripts/provider-contract.mjs [--check]   (--check: exit 1 when a published copy differs from core or is extra)
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROVIDER_CAPABILITIES } from '../../plugins/cedarloom/extensions/manifest.mts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = join(root, 'cli/contract/providers');
const check = process.argv.includes('--check');

const want = new Map(PROVIDER_CAPABILITIES.map((c) => [`${c}.schema.json`, readFileSync(join(root, `plugins/cedarloom/providers/${c}/extension.schema.json`), 'utf8')]));
let have = [];
try { have = readdirSync(OUT); } catch { /* no folder yet */ }
const stale = [...want].filter(([name, text]) => !have.includes(name) || readFileSync(join(OUT, name), 'utf8') !== text).map(([name]) => name);
const extra = have.filter((name) => !want.has(name));
if (check) {
  if (stale.length || extra.length) {
    console.error(`provider-contract: cli/contract/providers/ differs from core (${[...stale, ...extra].join(', ')}): run node .github/scripts/provider-contract.mjs and commit the result`);
    process.exit(1);
  }
} else {
  mkdirSync(OUT, { recursive: true });
  for (const name of stale) writeFileSync(join(OUT, name), want.get(name));
  for (const name of extra) rmSync(join(OUT, name));
}

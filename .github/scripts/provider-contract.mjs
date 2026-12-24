// Publishes the schemas core holds for each capability an extension may provide (packages/providers/src/<capability>/
// extension.schema.json) as cli/contract/providers/<capability>.schema.json, beside the CLI's JSON contract and in its version
// (contract-bump.mjs), and the schema of the file bench export writes as cli/contract/bench-export.schema.json.
// Usage: node .github/scripts/provider-contract.mjs [--check]   (--check: exit 1 when a published copy differs from core or is extra)
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROVIDER_CAPABILITIES } from '../../packages/contracts/src/manifest.mts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = join(root, 'cli/contract');
const check = process.argv.includes('--check');

const BENCH = 'bench-export.schema.json';
const want = new Map([
  ...PROVIDER_CAPABILITIES.map((c) => [`providers/${c}.schema.json`, readFileSync(join(root, `packages/providers/src/${c}/extension.schema.json`), 'utf8')]),
  [BENCH, readFileSync(join(root, 'packages/bench/src/export.schema.json'), 'utf8')],
]);
let have = [];
try { have = readdirSync(join(OUT, 'providers')).map((name) => `providers/${name}`); } catch { /* no folder yet */ }
if (existsSync(join(OUT, BENCH))) have.push(BENCH);
const stale = [...want].filter(([name, text]) => !have.includes(name) || readFileSync(join(OUT, name), 'utf8') !== text).map(([name]) => name);
const extra = have.filter((name) => !want.has(name));
if (check) {
  if (stale.length || extra.length) {
    console.error(`provider-contract: cli/contract/ differs from core (${[...stale, ...extra].join(', ')}): run node .github/scripts/provider-contract.mjs and commit the result`);
    process.exit(1);
  }
} else {
  mkdirSync(join(OUT, 'providers'), { recursive: true });
  for (const name of stale) writeFileSync(join(OUT, name), want.get(name));
  for (const name of extra) rmSync(join(OUT, name));
}

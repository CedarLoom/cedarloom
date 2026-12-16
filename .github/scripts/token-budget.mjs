// Runs and re-exports @cedarloom/skills's audit/scripts/token-budget.mts from outside node_modules so Node's built-in type stripping accepts it.
// Usage: node .github/scripts/token-budget.mjs <measure|protect|cut|baseline|check> [options]
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isMain } from './main.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const source = join(root, 'node_modules/@cedarloom/skills/skills/audit/scripts');
const staging = mkdtempSync(join(tmpdir(), 'cl-token-budget-'));
process.on('exit', () => rmSync(staging, { recursive: true, force: true }));

try {
  cpSync(source, staging, { recursive: true, dereference: true });
} catch (error) {
  if (error?.code === 'ENOENT') throw new Error('@cedarloom/skills is not installed in node_modules: run pnpm install --frozen-lockfile --ignore-scripts');
  throw error;
}

const mod = await import(pathToFileURL(join(staging, 'token-budget.mts')).href);
export const { check, loadConfig, measure, run } = mod;

if (isMain(import.meta.url)) {
  try {
    process.exitCode = run(process.argv.slice(2));
  } catch (error) {
    console.error(error.message.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '?'));
    process.exitCode = 2;
  }
}

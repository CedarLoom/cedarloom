// Runs and re-exports the scripts of @cedarloom/skills's audit skill (token-budget.mts, lint.mts) from outside node_modules, so Node's
// built-in type stripping accepts them. Run as a script, it lints the repository: node .github/scripts/skills-audit.mjs [<folder>] [--json]
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isMain } from './main.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const source = join(root, 'node_modules/@cedarloom/skills/skills/audit/scripts');
const staging = mkdtempSync(join(tmpdir(), 'cl-skills-audit-'));
process.on('exit', () => rmSync(staging, { recursive: true, force: true }));

try {
  cpSync(source, staging, { recursive: true, dereference: true });
} catch (error) {
  if (error?.code === 'ENOENT') throw new Error('@cedarloom/skills is not installed in node_modules: run pnpm install --frozen-lockfile --ignore-scripts');
  throw error;
}

const load = (name) => import(pathToFileURL(join(staging, name)).href);
export const budget = await load('token-budget.mts');
export const lint = await load('lint.mts');

if (isMain(import.meta.url)) {
  try {
    process.exitCode = lint.run(process.argv.slice(2));
  } catch (error) {
    console.error(error.message.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '?'));
    process.exitCode = 2;
  }
}

import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

// A copy of the plugin folder gets the bundled packages where an installed plugin has them, in its node_modules: the root package.json's dependencies, the workspace package from packages/.
export function linkBundled(plugin) {
  mkdirSync(join(plugin, 'node_modules/@cedarloom'), { recursive: true });
  symlinkSync(dirname(dirname(createRequire(import.meta.url).resolve('@cedarloom/hosts/host'))), join(plugin, 'node_modules/@cedarloom/hosts'));
  for (const name of ['ajv', 'yaml']) {
    symlinkSync(dirname(createRequire(import.meta.url).resolve(`${name}/package.json`)), join(plugin, 'node_modules', name));
  }
}

let staged;
// The pinned @cedarloom/skills outside node_modules, where Node runs its .mts scripts: a folder for CEDARLOOM_SKILLS_DIR, copied once per test process.
export function stagedSkills() {
  if (staged) return staged;
  staged = mkdtempSync(join(tmpdir(), 'cl-skills-'));
  process.on('exit', () => rmSync(staged, { recursive: true, force: true }));
  cpSync(dirname(createRequire(import.meta.url).resolve('@cedarloom/skills/package.json')), staged, { recursive: true, dereference: true });
  return staged;
}

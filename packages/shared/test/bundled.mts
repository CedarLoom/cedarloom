import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUILT_IN_EXTENSIONS } from '@cedarloom/contracts/built-in';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
// The packages root's node_modules holds for a copy of the plugin: those of root's own packages/, this checkout's extensions, and the npm packages the plugin imports.
export function linkPackages(root: string) {
  const modules = join(root, 'node_modules');
  mkdirSync(join(modules, '@cedarloom'), { recursive: true });
  for (const name of readdirSync(join(root, 'packages'))) symlinkSync(join(root, 'packages', name), join(modules, '@cedarloom', name));
  for (const name of BUILT_IN_EXTENSIONS) symlinkSync(join(ROOT, 'extensions', name), join(modules, '@cedarloom', `extension-${name}`));
  for (const name of ['ajv', 'yaml']) symlinkSync(dirname(createRequire(import.meta.url).resolve(`${name}/package.json`)), join(modules, name));
}
// A checkout in the new folder root with copies of the plugin and its packages, without their tests, so its scripts run the copies: a
// linked package would find this checkout's plugin. Returns the plugin's folder.
export function copyPlugin(root: string) {
  for (const folder of ['plugins/cedarloom', 'packages']) cpSync(join(ROOT, folder), join(root, folder), { recursive: true, filter: (path) => !['node_modules', 'test', 'evals'].includes(basename(path)) });
  linkPackages(root);
  return join(root, 'plugins', 'cedarloom');
}

let staged: string | undefined;
// The pinned @cedarloom/skills outside node_modules, where Node runs its .mts scripts: a folder for CEDARLOOM_SKILLS_DIR, copied once per test process.
export function stagedSkills() {
  if (staged) return staged;
  staged = mkdtempSync(join(tmpdir(), 'cl-skills-'));
  const folder = staged;
  process.on('exit', () => rmSync(folder, { recursive: true, force: true }));
  cpSync(dirname(createRequire(import.meta.url).resolve('@cedarloom/skills/package.json')), staged, { recursive: true, dereference: true });
  return staged;
}

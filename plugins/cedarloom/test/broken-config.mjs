import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

// The environment of a hook whose config cannot be resolved: a machine config with features and a repos section, so the loader
// asks git for origin's URL, and a git first on PATH that exits 3. git is that program's path, as the error names it.
export function brokenConfig(features) {
  const home = mkdtempSync(join(tmpdir(), 'broken-config-'));
  mkdirSync(join(home, 'cedarloom'));
  writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), JSON.stringify({ features, repos: { 'o/r': {} } }));
  mkdirSync(join(home, 'bin'));
  const git = join(home, 'bin', 'git');
  writeFileSync(git, '#!/bin/sh\nexit 3\n');
  chmodSync(git, 0o755);
  return { git, env: { ...process.env, XDG_CONFIG_HOME: home, PATH: `${join(home, 'bin')}${delimiter}${process.env.PATH}` } };
}

import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

// The environment of a hook whose config cannot be resolved: a user config with features and a repos section, so the loader
// asks git for origin's URL, and a git first on PATH that exits 3. state is the hook's XDG_STATE_HOME.
export function brokenConfig(features: Record<string, boolean>) {
  const home = mkdtempSync(join(tmpdir(), 'broken-config-'));
  mkdirSync(join(home, 'cedarloom'));
  writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), JSON.stringify({ features, repos: { 'o/r': {} } }));
  mkdirSync(join(home, 'bin'));
  writeFileSync(join(home, 'bin', 'git'), '#!/bin/sh\nexit 3\n');
  chmodSync(join(home, 'bin', 'git'), 0o755);
  return { state: home, env: { ...process.env, XDG_CONFIG_HOME: home, XDG_STATE_HOME: home, PATH: `${join(home, 'bin')}${delimiter}${process.env['PATH']}` } };
}

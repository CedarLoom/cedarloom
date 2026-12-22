import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// A Codex home with the CedarLoom plugin enabled, its hooks on and a guard hook that runs, so a Codex start passes the hooks check on any machine.
export function codexHome() {
  const home = mkdtempSync(join(tmpdir(), 'codex-home-'));
  const plugin = join(home, 'plugins', 'cache', 'cedarloom', 'cedarloom', '9.9.0');
  mkdirSync(join(plugin, 'hooks', 'guard'), { recursive: true });
  writeFileSync(join(plugin, 'hooks', 'guard', 'guard.mts'), '');
  mkdirSync(join(plugin, '.codex-plugin'));
  writeFileSync(join(plugin, 'hooks', 'codex.json'), '{"hooks":{"SessionStart":[{"hooks":[{"type":"command","command":"true"}]}]}}');
  writeFileSync(join(plugin, '.codex-plugin', 'plugin.json'), '{"name":"cedarloom","version":"9.9.0","hooks":"./hooks/codex.json"}');
  writeFileSync(join(home, 'config.toml'), '[plugins."cedarloom@cedarloom"]\nenabled = true\n');
  return home;
}

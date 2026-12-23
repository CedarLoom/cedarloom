// Where Claude Code and Codex keep their settings and record their installed plugins.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tomlTables } from '@cedarloom/hosts/agent/codex';
import { HOSTS } from '@cedarloom/hosts/registry';

export const claudeFolder = () => HOSTS.claude.stateFolder(process.env);
export const codexFolder = () => HOSTS.codex.stateFolder(process.env);
// Claude Code's list of installed plugins; known_marketplaces.json lies beside it.
export const installedList = () => join(process.env['CLAUDE_CODE_PLUGIN_CACHE_DIR'] || join(claudeFolder(), 'plugins'), 'installed_plugins.json');
// The tables of Codex's config.toml, none while it has no such file.
export function codexTables(): Map<string, Record<string, string>> {
  const file = join(codexFolder(), 'config.toml');
  try { return tomlTables(readFileSync(file, 'utf8')); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return new Map();
    throw new Error(`${file}: not read: ${(e as Error).message}`);
  }
}
export const entries = (folder: string) => { try { return readdirSync(folder); } catch { return []; } };

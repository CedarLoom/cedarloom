// Where Claude Code and Codex keep their settings and record their installed plugins.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { HOSTS } from '@cedarloom/hosts/registry';

export const claudeFolder = () => HOSTS.claude.stateFolder(process.env);
export const codexFolder = () => HOSTS.codex.stateFolder(process.env);
// Claude Code's list of installed plugins; known_marketplaces.json lies beside it.
export const installedList = () => join(process.env['CLAUDE_CODE_PLUGIN_CACHE_DIR'] || join(claudeFolder(), 'plugins'), 'installed_plugins.json');
export const entries = (folder: string) => { try { return readdirSync(folder); } catch { return []; } };

// Whether each agent has the skills plugin, which the cedarloom plugin depends on, and the command that installs it there.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { codexVersions } from '@cedarloom/shared/codex-cache';
import { agyInstall, agyPlugins, claudeInstall, codexHome, copilotHome, installOf, MARKETPLACE, PLUGIN, type PluginAgent, SKILLS_PLUGIN, SOURCE } from './plugin.mts';

const ID = `${SKILLS_PLUGIN}@${MARKETPLACE}`;

/** The tables of Codex's config.toml, none without one. */
export function codexTables(): Map<string, Record<string, string>> {
  try { return tomlTables(readFileSync(join(codexHome(), 'config.toml'), 'utf8')); } catch { return new Map(); }
}
function codexSkillsInstalled(): boolean {
  const enabled = codexTables().get(`plugins."${ID}"`)?.['enabled'];
  return enabled !== 'false' && (enabled === 'true' || codexVersions(join(codexHome(), 'plugins', 'cache', MARKETPLACE, SKILLS_PLUGIN)).length > 0);
}
// Antigravity names no source, so skills at another version than the cedarloom plugin's count as missing: both ship in one release.
export function agySkillsInstalled(listed = agyPlugins()): boolean {
  const [own, skills] = [PLUGIN, SKILLS_PLUGIN].map((name) => listed.find((p) => p['name'] === name));
  return skills !== undefined && (own === undefined || skills['version'] === own['version']);
}

// The tables of a TOML file, each as its header text and its key = value lines.
// shortcut: reads only one-line `key = value` pairs, enough for Codex's plugin and marketplace tables; parse TOML fully if a value spans lines.
function tomlTables(text: string): Map<string, Record<string, string>> {
  const tables = new Map<string, Record<string, string>>();
  let at: Record<string, string> = {};
  for (const line of text.split('\n').map((l) => l.trim())) {
    // An array of tables keeps its keys out of the table before it.
    if (line.startsWith('[[')) at = {};
    const header = /^\[([^[\]]+)\]\s*(#.*)?$/.exec(line)?.[1];
    if (header !== undefined) tables.set(header.trim(), (at = tables.get(header.trim()) ?? {}));
    // A quoted value without its quotes, else the value up to a comment.
    const pair = /^([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^#\s]*))/.exec(line);
    if (pair) at[pair[1] ?? ''] = pair[2] ?? pair[3] ?? pair[4] ?? '';
  }
  return tables;
}

// The skills plugin on each host: whether it is installed, and the command that installs it, after the marketplace where the host lacks
// the cedarloom plugin too. Copilot reads the settings of the repository it runs in, so its command runs in the home folder.
const after = (host: PluginAgent, market: string, install: string) => (installOf(host) ? install : `${market} && ${install}`);
export const SKILLS: Record<PluginAgent, { installed: () => boolean; install: () => string }> = {
  claude: { installed: () => claudeInstall(SKILLS_PLUGIN) !== undefined, install: () => after('claude', `claude plugin marketplace add ${SOURCE}`, `claude plugin install ${ID} --scope user`) },
  codex: { installed: codexSkillsInstalled, install: () => after('codex', `codex plugin marketplace add ${SOURCE.replace('#', '@')}`, `codex plugin add ${ID}`) },
  antigravity: { installed: () => agySkillsInstalled(), install: () => agyInstall(SKILLS_PLUGIN) },
  copilot: { installed: () => existsSync(join(copilotHome(), 'installed-plugins', MARKETPLACE, SKILLS_PLUGIN)), install: () => `(cd ~ && ${after('copilot', `copilot plugin marketplace add ${SOURCE}`, `copilot plugin install ${ID}`)})` },
};

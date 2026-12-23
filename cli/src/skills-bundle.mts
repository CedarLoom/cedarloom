// Whether each agent has the skills bundle the plugin depends on.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { agyPlugins, agySkillsInstall, codexHome, copilotHome, entries, installedList, newest, type PluginAgent, type SkillsPin, skillsTag } from './plugin.mts';
import { readJson } from './values.mts';

function claudeSkillsInstalled(pin: SkillsPin): boolean {
  const records = (readJson(installedList()) as { plugins?: Record<string, unknown[]> } | undefined)?.plugins ?? {};
  return Object.hasOwn(records, `${pin.bundle}@${pin.marketplace}`);
}

export function codexSkillsInstalled(pin: SkillsPin, tables?: Map<string, Record<string, string>>): boolean {
  const codex = codexHome();
  let config = tables;
  if (!config) {
    config = new Map<string, Record<string, string>>();
    try { config = tomlTables(readFileSync(join(codex, 'config.toml'), 'utf8')); } catch { /* no config */ }
  }
  const cache = join(codex, 'plugins', 'cache', pin.marketplace, pin.bundle);
  const entry = config.get(`plugins."${pin.bundle}@${pin.marketplace}"`);
  if (entry?.['enabled'] === 'false') return false;
  return newest(cache) !== undefined || entry?.['enabled'] === 'true';
}
export function agySkillsInstalled(pin: SkillsPin, listed = agyPlugins()): boolean {
  const names = new Set(listed.map((p) => (typeof p['name'] === 'string' ? p['name'] : '')).filter(Boolean));
  return names.has(pin.bundle) || names.has(pin.package);
}
function copilotSkillsInstalled(pin: SkillsPin): boolean {
  const base = join(copilotHome(), 'installed-plugins');
  const names = new Set([...entries(join(base, pin.marketplace)), ...entries(join(base, '_direct'))]);
  return names.has(pin.bundle);
}

// The tables of a TOML file, each as its header text and its key = value lines.
// shortcut: reads only one-line `key = value` pairs, enough for Codex's plugin and marketplace tables; parse TOML fully if a value spans lines.
export function tomlTables(text: string): Map<string, Record<string, string>> {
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

// The skills bundle on each host: whether it is installed, whether updating an older install of the plugin adds it (updateAdds), else
// only updates it, and the command that installs it. Copilot reads the settings of the
// repository it runs in, so its command runs in the home folder.
export const SKILLS: Record<PluginAgent, { installed: (pin: SkillsPin) => boolean; updateAdds: boolean; install: (pin: SkillsPin) => string }> = {
  claude: { installed: claudeSkillsInstalled, updateAdds: false, install: (pin) => `claude plugin marketplace add ${pin.repo}#${skillsTag(pin)} && claude plugin install ${pin.bundle}@${pin.marketplace} --scope user` },
  codex: { installed: (pin) => codexSkillsInstalled(pin), updateAdds: true, install: (pin) => `codex plugin marketplace add ${pin.repo}@${skillsTag(pin)} && codex plugin add ${pin.bundle}@${pin.marketplace}` },
  antigravity: { installed: (pin) => agySkillsInstalled(pin), updateAdds: true, install: (pin) => agySkillsInstall(skillsTag(pin), pin.repo) },
  copilot: { installed: copilotSkillsInstalled, updateAdds: true, install: (pin) => `(cd ~ && copilot plugin marketplace add ${pin.repo}#${skillsTag(pin)} && copilot plugin install ${pin.bundle}@${pin.marketplace})` },
};

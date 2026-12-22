// The installed skills, plugins, subagents and MCP servers of Claude Code and Codex.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { type Check, type CheckModule } from '../doctor.mts';
import { agyPlugins, agySkillsInstall, codexHome, entries, installedList, installOf, newest, PLUGIN, pluginAgent, readSkillsPin, skillsTag } from '../plugin.mts';
import { onPath } from '../process.mts';
import { agySkillsInstalled, codexSkillsInstalled, copilotSkillsInstalled, tomlTables } from '../skills-bundle.mts';
import { UNUSED_DAYS } from '../usage-scan.mts';
import { type Doc, readJson, real } from '../values.mts';

// The name front matter of a skill's or subagent's file, else fallback.
const nameIn = (file: string, fallback: string) => {
  try { return /^name:\s*["']?([^"'\n]+?)["']?\s*$/m.exec(readFileSync(file, 'utf8').split(/^---\s*$/m)[1] ?? '')?.[1] ?? fallback; } catch { return fallback; }
};
// Folders without the ones that are the same folder by real path, as from the home folder.
const distinct = (folders: string[]) => [...new Map(folders.map((f) => [real(f), f])).values()];

// Doctor's advice on the installed skills, plugins, subagents and MCP servers of Claude Code and Codex, each with its evidence:
// loaded twice, stale plugin record, no lock entry, record bloat and, with the plugin's usage scan, unused for 30 days.
function skillFindings(scan: Doc[] | string): Check[] {
  const found: Check[] = [];
  const advise = (id: string, text: string) => found.push({ id, status: 'advice', text });
  const claudeDir = process.env['CLAUDE_CONFIG_DIR'] || join(homedir(), '.claude');
  const codex = codexHome();
  const agents = join(homedir(), '.agents');
  const cwd = process.cwd();
  const recordsFile = installedList();
  type PluginRecord = { scope?: string; installPath?: string; projectPath?: string };
  const records = Object.entries((readJson(recordsFile) as { plugins?: Record<string, PluginRecord[]> } | undefined)?.plugins ?? {});

  // A missing list of marketplaces leaves the records unjudged.
  const marketsFile = join(dirname(recordsFile), 'known_marketplaces.json');
  const markets = readJson(marketsFile) as Record<string, { installLocation?: string }> | undefined;
  for (const [id] of markets ? records : []) {
    const at = id.lastIndexOf('@'), name = id.slice(0, at), market = id.slice(at + 1);
    const location = markets?.[market]?.installLocation;
    const catalog = location && join(location, '.claude-plugin', 'marketplace.json');
    const listed = catalog ? (readJson(catalog) as { plugins?: { name?: string }[] } | undefined)?.plugins : undefined;
    if (!location) advise(`skills:stale:${id}`, `stale plugin record: ${id} (marketplace ${market} is not in ${marketsFile})`);
    else if (!existsSync(location)) advise(`skills:stale:${id}`, `stale plugin record: ${id} (marketplace ${market}'s folder ${location} is gone)`);
    else if (Array.isArray(listed) && !listed.some((p) => p.name === name)) advise(`skills:stale:${id}`, `stale plugin record: ${id} (${catalog} does not list ${name})`);
  }

  for (const [id, list] of records) {
    const gone = list.flatMap((r) => ((r.scope === 'local' || r.scope === 'project') && r.projectPath && !existsSync(r.projectPath) ? [dirname(r.projectPath)] : []));
    if (gone.length) advise(`skills:bloat:${id}`, `record bloat: ${id} has ${gone.length} records of project folders that are gone, under ${[...new Set(gone)].slice(0, 3).join(', ')} (${recordsFile})`);
  }

  // The enabled plugins of each agent, as [plugin id, install folder].
  const enabled = Object.assign({}, ...[join(claudeDir, 'settings.json'), join(cwd, '.claude', 'settings.json'), join(cwd, '.claude', 'settings.local.json')].map((f) => (readJson(f) as { enabledPlugins?: Record<string, boolean> } | undefined)?.enabledPlugins ?? {})) as Record<string, boolean>;
  const claudePlugins = records.flatMap(([id, list]): [string, string][] => {
    const record = list.find((r) => r.installPath && (r.scope === 'user' || r.projectPath === cwd));
    return enabled[id] === true && record?.installPath ? [[id, record.installPath]] : [];
  });
  let tables = new Map<string, Record<string, string>>();
  try { tables = tomlTables(readFileSync(join(codex, 'config.toml'), 'utf8')); } catch { /* no config: no plugin */ }
  const codexPlugins = [...tables].flatMap(([header, keys]): [string, string][] => {
    const id = /^plugins\."([^"@]+)@([^"]+)"$/.exec(header);
    const cache = id && join(codex, 'plugins', 'cache', id[2] ?? '', id[1] ?? '');
    const version = cache && keys['enabled'] !== 'false' ? newest(cache) : undefined;
    return cache && version ? [[`${id[1]}@${id[2]}`, join(cache, version)]] : [];
  });
  const byAgent: [string, [string, string][], string[]][] = [
    ['Claude Code', claudePlugins, distinct([join(claudeDir, 'skills'), join(cwd, '.claude', 'skills')])],
    ['Codex', codexPlugins, distinct([join(agents, 'skills'), join(codex, 'skills'), join(cwd, '.agents', 'skills')])],
  ];
  // shortcut: matches skills by folder name only, not by front matter name or SKILL.md text; compare those if a copy goes unseen.
  for (const [agent, plugins, folders] of byAgent) {
    for (const [id, root] of plugins) {
      for (const skill of entries(join(root, 'skills')).filter((f) => existsSync(join(root, 'skills', f, 'SKILL.md')))) {
        for (const folder of folders.filter((f) => existsSync(join(f, skill, 'SKILL.md')))) advise(`skills:twice:${agent}:${id}:${skill}`, `loaded twice: ${skill} in ${agent}, by plugin ${id} (${join(root, 'skills', skill)}) and the folder ${join(folder, skill)}`);
      }
    }
  }

  // Check @cedarloom/skills plugin presence on Codex, Antigravity and Copilot CLI.
  let pinFolder: string | undefined;
  try { pinFolder = installOf(pluginAgent())?.folder; } catch { /* invalid pluginAgent */ }
  const skillsPin = readSkillsPin(pinFolder);
  if (installOf('codex') && !codexSkillsInstalled(skillsPin, tables)) {
    advise('skills:missing-bundle:codex', `skills plugin missing in Codex: run codex plugin marketplace add ${skillsPin.repo}@${skillsTag(skillsPin)} && codex plugin add ${skillsPin.bundle}@${skillsPin.marketplace}`);
  }
  const agyListed = agyPlugins();
  if (agyListed.some((p) => p['name'] === PLUGIN) && !agySkillsInstalled(skillsPin, agyListed)) {
    advise('skills:missing-bundle:antigravity', `skills plugin missing in Antigravity: run ${agySkillsInstall(skillsTag(skillsPin), skillsPin.repo)}`);
  }
  if (onPath('copilot') && !copilotSkillsInstalled(skillsPin)) {
    advise('skills:missing-bundle:copilot', `skills plugin missing in Copilot CLI: run copilot plugin marketplace add ${skillsPin.repo}#${skillsTag(skillsPin)} && copilot plugin install ${skillsPin.bundle}@${skillsPin.marketplace}`);
  }

  // A global skill is tracked when the skills CLI's lock file has an entry of its name.
  // shortcut: reads Claude Code's and the skills CLI's global folders, not Codex's own; add it if Codex skills go unseen.
  const lockFile = join(agents, '.skill-lock.json');
  const lock = (readJson(lockFile) as { skills?: Record<string, unknown> } | undefined)?.skills ?? {};
  const seen = new Set<string>();
  for (const folder of [join(agents, 'skills'), join(claudeDir, 'skills')]) {
    for (const name of entries(folder)) {
      const path = join(folder, name), target = real(path);
      if (!existsSync(join(path, 'SKILL.md')) || seen.has(target)) continue;
      seen.add(target);
      if (!Object.hasOwn(lock, name) && !Object.hasOwn(lock, basename(target))) advise(`skills:no-lock:${path}`, `no lock entry: ${name} (${path}${target === path ? '' : ` -> ${target}`}, not in ${lockFile}): nothing updates it`);
    }
  }

  if (typeof scan === 'string') {
    found.push({ id: 'skills:unused', status: 'skipped', text: `use in ${UNUSED_DAYS} days unknown: ${scan}` });
    return found;
  }
  // Uses per kind and name over every agent; an MCP server counts by its tools, mcp__<server>__<tool>, where Claude Code writes each
  // character of the server's name outside A-Za-z0-9_- as _.
  const counted = scan.filter((r) => Number(r['count']) > 0);
  const used = new Set(counted.map((r) => `${String(r['kind'])}\0${String(r['name'])}`));
  const tools = counted.filter((r) => r['kind'] === 'tool').map((r) => String(r['name']));
  const isUsed = (kind: string, names: string[]) => (kind === 'mcp' ? names.some((n) => tools.some((t) => t.startsWith(`mcp__${n.replace(/[^A-Za-z0-9_-]/g, '_')}__`))) : names.some((n) => used.has(`${kind}\0${n}`)));
  const cutoff = Date.now() - UNUSED_DAYS * 86_400_000;
  const old = (file: string) => { try { return statSync(file).mtimeMs < cutoff; } catch { return false; } };
  // Each item as its kind, the names a use may carry (the first one shown), its file and its listing entry. A skill counts by its
  // name front matter and, as a read of its SKILL.md stores it, its folder name.
  const items: [kind: string, names: string[], file: string, entry: string][] = [];
  for (const [, plugins, folders] of byAgent) {
    for (const folder of folders) {
      for (const skill of entries(folder)) {
        const file = join(folder, skill, 'SKILL.md');
        items.push(['skill', [nameIn(file, skill), skill], file, join(folder, skill)]);
      }
    }
    for (const [id, root] of plugins) {
      const name = id.split('@')[0];
      for (const skill of entries(join(root, 'skills'))) {
        const file = join(root, 'skills', skill, 'SKILL.md');
        items.push(['skill', [`${name}:${nameIn(file, skill)}`, skill], file, join(root, 'skills', skill)]);
      }
      // The manifest's agents list, else the agents folder; a listed folder stands for its .md files.
      const listed = (readJson(join(root, '.claude-plugin', 'plugin.json')) as { agents?: string | string[] } | undefined)?.agents;
      const agentFiles = (listed ? [listed].flat().map((p) => join(root, p)) : [join(root, 'agents')])
        .flatMap((p) => p.endsWith('.md') ? [p] : entries(p).filter((f) => f.endsWith('.md')).map((f) => join(p, f)));
      for (const file of agentFiles) items.push(['subagent', [`${name}:${nameIn(file, basename(file, '.md'))}`], file, file]);
    }
  }
  for (const folder of distinct([join(claudeDir, 'agents'), join(cwd, '.claude', 'agents')])) {
    for (const agent of entries(folder).filter((f) => f.endsWith('.md'))) items.push(['subagent', [nameIn(join(folder, agent), agent.slice(0, -3))], join(folder, agent), join(folder, agent)]);
  }
  // shortcut: reads the servers of the repository's .mcp.json only: those in ~/.claude.json have no date of their own to tell a new one.
  const mcpFile = join(cwd, '.mcp.json');
  for (const server of Object.keys((readJson(mcpFile) as { mcpServers?: Doc } | undefined)?.mcpServers ?? {})) items.push(['mcp', [server], mcpFile, `${mcpFile} mcpServers.${server}`]);
  const listed = new Set<string>();
  for (const [kind, names, file, entry] of items) {
    const key = `${kind}\0${names[0]}`;
    if (listed.has(key) || !old(file) || isUsed(kind, names)) continue;
    listed.add(key);
    advise(`skills:unused:${kind}:${names[0]}`, `unused for ${UNUSED_DAYS} days: ${names[0]} (${kind === 'mcp' ? 'MCP server' : kind}, ${entry})`);
  }
  return found;
}

export default { order: 160, run: async ({ usage }) => skillFindings(await usage()) } satisfies CheckModule;

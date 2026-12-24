// Each agent's CedarLoom keys against the suggested values.
import { type SpawnOptions } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hooksDisabled } from '@cedarloom/hosts/copilot';
import { REPOSITORY } from '@cedarloom/hosts/host';
import { AGENTS, HOSTS } from '@cedarloom/hosts/registry';
import { AGY_INSTALL, agyListed, claudeInstall, codexHome, codexInstall, configuredHosts, copilotHome, installedList, installOf, MARKETPLACE, PLUGIN, PLUGIN_AGENTS, pluginAgent, scriptIn, SOURCE, userFile, versionOf } from './plugin.mts';
import { onPath, started } from './process.mts';
import { releasedTag } from './release.mts';
import { tomlTables } from './skills-bundle.mts';
import { type Doc, isObject, quoted, readJson, same } from './values.mts';

// A host as the rows name it: by its plugin bundle.
export type AgentName = 'claude-code' | 'codex' | 'antigravity' | 'opencode' | 'copilot';
export const agentOf = (name: AgentName) => AGENTS.find((agent) => HOSTS[agent].bundle === name) ?? 'claude';
// The roles compared on each host. Setup proposes none on OpenCode, whose grades pick an open model by route at run time, and none on
// Copilot CLI; the verifier runs on a Claude model.
const COMPARED: Record<AgentName, { roles: boolean; verifier: boolean }> = {
  'claude-code': { roles: true, verifier: true }, codex: { roles: true, verifier: false }, antigravity: { roles: true, verifier: false }, opencode: { roles: false, verifier: false },
  copilot: { roles: false, verifier: false },
};
type CompareScope = 'user' | 'owner' | 'local' | 'project';
const isCompareScope = (layer: unknown): layer is CompareScope => layer === 'user' || layer === 'owner' || layer === 'local' || layer === 'project';
type SetTarget = { scope: CompareScope; key: string; value: unknown };
// A row of config compare: CedarLoom's suggested value of an agent's key, the machine's, and for a difference the fix (plus the
// structured `set` target for CedarLoom-owned settings). missing: a value is not set or not read (null), or the agent is not installed.
type Row = { agent: AgentName; key: string; suggested: unknown; actual: unknown; state: 'match' | 'differs' | 'missing'; fix?: string; set?: SetTarget };
const compared = (agent: AgentName, key: string, suggested: unknown, actual: unknown, fix: string, set?: SetTarget): Row => {
  const state = suggested === null || actual === null ? 'missing' : JSON.stringify(suggested) === JSON.stringify(actual) ? 'match' : 'differs';
  return { agent, key, suggested, actual, state, ...(state === 'match' ? {} : { fix, ...(state === 'differs' && set !== undefined ? { set } : {}) }) };
};
const byAgent = (rows: Row[]) => rows.sort((a, b) => AGENTS.indexOf(agentOf(a.agent)) - AGENTS.indexOf(agentOf(b.agent)));
const openFix = (folder: string) => `git -C ${quoted(folder)} pull && node ${quoted(scriptIn(folder, 'opencode/install.mts'))}`;
/** No installed plugin has the config loader this command runs. rows: those that need none, and one that names the fix. */
export class NoLoader extends Error {
  readonly rows: Row[];
  constructor(message: string, rows: Row[]) { super(message); this.rows = rows; }
}
const setCommand = ({ scope, key, value }: SetTarget) =>
  `cedarloom config set${scope === 'user' ? '' : ` --scope ${scope}`} ${key} ${JSON.stringify(value)}`;
// A source as owner/repo#branch where it is a GitHub repository, else its URL or path. GitHub names ignore case, so CedarLoom's
// repository keeps its own spelling.
const sourceOf = (url: string | undefined, ref: string | undefined) => {
  if (url === undefined) return null;
  const repo = SOURCE.split('#')[0] ?? '';
  const found = url.replace(/^(https:\/\/|ssh:\/\/git@|git@)github\.com[:/]/i, '').replace(/\/$/, '').replace(/\.git$/, '');
  return `${same(found, repo) ? repo : found}${ref ? `#${ref}` : ''}`;
};

const versionText = (text: string) => versionOf(text)?.join('.') ?? null;
// Each agent's CedarLoom config beside the suggested one, read only: the plugin's version against the latest release, its source,
// whether it and its hooks are on, the features and each model role as the config loader resolves them for this folder. The release,
// the Codex trust check, the list of Antigravity's plugins (agyPlugins) and the loaders run at once; each installed agent's rows wait for the reads they need.
export async function compare(agyPlugins = agyListed()): Promise<{ rows: Row[]; folders: Partial<Record<AgentName, string>> }> {
  const rows: Row[] = [];
  const agentRows: Promise<Row[]>[] = [];
  // Each installed agent's plugin folder, in the order of the agents below.
  const folders: Partial<Record<AgentName, string>> = {};
  const releasing = releasedTag(15_000).then((tag) => {
    const latest = versionText(tag);
    return { latest, versionFix: (fix: string) => (latest === null ? `latest release not read: no version in ${JSON.stringify(tag)}` : fix) };
  }, (e: unknown) => ({ latest: null, versionFix: () => `latest release not read: ${(e as Error).message}` }));
  // A host the user config's agents name runs workers that load its own install, which cedarloom update brings.
  const named = configuredHosts().filter((h) => onPath(PLUGIN_AGENTS[h].program));
  const absent = (agent: AgentName, fix: string) => rows.push({ agent, key: 'installed', suggested: true, actual: false, state: 'missing', fix: named.some((h) => h === agentOf(agent)) ? 'cedarloom update' : fix });
  const installedAgents: AgentName[] = [];
  const active = pluginAgent();
  // cedarloom update brings every installed host plugin and the command to the npm version.
  const updateFix = () => 'cedarloom update';
  // A marketplace reads a build: the branch stable or a generated release tag, never a source tag, which holds no marketplace file.
  const sourceMatches = (actual: string | null) => actual !== null && (actual === SOURCE || new RegExp(`^${REPOSITORY.replace('/', '\\/')}#plugin-v\\d+\\.\\d+\\.\\d+$`).test(actual));

  const claudeDir = process.env['CLAUDE_CONFIG_DIR'] || join(homedir(), '.claude');
  const own = claudeInstall();
  if (!own) absent('claude-code', PLUGIN_AGENTS.claude.install);
  else {
    installedAgents.push('claude-code');
    folders['claude-code'] = own.folder;
    const settings = readJson(join(claudeDir, 'settings.json')) as { enabledPlugins?: Record<string, boolean>; disableAllHooks?: boolean } | undefined;
    const source = (readJson(join(dirname(installedList()), 'known_marketplaces.json')) as Record<string, { source?: { repo?: string; url?: string; path?: string; ref?: string } }> | undefined)?.[MARKETPLACE]?.source;
    agentRows.push(releasing.then(({ latest, versionFix }) => [
      compared('claude-code', 'installed', true, true, ''),
      compared('claude-code', 'version', latest, own.version, versionFix(updateFix())),
      (() => { const actual = sourceOf(source?.repo ?? source?.url ?? source?.path, source?.ref); return compared('claude-code', 'source', sourceMatches(actual) ? actual : SOURCE, actual, `claude plugin marketplace remove ${MARKETPLACE} && claude plugin marketplace add ${SOURCE} && claude plugin install ${PLUGIN}@${MARKETPLACE}`); })(),
      compared('claude-code', 'enabled', true, settings?.enabledPlugins?.[`${PLUGIN}@${MARKETPLACE}`] ?? null, `claude plugin enable ${PLUGIN}@${MARKETPLACE}`),
      compared('claude-code', 'hooks', true, settings?.disableAllHooks !== true, `set disableAllHooks to false in ${join(claudeDir, 'settings.json')}`),
    ]));
  }

  const inCodex = codexInstall();
  if (!inCodex) absent('codex', PLUGIN_AGENTS.codex.install);
  else {
    installedAgents.push('codex');
    folders.codex = inCodex.folder;
    const configFile = join(codexHome(), 'config.toml');
    let tables = new Map<string, Record<string, string>>();
    try { tables = tomlTables(readFileSync(configFile, 'utf8')); } catch { /* no config: nothing set */ }
    const market = tables.get(`marketplaces.${MARKETPLACE}`);
    const id = `${PLUGIN}@${MARKETPLACE}`;
    const enabled = tables.get(`plugins."${id}"`)?.['enabled'];
    // The plugin's trust check, run from the plugin agent's install, whose watcher runs the session providers, else from Codex's; a reply of
    // another shape reads as not read.
    const checking = started(process.execPath, [scriptIn(installOf(active)?.folder ?? folders.codex, 'packages/hosts/src/agent/codex.mts')], { timeout: 30_000, killSignal: 'SIGKILL' });
    agentRows.push(Promise.all([releasing, checking]).then(([{ latest, versionFix }, check]) => {
      let trust: { trusted?: unknown; fix?: unknown } = {};
      try { trust = JSON.parse(check.stdout) ?? {}; } catch { /* not read */ }
      const read = (trust.trusted === null || typeof trust.trusted === 'boolean') && typeof trust.fix === 'string';
      // Node prints the error after the source line it points at; an install older than the check has no such script.
      const error = check.stderr.split('\n').find((line) => /^\w*Error\b/.test(line)) ?? (check.stderr.split('\n')[0] || `exit ${check.status}`);
      return [
        compared('codex', 'installed', true, true, ''),
        compared('codex', 'version', latest, inCodex.version, versionFix(updateFix())),
        (() => { const actual = sourceOf(market?.['source'], market?.['ref']); return compared('codex', 'source', sourceMatches(actual) ? actual : SOURCE, actual, `codex plugin marketplace remove ${MARKETPLACE} && codex plugin marketplace add ${SOURCE.replace('#', '@')} && codex plugin add ${id}`); })(),
        compared('codex', 'enabled', true, enabled === undefined ? null : enabled === 'true', `set enabled = true under [plugins."${id}"] in ${configFile}`),
        compared('codex', 'hooks', true, read ? trust.trusted : null, read ? String(trust.fix) : `Codex hook trust not read: ${/Cannot find module/.test(error) ? 'the plugin install has no trust check: cedarloom update' : error}`),
      ];
    }));
  }

  const agy = (await agyPlugins).find((p) => p['name'] === PLUGIN);
  if (!agy) absent('antigravity', AGY_INSTALL);
  else {
    installedAgents.push('antigravity');
    if (typeof agy['path'] === 'string' && isAbsolute(agy['path'])) folders.antigravity = agy['path'];
    agentRows.push(releasing.then(({ latest, versionFix }) => [
      compared('antigravity', 'installed', true, true, ''),
      compared('antigravity', 'version', latest, typeof agy['version'] === 'string' ? agy['version'] : null, versionFix(updateFix())),
      compared('antigravity', 'enabled', true, typeof agy['enabled'] === 'boolean' ? agy['enabled'] : null, `agy plugin enable ${PLUGIN}`),
    ]));
  }

  // OpenCode loads the plugin folder its global config's plugins list names, relative to that file; a later "-<id>" entry, or a
  // pattern of it ("-*", "-<prefix>.*"), turns it off and a later "<id>" back on.
  // shortcut: reads opencode.json as plain JSON (no comments, not opencode.jsonc) and IDs only after the folder's entry; parse JSONC if a setup goes unseen.
  const openFile = join(dirname(dirname(userFile())), 'opencode', 'opencode.json');
  const openPlugins = onPath('opencode') ? (readJson(openFile) as { plugins?: unknown } | undefined)?.plugins : undefined;
  const entries = Array.isArray(openPlugins) ? openPlugins : [];
  // A folder entry: a path, a file:// URL, or either as the object form's package; a URL Node cannot convert names no folder.
  const entryFolder = (entry: unknown) => {
    const e = isObject(entry) ? entry['package'] : entry;
    if (typeof e !== 'string' || !/^(\.{0,2}\/|file:\/\/)/.test(e)) return undefined;
    try { return resolve(dirname(openFile), e.startsWith('file://') ? fileURLToPath(e) : e); } catch { return undefined; }
  };
  const at = entries.findIndex((e) => { const f = entryFolder(e); return f !== undefined && (readJson(join(f, 'package.json')) as Doc | undefined)?.['name'] === PLUGIN; });
  const openFolder = entryFolder(entries[at]);
  if (openFolder === undefined) absent('opencode', `git clone --branch stable https://github.com/${SOURCE.split('#')[0]}.git <folder>/cedarloom && node <folder>/cedarloom/plugins/opencode/opencode/install.mjs, then add "<folder>/cedarloom/plugins/opencode" to plugins in ${openFile}`);
  else {
    installedAgents.push('opencode');
    folders.opencode = openFolder;
    const matches = (pattern: string) => pattern === '*' || pattern === PLUGIN || (pattern.endsWith('.*') && PLUGIN.startsWith(pattern.slice(0, -1)));
    let on = true;
    for (const e of entries.slice(at + 1)) if (typeof e === 'string' && entryFolder(e) === undefined && matches(e.replace(/^-/, ''))) on = !e.startsWith('-');
    const version = (readJson(join(openFolder, 'package.json')) as Doc)['version'];
    agentRows.push(releasing.then(({ latest, versionFix }) => [
      compared('opencode', 'installed', true, true, ''),
      compared('opencode', 'version', latest, typeof version === 'string' ? version : null, versionFix(openFix(openFolder))),
      compared('opencode', 'enabled', true, on, `add "${PLUGIN}" after the last "-" entry that matches it in plugins in ${openFile}`),
    ]));
  }

  const inCopilot = installOf('copilot');
  if (!inCopilot) absent('copilot', PLUGIN_AGENTS.copilot.install);
  else {
    installedAgents.push('copilot');
    folders.copilot = inCopilot.folder;
    const bin = onPath(PLUGIN_AGENTS.copilot.program);
    const listing = bin ? started(bin, ['plugin', 'list', '--json'], { timeout: 15_000, killSignal: 'SIGKILL' }) : undefined;
    const off = hooksDisabled(process.env);
    agentRows.push(Promise.all([releasing, listing]).then(([{ latest, versionFix }, listed]) => {
      let plugins: unknown;
      try { plugins = listed?.status === 0 ? JSON.parse(listed.stdout) : undefined; } catch { /* not read */ }
      const entry = (Array.isArray(plugins) ? plugins : []).find((p) => isObject(p) && p['name'] === PLUGIN && p['marketplace'] === MARKETPLACE);
      return [
        compared('copilot', 'installed', true, true, ''),
        compared('copilot', 'version', latest, inCopilot.version, versionFix(updateFix())),
        compared('copilot', 'enabled', true, isObject(entry) && typeof entry['enabled'] === 'boolean' ? entry['enabled'] : null, `copilot plugin enable ${PLUGIN}`),
        compared('copilot', 'hooks', true, off === null ? null : !off, `remove disableAllHooks from ${join(copilotHome(), 'settings.json')}, in plain JSON without comments`),
      ];
    }));
  }

  // The folder of the plugin agent's install, else the first agent's, whose config loader resolves the features and model roles.
  const loader = folders[HOSTS[active].bundle as AgentName] ?? Object.values(folders)[0];
  const loaderFile = loader && scriptIn(loader, 'hooks/config.mts');
  // An install older than this command holds its loader elsewhere, or nowhere, so no config is read.
  if (loaderFile && !existsSync(loaderFile)) {
    const agent = installedAgents.find((a) => folders[a] === loader)!;
    const fix = `the config loader is not in ${loader}: run ${Object.values(HOSTS).find((h) => h.bundle === agent)?.repair ? openFix(loader) : updateFix()}`;
    throw new NoLoader(fix, byAgent([...rows, ...(await Promise.all(agentRows)).flat(), compared(agent, 'config', true, null, fix)]));
  }
  type Resolved = { files: Record<string, string>; grades: Record<string, Record<string, Doc | Doc[]>>; models: Record<'build' | 'light', Doc> & { review: Doc[]; levels: Record<'build' | 'verify', Record<string, Doc>> & { review: Record<string, Doc[]> } }; verifier: Doc; features: Record<string, boolean> };
  const resolved = async (file: string, args: string[], options: SpawnOptions & { input?: string } = {}): Promise<Resolved> => {
    const out = await started(process.execPath, [file, ...args, '--json'], { timeout: 60_000, killSignal: 'SIGKILL', ...options });
    if (out.status !== 0) throw new Error(`config not read: ${out.stderr}`);
    return JSON.parse(out.stdout);
  };
  const empty = loaderFile && mkdtempSync(join(tmpdir(), 'cedarloom-'));
  const [installs, loaded] = await Promise.allSettled([
    Promise.all(agentRows),
    loaderFile && empty ? Promise.all([
      resolved(loaderFile, ['--repository', '-'], { cwd: empty, input: '{}', env: { ...process.env, XDG_CONFIG_HOME: empty } }).finally(() => rmSync(empty, { recursive: true, force: true })),
      resolved(loaderFile, [process.cwd()]),
    ]) : undefined,
  ]);
  if (installs.status === 'rejected') throw installs.reason;
  rows.push(...installs.value.flat());
  if (loaded.status === 'rejected') throw loaded.reason;
  if (!loaded.value) return { rows, folders };
  const [suggested, actual] = loaded.value;
  // The fix of a feature goes to the last layer that sets it, which the loader takes: the project config, the user config's
  // repos section (files.local names it as <user config> repos["<owner/repo>"]), its owners section (files.owner names it as
  // <user config> owners["<login>"]), else the user config.
  const projectFile = actual.files['project'];
  const sectionKey = (file: string | undefined, name: RegExp) => {
    const key = name.exec(file ?? '')?.[1];
    return key === undefined ? undefined : String(JSON.parse(key));
  };
  const featureTarget = (key: string, on: boolean): SetTarget => {
    const setIn = (doc: unknown) => isObject(doc) && isObject(doc['features']) && typeof doc['features'][key] === 'boolean';
    if (projectFile && setIn(readJson(projectFile))) return { scope: 'project', key: `features.${key}`, value: on ? true : null };
    const user = readJson(userFile()) as { owners?: Doc; repos?: Doc } | undefined;
    const repo = sectionKey(actual.files['local'], /repos\[(".*")\]$/), login = sectionKey(actual.files['owner'], /owners\[(".*")\]$/);
    if (repo !== undefined && setIn(user?.repos?.[repo])) return { scope: 'local', key: `features.${key}`, value: on };
    if (login !== undefined && setIn(user?.owners?.[login])) return { scope: 'owner', key: `features.${key}`, value: on };
    return { scope: 'user', key: `features.${key}`, value: on };
  };
  for (const agent of installedAgents) {
    for (const [key, on] of Object.entries(suggested.features)) {
      const target = featureTarget(key, on);
      rows.push(compared(agent, `features.${key}`, on, actual.features[key] ?? null, setCommand(target), target));
    }
    if (!COMPARED[agent].roles) continue;
    // A candidate's model and effort; a graded role's rows on the agent, else its first candidate there, else the agent's default, as the
    // loader's session line names build and light; for a graded reviewer, the rows on the agent, without the usage room pick.
    const model = (c: Doc | undefined) => (c ? [c['model'], c['effort']].filter(Boolean).join(' ') : 'default');
    const own = agentOf(agent);
    const pair = (r: Resolved, v: Doc) => {
      const graded = typeof v['grade'] === 'string' ? r.grades[own]?.[v['grade']] : undefined;
      if (Array.isArray(graded)) return graded.map(model).join(', ');
      // A role's own effort, or the low end of its range, replaces the row's on an agent that takes one.
      const low = (v['effort'] as Doc | undefined)?.['low'];
      if (graded && typeof low === 'string' && graded['effort'] !== undefined) return model({ ...graded, effort: low });
      return model(graded ?? (v['candidates'] as Doc[]).find((c) => c['agent'] === own));
    };
    // Each reviewer as its grade and row on the agent, its candidate list in order, or a command by its text.
    const reviewers = (r: Resolved, list = r.models.review) => list.map((v) => (v['command'] !== undefined ? `command ${String(v['command'])}` : typeof v['grade'] === 'string' ? `${v['grade']} ${pair(r, v)}` : (v['candidates'] as Doc[]).map((c) => [c['agent'], c['model'], c['effort']].filter(Boolean).join(' ')).join(' or '))).join('; ');
    const verifier = (r: Resolved) => (COMPARED[agent].verifier ? model(r.verifier) : 'default');
    // A role set in user, owner, local or project scope resets via models.<role> = null; a default role differs only by the user config's grade row.
    const modelTarget = (role: string, v: Doc | undefined): SetTarget | undefined => {
      const layer = v?.['layer'];
      if (isCompareScope(layer)) return { scope: layer, key: `models.${role}`, value: null };
      if ((layer === 'default' || layer === undefined) && typeof v?.['grade'] === 'string') return { scope: 'user', key: `grades.${own}.${v['grade']}`, value: null };
      return undefined;
    };
    const modelFix = (role: string, v: Doc | undefined, target: SetTarget | undefined) =>
      target ? setCommand(target) : `edit models.${role} in ${actual.files[String(v?.['layer'])] ?? 'the layer cedarloom config show names'}`;
    for (const role of ['build', 'light'] as const) {
      const target = modelTarget(role, actual.models[role]);
      rows.push(compared(agent, `models.${role}`, pair(suggested, suggested.models[role]), pair(actual, actual.models[role]), modelFix(role, actual.models[role], target), target));
    }
    const reviewEntry = actual.models.review.find((r) => r['layer'] !== 'default')
      ?? actual.models.review.find((r, i) => typeof r['grade'] === 'string' && pair(actual, r) !== pair(suggested, suggested.models.review[i] ?? r))
      ?? actual.models.review[0];
    const reviewTarget = modelTarget('review', reviewEntry);
    rows.push(compared(agent, 'models.review', reviewers(suggested), reviewers(actual), modelFix('review', reviewEntry, reviewTarget), reviewTarget));
    rows.push(compared(agent, 'verifier', verifier(suggested), verifier(actual), 'follows models.review: its strongest Claude candidate'));
    // Each level a per-level map sets (models.<role>.<risk>), beside the suggested config's level.
    for (const role of ['build', 'review', 'verify'] as const) {
      for (const [risk, level] of Object.entries(actual.models.levels[role])) {
        const roles: Doc[] = [level].flat();
        const set = roles.find((r) => r['byRisk'] === true);
        if (!set) continue;
        const show = (r: Resolved, l: Doc | Doc[]) => (role === 'review' ? reviewers(r, [l].flat()) : pair(r, l as Doc));
        const layer = set['layer'];
        // The loader refuses an empty per-level map, so the last level of its layer's map resets the whole role.
        const levels = Object.values(actual.models.levels[role]).filter((l) => [l].flat().some((r) => r['byRisk'] === true && r['layer'] === layer)).length;
        const key = levels > 1 ? `models.${role}.${risk}` : `models.${role}`;
        const target: SetTarget | undefined = isCompareScope(layer) ? { scope: layer, key, value: null } : modelTarget(`${role}.${risk}`, set);
        rows.push(compared(agent, `models.${role}.${risk}`, show(suggested, suggested.models.levels[role][risk]!), show(actual, level), modelFix(`${role}.${risk}`, set, target), target));
      }
    }
  }
  return { rows: byAgent(rows), folders };
}

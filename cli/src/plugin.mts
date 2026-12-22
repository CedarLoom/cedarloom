// The installed CedarLoom plugin: which agent's install the command runs, where its folder is, the user config and the state folder,
// and the plugin's watcher, config loader and providers run as child processes from that folder.
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { call, calls, type Capability } from './host.mts';
import { writeFileAtomic } from './atomic.mts';
import { run, started } from './process.mts';
import { type Doc, isObject, same } from './command.mts';

export const VERSION = (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version;
export const MARKETPLACE = 'cedarloom';
export const PLUGIN = 'cedarloom';
export const REPO_SOURCE = 'CedarLoom/cedarloom';
const SKILLS_REPO = 'CedarLoom/skills';
const SKILLS_MARKETPLACE = 'cedarloom-skills';
const SKILLS_BUNDLE = 'cedarloom-skills';
const SKILLS_VERSION_DEFAULT = '0.9.0';
// The tag that holds the skills release's built plugin; `v<version>` is its source alone.
export const skillsTag = (pin: { bundle: string; version: string }) => `${pin.bundle}--v${pin.version}`;
const SKILLS_TAG = skillsTag({ bundle: SKILLS_BUNDLE, version: SKILLS_VERSION_DEFAULT });
// The marketplace source the README installs from, as owner/repo#branch.
export const SOURCE = `${REPO_SOURCE}#stable`;
// Antigravity installs its plugin folder of the generated ref (plugins/antigravity); the same command again replaces the installed copy.
const agyInstall = (ref: string) => `agy plugin install https://github.com/${REPO_SOURCE}/tree/${ref}/plugins/antigravity`;
export const agySkillsInstall = (ref: string, repo = SKILLS_REPO) => `agy plugin install https://github.com/${repo}/tree/${ref}`;
export const AGY_INSTALL = agyInstall('stable');
// The agents whose plugin install this command runs, by the user config's pluginAgent: each one's name, CLI program, install
// command and tag-pinned update commands, and whether an update replaces the installed folder in place. Antigravity has no update
// command: installing again replaces its copy.
export type PluginAgent = 'claude' | 'codex' | 'antigravity';
export const PLUGIN_AGENTS: Record<PluginAgent, { name: string; program: string; install: string; update?: (tag: string) => { cmd: string[]; optional?: true }[]; inPlace?: true }> = {
  claude: {
    name: 'Claude Code', program: 'claude',
    install: `claude plugin marketplace add ${SKILLS_REPO}#${SKILLS_TAG} && claude plugin marketplace add ${SOURCE} && claude plugin install ${PLUGIN}@${MARKETPLACE} --scope user`,
  },
  codex: {
    name: 'Codex', program: 'codex',
    install: `codex plugin marketplace add ${SOURCE.replace('#', '@')} && codex plugin add ${PLUGIN}@${MARKETPLACE} && codex plugin marketplace add ${SKILLS_REPO}@${SKILLS_TAG} && codex plugin add ${SKILLS_BUNDLE}@${SKILLS_MARKETPLACE}`,
    update: (tag) => [
      { cmd: ['codex', 'plugin', 'marketplace', 'remove', MARKETPLACE], optional: true },
      { cmd: ['codex', 'plugin', 'marketplace', 'add', `${REPO_SOURCE}@${tag}`] },
      { cmd: ['codex', 'plugin', 'add', `${PLUGIN}@${MARKETPLACE}`] },
    ],
  },
  antigravity: {
    name: 'Antigravity', program: 'agy', install: `${AGY_INSTALL} && ${agySkillsInstall(SKILLS_TAG)}`,
    update: (tag) => [{ cmd: ['agy', 'plugin', 'install', `https://github.com/${REPO_SOURCE}/tree/${tag}/plugins/antigravity`] }],
    inPlace: true,
  },
};
// Claude Code's list of installed plugins.
export const installedList = () => join(process.env['CLAUDE_CODE_PLUGIN_CACHE_DIR'] || join(process.env['CLAUDE_CONFIG_DIR'] || join(homedir(), '.claude'), 'plugins'), 'installed_plugins.json');
export type Install = { folder: string; version: string };
// Claude Code's user-scope install of the plugin.
export function claudeInstall(): Install | undefined {
  let list: { plugins?: Record<string, { scope?: string; installPath?: string; version?: string }[]> };
  try { list = JSON.parse(readFileSync(installedList(), 'utf8')); } catch { return undefined; }
  const user = list.plugins?.[`${PLUGIN}@${MARKETPLACE}`]?.find((i) => i.scope === 'user');
  return user?.installPath ? { folder: user.installPath, version: user.version ?? 'unknown' } : undefined;
}
export const codexHome = () => process.env['CODEX_HOME'] || join(homedir(), '.codex');
export const copilotHome = () => process.env['COPILOT_HOME'] || join(homedir(), '.copilot');
// Codex's plugin cache of the plugin, one folder per version.
export const codexCache = () => join(codexHome(), 'plugins', 'cache', MARKETPLACE, PLUGIN);
export type SkillsPin = { package: string; version: string; constraint: string; repo: string; marketplace: string; bundle: string };
export const GITHUB_REPO = /^[A-Za-z0-9][A-Za-z0-9-]*\/(?!\.\.?$)[A-Za-z0-9._-]+$/;
const SKILLS_SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const SKILLS_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
// Reads and validates skills-version.json from an installed plugin folder, falling back to the built-in pin only when absent.
export function readSkillsPin(folder?: string): SkillsPin {
  const fallback: SkillsPin = { package: '@cedarloom/skills', version: SKILLS_VERSION_DEFAULT, constraint: `~${SKILLS_VERSION_DEFAULT.replace(/\d+$/, '0')}`, repo: SKILLS_REPO, marketplace: SKILLS_MARKETPLACE, bundle: SKILLS_BUNDLE };
  if (!folder) return fallback;
  const file = join(folder, 'skills-version.json');
  let raw: Partial<SkillsPin>;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<SkillsPin>;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
    throw new Error(`${file}: could not read skills pin: ${(error as Error).message}`);
  }
  if (
    !isObject(raw)
    || typeof raw.package !== 'string' || !/^@[a-z0-9-]+\/[a-z0-9-]+$/.test(raw.package)
    || typeof raw.version !== 'string' || !SKILLS_SEMVER.test(raw.version)
    || typeof raw.constraint !== 'string' || !raw.constraint
    || typeof raw.repo !== 'string' || !GITHUB_REPO.test(raw.repo)
    || typeof raw.marketplace !== 'string' || !SKILLS_SLUG.test(raw.marketplace)
    || typeof raw.bundle !== 'string' || !SKILLS_SLUG.test(raw.bundle)
  ) {
    throw new Error(`${file}: invalid skills-version.json`);
  }
  return { package: raw.package, version: raw.version, constraint: raw.constraint, repo: raw.repo, marketplace: raw.marketplace, bundle: raw.bundle };
}
// Reads Claude Code's known_marketplaces.json map, when present and valid.
function claudeKnownMarketplaces(): Record<string, unknown> | undefined {
  let markets: unknown;
  try { markets = JSON.parse(readFileSync(join(dirname(installedList()), 'known_marketplaces.json'), 'utf8').replace(/^\uFEFF/, '')); } catch { return undefined; }
  return isObject(markets) ? markets : undefined;
}
// Whether market is registered in Claude Code's known_marketplaces.json.
export function claudeHasKnownMarketplace(market: string): boolean {
  const markets = claudeKnownMarketplaces();
  return markets !== undefined && Object.hasOwn(markets, market) && isObject(markets[market]);
}
// Install folder of a Claude Code marketplace from known_marketplaces.json, when registered with an absolute path.
export function claudeMarketplaceLocation(market: string): string | undefined {
  const markets = claudeKnownMarketplaces();
  const entry = markets && Object.hasOwn(markets, market) ? markets[market] : undefined;
  const loc = isObject(entry) ? entry['installLocation'] : undefined;
  return typeof loc === 'string' && isAbsolute(loc) ? loc : undefined;
}
// Managed Claude Code settings files in precedence order (drop-ins in managed-settings.d/*.json, reverse lexical, then managed-settings.json).
function claudeManagedSettingsFiles(dir: string): string[] {
  const files: string[] = [];
  try {
    const dropins = readdirSync(join(dir, 'managed-settings.d'))
      .filter((name) => name.endsWith('.json') && !name.startsWith('.'))
      .toSorted()
      .toReversed();
    for (const name of dropins) files.push(join(dir, 'managed-settings.d', name));
  } catch { /* no managed-settings.d */ }
  files.push(join(dir, 'managed-settings.json'));
  return files;
}
// The user's Claude Code settings file.
const claudeUserSettings = () => join(process.env['CLAUDE_CONFIG_DIR'] ? resolve(process.env['CLAUDE_CONFIG_DIR']) : join(homedir(), '.claude'), 'settings.json');
// Claude Code settings files where extraKnownMarketplaces may be declared, in precedence order: managed settings first, then user settings.
function claudeSettingsFiles(): string[] {
  const managedDirs = process.platform === 'darwin'
    ? ['/Library/Application Support/ClaudeCode']
    : process.platform === 'win32'
      ? [
          join(process.env['ProgramFiles'] || 'C:\\Program Files', 'ClaudeCode'),
          join(process.env['ProgramData'] || 'C:\\ProgramData', 'ClaudeCode'),
        ]
      : ['/etc/claude-code'];
  return [...managedDirs.flatMap(claudeManagedSettingsFiles), claudeUserSettings()];
}
// Moves market to ref where only the user's Claude Code settings declare it, as `claude plugin marketplace add` writes it there:
// `marketplace add` at another ref is refused while the declaration names the old one. The declaration must name repo on GitHub,
// as `owner/repo` in any case or as its https git URL, and keeps that form: Claude Code refuses to add one form over the other. A
// managed settings file, which an administrator owns, or another source is left alone, and with from, a ref that from does not
// match. The declared source, to add at ref, when the user's declaration now names ref; else undefined.
export function claudeUserMarketplaceRef(market: string, repo: string, ref: string, from?: RegExp): string | undefined {
  const file = claudeUserSettings();
  if (claudeExtraMarketplaceFile(market) !== file) return undefined;
  const text = readFileSync(file, 'utf8');
  const doc: unknown = JSON.parse(text.replace(/^\uFEFF/, ''));
  const extra = isObject(doc) ? doc['extraKnownMarketplaces'] : undefined;
  const entry = isObject(extra) ? extra[market] : undefined;
  const source = isObject(entry) ? entry['source'] : undefined;
  const onGithub = isObject(source) && (source['source'] === 'github' ? typeof source['repo'] === 'string' && same(source['repo'], repo)
    : source['source'] === 'git' && typeof source['url'] === 'string' && same(source['url'].replace(/\.git$/, ''), `https://github.com/${repo}`));
  if (!onGithub || !isObject(source)) return undefined;
  const declared = String(source['source'] === 'github' ? source['repo'] : source['url']);
  if (source['ref'] === ref) return declared;
  if (from && !(typeof source['ref'] === 'string' && from.test(source['ref']))) return undefined;
  source['ref'] = ref;
  // Written onto the file a link names, so a failed write never leaves the user's settings half written and a settings file linked
  // from elsewhere stays linked.
  const target = realpathSync(file);
  writeFileAtomic(target, `${JSON.stringify(doc, null, 2)}\n`, statSync(target).mode & 0o7777);
  return declared;
}
// Returns the highest-precedence Claude Code settings file declaring market under extraKnownMarketplaces, where `marketplace add`
// from another source is refused; undefined when no managed or user settings file declares it.
export function claudeExtraMarketplaceFile(market: string): string | undefined {
  for (const file of claudeSettingsFiles()) {
    let doc: unknown;
    try { doc = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { continue; }
    if (!isObject(doc)) continue;
    const extra = doc['extraKnownMarketplaces'];
    if (isObject(extra) && Object.hasOwn(extra, market) && isObject(extra[market])) return file;
  }
  return undefined;
}
// Why Claude Code refuses to load the plugin, as claude plugin list --json names it (a skills release outside its range, say);
// none when it loads, or without a claude that lists it.
export function claudeLoadErrors(): string[] {
  const claude = onPath('claude');
  const listed = claude ? run(claude, ['plugin', 'list', '--json'], { timeout: 15_000, killSignal: 'SIGKILL' }) : undefined;
  let plugins: unknown;
  try { plugins = listed?.status === 0 ? JSON.parse(listed.stdout) : undefined; } catch { /* no list: nothing to name */ }
  const own = (Array.isArray(plugins) ? plugins : []).find((p) => isObject(p) && p['id'] === `${PLUGIN}@${MARKETPLACE}`);
  return isObject(own) && Array.isArray(own['errors']) ? own['errors'].map(String) : [];
}
// All Antigravity plugins reported by agy plugin list --json.
export function agyPlugins(): Doc[] {
  const agy = onPath('agy');
  const listed = agy ? run(agy, ['plugin', 'list', '--json'], { timeout: 15_000, killSignal: 'SIGKILL' }) : undefined;
  let plugins: unknown;
  try { plugins = listed?.status === 0 ? JSON.parse(listed.stdout) : undefined; } catch { /* not installed */ }
  return (Array.isArray(plugins) ? plugins : []).filter((p): p is Doc => isObject(p));
}
// Antigravity's entry of the plugin, as agy plugin list --json names it.
export function agyPlugin(): Doc | undefined {
  return agyPlugins().find((p) => p['name'] === PLUGIN);
}
// The first file the install at folder lacks of those its build lists (files.json), undefined for a whole one. A source checkout
// has no list and lacks none.
export function missingFile(folder: string): string | undefined {
  let listed: unknown;
  try { listed = JSON.parse(readFileSync(join(folder, 'files.json'), 'utf8')); } catch { /* lost or damaged */ }
  if (!Array.isArray(listed)) return existsSync(join(folder, 'hooks', 'config.mts')) ? undefined : 'files.json';
  return listed.map(String).find((file) => !existsSync(join(folder, file)));
}
// The plugin's install on agent, read at each call: an update moves it.
export function installOf(agent: PluginAgent): Install | undefined {
  if (agent === 'claude') return claudeInstall();
  if (agent === 'codex') {
    const version = newest(codexCache());
    return version ? { folder: join(codexCache(), version), version } : undefined;
  }
  const agy = agyPlugin();
  return typeof agy?.['path'] === 'string' && isAbsolute(agy['path']) ? { folder: agy['path'], version: typeof agy['version'] === 'string' ? agy['version'] : 'unknown' } : undefined;
}
// The agent whose install this command runs: the user config's pluginAgent, read here since the loader is the plugin's own, claude
// without the file or the key. Any other value is refused, as the loader refuses it, so no install the owner did not name runs.
export function pluginAgent(): PluginAgent {
  const file = userFile();
  let doc: unknown;
  try { doc = JSON.parse(readFileSync(file, 'utf8')); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return 'claude';
    throw new Error(`${file}: not read, fix it first: ${(e as Error).message}`);
  }
  return agentIn(doc, file);
}
// The agent a user config document names, read from file.
export function agentIn(doc: unknown, file: string): PluginAgent {
  if (!isObject(doc)) throw new Error(`${file}: not a JSON object, fix it first`);
  const agent = doc['pluginAgent'];
  if (agent === undefined) return 'claude';
  if (typeof agent === 'string' && Object.hasOwn(PLUGIN_AGENTS, agent)) return agent as PluginAgent;
  throw new Error(`pluginAgent in ${file}: must be one of ${Object.keys(PLUGIN_AGENTS).join(', ')}`);
}
export const pluginInstall = () => installOf(pluginAgent());
// The hosts of the plugin among the agents the user config names (agents, claude by default), each of which needs its own install:
// a worker loads its host's plugin. A user config that cannot be read names none here; pluginAgent reports it.
export function configuredHosts(): PluginAgent[] {
  let doc: unknown;
  try { doc = JSON.parse(readFileSync(userFile(), 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return []; doc = {}; }
  const agents = isObject(doc) && Array.isArray(doc['agents']) ? doc['agents'] : ['claude'];
  return (Object.keys(PLUGIN_AGENTS) as PluginAgent[]).filter((h) => agents.includes(h));
}
// Help prints it in place of the agent when the user config cannot name one.
export const agentLine = () => { try { return `plugin agent: ${PLUGIN_AGENTS[pluginAgent()].name} (pluginAgent in ${userFile()}, claude by default)`; } catch (e) { return `plugin agent: ${(e as Error).message}`; } };
// What brings the command and a plugin at version to one version. A newer plugin takes the direct npm command, since this older
// command's update may not read its files.
function versionFix(version: string): string {
  // npm installs a release version only: any other version takes cedarloom update.
  const older = !/^\d+\.\d+\.\d+$/.test(version) || version.localeCompare(VERSION, 'en', { numeric: true }) < 0;
  return older ? 'cedarloom update' : `npm install --global ${PACKAGE}@${version}`;
}
// update and doctor, which repair or report the install, and stop, the kill switch, run the plugin's scripts at another version too.
let mismatchAllowed = false;
export const allowMismatch = () => { mismatchAllowed = true; };
// The install folder of the plugin agent's plugin. Throws when it is not installed there, naming the agents it is installed in, or
// when its version differs from this command's: the command runs the plugin's scripts by path, and those paths move between versions.
export function pluginFolder(agent = pluginAgent()): string {
  const install = installOf(agent);
  if (!install) {
    const others = (Object.keys(PLUGIN_AGENTS) as PluginAgent[]).filter((other) => other !== agent && installOf(other));
    const elsewhere = others.length ? `; it is installed in ${others.map((other) => `${PLUGIN_AGENTS[other].name} ("pluginAgent": "${other}")`).join(', ')}` : '';
    throw new Error(`the plugin ${PLUGIN}@${MARKETPLACE} is not installed in ${PLUGIN_AGENTS[agent].name}, the plugin agent (pluginAgent in ${userFile()})${elsewhere}: ${PLUGIN_AGENTS[agent].install}`);
  }
  if (install.version !== VERSION && !mismatchAllowed) throw new Error(`cedarloom ${VERSION} does not run ${PLUGIN} ${install.version} in ${PLUGIN_AGENTS[agent].name}; bring both to one version: ${versionFix(install.version)}`);
  return install.folder;
}
// A script the plugin in folder runs, by its source path (x.mts) from the plugin folder, or from the repository for one of a package
// (packages/<name>/src/x.mts). A built host bundle holds it as x.mjs, with the packages in its node_modules.
export function scriptIn(folder: string, path: string): string {
  const built = existsSync(join(folder, 'hooks', 'config.mjs'));
  const inPackage = /^packages\/(.+)$/.exec(path)?.[1];
  const file = inPackage === undefined ? join(folder, path) : join(folder, built ? 'node_modules/@cedarloom' : '../../packages', inPackage);
  return built ? file.replace(/\.mts$/, '.mjs') : file;
}
// A script of the installed plugin.
export const pluginScript = (path: string) => scriptIn(pluginFolder(), path);
export const loaderPath = (agent?: PluginAgent) => scriptIn(pluginFolder(agent), 'hooks/config.mts');
// A host call of the installed plugin (host.mts): one operation on the providers repo's config names, the user config's for null; and
// several calls of one operation at once.
export const host = <T,>(capability: Capability, operation: string, repo: string | null, ...args: unknown[]) => call<T>(pluginScript('packages/providers/src/call.mts'), capability, operation, repo, ...args);
export const hostEach = <T,>(capability: Capability, operation: string, list: { repo: string | null; args: unknown[] }[]) => calls<T>(pluginScript('packages/providers/src/call.mts'), capability, operation, list);
// A plugin folder's config loader, as its own hooks/claude-code.json starts it on SessionStart (node <script> . --hook), so a folder
// of any version names its own; undefined when the file names none in the plugin folder.
export const loaderOf = (plugin: string) => {
  const ROOT = '${CLAUDE_PLUGIN_ROOT}/';
  let groups: unknown;
  try { groups = (JSON.parse(readFileSync(join(plugin, 'hooks', 'claude-code.json'), 'utf8')) as { hooks?: { SessionStart?: unknown } } | null)?.hooks?.SessionStart; } catch { return undefined; }
  for (const group of Array.isArray(groups) ? (groups as { hooks?: unknown }[]) : []) {
    for (const hook of Array.isArray(group?.hooks) ? (group.hooks as { command?: unknown; args?: unknown }[]) : []) {
      const [script, ...rest] = Array.isArray(hook?.args) ? (hook.args as unknown[]) : [];
      if (hook?.command !== 'node' || typeof script !== 'string' || !script.startsWith(ROOT) || !/\/config\.m[jt]s$/.test(script) || !rest.includes('--hook')) continue;
      const path = script.slice(ROOT.length);
      if (path.split('/').every((part) => part !== '' && part !== '.' && part !== '..')) return join(plugin, path);
    }
  }
  return undefined;
};
// The watcher script's JSON answer to command, with its warnings on stderr. stop exits 1 with its JSON when a worker was not stopped,
// end while the watcher still polls, and status when its log or user config could not be read.
export function watcher<T = Record<string, unknown>>(...args: string[]): T {
  // A whole store, such as attention's marks, can pass spawnSync's default 1 MiB of output.
  return watcherAnswer<T>(args, run(process.execPath, [pluginScript('packages/watcher/src/cedarloom.mts'), ...args], { maxBuffer: 2 ** 30 }));
}
// watcher, without waiting for the script, so other reads run meanwhile.
export async function watcherAsync<T = Record<string, unknown>>(...args: string[]): Promise<T> {
  return watcherAnswer<T>(args, await started(process.execPath, [pluginScript('packages/watcher/src/cedarloom.mts'), ...args]));
}
function watcherAnswer<T>(args: string[], out: ReturnType<typeof run>): T {
  // The script did not load: the plugin lacks a file or a package of its own.
  const lacks = /^Error \[ERR_MODULE_NOT_FOUND\]: (.+)$/m.exec(out.stderr)?.[1];
  if (lacks) throw new Error(`the plugin in ${PLUGIN_AGENTS[pluginAgent()].name} is broken: ${lacks}. To repair it: cedarloom update`);
  if (out.status !== 0 && !(out.status === 1 && out.stdout)) throw new Error(out.stderr || `the watcher's ${args[0]} failed`);
  if (out.stderr) console.error(out.stderr);
  if (out.status !== 0) process.exitCode = 1;
  return JSON.parse(out.stdout);
}
// The user config, as the loader finds it: $XDG_CONFIG_HOME when absolute, else ~/.config.
export const userFile = () => {
  const xdg = process.env['XDG_CONFIG_HOME'];
  return join(xdg && isAbsolute(xdg) ? xdg : join(homedir(), '.config'), 'cedarloom', 'cedarloom.json');
};
export const PACKAGE = '@cedarloom/cli';
// The watcher's state folder, as the watcher finds it: `watcher` in $CEDARLOOM_STATE_DIR when absolute, else in $XDG_STATE_HOME/cedarloom
// when absolute, else in ~/.local/state/cedarloom.
export const stateFolder = () => {
  const own = process.env['CEDARLOOM_STATE_DIR'], xdg = process.env['XDG_STATE_HOME'];
  return join(own && isAbsolute(own) ? own : join(xdg && isAbsolute(xdg) ? xdg : join(homedir(), '.local', 'state'), 'cedarloom'), 'watcher');
};
// A user tool as the watcher's capacity check finds it: a file in PATH's absolute folders.
// The file names a program goes by: on Windows its name with each extension in PATHEXT, such as npm.cmd, as Windows looks it up.
const programFiles = (name: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform) =>
  platform === 'win32' ? (env['PATHEXT'] ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean).map((ext) => name + ext.toLowerCase()) : [name];
export const onPath = (name: string, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform) => (env['PATH'] ?? '').split(delimiter).filter((f) => isAbsolute(f)).flatMap((f) => programFiles(name, env, platform).map((file) => join(f, file))).find((p) => { try { return statSync(p).isFile(); } catch { return false; } });
export const versionOf = (text: string) => /(\d+)\.(\d+)\.(\d+)/.exec(text)?.slice(1).map(Number);
export const below = (a: number[], b: number[]) => { const i = a.findIndex((n, k) => n !== b[k]); return i >= 0 && (a[i] ?? 0) < (b[i] ?? 0); };
export const entries = (folder: string) => { try { return readdirSync(folder); } catch { return []; } };
// The newest version folder in folder, as Codex's plugin cache holds them.
export const newest = (folder: string) => entries(folder).filter((v) => versionOf(v)).sort((a, b) => (below(versionOf(a) ?? [], versionOf(b) ?? []) ? -1 : 1)).at(-1);
function loaded(out: ReturnType<typeof run>) {
  if (out.status !== 0) throw new Error(`user config: ${out.stderr}`);
  return JSON.parse(out.stdout) as Resolved;
}
// The user config as the loader resolves it outside any project folder.
// The issue providers of a resolved config whose host is not the repository provider's, each with a key to ask it by: null for the
// default one, else a providers.issueMap key (the first of each provider).
export const otherIssueHosts = (r: Resolved | undefined): { name: string; key: string | null }[] => {
  const found = new Map<string, string | null>();
  for (const [name, key] of [[r?.providers?.['issues'], null], ...Object.entries(r?.issueMap ?? {}).map(([k, e]) => [e.issues, k] as const)] as const) {
    if (name !== undefined && name !== r?.providers?.['repository'] && !found.has(name)) found.set(name, key);
  }
  return [...found].map(([name, key]) => ({ name, key }));
};
export const resolved = () => loaded(run(process.execPath, [loaderPath(), '--json'], { cwd: tmpdir() }));
// resolved, without waiting for the loader, so other reads run meanwhile.
export const resolving = async () => loaded(await started(process.execPath, [loaderPath(), '--json'], { cwd: tmpdir(), timeout: 60_000, killSignal: 'SIGKILL' }));
// The config of each repository as the watcher reads it, the user config with the cedarloom.json text of its default branch (null
// where it has none): one loader process for all of them. A repository whose config the
// loader refuses gets the refusal.
export async function configsOf(files: Map<string, string | null>): Promise<Map<string, Resolved | Error>> {
  const out = await started(process.execPath, [loaderPath(), '--repos'], { cwd: tmpdir(), timeout: 60_000, killSignal: 'SIGKILL', input: JSON.stringify(Object.fromEntries(files)) });
  if (out.status !== 0) throw new Error(`user config: ${out.stderr}`);
  const printed = JSON.parse(out.stdout) as Record<string, Resolved | { error: string }>;
  return new Map([...files.keys()].map((repo) => {
    const cfg = printed[repo];
    return [repo, cfg === undefined ? new Error(`${repo}: no config printed`) : 'error' in cfg ? new Error(`${repo}: ${cfg.error}`) : cfg];
  }));
}
// repo's config of configsOf, or its refusal thrown.
export function configIn(configs: Map<string, Resolved | Error>, repo: string): Resolved {
  const own = configs.get(repo) ?? new Error(`${repo}: no config printed`);
  if (own instanceof Error) throw own;
  return own;
}
// The config of one repository (configsOf).
export const repoConfigOf = async (repo: string, text: string | null) => configIn(await configsOf(new Map([[repo, text]])), repo);
// The label names by role that the CLI reads (labels in the plugin's packages/config/src/config.mts).
export type Labels = Record<'ready' | 'session' | 'needsHuman' | 'decision' | 'deferred', string>;
// Each repository's labels as the watcher reads them: the user config sets them, never a cedarloom.json, so one loader process reads
// those of all repositories without the host. A refused repository returns its Error without failing the others. Read once per run.
const repoLabels = new Map<string, Promise<Labels | Error>>();
export async function labelsOf(repos: string[]): Promise<Map<string, Labels | Error>> {
  const unread = repos.filter((repo) => !repoLabels.has(repo));
  if (unread.length) {
    const configs = configsOf(new Map(unread.map((repo) => [repo, null]))).catch((e: Error) => e);
    for (const repo of unread) {
      repoLabels.set(repo, configs.then((all) => {
        if (all instanceof Error) return all;
        const own = all.get(repo);
        return own === undefined ? new Error(`${repo}: no config printed`) : own instanceof Error ? own : own.labels;
      }));
    }
  }
  return new Map(await Promise.all(repos.map(async (repo): Promise<[string, Labels | Error]> => [repo, await repoLabels.get(repo)!])));
}
export async function labelsFor(repo: string): Promise<Labels> {
  const own = (await labelsOf([repo])).get(repo);
  if (own === undefined) throw new Error(`${repo}: no config printed`);
  if (own instanceof Error) throw own;
  return own;
}
type WatchEntry = { path?: string; priority?: string; enabled?: boolean };
export type Resolved = { agents: string[]; accounts?: Record<string, { provider: string; layer: 'user' | 'default' }>; extensions?: string[]; models?: { build?: { candidates?: { agent: string }[] } }; providers?: Record<string, string>; issueMap?: Record<string, { issues: string; repo: string }>; experimental?: string[]; merge: boolean; sensitivePaths: string[]; ownerPaths: Record<string, { allow: string[]; block: string[] }>; answers: Record<string, Record<string, string>>; flow: { triggers: { build: { enabled: boolean } } }; labels: Labels; session: string; sandbox?: string; workers?: { antigravityToken?: unknown }; maxWorkers: number | 'auto'; usage: { lines: Record<string, { fiveHour: number; weekly: number; layer: 'user' | 'default' }> }; watch: { owners: Record<string, { priority?: string; enabled?: boolean; repos: Record<string, WatchEntry> }>; repos: Record<string, WatchEntry>; paused: string[] } };
// Whether the watcher touches repo, as enabledOf in the plugin's packages/shared/src/order.mts decides: its own entry's enabled, else its owner's, else true.
export function enabledOf({ watch }: Resolved, repo: string): boolean {
  const owner = Object.entries(watch.owners).find(([login]) => same(login, repo.split('/')[0] ?? ''))?.[1];
  const own = (repos: Record<string, WatchEntry> | undefined) => Object.entries(repos ?? {}).find(([k]) => same(k, repo))?.[1]?.enabled;
  return own(owner?.repos) ?? own(watch.repos) ?? owner?.enabled ?? true;
}
// The repositories with a watch entry, under their owner or in watch.repos, that are switched on.
export const entryNames = (cfg: Resolved) => [...Object.values(cfg.watch.owners).flatMap((o) => Object.keys(o.repos)), ...Object.keys(cfg.watch.repos)].filter((r) => enabledOf(cfg, r));

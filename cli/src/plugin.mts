// The installed CedarLoom plugin: which agent's install the command runs, where its folder is, the user config and the state folder,
// and the plugin's watcher, config loader and providers run as child processes from that folder.
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Answers } from '@cedarloom/config/action-rows';
import type { ExtensionRequest } from '@cedarloom/config/config';
import { readJson as readConfig } from '@cedarloom/config/files';
import type { Flow } from '@cedarloom/config/flow';
import type { Gates } from '@cedarloom/config/gates';
import type { GuardRules, OwnRule } from '@cedarloom/config/guard-rules';
import type { OwnBranchRules } from '@cedarloom/contracts/tracker-rules';
import { REPOSITORY } from '@cedarloom/hosts/host';
import { HOSTS } from '@cedarloom/hosts/registry';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';
import { codexVersions } from '@cedarloom/shared/codex-cache';
import { Failure } from '@cedarloom/shared/failure';
import { type Limits, type Mode, type Priority, type Watch, watchedEntries } from '@cedarloom/shared/order';
import type { Risk } from '@cedarloom/shared/ranks';
import { stateFolder as cedarloomState, userFolder } from '@cedarloom/shared/state';
import { entryOf } from '@cedarloom/watcher/queue';
import { Usage } from './arguments.mts';
import { call, calls, type Capability, keptEach, type Operation } from './host.mts';
import { onPath, run, started } from './process.mts';
import { type Doc, readJson, same } from './values.mts';
import { isObject } from '@cedarloom/shared/is-object';

export const VERSION = (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version;
export const MARKETPLACE = 'cedarloom';
export const PLUGIN = 'cedarloom';
// The skills plugin, which the same marketplace offers and which also runs without this one.
export const SKILLS_PLUGIN = 'cedarloom-skills';
// The marketplace source the README installs from, as owner/repo#branch.
export const SOURCE = `${REPOSITORY}#stable`;
// Antigravity installs a plugin folder of the generated ref; the same command again replaces the installed copy.
export const agyInstall = (folder: string, ref = 'stable') => `agy plugin install https://github.com/${REPOSITORY}/tree/${ref}/plugins/${folder}`;
export const AGY_INSTALL = agyInstall('antigravity');
// The agents whose plugin install this command runs, by the user config's pluginAgent: each one's name and CLI program, its install
// command, its install as it is now, why it refuses to load the plugin where it tells, whether an update replaces the installed
// folder in place, and whether its support is experimental, so its failed update stops no other's.
export type PluginAgent = 'claude' | 'codex' | 'antigravity' | 'copilot';
const factsOf = (agent: PluginAgent) => ({ name: HOSTS[agent].name, program: HOSTS[agent].program });
export const PLUGIN_AGENTS: Record<PluginAgent, { name: string; program: string; install: string; installed: () => Install | undefined; loadErrors?: () => Promise<string[]>; inPlace?: true; experimental?: true }> = {
  claude: {
    ...factsOf('claude'), installed: () => claudeInstall(), loadErrors: claudeLoadErrors,
    install: `claude plugin marketplace add ${SOURCE} && claude plugin install ${PLUGIN}@${MARKETPLACE} --scope user`,
  },
  codex: {
    ...factsOf('codex'), installed: codexInstall,
    install: `codex plugin marketplace add ${SOURCE.replace('#', '@')} && codex plugin add ${PLUGIN}@${MARKETPLACE} && codex plugin add ${SKILLS_PLUGIN}@${MARKETPLACE}`,
  },
  antigravity: {
    ...factsOf('antigravity'), installed: agyInstalled, inPlace: true,
    install: `${AGY_INSTALL} && ${agyInstall(SKILLS_PLUGIN)}`,
  },
  copilot: {
    ...factsOf('copilot'), installed: copilotInstall, inPlace: true, experimental: true,
    install: `(cd ~ && copilot plugin marketplace add ${SOURCE} && copilot plugin install ${PLUGIN}@${MARKETPLACE} && copilot plugin install ${SKILLS_PLUGIN}@${MARKETPLACE})`,
  },
};
// Claude Code's list of installed plugins.
export const installedList = () => join(process.env['CLAUDE_CODE_PLUGIN_CACHE_DIR'] || join(process.env['CLAUDE_CONFIG_DIR'] || join(homedir(), '.claude'), 'plugins'), 'installed_plugins.json');
export type Install = { folder: string; version: string };
// The variable that names the plugin's folder to a watcher's worker on an account, whose profile lists another version or none
// (accountPlugins in packages/providers/src/session/settings.mts). A worker's settings pin it, so no project file sets it there.
const NAMED = 'CEDARLOOM_PLUGIN_DIR';
// update, doctor, setup, start and restart act on the install the list names, in a worker too, and what they start outlives the worker:
// it gets neither folder. Where NAMED is unset, a CEDARLOOM_SKILLS_DIR is the user's own and stays.
export function useListedInstall() {
  if (process.env[NAMED]) delete process.env['CEDARLOOM_SKILLS_DIR'];
  delete process.env[NAMED];
}
// stop, the kill switch, takes the install the list names, in a worker too, so it does not depend on the folder NAMED names: that one
// serves only where the list names none or a broken one.
export function preferListedInstall() {
  const named = process.env[NAMED];
  delete process.env[NAMED];
  if (!named) return;
  const listed = pluginInstall();
  if (!listed || missingFile(listed.folder) !== undefined) process.env[NAMED] = named;
}
// The install at folder: undefined for a folder that is no CedarLoom plugin, never the listed one in its place.
function namedInstall(folder: string): Install | undefined {
  const release = isAbsolute(folder) ? readJson(join(folder, 'release.json')) : undefined;
  return isObject(release) && typeof release['version'] === 'string' ? { folder, version: release['version'] } : undefined;
}
// Claude Code's user-scope install of plugin, or the folder NAMED names for this one.
export function claudeInstall(plugin = PLUGIN): Install | undefined {
  const named = process.env[NAMED];
  if (named && plugin === PLUGIN) return namedInstall(named);
  let list: { plugins?: Record<string, ({ scope?: string; installPath?: string; version?: string } | null)[]> };
  try { list = JSON.parse(readFileSync(installedList(), 'utf8')); } catch { return undefined; }
  const user = list.plugins?.[`${plugin}@${MARKETPLACE}`]?.find((i) => i?.scope === 'user');
  return user?.installPath ? { folder: user.installPath, version: user.version ?? 'unknown' } : undefined;
}
export const codexHome = () => process.env['CODEX_HOME'] || join(homedir(), '.codex');
export const copilotHome = () => process.env['COPILOT_HOME'] || join(homedir(), '.copilot');
// Codex's plugin cache of the plugin, one folder per version.
const codexCache = () => join(codexHome(), 'plugins', 'cache', MARKETPLACE, PLUGIN);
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
export const claudeUserSettings = () => join(process.env['CLAUDE_CONFIG_DIR'] ? resolve(process.env['CLAUDE_CONFIG_DIR']) : join(homedir(), '.claude'), 'settings.json');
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
  writeFileAtomic(target, `${JSON.stringify(doc, null, 2)}\n`, { mode: statSync(target).mode & 0o7777 });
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
// Why Claude Code refuses to load the plugin, as claude plugin list --json names it (a missing skills plugin, say);
// none when it loads, or without a claude that lists it.
async function claudeLoadErrors(): Promise<string[]> {
  const claude = onPath('claude');
  const own = claude ? listedPlugins(await started(claude, LIST, LIST_LIMITS)).find((p) => p['id'] === `${PLUGIN}@${MARKETPLACE}`) : undefined;
  return Array.isArray(own?.['errors']) ? own['errors'].map(String) : [];
}
// An agent's `plugin list --json`, and the plugins it printed; none where it failed.
const LIST = ['plugin', 'list', '--json'];
const LIST_LIMITS = { timeout: 15_000, killSignal: 'SIGKILL' } as const;
function listedPlugins(listed: ReturnType<typeof run>): Doc[] {
  let plugins: unknown;
  try { plugins = listed.status === 0 ? JSON.parse(listed.stdout) : undefined; } catch { /* no list */ }
  return (Array.isArray(plugins) ? plugins : []).filter((p): p is Doc => isObject(p));
}
// All Antigravity plugins reported by agy plugin list --json; agyListed without waiting for the child.
export function agyPlugins(): Doc[] {
  const agy = onPath('agy');
  return agy ? listedPlugins(run(agy, LIST, LIST_LIMITS)) : [];
}
export async function agyListed(): Promise<Doc[]> {
  const agy = onPath('agy');
  return agy ? listedPlugins(await started(agy, LIST, LIST_LIMITS)) : [];
}
// The first file the install at folder lacks of those its build lists (files.json), undefined for a whole one. A source checkout
// has no list and lacks none.
export function missingFile(folder: string): string | undefined {
  let listed: unknown;
  try { listed = JSON.parse(readFileSync(join(folder, 'files.json'), 'utf8')); } catch { /* lost or damaged */ }
  if (!Array.isArray(listed)) return existsSync(join(folder, 'hooks', 'config.mts')) ? undefined : 'files.json';
  return listed.map(String).find((file) => !existsSync(join(folder, file)));
}
// The version Codex loads; a folder named `local` holds its version in release.json.
export function codexInstall(): Install | undefined {
  const [name] = codexVersions(codexCache());
  if (name === undefined) return undefined;
  const folder = join(codexCache(), name), release = name === 'local' ? readJson(join(folder, 'release.json')) : undefined;
  return { folder, version: isObject(release) && typeof release['version'] === 'string' ? release['version'] : name };
}
function agyInstalled(listed = agyPlugins()): Install | undefined {
  const agy = listed.find((p) => p['name'] === PLUGIN);
  return typeof agy?.['path'] === 'string' && isAbsolute(agy['path']) ? { folder: agy['path'], version: typeof agy['version'] === 'string' ? agy['version'] : 'unknown' } : undefined;
}
// Copilot keeps one copy per marketplace and plugin (https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-plugin-reference).
function copilotInstall(): Install | undefined {
  const folder = join(copilotHome(), 'installed-plugins', MARKETPLACE, PLUGIN);
  if (!existsSync(folder)) return undefined;
  const manifest = readJson(join(folder, 'plugin.json'));
  return { folder, version: isObject(manifest) && typeof manifest['version'] === 'string' ? manifest['version'] : 'unknown' };
}
// The plugin's install on agent, read at each call: an update moves it.
export const installOf = (agent: PluginAgent) => PLUGIN_AGENTS[agent].installed();
// installOf that waits for agy's list without holding the reads that run beside it.
export const installRead = async (agent: PluginAgent) => (agent === 'antigravity' ? agyInstalled(await agyListed()) : installOf(agent));
// The agent without a pluginAgent: claude, or where it has no install the only agent that has one, of several the first in agents, the user
// config's. Chosen once per run, as an update removes and adds installs on its way.
let unnamed: PluginAgent | undefined;
function unnamedAgent(agents?: unknown): PluginAgent {
  if (unnamed === undefined) {
    const having = installOf('claude') ? [] : (Object.keys(PLUGIN_AGENTS) as PluginAgent[]).filter(installOf);
    unnamed = (having.length === 1 ? having : Array.isArray(agents) ? (agents as PluginAgent[]).filter((a) => having.includes(a)) : [])[0] ?? 'claude';
  }
  return unnamed;
}
// setup's first install picks it for this run, before the user config names the agents it installed in.
export const useAgent = (agent: PluginAgent) => { unnamed = agent; };
// The agent whose install this command runs: Claude Code where NAMED names its plugin's folder, else the user config's pluginAgent, read
// here since the loader is the plugin's own, else unnamedAgent. Any other value is refused, as the loader refuses it.
export function pluginAgent(): PluginAgent {
  if (process.env[NAMED]) return 'claude';
  const file = userFile();
  try {
    const doc = readConfig(file);
    return doc === undefined ? unnamedAgent() : agentIn(doc, file);
  } catch (e) {
    if (brokenConfig === undefined) throw e;
    if (!brokenConfig) console.error(`warning: ${(e as Error).message}`);
    brokenConfig = true;
    return unnamedAgent();
  }
}
// stop, the kill switch, also runs where the user config names no agent: it warns once (true: it did) and takes unnamedAgent.
let brokenConfig: boolean | undefined;
export const allowBrokenConfig = () => { brokenConfig = false; };
// The agent a user config document names, read from file.
export function agentIn(doc: unknown, file: string): PluginAgent {
  if (!isObject(doc)) throw new Error(`${file}: not a JSON object, fix it first`);
  const agent = doc['pluginAgent'];
  if (agent === undefined) return unnamedAgent(doc['agents']);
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
export const agentLine = () => { try { return `plugin agent: ${PLUGIN_AGENTS[pluginAgent()].name} (pluginAgent in ${userFile()}; without it claude, else the only agent with the plugin or the first of agents with it)`; } catch (e) { return `plugin agent: ${(e as Error).message}`; } };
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
const installedBeside = (agent: PluginAgent) => (Object.keys(PLUGIN_AGENTS) as PluginAgent[]).filter((other) => other !== agent && installOf(other));
// Why the plugin agent has no install and what helps: cedarloom setup, or where another agent has the plugin, so setup installs
// none, the command that uses that install; then the install command.
export function notInstalled(agent: PluginAgent): string {
  const others = installedBeside(agent);
  const { name, install } = PLUGIN_AGENTS[agent];
  const elsewhere = others.map((other) => `; it is installed in ${PLUGIN_AGENTS[other].name}, to use that install: cedarloom config set pluginAgent ${other}`).join('');
  return `the plugin ${PLUGIN}@${MARKETPLACE} is not installed in ${name}, the plugin agent (pluginAgent in ${userFile()})${others.length ? `${elsewhere}; to install it in ${name}` : `; to install it, run cedarloom setup in your project's folder, or`}: ${install}`;
}
// The install folder of the plugin agent's plugin. Throws when it is not installed there (notInstalled), or
// when its version differs from this command's: the command runs the plugin's scripts by path, and those paths move between versions.
export function pluginFolder(agent = pluginAgent()): string {
  const install = installOf(agent);
  // No update moves the plugin a running worker was started with.
  if (agent === 'claude' && process.env[NAMED] && !(install && (install.version === VERSION || mismatchAllowed))) throw new Error(`cedarloom ${VERSION} does not run ${install ? `${PLUGIN} ${install.version}, the plugin` : `the plugin folder`} this worker was started with; a new worker gets the installed version`);
  if (!install) throw new Failure(notInstalled(agent), { code: installedBeside(agent).length ? 'failed' : 'plugin.missing', params: {} });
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
export const host = <T,>(capability: Capability, operation: Operation, repo: string | null, ...args: unknown[]) => call<T>(pluginScript('packages/providers/src/call.mts'), capability, operation, repo, ...args);
export const hostEach = <T,>(capability: Capability, operation: Operation, list: { repo: string | null; args: unknown[] }[]) => calls<T>(pluginScript('packages/providers/src/call.mts'), capability, operation, list);
// The watcher script's JSON answer to command, with its warnings on stderr. stop exits 1 with its JSON when a worker was not stopped,
// end while the watcher still polls, and status when its log or user config could not be read.
export function watcher<T = Record<string, unknown>>(...args: string[]): T {
  // A whole store, such as attention's marks, can pass spawnSync's default 1 MiB of output.
  // stop says what it waits for while it waits.
  return watcherAnswer<T>(args, run(process.execPath, [pluginScript('packages/watcher/src/cedarloom.mts'), ...args], { maxBuffer: 2 ** 30, ...(args[0] === 'stop' ? { stdio: ['ignore', 'pipe', 'inherit'] } : {}) }));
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
// The environment with the agents' folders it names relative to this folder resolved, for a program that runs in another one.
export function resolvedEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of ['CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_PLUGIN_CACHE_DIR', 'CODEX_HOME', 'COPILOT_HOME']) if (env[key]) env[key] = resolve(env[key]);
  return env;
}
export const userFile = () => join(userFolder(), 'cedarloom.json');
// The watcher's state folder.
export const stateFolder = () => join(cedarloomState(), 'watcher');
export const PACKAGE = '@cedarloom/cli';

export const versionOf = (text: string) => /(\d+)\.(\d+)\.(\d+)/.exec(text)?.slice(1).map(Number);
export const below = (a: number[], b: number[]) => { const i = a.findIndex((n, k) => n !== b[k]); return i >= 0 && (a[i] ?? 0) < (b[i] ?? 0); };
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
// resolved, without waiting for the loader, so other reads run meanwhile; read once per run.
let userConfig: Promise<Resolved> | undefined;
export const resolving = () => (userConfig ??= readUserConfig());
const readUserConfig = async () => loaded(await started(process.execPath, [loaderPath(), '--json'], { cwd: tmpdir(), timeout: 60_000, killSignal: 'SIGKILL' }));
// The config of each repository as the watcher reads it, the user config with the cedarloom.json text of its default branch (null
// where it has none): one loader process for all of them. A repository whose config the
// loader refuses gets the refusal. With keepReads, a repository read before with the same text is not loaded again.
export async function configsOf(files: Map<string, string | null>): Promise<Map<string, Resolved | Error>> {
  const list = [...files];
  const configs = await keptEach(list, ([repo, text]) => ['config', repo, text], (unread) => loadConfigs(new Map(unread)));
  return new Map(list.map(([repo], i) => [repo, configs[i]!]));
}
async function loadConfigs(files: Map<string, string | null>): Promise<(Resolved | Error)[]> {
  const out = await started(process.execPath, [loaderPath(), '--repos'], { cwd: tmpdir(), timeout: 60_000, killSignal: 'SIGKILL', input: JSON.stringify(Object.fromEntries(files)) });
  if (out.status !== 0) throw new Error(`user config: ${out.stderr}`);
  const printed = JSON.parse(out.stdout) as Record<string, Resolved | { error: string }>;
  return [...files.keys()].map((repo) => {
    const cfg = printed[repo];
    return cfg === undefined ? new Error(`${repo}: no config printed`) : 'error' in cfg ? new Error(`${repo}: ${cfg.error}`) : cfg;
  });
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
export type Labels = Record<'ready' | 'refine' | 'session' | 'needsHuman' | 'decision' | 'deferred' | 'risk', string>;
// Each repository's labels as the watcher reads them: the user config sets them, never a cedarloom.json, so one loader process reads
// those of all repositories without the host. A refused repository returns its Error without failing the others. Read once per run.
export const labelsOf = async (repos: string[]): Promise<Map<string, Labels | Error>> =>
  new Map([...await userConfigsOf(repos)].map(([repo, own]) => [repo, own instanceof Error ? own : own.labels]));
// The config of each repository without its cedarloom.json, for what the user config alone sets.
const userConfigs = new Map<string, Promise<Resolved | Error>>();
export async function userConfigsOf(repos: string[]): Promise<Map<string, Resolved | Error>> {
  const unread = repos.filter((repo) => !userConfigs.has(repo));
  if (unread.length) {
    const configs = configsOf(new Map(unread.map((repo) => [repo, null]))).catch((e: Error) => e);
    for (const repo of unread) userConfigs.set(repo, configs.then((all) => (all instanceof Error ? all : all.get(repo) ?? new Error(`${repo}: no config printed`))));
  }
  return new Map(await Promise.all(repos.map(async (repo): Promise<[string, Resolved | Error]> => [repo, await userConfigs.get(repo)!])));
}
export async function labelsFor(repo: string): Promise<Labels> {
  const own = (await labelsOf([repo])).get(repo);
  if (own === undefined) throw new Error(`${repo}: no config printed`);
  if (own instanceof Error) throw own;
  return own;
}
// The issue or pull request target names, as owner/repo#n or, of an outside tracker, KEY-n: where it is read (home), its number, and the
// repository whose labels it takes, the one providers.issueMap maps an outside tracker to.
export async function itemAt(target: string): Promise<{ home: string; n: number; repo: string }> {
  const entry = entryOf(target);
  if (!entry) throw new Usage(`not an issue as owner/repo#number or KEY-number: ${target}`);
  const repo = Object.entries((await resolving()).issueMap ?? {}).find(([k]) => k.toLowerCase() === entry.tracker.toLowerCase())?.[1].repo ?? (entry.key ? undefined : entry.tracker);
  if (!repo) throw new Error(`${target}: ${entry.tracker} is not in providers.issueMap`);
  return { home: entry.tracker, n: entry.n, repo };
}
// A model role of one risk class: the grade it names, if any, and its candidates, one per agent for a grade.
type ModelRole = { grade?: string; candidates: { agent: string; model: string; run?: string[] }[] };
export type Resolved = Watch & { agents: string[]; grades?: Record<string, Record<string, { model: string } | { model: string }[]>>; guard?: { rules: GuardRules; own?: OwnRule[] }; skipped?: string[]; accounts?: Record<string, { provider: string; layer: 'user' | 'default' }>; extensions?: ExtensionRequest[]; models: { build?: { candidates?: { agent: string }[] }; levels: { build: Record<Risk, ModelRole>; review: Record<Risk, (ModelRole | { command: string })[]> } }; workerPermissionMode: string; providers?: Record<string, string>; issueMap?: Record<string, { issues: string; repo: string }>; experimental?: string[]; alerts: { enabled: boolean }; branchRules: OwnBranchRules; trustedAuthors: string[]; sensitivePaths: string[]; ownerPaths: Record<string, { allow: string[]; block: string[] }>; answers: Answers; reviewBots: { logins: string[] }; flow: Omit<Flow, 'gates'> & { gates: Gates }; labels: Labels; session: string; sandbox?: string; sandboxRuntime?: string | null; workers?: { antigravityToken?: unknown; tokens?: Record<string, unknown> } & Record<string, unknown>; maxWorkers: number | 'auto'; usage: { lines: Record<string, { fiveHour: number; weekly: number; layer: 'user' | 'default' }> }; watch: { logDays: number }; daysKept: number; workMode: Mode | null; priority: Priority | null; autonomy: { level: string; approvePlans: Risk | 'never' }; limits: Limits | null; sources: Record<string, string> };
// The repositories their own entry has the watcher poll.
export const entryNames = (cfg: Watch) => watchedEntries(cfg).map(([repo]) => repo);

// This package's folder, with its package.json and contract/.
export const PACKAGE_FOLDER = fileURLToPath(new URL('..', import.meta.url));

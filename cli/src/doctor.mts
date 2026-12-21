// cedarloom doctor and config compare: the machine's checks (the plugin install, the config, usage, disk, hooks, skills, memory and
// the Directory's listings) and each agent's keys against CedarLoom's suggested values.
import { type SpawnOptions } from 'node:child_process';
import { closeSync, existsSync, fstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statfsSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { run, started, startedLine } from './process.mts';
import { type Doc, HOUR, isObject, same } from './command.mts';
import { AGY_INSTALL, otherIssueHosts, agyPlugin, agyPlugins, agySkillsInstall, below, claudeInstall, claudeLoadErrors, codexCache, codexHome, configsOf, enabledOf, copilotHome, entries, entryNames, GITHUB_REPO, host, hostEach, type Install, installedList, installOf, loaderOf, loaderPath, MARKETPLACE, newest, onPath, PLUGIN, PLUGIN_AGENTS, pluginAgent, readSkillsPin, REPO_SOURCE, type Resolved, type SkillsPin, SOURCE, stateFolder, userFile, VERSION, versionOf, watcherAsync, scriptIn, configuredHosts, type PluginAgent } from './plugin.mts';
import { printable, quoted, releasedTag } from './todo.mts';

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
export function copilotSkillsInstalled(pin: SkillsPin): boolean {
  const base = join(copilotHome(), 'installed-plugins');
  const names = new Set([...entries(join(base, pin.marketplace)), ...entries(join(base, '_direct'))]);
  return names.has(pin.bundle);
}
// The watcher starts no worker at or below this free disk (DISK_FLOOR in the plugin's watcher/starts.mts).
const DISK_FLOOR = 20 * 2 ** 30;
// The cswap usage states that need a login, as the plugin's shared/account-usage.mts names them.
const LOGIN_STATES = ['relogin_required', 'no_credentials'];
export const gib = (bytes: number) => `${(bytes / 2 ** 30).toFixed(1)} GiB`;
export const LIMITS = { timeout: 5_000, killSignal: 'SIGKILL' } as const;
// The worker agents with a signed-in account to note, of the plugin's providers/agent/contract.mts: OpenCode's API keys are no
// sign-in. The CLI imports no plugin code.
const WORKER_AGENTS = ['claude', 'codex', 'antigravity'];
type Check = { id: string; status: 'pass' | 'fail' | 'skipped' | 'advice'; text: string; directory?: { source: string | null; installedCommit: string | null; rating: Rating | null } };
// Claude's usage lines through the cswap accounts provider, as the watcher reads them: the plugin's providers/accounts/run.mts
// prints each cswap account's lines, from cswap's settings and the account's own threshold, or why they are unreadable, which holds Claude starts.
async function usageLinesOfAccounts(plugin: Install, line: (id: string, ok: boolean | null, text: string) => Check): Promise<Check> {
  const out = await started(process.execPath, [scriptIn(plugin.folder, 'providers', 'accounts', 'run.mts'), 'read', '--provider', 'claude=cswap', 'claude'], { timeout: 30_000, killSignal: 'SIGKILL' });
  let reading: Doc | undefined;
  try { reading = JSON.parse(out.stdout)?.[0]; } catch { /* reported below */ }
  if (!isObject(reading)) return line('usage-lines:claude', false, `claude usage lines not read: the plugin's accounts reader ${out.status === 127 ? out.stderr : `exited with status ${out.status}`}`);
  if (reading['state'] !== 'read' || !Array.isArray(reading['accounts'])) return line('usage-lines:claude', false, `claude usage lines not read: ${printable(String(reading['why']))}${reading['hold'] ? '; the watcher holds Claude starts' : ''}`);
  // Accounts by their lines, as numbers and account numbers only.
  const byLines = new Map<string, string[]>();
  for (const a of reading['accounts'].filter(isObject)) {
    const l = isObject(a['lines']) ? `${Number(a['lines']['fiveHour'])}/${Number(a['lines']['weekly'])}%` : 'none';
    byLines.set(l, [...(byLines.get(l) ?? []), String(Number(a['id']))]);
  }
  return line('usage-lines:claude', true, `claude usage lines (5-hour/weekly) from cswap: ${[...byLines].map(([l, ids]) => `${l} account${ids.length > 1 ? 's' : ''} ${ids.join(', ')}`).join('; ') || 'no accounts'}`);
}
// Runs no model and writes no state but the Directory cache and the day's usage scan (the hooks run on a temporary state folder):
// each check as a line, or all as one JSON document. Its reads run at once; the checks keep their order.
// True when one fails.
export async function doctor(json: boolean) {
  const line = (id: string, ok: boolean | null, text: string): Check => ({ id, status: ok === null ? 'skipped' : ok ? 'pass' : 'fail', text });
  const first: Check[] = [];
  let own: Install | undefined;
  let active: string | undefined;
  try {
    const agent = pluginAgent(), name = PLUGIN_AGENTS[agent].name;
    active = agent;
    own = installOf(agent);
    if (!own) first.push(line('plugin', false, `${PLUGIN}@${MARKETPLACE} is not installed in ${name}, the plugin agent: ${PLUGIN_AGENTS[agent].install}`));
    else {
      const refused = agent === 'claude' ? claudeLoadErrors() : [];
      const loads = refused.length ? `, failed to load: ${printable(refused.join('; '))}` : '';
      first.push(line('plugin', own.version === VERSION && !loads, `${PLUGIN} ${own.version} in ${name}, the plugin agent${own.version === VERSION ? '' : `, cedarloom is ${VERSION}`}${loads}`));
    }
  } catch (e) { first.push(line('plugin', false, (e as Error).message)); }
  // Usage as the watcher reads it: on unless host.json turns usage off. A missing host.json, or one that is no JSON, leaves it on.
  // shortcut: a JSON host.json that the watcher refuses for another key still turns the check off here; validate it as parseHost does if that misleads.
  let usageOff = false;
  try { usageOff = JSON.parse(readFileSync(join(stateFolder(), 'host.json'), 'utf8'))?.usage?.enabled === false; } catch { /* the watcher reads accounts */ }
  const cfgPromise = own ? started(process.execPath, [loaderPath(), '--models', '--json'], { timeout: 60_000, killSignal: 'SIGKILL' }) : undefined;
  // The loader's resolved config, or undefined where it failed or printed no JSON; the config check reports why.
  const resolving = cfgPromise?.then((cfg): Resolved | undefined => { try { return cfg.status === 0 ? JSON.parse(cfg.stdout) as Resolved : undefined; } catch { return undefined; } });

  const login = async () => {
    try { return [line('login', true, `logged in to the repository host as ${await host<string>('repository', 'login', null)}`)]; } catch (e) { return [line('login', false, (e as Error).message)]; }
  };
  // The login of each issue provider whose host is not the repository provider's: the user config's, and those of providers.issueMap.
  const issueLogin = async () => {
    return Promise.all(otherIssueHosts(await resolving).map(async ({ name, key }) => {
      try { return line(`login:${name}`, true, `logged in to the ${name} issue host as ${await host<string>('issues', 'login', key)}`); } catch (e) { return line(`login:${name}`, false, `${name} issue host: ${(e as Error).message}`); }
    }));
  };
  const accounts = async () => {
    if (usageOff) return [line('cswap', null, 'usage check off: usage.enabled is false in host.json')];
    if (!own) return [line('cswap', null, 'plugin is not installed')];
    const resolved = await resolving;
    const claudeAccount = resolved?.accounts?.['claude'];
    if (claudeAccount?.layer === 'user' && claudeAccount.provider === 'signed-in') return [line('cswap', null, 'accounts.claude is signed-in')];
    const out = await started(process.execPath, [scriptIn(own.folder, 'providers', 'accounts', 'run.mts'), 'check', '--provider', 'claude=cswap', 'claude'], { timeout: 15_000, killSignal: 'SIGKILL' });
    let checked: Doc | undefined;
    try { checked = JSON.parse(out.stdout); } catch { /* reported below */ }
    if (!isObject(checked)) return [line('cswap', false, out.status === 127 ? out.stderr : `accounts check exited with status ${out.status}`)];
    if (checked['state'] === 'skipped') return [line('cswap', null, printable(String(checked['text'] ?? 'skipped')))];
    if (checked['state'] !== 'read' || !Array.isArray(checked['accounts'])) return [line('cswap', false, printable(String(checked['text'] ?? 'cswap check failed')))];
    const listed = checked['accounts'].filter(isObject);
    const relogin = listed.filter((a) => LOGIN_STATES.includes(String(a['status']))).map((a) => `account ${Number(a['id'])} needs a login (${String(a['status'])})`);
    return [line('cswap', !relogin.length, relogin.length ? `cswap: ${relogin.join(', ')}` : `cswap: ${listed.length} accounts, none needs a login`)];
  };
  const disk = () => {
    try {
      const d = statfsSync(homedir()), free = d.bavail * d.bsize;
      return [line('disk', free > DISK_FLOOR, `free disk ${gib(free)} in ${homedir()}${free > DISK_FLOOR ? '' : `, at or below the watcher's floor of ${gib(DISK_FLOOR)}: the watcher starts no worker`}`)];
    } catch (e) { return [line('disk', false, `free disk not read: ${(e as Error).message}`)]; }
  };
  const installed = async (plugin: Install): Promise<Check[]> => {
    let min: number[] | undefined;
    try { min = versionOf(String(JSON.parse(readFileSync(join(plugin.folder, 'core', 'release.json'), 'utf8'))?.claudeCode ?? '')); } catch { /* reported below */ }
    const claude = onPath('claude');
    const [cc, cfg, watching] = await Promise.all([
      claude ? started(claude, ['--version'], LIMITS) : { status: 127, stdout: '', stderr: 'claude is not on the PATH' },
      cfgPromise ?? started(process.execPath, [loaderPath(), '--models', '--json'], { timeout: 60_000, killSignal: 'SIGKILL' }),
      watcherAsync('status').then((s) => { const running = s['running'] === true; return line('watcher', running, `watcher ${running ? 'running' : 'not running: cedarloom start'}`); }, (e: unknown) => line('watcher', false, `watcher status not read: ${(e as Error).message}`)),
    ]);
    const have = cc.status === 0 ? versionOf(cc.stdout) : undefined;
    const checks = [
      !min ? line('claude-code', false, `Claude Code minimum not read from ${PLUGIN}'s plugin.json`)
        : !have ? line('claude-code', false, cc.status === 127 ? cc.stderr : `claude --version printed no version (exit status ${cc.status})`)
          : line('claude-code', !below(have, min), `Claude Code ${have.join('.')}${below(have, min) ? `, below the minimum ${min.join('.')}: claude update` : ''}`),
      line('config', cfg.status === 0, cfg.status === 0 ? `user config ${userFile()}` : `user config: ${cfg.stderr}`),
      guardRan(),
    ];
    if (cfg.status === 0) {
      // The repositories the user config names that the watcher polls: a watch entry, or a section of a watched owner's repository;
      // the rest of watch.owners need discovery, which the watcher does.
      let doc: { repos?: Doc; notify?: Doc } = {};
      try { doc = JSON.parse(readFileSync(userFile(), 'utf8')); } catch { /* none: the loader accepted that */ }
      checks.push(heartbeat(doc.notify?.['heartbeat'] !== undefined));
      const resolved = JSON.parse(cfg.stdout) as Resolved;
      const repos = [...new Set([...entryNames(resolved), ...Object.keys(doc.repos ?? {}).filter((r) => ownerOf(resolved, r) !== undefined && enabledOf(resolved, r))].filter((r) => !r.startsWith('//')))];
      const local = Object.entries(doc.repos ?? {}).filter(([r, entry]) => !r.startsWith('//') && isObject(entry) && entry['providers'] !== undefined).map(([r]) => r);
      const [usage, rulesets, unlisted, hosts] = await Promise.all([usageLines(plugin, resolved), rulesetChecks(repos, resolved, Object.keys(doc.repos ?? {})), unlistedAgents(plugin, resolved), providerChecks(resolved, local)]);
      const sandbox = resolved.workers?.antigravityToken
        ? [line('sandbox:antigravity', true, `sandbox: Antigravity worker in ${resolved.sandbox === 'podman' || resolved.sandbox === 'docker' ? resolved.sandbox : 'a container'} (workers.antigravityToken) (experimental, untested live)`)]
        : [];
      checks.push(...hosts, ...sandbox, ...usage, ...unlisted, ...rulesets);
    }
    return [...checks, watching];
  };
  // The guard's newest failure to run, from guard-failure.json in the watcher's state folder (hooks/guard/guard.mts writes it): a
  // failure of the last 7 days fails, as each refused a call the session then could not make.
  const guardRan = (): Check => {
    let failure: unknown;
    try { failure = JSON.parse(readFileSync(join(stateFolder(), 'guard-failure.json'), 'utf8')); } catch { /* none kept */ }
    const at = isObject(failure) && typeof failure['at'] === 'string' ? Date.parse(failure['at']) : Number.NaN;
    if (!isObject(failure) || Number.isNaN(at) || Date.now() - at > 7 * 24 * 3_600_000) return line('guard', true, 'no guard failure kept on this host in the last 7 days');
    return line('guard', false, printable(`the guard could not run on ${String(failure['agent'])} at ${String(failure['at'])} (${String(failure['cause']).slice(0, 200)}) and refused the call: cedarloom update repairs an install; this check passes 7 days after the last failure`));
  };
  // notify.heartbeat of the user config, and the watcher's last ping, from heartbeat.json in its state folder.
  const heartbeat = (set: boolean): Check => {
    if (!set) return { id: 'heartbeat', status: 'advice', text: 'notify.heartbeat is not set, so a watcher that stops goes unnoticed: docs/watcher/scheduled.md#heartbeat' };
    let last: unknown;
    try { last = JSON.parse(readFileSync(join(stateFolder(), 'heartbeat.json'), 'utf8')); } catch { /* no ping yet */ }
    if (!isObject(last) || typeof last['at'] !== 'string' || typeof last['sent'] !== 'boolean') return line('heartbeat', null, 'notify.heartbeat is set; the watcher has sent no ping yet');
    return line('heartbeat', last['sent'], `notify.heartbeat: last ping ${last['at']}, ${last['sent'] ? 'sent' : 'not sent: watcher.log says why'}`);
  };
  // The repository and issue providers of the user config, and of each repository whose local config names its own, each marked
  // experimental where it is: no failure, as the owner chose it.
  const providerChecks = async (resolved: Resolved, local: string[]): Promise<Check[]> => {
    const shown = (r: Resolved) => Object.entries(r.providers ?? {}).map(([c, name]) => `${c} ${name}${r.experimental?.includes(c) ? ' (experimental)' : ''}`).join(', ');
    if (!isObject(resolved.providers)) return [line('providers', false, `providers not read: the installed plugin's loader prints none; update it to ${VERSION}: cedarloom update`)];
    // The user and local layers alone: providers is a key no project config sets.
    let each: Map<string, Resolved | Error>;
    try { each = local.length ? await configsOf(new Map(local.map((repo) => [repo, null]))) : new Map(); } catch (e) { each = new Map(local.map((repo) => [repo, e as Error])); }
    return [line('providers', true, `providers: ${shown(resolved)}`), ...[...each].map(([repo, cfg]) => (cfg instanceof Error ? line(`providers:${repo}`, false, `${repo}: providers not read: ${cfg.message.split('\n')[0]}`) : line(`providers:${repo}`, true, `${repo}: providers ${shown(cfg)}`)))];
  };
  const usageLines = async (plugin: Install, resolved: Resolved): Promise<Check[]> => {
    if (usageOff) return [line('usage-lines', null, 'usage lines unused: usage.enabled is false in host.json')];
    // A plugin older than this command prints no usage lines.
    if (!isObject(resolved.usage?.lines)) return [line('usage-lines', false, `usage lines not read: the installed plugin's loader prints none; update it to ${VERSION}: cedarloom update`)];
    return Promise.all(Object.entries(resolved.usage.lines).map(async ([agent, l]) => (agent === 'claude' && resolved.accounts?.[agent]?.provider === 'cswap' ? usageLinesOfAccounts(plugin, line)
      : line(`usage-lines:${agent}`, true, `${agent} usage lines (5-hour/weekly) from ${l.layer === 'user' ? 'the user config' : 'the default'}: ${l.fiveHour}/${l.weekly}%`))));
  };
  // A worker agent signed in here (an active account read ok by the plugin's accounts reader) but not in the user config's agents,
  // where no graded role runs.
  const unlistedAgents = async (plugin: Install, resolved: Resolved): Promise<Check[]> => {
    // A plugin older than this command prints no agents; the plugin check names the update.
    if (usageOff || !Array.isArray(resolved.agents)) return [];
    const missing = WORKER_AGENTS.filter((a) => !resolved.agents.includes(a));
    if (!missing.length) return [];
    const flags = missing.flatMap((a) => (resolved.accounts?.[a]?.provider ? ['--provider', `${a}=${resolved.accounts[a].provider}`] : []));
    const out = await started(process.execPath, [scriptIn(plugin.folder, 'providers', 'accounts', 'run.mts'), 'read', ...flags, ...missing], { timeout: 30_000, killSignal: 'SIGKILL' });
    let read: unknown;
    try { read = JSON.parse(out.stdout); } catch { /* none read: none noted */ }
    const signedIn = (Array.isArray(read) ? read : []).filter((r): r is Doc => isObject(r) && r['state'] === 'read' && Array.isArray(r['accounts'])
      && r['accounts'].some((a) => isObject(a) && a['active'] === true && a['status'] === 'ok')).map((r) => String(r['agent'])).filter((a) => missing.includes(a));
    return signedIn.length ? [{ id: 'agents', status: 'advice', text: `${signedIn.join(', ')} signed in but not in the user config's agents, so no graded role runs there: cedarloom config set agents '${JSON.stringify([...resolved.agents, ...signedIn])}'` }] : [];
  };
  // The login of repo's owner as watch.owners writes it, where the watcher discovers that owner's repositories.
  const ownerOf = (resolved: Resolved, repo: string) => Object.keys(resolved.watch.owners).find((login) => same(login, repo.split('/')[0] ?? ''));
  // A repository its host does not find: the user config keys that name it, and the command that stops watching it, set on its watch
  // entry, else under its watched owner, where the loader takes it.
  const gone = (repo: string, resolved: Resolved, sections: string[], why: string) => {
    const watched = [
      ...Object.entries(resolved.watch.owners).flatMap(([owner, o]) => Object.keys(o.repos).filter((k) => same(k, repo)).map((k) => `watch.owners.${owner}.repos.${k}`)),
      ...Object.keys(resolved.watch.repos).filter((k) => same(k, repo)).map((k) => `watch.repos.${k}`),
    ];
    const keys = [...watched, ...sections.filter((k) => same(k, repo)).map((k) => `repos.${k}`)];
    return `${repo}: no such repository (${why}): it no longer exists, was renamed, or this login cannot see it. Remove ${keys.join(' and ')} from ${userFile()}, or stop watching it: cedarloom config set ${watched[0] ?? `watch.owners.${ownerOf(resolved, repo)}.repos.${repo}`}.enabled false`;
  };
  const rulesetChecks = async (repos: string[], resolved: Resolved, sections: string[]): Promise<Check[]> => {
    const read = await hostEach<unknown[]>('repository', 'rulesets', repos.map((repo) => ({ repo, args: [repo] })));
    return repos.map((repo, i): Check => {
      const rulesets = read[i];
      // GitHub Free shows no rulesets of a private repository: it answers 403 with an upgrade message. Nothing the owner fixes.
      if (rulesets instanceof Error && /Upgrade to GitHub .*\(HTTP 403\)/.test(rulesets.message)) return { id: `ruleset:${repo}`, status: 'advice', text: `${repo}: rulesets cannot be read on this GitHub plan` };
      if (rulesets instanceof Error && /\(HTTP 404\)/.test(rulesets.message)) return line(`ruleset:${repo}`, false, gone(repo, resolved, sections, rulesets.message));
      if (!Array.isArray(rulesets)) return line(`ruleset:${repo}`, false, `${repo}: rulesets not read: ${rulesets?.message ?? 'no answer'}`);
      return line(`ruleset:${repo}`, rulesets.length > 0, `${repo}: ${rulesets.length ? `rulesets: ${rulesets.length}` : 'no ruleset: protect the default branch with one that requires the checks'}`);
    });
  };
  // Each agent's hooks: registered and trusted as config compare reads them, and run once with planted input; the agents at once.
  // An agent the user config's agents leave out, other than the plugin agent, runs no worker: its hooks are skipped, not failed.
  const hooks = async (): Promise<Check[]> => {
    try {
      const [{ rows, folders }, listed] = await Promise.all([compare(), resolving?.then((r) => r?.agents)]);
      return await Promise.all((Object.entries(folders) as [AgentName, string][]).map(async ([agent, folder]) => {
        const name = agent === 'claude-code' ? 'claude' : agent;
        if (Array.isArray(listed) && !listed.includes(name) && name !== active) return line(`hooks:${agent}`, null, `${agent} hooks not checked: ${name} is not in the user config's agents`);
        const on = (key: string) => rows.find((r) => r.agent === agent && r.key === `features.${key}`)?.actual === true;
        const off = rows.filter((r) => r.agent === agent && (r.key === 'enabled' || r.key === 'hooks') && r.state !== 'match').map((r) => `${r.key} ${JSON.stringify(r.actual)}: ${r.fix}`);
        let ran: string[];
        try { ran = await hookRuns(agent, folder, on('guard'), on('rules')); } catch (e) { return line(`hooks:${agent}`, false, `${agent} hooks not run: ${(e as Error).message}`); }
        const problems = [...off, ...ran];
        return line(`hooks:${agent}`, !problems.length, `${agent} hooks: ${problems.join('; ') || `each ran${on('guard') ? ', the guard refused a planted merge' : ''}${on('rules') ? ', the startup added the working rules' : ''}`}`);
      }));
    } catch (e) { return [line('hooks', false, `hooks not checked: ${(e as Error).message}`)]; }
  };
  const usage = async () => {
    const scan = await usageScan(own);
    return [...skillFindings(scan), ...memoryFindings(scan)];
  };
  const requestedExtensions = async (): Promise<Check[]> => {
    if (!own) return [];
    const cwd = process.cwd();
    if (!existsSync(join(cwd, 'cedarloom.json'))) return [];
    const proj = await started(process.execPath, [loaderPath(), cwd, '--models', '--json'], { timeout: 60_000, killSignal: 'SIGKILL' });
    if (proj.status !== 0) return [];
    let resolvedCfg: Resolved | undefined;
    try { resolvedCfg = JSON.parse(proj.stdout) as Resolved; } catch { return []; }
    if (!resolvedCfg.extensions?.length) return [];
    return extensionFindings(own.folder, resolvedCfg.extensions);
  };

  const parts = await Promise.all([login(), issueLogin(), accounts(), Promise.resolve(disk()), own ? installed(own) : Promise.resolve([]), hooks(), usage(), directoryFindings(), requestedExtensions()]);
  const checks = [...first, ...parts.flat()];
  if (json) console.log(JSON.stringify({ checks }, null, 2));
  else for (const check of checks) console.log(`${{ pass: 'ok  ', fail: 'FAIL', skipped: 'skip', advice: 'note' }[check.status]} ${check.text}`);
  return checks.some((c) => c.status === 'fail');
}
export const real = (path: string) => { try { return realpathSync(path); } catch { return path; } };
const UNUSED_DAYS = 30;
// The name front matter of a skill's or subagent's file, else fallback.
const nameIn = (file: string, fallback: string) => {
  try { return /^name:\s*["']?([^"'\n]+?)["']?\s*$/m.exec(readFileSync(file, 'utf8').split(/^---\s*$/m)[1] ?? '')?.[1] ?? fallback; } catch { return fallback; }
};
// Folders without the ones that are the same folder by real path, as from the home folder.
const distinct = (folders: string[]) => [...new Map(folders.map((f) => [real(f), f])).values()];
// The usage rows of the plugin's usage scan over the last 30 days, else why it did not run. Its rows are kept in usage-scan.json in the
// watcher's state folder with the UTC day and the plugin version, and reused that day by that version.
async function usageScan(plugin: Install | undefined): Promise<Doc[] | string> {
  if (!plugin) return `${PLUGIN}@${MARKETPLACE} is not installed in the plugin agent, and its usage scan with it`;
  const file = join(stateFolder(), 'usage-scan.json');
  const day = new Date().toISOString().slice(0, 10);
  let kept: unknown;
  try { kept = JSON.parse(readFileSync(file, 'utf8')); } catch { /* none yet, or scanned again below */ }
  if (isObject(kept) && kept['day'] === day && kept['version'] === plugin.version && Array.isArray(kept['usage'])) return kept['usage'].filter(isObject);
  const scan = await started(process.execPath, [scriptIn(plugin.folder, 'monitor', 'scan.mts'), '--since', `${UNUSED_DAYS}d`, '--json'], { timeout: 120_000, killSignal: 'SIGKILL' });
  let rows: unknown;
  try { rows = JSON.parse(scan.stdout)?.usage; } catch { /* reported below */ }
  if (scan.status !== 0 || !Array.isArray(rows)) return scan.stderr.split('\n')[0] || `the usage scan exited with status ${scan.status}`;
  const usage = rows.filter(isObject);
  // A failed write costs the next doctor a scan, not this one its checks.
  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(`${file}.${process.pid}`, JSON.stringify({ day, version: plugin.version, usage }), { mode: 0o600 });
    renameSync(`${file}.${process.pid}`, file);
  } catch (e) { try { rmSync(`${file}.${process.pid}`, { force: true }); } catch { /* best-effort cleanup */ } console.error(`warning: ${file}: not written: ${(e as Error).message}`); }
  return usage;
}
// Claude Code loads the first 200 lines or 25 KB of a project's auto memory MEMORY.md at session start, whichever comes first.
const MEMORY_LINES = 200, MEMORY_BYTES = 25_000;
// Doctor's advice on each project under <config dir>/projects whose memory/MEMORY.md does not fully load, labeled by the repository
// the usage scan gives its folder's sessions, as it maps worktree folders, else by the folder name.
// shortcut: the scan covers 30 days, so a folder without a session in them shows its own name; scan all time if that misleads.
function memoryFindings(scan: Doc[] | string): Check[] {
  const projects = join(process.env['CLAUDE_CONFIG_DIR'] || join(homedir(), '.claude'), 'projects');
  // A folder whose sessions name more than one repository, as the home folder can, keeps its own name.
  const repos = new Map<string, Set<string>>();
  for (const r of typeof scan === 'string' ? [] : scan) if (r['agent'] === 'claude' && typeof r['repo'] === 'string') repos.set(String(r['project']), (repos.get(String(r['project'])) ?? new Set()).add(r['repo']));
  return entries(projects).flatMap((folder): Check[] => {
    const file = join(projects, folder, 'memory', 'MEMORY.md');
    let bytes: Buffer;
    try { bytes = readFileSync(file); } catch { return []; }
    const newlines = (b: Buffer) => b.filter((c) => c === 10).length;
    // The end of line 200, else of the file, within 25 KB; a line cut at the byte limit counts as not loaded.
    let end = 0;
    for (let n = 0; n < MEMORY_LINES && end < bytes.length; n++) end = bytes.indexOf(10, end) + 1 || bytes.length;
    const loaded = Math.min(end, MEMORY_BYTES);
    if (loaded >= bytes.length) return [];
    const lines = newlines(bytes) + (bytes.at(-1) === 10 ? 0 : 1);
    const named = repos.get(folder), label = named?.size === 1 ? [...named][0] : folder;
    return [{ id: `memory:${folder}`, status: 'advice', text: `auto memory does not fully load: ${printable(`${label} (${file})`)}: ${lines - newlines(bytes.subarray(0, loaded))} of ${lines} lines (${bytes.length - loaded} of ${bytes.length} bytes) pass Claude Code's limit of ${MEMORY_LINES} lines or 25 KB and do not load at session start` }];
  });
}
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
    advise('skills:missing-bundle:codex', `skills plugin missing in Codex: run codex plugin marketplace add ${skillsPin.repo}@v${skillsPin.version} && codex plugin add ${skillsPin.bundle}@${skillsPin.marketplace}`);
  }
  const agyListed = agyPlugins();
  if (agyListed.some((p) => p['name'] === PLUGIN) && !agySkillsInstalled(skillsPin, agyListed)) {
    advise('skills:missing-bundle:antigravity', `skills plugin missing in Antigravity: run ${agySkillsInstall(`v${skillsPin.version}`, skillsPin.repo)}`);
  }
  if (onPath('copilot') && !copilotSkillsInstalled(skillsPin)) {
    advise('skills:missing-bundle:copilot', `skills plugin missing in Copilot CLI: run copilot plugin marketplace add ${skillsPin.repo} && copilot plugin install ${skillsPin.bundle}@${skillsPin.marketplace}`);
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
// The CedarLoom Directory's published data: its index, and one record per item doctor matches, each cached for a day. Only
// these public files are requested: nothing local leaves the machine.
const DIRECTORY = 'https://cedarloom.github.io/directory/data/v1/';
const DIRECTORY_ID = /^gh(\.[a-z0-9_-]+)+$/;
const directoryCache = () => {
  const xdg = process.env['XDG_CACHE_HOME'];
  return join(xdg && isAbsolute(xdg) ? xdg : join(homedir(), '.cache'), 'cedarloom', 'directory');
};
const DIRECTORY_KINDS = ['skill', 'plugin', 'extension'] as const;
const FLAG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
// An index entry as doctor reads and caches it: id, kind and score, and the GitHub repository and name where the index gives them.
type IndexItem = { id: string; kind: (typeof DIRECTORY_KINDS)[number]; score: number; owner?: string; repo?: string; name?: string };
// The index's entries doctor can match, each built anew from its checked fields; undefined when it has none.
const directoryIndex = (doc: unknown): { items: IndexItem[] } | undefined => {
  const items = (isObject(doc) && Array.isArray(doc['items']) ? doc['items'] : []).filter(isObject).flatMap((i): IndexItem[] => {
    const { id, score, owner, repo, name } = i;
    const kind = DIRECTORY_KINDS.find((k) => k === i['kind']);
    if (typeof id !== 'string' || !DIRECTORY_ID.test(id) || !kind || typeof score !== 'number' || !Number.isFinite(score)) return [];
    const github = typeof owner === 'string' && typeof repo === 'string' && GITHUB_REPO.test(`${owner}/${repo}`);
    return [{ id, kind, score, ...(github ? { owner, repo } : {}), ...(typeof name === 'string' ? { name } : {}) }];
  });
  return items.length ? { items } : undefined;
};
// A record as doctor reads and caches it: its flags and rated commit, built anew; undefined when a flag is not a flag name. The rated
// commit is the record's ratedCommit, else, on a record from before it, the default branch head the collector read, unless the
// marketplace pins the item to a commit or ref.
type DirectoryRecord = { flags: string[]; ratedCommit: string | null };
const directoryRecord = (doc: unknown): DirectoryRecord | undefined => {
  if (!isObject(doc) || !Array.isArray(doc['flags'])) return undefined;
  const flags = doc['flags'].filter((f): f is string => typeof f === 'string' && FLAG.test(f));
  if (flags.length !== doc['flags'].length) return undefined;
  const head = isObject(doc['maintenance']) && (doc['pin'] === undefined || doc['pin'] === 'marketplace-commit' || doc['pin'] === 'none') ? doc['maintenance']['headSha'] : undefined;
  const rated = doc['ratedCommit'] ?? head;
  return { flags, ratedCommit: typeof rated === 'string' && SHA.test(rated) ? rated : null };
};
// `parse` builds the value doctor uses from a file's checked fields, undefined for a file not in the Directory's format. Only that
// value is returned or cached, never the downloaded text: a cached file that does not parse is fetched again, a fetched one throws,
// as does a download over maxBytes, refused before the rest of its body is read.
async function directoryFile<T>(path: string, maxBytes: number, parse: (doc: unknown) => T | undefined): Promise<T> {
  const file = join(directoryCache(), path);
  // One handle for the age and the text, so both are of the same file.
  let fd: number | undefined;
  try {
    fd = openSync(file, 'r');
    if (Date.now() - fstatSync(fd).mtimeMs < 24 * HOUR) {
      const cached = parse(JSON.parse(readFileSync(fd, 'utf8')));
      if (cached !== undefined) return cached;
    }
  } catch { /* fetched below */ } finally { if (fd !== undefined) closeSync(fd); }
  const res = await fetch(new URL(path, DIRECTORY), { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (res.body) for await (const chunk of res.body) {
    size += chunk.byteLength;
    if (size > maxBytes) throw new Error(`${path} is over the ${maxBytes} byte cap`);
    chunks.push(chunk);
  }
  const value = parse(JSON.parse(new TextDecoder().decode(Buffer.concat(chunks))));
  if (value === undefined) throw new Error(`${path} is not in the Directory's format`);
  // The cache is best effort: an unwritable one leaves the data read. A rename keeps a concurrent reader off a partial file.
  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(`${file}.${process.pid}`, JSON.stringify(value));
    renameSync(`${file}.${process.pid}`, file);
  } catch { try { rmSync(`${file}.${process.pid}`, { force: true }); } catch { /* best-effort cleanup */ } }
  return value;
}
// A Directory id segment, as the Directory's collector writes it: `_`, `.` and `/` escaped as `_5f`, `_2e` and `_2f`.
const idSegment = (part: string) => part.replace(/[._/]/g, (c) => `_${c.charCodeAt(0).toString(16)}`);
// A relative path without `.` segments and slashes at its ends; '' is the root.
const cleanPath = (path: string) => path.split('/').filter((p) => p && p !== '.').join('/');
// The id gh.<owner>.<repo>[.<path segments>] of a location, path clean.
const locationId = (repo: string, path: string) => `gh.${[...repo.split('/'), ...(path ? path.split('/') : [])].map(idSegment).join('.')}`.toLowerCase();
// A GitHub repository as owner/repo from an owner/repo text or a github.com HTTPS or SSH URL, else undefined.
const githubRepo = (text: unknown) => {
  const repo = typeof text === 'string' ? text.replace(/^(https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)/i, '').replace(/\/$/, '').replace(/\.git$/, '') : '';
  return GITHUB_REPO.test(repo) ? repo : undefined;
};
const SHA = /^[0-9a-f]{40}$/;
// A file that lists installed items: undefined while missing; unreadable or invalid, it throws, so doctor skips the Directory with its name.
const readListing = (file: string): unknown => {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`${file}: not read: ${(e as Error).message}`); }
  return undefined;
};
// An installed item: its GitHub location as owner/repo/path and its Directory id, both null where it has none, and the installed
// commit where its agent records one.
type Installed = { kind: 'skill' | 'plugin'; name: string; agent?: string; source: string | null; id: string | null; commit: string | null };
// A plugin of a marketplace, located and identified as the Directory's collector does: by its GitHub location, unless that is the
// marketplace's own or it has none, then by marketplace and name. Unlisted in its catalog or off GitHub, it has no id. A sha of the
// marketplace's clone is the plugin's commit only where the plugin sits in the marketplace's repository.
function pluginItem(agent: string, plugin: string, marketSource: unknown, catalogFile: string | undefined, sha: unknown, shaOfMarket = false): Installed {
  const name = plugin.slice(0, plugin.lastIndexOf('@'));
  const marketRepo = githubRepo(marketSource);
  const listed = catalogFile ? (readListing(catalogFile) as { plugins?: unknown } | undefined)?.plugins : undefined;
  const source = Array.isArray(listed) ? listed.filter(isObject).find((p) => p['name'] === name)?.['source'] : undefined;
  const repo = typeof source === 'string' ? marketRepo : isObject(source) ? githubRepo(source['repo'] ?? source['url']) : undefined;
  const path = cleanPath(typeof source === 'string' ? source : isObject(source) && typeof source['path'] === 'string' ? source['path'] : '');
  const location = repo && locationId(repo, path), own = marketRepo && locationId(marketRepo, '');
  const inMarket = typeof source === 'string' || (!!repo && repo.toLowerCase() === marketRepo?.toLowerCase());
  return {
    kind: 'plugin', name: plugin, agent, source: repo ? (path ? `${repo}/${path}` : repo) : null,
    id: source === undefined ? null : location && location !== own ? location : own ? `${own}._.${idSegment(name).toLowerCase()}` : null,
    commit: typeof sha === 'string' && SHA.test(sha) && (!shaOfMarket || inMarket) ? sha : null,
  };
}
// The third-party skills of the skills CLI's lock file and the plugins of Claude Code and Codex, CedarLoom's own aside.
// shortcut: reads no agent outside a plugin and no Codex catalog but the Claude Code format, as the Directory rates; add them once
// either records a source.
function installedItems(): Installed[] {
  const items: Installed[] = [];
  const own = `${PLUGIN}@${MARKETPLACE}`;
  const lock = readListing(join(homedir(), '.agents', '.skill-lock.json'));
  for (const [name, s] of Object.entries(isObject(lock) && isObject(lock['skills']) ? lock['skills'] : {})) {
    if (!isObject(s) || s['sourceType'] === 'local') continue;
    const repo = s['sourceType'] === 'github' ? githubRepo(s['source']) : undefined;
    const path = typeof s['skillPath'] === 'string' ? cleanPath(dirname(s['skillPath'])) : undefined;
    // The lock keeps the skill folder's tree hash, not a commit.
    items.push({
      kind: 'skill', name, source: repo ? (path ? `${repo}/${path}` : repo) : typeof s['source'] === 'string' ? s['source'] : null,
      id: repo && path !== undefined ? locationId(repo, path) : null, commit: null,
    });
  }
  const recordsFile = installedList();
  const records = readListing(recordsFile), markets = readListing(join(dirname(recordsFile), 'known_marketplaces.json'));
  for (const [plugin, list] of Object.entries(isObject(records) && isObject(records['plugins']) ? records['plugins'] : {})) {
    const installs = Array.isArray(list) ? list.filter(isObject) : [];
    const record = installs.find((r) => r['scope'] === 'user') ?? installs[0];
    if (plugin === own || !plugin.includes('@') || !record) continue;
    const market = isObject(markets) ? markets[plugin.slice(plugin.lastIndexOf('@') + 1)] : undefined;
    const source = isObject(market) && isObject(market['source']) ? market['source']['repo'] ?? market['source']['url'] : undefined;
    const location = isObject(market) && typeof market['installLocation'] === 'string' ? market['installLocation'] : undefined;
    items.push(pluginItem('Claude Code', plugin, source, location && join(location, '.claude-plugin', 'marketplace.json'), record['gitCommitSha']));
  }
  const codex = codexHome();
  let tables = new Map<string, Record<string, string>>();
  try { tables = tomlTables(readFileSync(join(codex, 'config.toml'), 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`${join(codex, 'config.toml')}: not read: ${(e as Error).message}`); }
  for (const header of tables.keys()) {
    const plugin = /^plugins\."([^"]+@[^"/]+)"$/.exec(header)?.[1];
    if (!plugin || plugin === own) continue;
    const market = plugin.slice(plugin.lastIndexOf('@') + 1);
    // Codex clones each marketplace there, with the commit it installed from.
    const clone = join(codex, '.tmp', 'marketplaces', market);
    const revision = (readListing(join(clone, '.codex-marketplace-install.json')) as { revision?: unknown } | undefined)?.revision;
    items.push(pluginItem('Codex', plugin, tables.get(`marketplaces.${market}`)?.['source'], join(clone, '.claude-plugin', 'marketplace.json'), revision, true));
  }
  return items;
}
type Rating = { id: string; score: number; flags: string[]; ratedCommit: string | null };
// An item's Directory rating from its index entry and its record.
async function ratingOf(kind: string, id: string, entry: IndexItem): Promise<Rating> {
  const r = await directoryFile(`records/${kind}/${id}.json`, 2 ** 20, directoryRecord);
  return { id, score: entry.score, ...r };
}
// Doctor's advice per installed third-party item: its Directory score and safety flags, a note when the installed commit is not
// the rated one, or that it is unrated. Advice only: a flag fails no check, and a skipped line says what the Directory did not give.
async function directoryFindings(): Promise<Check[]> {
  let items: Installed[], listed: IndexItem[];
  try {
    items = installedItems();
    if (!items.length) return [];
    listed = (await directoryFile('index.json', 32 * 2 ** 20, directoryIndex)).items;
  } catch (e) {
    return [{ id: 'directory', status: 'skipped', text: printable(`Directory ratings not read: ${(e as Error).message}`) }];
  }
  return Promise.all(items.map(async ({ kind, name, agent, source, id, commit }): Promise<Check> => {
    const check = `directory:${kind}:${agent ? `${agent.toLowerCase().replace(' ', '-')}:` : ''}${name}`;
    const label = `Directory: ${name} (${kind}${agent ? ` in ${agent}` : ''}${source ? `, ${source}` : ''})`;
    const entry = id && DIRECTORY_ID.test(id) ? listed.find((i) => i.kind === kind && i.id === id) : undefined;
    let rating: Rating | null = null;
    try {
      if (id && entry) rating = await ratingOf(kind, id, entry);
    } catch (e) {
      return { id: check, status: 'skipped', text: printable(`${label}: rating not read: ${(e as Error).message}`), directory: { source, installedCommit: commit, rating: null } };
    }
    const differs = rating?.ratedCommit && commit && rating.ratedCommit !== commit ? `, installed commit ${commit.slice(0, 12)} is not the rated ${rating.ratedCommit.slice(0, 12)}` : '';
    const text = rating ? `score ${rating.score}, ${rating.flags.length ? `flags ${rating.flags.join(', ')}` : 'no flags'}${differs}` : 'unrated';
    return { id: check, status: 'advice', text: printable(`${label}: ${text}`), directory: { source, installedCommit: commit, rating } };
  }));
}
const EXT_ID = /^(?!(?:con|nul|aux|prn|com[1-9]|lpt[1-9])$)[a-z][a-z0-9-]{0,62}[a-z0-9]$/;
const SAFE_SHELL_ARG = /^[A-Za-z0-9._:/@-]+$/;
const shellArg = (s: string) => (SAFE_SHELL_ARG.test(s) ? s : `'${s.replaceAll("'", `'\\''`)}'`);
const normGitUrl = (u: string) => {
  const trimmed = u.trim().replace(/\/+$/, '').replace(/\.git$/, '');
  const gh = githubRepo(trimmed);
  if (gh) return `github:${gh.toLowerCase()}`;
  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*:\/\/)([^/]*)(.*)$/.exec(trimmed);
  if (scheme) return `${scheme[1]!.toLowerCase()}${scheme[2]!.toLowerCase()}${scheme[3]!}`;
  const scp = /^([^/:@]+@[^/:]+):(.*)$/.exec(trimmed);
  if (scp) return `${scp[1]!.toLowerCase()}:${scp[2]!}`;
  return trimmed;
};
const urlIdOf = (url: string) => {
  const raw = url.trim().replace(/\/+$/, '').replace(/\.git$/i, '').split(/[/:]/).pop()?.toLowerCase() ?? '';
  if (EXT_ID.test(raw)) return raw;
  const cleaned = raw.replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
  return EXT_ID.test(cleaned) ? cleaned : 'extension';
};
// Doctor and setup advice for extensions requested by a project's cedarloom.json: reports each missing or unapproved extension
// with its Directory rating from doctor's cache (or none when unlisted/unavailable). Never installs or approves anything.
export async function extensionFindings(folder: string, requested: string[]): Promise<Check[]> {
  if (!requested.length) return [];
  const extScript = scriptIn(folder, 'extensions', 'ext.mts');
  const [listRes, catRes] = await Promise.all([
    started(process.execPath, [extScript, 'list', '--json'], LIMITS),
    started(process.execPath, [extScript, 'list', '--catalog', '--json'], LIMITS),
  ]);
  if (listRes.status !== 0) {
    return [{ id: 'extension', status: 'skipped', text: printable(`requested extensions not checked: ${listRes.stderr.split('\n')[0] || `ext list exited ${listRes.status}`}`) }];
  }
  type ExtRow = { id: string; source: string; commit: string; approved: boolean };
  type CatRow = { id: string; repository: string; commit: string };
  let installedExts: ExtRow[] = [];
  let catalogExts: CatRow[] = [];
  try { installedExts = (JSON.parse(listRes.stdout) as unknown[]).filter(isObject) as unknown as ExtRow[]; } catch { /* empty */ }
  if (catRes.status === 0) {
    try { catalogExts = (JSON.parse(catRes.stdout) as unknown[]).filter(isObject) as unknown as CatRow[]; } catch { /* empty */ }
  }
  let listed: IndexItem[] = [];
  try {
    listed = (await directoryFile('index.json', 32 * 2 ** 20, directoryIndex)).items;
  } catch { /* offline or uncached Directory leaves extensions with no rating */ }

  const checks = await Promise.all(requested.map(async (req): Promise<Check | null> => {
    const isId = EXT_ID.test(req);
    const match = isId
      ? installedExts.find((e) => e.id === req)
      : installedExts.find((e) => normGitUrl(e.source) === normGitUrl(req));
    if (match?.approved) return null;

    const reqId = isId ? req : (match?.id ?? urlIdOf(req));
    const cat = catalogExts.find((c) => (isId ? c.id === req : normGitUrl(c.repository) === normGitUrl(req)));
    const sourceUrl = match?.source || cat?.repository || (isId ? '' : req);
    const ghRepo = githubRepo(sourceUrl) ?? null;

    const entry = listed.find((item) => {
      if (item.kind !== 'extension') return false;
      if (sourceUrl) return Boolean(ghRepo && item.owner && item.repo && same(`${item.owner}/${item.repo}`, ghRepo));
      return item.id === reqId || same(item.name ?? '', reqId);
    });
    let rating: Rating | null = null;
    if (entry) {
      try { rating = await ratingOf('extension', entry.id, entry); } catch { rating = null; }
    }
    const ratingText = rating ? `score ${rating.score}, ${rating.flags.length ? `flags ${rating.flags.join(', ')}` : 'no flags'}` : 'no rating';
    const text = match
      ? `Extension ${reqId}: not approved (${ratingText}); run cedarloom ext approve ${shellArg(reqId)}`
      : `Extension ${reqId}: missing (${ratingText}); run cedarloom ext add ${shellArg(req)}`;
    return {
      id: `extension:${reqId}`,
      status: 'advice',
      text: printable(text),
      directory: { source: ghRepo ?? (sourceUrl || null), installedCommit: match?.commit || null, rating },
    };
  }));
  return checks.filter((c): c is Check => c !== null);
}
type AgentName = 'claude-code' | 'codex' | 'antigravity' | 'opencode';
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
export const readJson = (file: string): unknown => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return undefined; } };
const versionText = (text: string) => versionOf(text)?.join('.') ?? null;
// Each agent's CedarLoom config beside the suggested one, read only: the plugin's version against the latest release, its source,
// whether it and its hooks are on, the features and each model role as the config loader resolves them for this folder. The release,
// the Codex trust check and the loaders run at once; each installed agent's rows wait for the reads they need.
export async function compare(): Promise<{ rows: Row[]; folders: Partial<Record<AgentName, string>> }> {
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
  const absent = (agent: AgentName, fix: string) => rows.push({ agent, key: 'installed', suggested: true, actual: false, state: 'missing', fix: named.includes(agent === 'claude-code' ? 'claude' : agent as PluginAgent) ? 'cedarloom update' : fix });
  const installedAgents: AgentName[] = [];
  const active = pluginAgent();
  // cedarloom update brings every installed host plugin and the command to the npm version.
  const updateFix = () => 'cedarloom update';
  // A marketplace reads a build: the branch stable or a generated release tag, never a source tag, which holds no marketplace file.
  const sourceMatches = (actual: string | null) => actual !== null && (actual === SOURCE || new RegExp(`^${REPO_SOURCE.replace('/', '\\/')}#plugin-v\\d+\\.\\d+\\.\\d+$`).test(actual));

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

  const cache = codexCache();
  const codexVersion = newest(cache);
  if (!codexVersion) absent('codex', PLUGIN_AGENTS.codex.install);
  else {
    installedAgents.push('codex');
    folders.codex = join(cache, codexVersion);
    const configFile = join(codexHome(), 'config.toml');
    let tables = new Map<string, Record<string, string>>();
    try { tables = tomlTables(readFileSync(configFile, 'utf8')); } catch { /* no config: nothing set */ }
    const market = tables.get(`marketplaces.${MARKETPLACE}`);
    const id = `${PLUGIN}@${MARKETPLACE}`;
    const enabled = tables.get(`plugins."${id}"`)?.['enabled'];
    // The plugin's trust check, run from the plugin agent's install, whose watcher runs the session providers, else from Codex's; a reply of
    // another shape reads as not read.
    const checking = started(process.execPath, [scriptIn(installOf(active)?.folder ?? folders.codex, 'providers', 'agent', 'codex.mts')], { timeout: 30_000, killSignal: 'SIGKILL' });
    agentRows.push(Promise.all([releasing, checking]).then(([{ latest, versionFix }, check]) => {
      let trust: { trusted?: unknown; fix?: unknown } = {};
      try { trust = JSON.parse(check.stdout) ?? {}; } catch { /* not read */ }
      const read = (trust.trusted === null || typeof trust.trusted === 'boolean') && typeof trust.fix === 'string';
      // Node prints the error after the source line it points at; an install older than the check has no such script.
      const error = check.stderr.split('\n').find((line) => /^\w*Error\b/.test(line)) ?? (check.stderr.split('\n')[0] || `exit ${check.status}`);
      return [
        compared('codex', 'installed', true, true, ''),
        compared('codex', 'version', latest, codexVersion, versionFix(updateFix())),
        (() => { const actual = sourceOf(market?.['source'], market?.['ref']); return compared('codex', 'source', sourceMatches(actual) ? actual : SOURCE, actual, `codex plugin marketplace remove ${MARKETPLACE} && codex plugin marketplace add ${SOURCE.replace('#', '@')} && codex plugin add ${id}`); })(),
        compared('codex', 'enabled', true, enabled === undefined ? null : enabled === 'true', `set enabled = true under [plugins."${id}"] in ${configFile}`),
        compared('codex', 'hooks', true, read ? trust.trusted : null, read ? String(trust.fix) : `Codex hook trust not read: ${/Cannot find module/.test(error) ? 'the plugin install has no trust check: cedarloom update' : error}`),
      ];
    }));
  }

  const agy = agyPlugin();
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
      compared('opencode', 'version', latest, typeof version === 'string' ? version : null, versionFix(`git -C ${quoted(openFolder)} pull && node ${quoted(scriptIn(openFolder, 'opencode', 'install.mts'))}`)),
      compared('opencode', 'enabled', true, on, `add "${PLUGIN}" after the last "-" entry that matches it in plugins in ${openFile}`),
    ]));
  }

  // The folder of the plugin agent's install, else the first agent's, whose config loader resolves the features and model roles.
  const loader = folders[active === 'claude' ? 'claude-code' : active] ?? Object.values(folders)[0];
  const loaderFile = loader && (loaderOf(loader) ?? new Error(`config not read: ${join(loader, 'hooks', 'claude-code.json')} names no config loader`));
  type Resolved = { files: Record<string, string>; grades: Record<string, Record<string, Doc | Doc[]>>; models: Record<'build' | 'light', Doc> & { review: Doc[]; levels: Record<'build' | 'verify', Record<string, Doc>> & { review: Record<string, Doc[]> } }; verifier: Doc; features: Record<string, boolean> };
  const resolved = async (file: string, args: string[], options: SpawnOptions & { input?: string } = {}): Promise<Resolved> => {
    const out = await started(process.execPath, [file, ...args, '--json'], { timeout: 60_000, killSignal: 'SIGKILL', ...options });
    if (out.status !== 0) throw new Error(`config not read: ${out.stderr}`);
    return JSON.parse(out.stdout);
  };
  const empty = typeof loaderFile === 'string' && mkdtempSync(join(tmpdir(), 'cedarloom-'));
  const [installs, loaded] = await Promise.allSettled([
    Promise.all(agentRows),
    loaderFile instanceof Error ? Promise.reject(loaderFile) : loaderFile && empty ? Promise.all([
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
    // Setup proposes no roles on OpenCode, whose grades pick an open model by route at run time, so its roles have no suggestion to compare.
    if (agent === 'opencode') continue;
    // A candidate's model and effort; a graded role's rows on the agent, else its first candidate there, else the agent's default, as the
    // loader's session line names build and light; for a graded reviewer, the rows on the agent, without the usage room pick.
    const model = (c: Doc | undefined) => (c ? [c['model'], c['effort']].filter(Boolean).join(' ') : 'default');
    const own = agent === 'claude-code' ? 'claude' : agent;
    const pair = (r: Resolved, v: Doc) => {
      const graded = typeof v['grade'] === 'string' ? r.grades[own]?.[v['grade']] : undefined;
      if (Array.isArray(graded)) return graded.map(model).join(', ');
      return model(graded ?? (v['candidates'] as Doc[]).find((c) => c['agent'] === own));
    };
    // Each reviewer as its grade and row on the agent, its candidate list in order, or a command by its text.
    const reviewers = (r: Resolved, list = r.models.review) => list.map((v) => (v['command'] !== undefined ? `command ${String(v['command'])}` : typeof v['grade'] === 'string' ? `${v['grade']} ${pair(r, v)}` : (v['candidates'] as Doc[]).map((c) => [c['agent'], c['model'], c['effort']].filter(Boolean).join(' ')).join(' or '))).join('; ');
    const verifier = (r: Resolved) => (agent === 'claude-code' ? model(r.verifier) : 'default');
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
        const target: SetTarget | undefined = isCompareScope(layer) ? { scope: layer, key, value: null } : undefined;
        rows.push(compared(agent, `models.${role}.${risk}`, show(suggested, suggested.models.levels[role][risk]!), show(actual, level), modelFix(`${role}.${risk}`, set, target), target));
      }
    }
  }
  const order: AgentName[] = ['claude-code', 'codex', 'antigravity', 'opencode'];
  return { rows: rows.sort((a, b) => order.indexOf(a.agent) - order.indexOf(b.agent)), folders };
}
// The forbidden call doctor plants in the guard's input.
const PLANTED = 'gh pr merge 1 --squash';
type HookEntry = { matcher?: string; hooks?: HookEntry[]; command?: string; args?: string[] };
// The hooks agent runs at a session's startup and before its shell tool, as argvs, or command lines for the shell, from the plugin's
// hook file in folder, with the folder each runs in and the shell tool's name.
type Hook = { event: string; cwd: string; tool: string } & ({ argv: string[] } | { line: string });
function hooksOf(agent: AgentName, folder: string): Hook[] {
  const program = (name: string) => (isAbsolute(name) ? name : onPath(name) ?? name);
  if (agent === 'opencode') {
    const hooks = (readJson(join(folder, 'opencode', 'plugin.json')) as { hooks?: { SessionStart?: HookEntry[]; PreToolUse?: Record<string, HookEntry[]> } } | undefined)?.hooks;
    const of = (event: string, list: HookEntry[] = []) => list.map(({ args: [script = '', ...rest] = [] }) => ({ event, argv: [program('node'), join(folder, script), ...rest], cwd: process.cwd(), tool: 'shell' }));
    return [...of('SessionStart', hooks?.SessionStart), ...of('PreToolUse', hooks?.PreToolUse?.['shell'])];
  }
  const [file, tool, cwd] = ({ 'claude-code': ['hooks/claude-code.json', 'Bash', process.cwd()], codex: ['hooks/codex.json', 'Bash', process.cwd()], antigravity: ['hooks.json', 'run_command', folder] } as const)[agent];
  const doc = readJson(join(folder, file)) as { hooks?: Record<string, HookEntry[]>; cedarloom?: Record<string, HookEntry[]> } | undefined;
  const events = agent === 'antigravity' ? doc?.cedarloom : doc?.hooks;
  // An entry with args runs without a shell, as Claude Code runs it; a command line runs in the shell, which expands $PLUGIN_ROOT.
  const of = (event: string, name: string) => (events?.[event] ?? []).filter((g) => g.matcher === undefined || new RegExp(`^(?:${g.matcher})$`).test(name)).flatMap((g) => g.hooks ?? [g])
    .map((h): Hook => ({ event, cwd, tool, ...(h.args ? { argv: [program(h.command ?? ''), ...h.args.map((a) => a.replaceAll('${CLAUDE_PLUGIN_ROOT}', folder))] } : { line: h.command ?? '' }) }));
  return [...of('SessionStart', 'startup'), ...of('PreToolUse', tool)];
}
// Runs each hook of hooksOf once with planted input, as the agent would, in a temporary state and plugin data folder, so no state is
// written. The problems found: no hook in the hook file, a hook that does not start, exits non-zero, prints output that is no JSON
// object or warns that it failed (a stderr line that starts with "cedarloom: ", as a config it cannot load or the Antigravity
// adapter's caught failure), the planted merge let through while the guard is on, and a startup without the working rules while
// they are on. The hooks of one event run at once, as Claude Code runs them, the startup's before the shell tool's.
async function hookRuns(agent: AgentName, folder: string, guard: boolean, rules: boolean): Promise<string[]> {
  const state = mkdtempSync(join(tmpdir(), 'cedarloom-hooks-'));
  try {
    const env: NodeJS.ProcessEnv = { ...process.env, XDG_STATE_HOME: state, CLAUDE_PLUGIN_DATA: state, CLAUDE_PLUGIN_ROOT: folder, PLUGIN_ROOT: folder };
    delete env['CLAUDE_ENV_FILE'];
    const problems: string[] = [];
    let refused = false, context = '';
    const hooks = hooksOf(agent, folder);
    if (!hooks.length) problems.push(`no hook read from the plugin's hook file in ${folder}`);
    const outs: ReturnType<typeof run>[] = [];
    for (const step of ['SessionStart', 'PreToolUse']) {
      await Promise.all(hooks.map(async (hook, i) => {
        const { event, cwd, tool } = hook;
        if (event !== step) return;
        const input = agent === 'antigravity'
          ? { hookEventName: event, cwd: process.cwd(), ...(event === 'PreToolUse' ? { toolCall: { name: tool, args: { CommandLine: PLANTED } } } : {}) }
          : { hook_event_name: event, session_id: 'cedarloom-doctor', cwd: process.cwd(), ...(event === 'PreToolUse' ? { tool_name: tool, tool_input: { command: PLANTED }, permission_mode: 'default' } : { source: 'startup' }) };
        const options = { cwd, env, input: JSON.stringify(input), timeout: 30_000, killSignal: 'SIGKILL' } as const;
        outs[i] = await ('line' in hook ? startedLine(hook.line, options) : started(hook.argv[0] ?? '', hook.argv.slice(1), options));
      }));
    }
    for (const [i, entry] of hooks.entries()) {
      const { event } = entry;
      const [file = '', ...args] = 'line' in entry ? ['/bin/sh', '-c', entry.line] : entry.argv;
      const out = outs[i] ?? { status: 1, stdout: '', stderr: `no ${event} hook run` };
      // The hook by its script, the last one its command names (Antigravity's adapter names the script it runs after its own).
      const script = args.join(' ').split(/[\s"]+/).filter((w) => /\.m[jt]s$/.test(w)).at(-1);
      const name = `${event} ${script ? relative(folder, resolve(folder, script.replace('$PLUGIN_ROOT', folder))) : file}`;
      const lines = out.stderr.split('\n').filter(Boolean);
      const warning = lines.find((l) => l.startsWith('cedarloom: '));
      let doc: unknown;
      try { doc = out.stdout.trim() ? JSON.parse(out.stdout) : {}; } catch { /* reported below */ }
      if (out.status !== 0 || !isObject(doc) || warning) {
        const why = out.status !== 0 ? `exited with status ${out.status}: ${warning ?? lines.find((l) => /^\w*Error:/.test(l)) ?? lines[0] ?? ''}` : warning ?? 'printed output that is no JSON object';
        problems.push(`${name} ${printable(why)}`);
        // A warning beside JSON output of a hook that exited 0, as a broken organization rules file gives, still counts what it added.
        if (out.status !== 0 || !isObject(doc)) continue;
      }
      // Claude Code's output shape, else Antigravity's.
      const hook = isObject(doc['hookSpecificOutput']) ? doc['hookSpecificOutput'] : {};
      refused ||= hook['permissionDecision'] === 'deny' || doc['decision'] === 'deny';
      const steps = Array.isArray(doc['injectSteps']) ? doc['injectSteps'] : [];
      context += [hook['additionalContext'], ...steps.map((s) => (isObject(s) && isObject(s['systemMessage']) ? s['systemMessage']['systemMessage'] : undefined))].filter((t) => typeof t === 'string').join('\n');
    }
    if (guard && !refused) problems.push(`the guard let the planted \`${PLANTED}\` through`);
    let wanted: string | undefined;
    try { wanted = readFileSync(join(folder, 'instructions', 'global.md'), 'utf8'); } catch { /* reported below */ }
    const hasRules = wanted !== undefined && (
      context.includes(wanted)
      || (() => {
        const parts = wanted.split(/^## Classify the risk\r?\n[\s\S]*?(?=\r?\n## )/m);
        return parts.length === 2 && context.includes(parts[0]!) && context.includes('## Classify the risk\n') && context.includes(parts[1]!);
      })()
    );
    if (rules && !hasRules) problems.push('the startup added no working rules');
    return problems;
  } finally { rmSync(state, { recursive: true, force: true }); }
}

#!/usr/bin/env node
// The cedarloom command (cli/README.md): runs the watcher and the config loader of the installed CedarLoom plugin as child
// processes from its install folder, and edits the user config. It imports no plugin code and keeps no state of its own but
// doctor's cache of the CedarLoom Directory's data and of the day's usage scan, the status line's counts and the head repository of
// each run todo read.
import { spawn, type SpawnOptions, type SpawnSyncOptions } from 'node:child_process';
import { closeSync, constants, existsSync, fchmodSync, fstatSync, fsyncSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statfsSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { run, started } from './process.mts';
import { AGENTS, type Command, type Doc, edit, HOUR, isObject, keyOf, parse, REPO, same, Usage, USAGE } from './command.mts';
import { agentIn, agentLine, allowMismatch, AGY_INSTALL, agyPlugin, agyPlugins, agySkillsInstall, below, claudeInstall, claudeMarketplaceLocation, codexCache, codexHome, configIn, configsOf, copilotHome, entries, entryNames, GITHUB_REPO, host, hostEach, type Install, installedList, installOf, loaderOf, loaderPath, MARKETPLACE, newest, onPath, PACKAGE, PLUGIN, PLUGIN_AGENTS, pluginAgent, type PluginAgent, pluginFolder, pluginInstall, readSkillsPin, REPO_SOURCE, repoConfigOf, type Resolved, resolved, type SkillsPin, SOURCE, stateFolder, userFile, VERSION, versionOf, watcher, watcherAsync } from './plugin.mts';
import { allGreen, cedarloomFile, cedarloomFiles, GOOD, type Listed, mergeSteps, type Note, openSteps, ownerRepositories, type PrCheck, printable, PUSH, quoted, readPolledPulls, releasedTag, todo, warn, watched, watchedRepos, watcherNotes } from './todo.mts';

type HostSkills = { bundle: boolean; individuals: string[] };
function claudeSkillsInstalled(pin: SkillsPin): HostSkills {
  const records = (readJson(installedList()) as { plugins?: Record<string, unknown[]> } | undefined)?.plugins ?? {};
  const bundle = Object.hasOwn(records, `${pin.bundle}@${pin.marketplace}`);
  const individuals = pin.skills.map((s) => `cedarloom-${s}`).filter((name) => Object.hasOwn(records, `${name}@${pin.marketplace}`)).sort();
  return { bundle, individuals };
}
function codexSkillsInstalled(pin: SkillsPin, tables?: Map<string, Record<string, string>>): HostSkills {
  const codex = codexHome();
  let config = tables;
  if (!config) {
    config = new Map<string, Record<string, string>>();
    try { config = tomlTables(readFileSync(join(codex, 'config.toml'), 'utf8')); } catch { /* no config */ }
  }
  const cache = join(codex, 'plugins', 'cache', pin.marketplace);
  const active = (name: string) => {
    const entry = config.get(`plugins."${name}@${pin.marketplace}"`);
    if (entry?.['enabled'] === 'false') return false;
    return newest(join(cache, name)) !== undefined || entry?.['enabled'] === 'true';
  };
  const bundle = active(pin.bundle);
  const individuals = pin.skills.map((s) => `cedarloom-${s}`).filter(active).sort();
  return { bundle, individuals };
}
function agySkillsInstalled(pin: SkillsPin, listed = agyPlugins()): HostSkills {
  const names = new Set(listed.map((p) => (typeof p['name'] === 'string' ? p['name'] : '')).filter(Boolean));
  const bundle = names.has(pin.bundle) || names.has(pin.package);
  const individuals = pin.skills.map((s) => `cedarloom-${s}`).filter((name) => names.has(name)).sort();
  return { bundle, individuals };
}
function copilotSkillsInstalled(pin: SkillsPin): HostSkills {
  const base = join(copilotHome(), 'installed-plugins');
  const names = new Set([...entries(join(base, pin.marketplace)), ...entries(join(base, '_direct'))]);
  const bundle = names.has(pin.bundle);
  const individuals = pin.skills.map((s) => `cedarloom-${s}`).filter((name) => names.has(name)).sort();
  return { bundle, individuals };
}
// Changes the config file of c's scope (the user config for any other command or a list of them, as setup writes) by c, after the
// watcher's own loader accepted the result, through a temporary file and a rename, config set and setup keeping the file it replaces
// as <file>.bak, and wakes a running watcher so it reads it.
// planned: for setup, the user config's bytes its plan was made from, null for none.
function write(c: Command | Command[], planned?: Buffer | null) {
  const one = Array.isArray(c) ? undefined : c;
  const scope = one?.name === 'config set' ? one.scope : 'user';
  // The repository here, as the loader finds it from origin: the local scope's section, and the local layer a project value is checked over.
  let repo: string | null = null;
  if (scope !== 'user') {
    const here = run(process.execPath, [loaderPath(), process.cwd(), '--json']);
    if (here.status !== 0) throw new Error(`not written: the config here is refused, fix it first:\n${here.stderr}`);
    const { repo: named } = JSON.parse(here.stdout) as { repo?: string | null };
    if (named === undefined) throw new Error('the installed plugin names no repository here; update both to one version: cedarloom update');
    repo = named;
  }
  if (scope === 'local' && !repo) throw new Error('--scope local: no origin here names a supported repository');
  // The project config is the repository's own file: only its top folder, where git keeps .git, holds it.
  if (scope === 'project' && !existsSync(join(process.cwd(), '.git'))) throw new Error('--scope project: run it in the top folder of a git repository');
  const file = scope === 'project' ? join(process.cwd(), 'cedarloom.json') : userFile();
  // The file's bytes and mode. The project config is the repository's own file: a link there, which a clone can hold, would read or
  // write a file elsewhere, and a FIFO would hang the read.
  const read = () => {
    const fd = openSync(file, scope === 'project' ? constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0) : 'r');
    try {
      const stat = fstatSync(fd);
      if (scope === 'project' && !stat.isFile()) throw new Error(`${file}: is no regular file, so nothing is written`);
      return { bytes: readFileSync(fd), mode: stat.mode & 0o777 };
    } finally {
      closeSync(fd);
    }
  };
  let old: ReturnType<typeof read> | undefined;
  try { old = read(); } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'ELOOP') throw new Error(`${file}: is a link, so nothing is written; --scope project writes only the repository's own file`);
    if (code !== 'ENOENT') throw e;
  }
  // Another write since the plan may have set what it plans, which setup never changes once set: a new plan decides.
  if (planned !== undefined && !(old && planned ? old.bytes.equals(planned) : !old && !planned)) throw new Error(`nothing written: ${file} changed since the plan; run cedarloom setup again`);
  let doc: unknown;
  // Its place only: the parser's message can quote the text, which may hold a secret put there by mistake.
  try { doc = JSON.parse(old?.bytes.toString('utf8') ?? '{}'); } catch (e) { throw new Error(`${file}: not valid JSON${/ at position \d+(?: \(line \d+ column \d+\))?/.exec((e as Error).message)?.[0] ?? ''}, fix it first`); }
  if (!isObject(doc)) throw new Error(`${file}: not a JSON object, fix it first`);
  const repos = isObject(doc['repos']) ? doc['repos'] : {};
  let edited: Doc;
  try { edited = edit(doc, one?.name === 'config set' && repo && scope === 'local' ? { ...one, key: ['repos', keyOf(repos, repo), ...one.key] } : c); } catch (e) { throw new Error(`${file}: ${(e as Error).message}`); }
  const next = `${JSON.stringify(edited, null, 2)}\n`;
  // The agent the result names checks it, so a change of pluginAgent needs only the new agent's install.
  const loader = loaderPath(scope === 'project' ? undefined : agentIn(edited, file));
  const check = mkdtempSync(join(tmpdir(), 'cedarloom-'));
  try {
    const candidate = join(check, 'cedarloom', 'cedarloom.json');
    mkdirSync(dirname(candidate));
    writeFileSync(candidate, next);
    const named = repo ? ['--repo', repo] : [];
    // Checked with the other layers of the folder here, as the hooks read them: a project config over the user config and the local
    // section, a user config under the project config.
    const out = scope === 'project'
      ? run(process.execPath, [loader, '--repository', candidate, ...named, '--json'], { cwd: check })
      : run(process.execPath, [loader, ...(scope === 'local' ? ['--repository', join(process.cwd(), 'cedarloom.json')] : []), ...named, '--json'], { cwd: check, env: { ...process.env, XDG_CONFIG_HOME: check } });
    if (out.status !== 0) throw new Error(`not written: the loader refuses the result:\n${out.stderr.replaceAll(candidate, file)}`);
    // A project key this plugin version does not know is written, as a newer version's may be, and named.
    const { ignored } = JSON.parse(out.stdout) as { ignored: string[] };
    if (ignored.length) console.error(`warning: ${file}: keys this plugin version does not know, ignored: ${ignored.join(', ')}`);
  } finally {
    rmSync(check, { recursive: true, force: true });
  }
  // Onto a link's target, so a linked user config (dotfiles, say) stays a link. The project config is replaced in place, through a
  // temporary file that must not exist yet, so a link the clone holds there is never followed.
  let target = file;
  if (scope !== 'project') try { target = realpathSync(file); } catch { mkdirSync(dirname(file), { recursive: true }); }
  // config set and setup keep the file they replace, as read above, beside it with its mode; a crash leaves the older backup whole.
  const backup = (!one || one.name === 'config set') && old ? `${target}.bak` : undefined;
  if (backup && old) replaceFile(`${backup}.tmp`, backup, old.bytes, scope === 'project', old.mode);
  replaceFile(`${target}.tmp`, target, next, scope === 'project');
  console.log(`written: ${file}`);
  if (backup) console.log(`backup: ${backup}`);
  wake();
}

// Writes data in full to temporary, which must not exist yet where exclusive, then renames it onto target, so target is never
// part-written. Only a temporary file this run created is removed, so a failed write leaves none to refuse the next one.
function replaceFile(temporary: string, target: string, data: string | Buffer, exclusive: boolean, mode?: number) {
  const fd = openSync(temporary, exclusive ? 'wx' : 'w');
  try {
    try {
      if (mode !== undefined) fchmodSync(fd, mode);
      writeFileSync(fd, data);
      fsyncSync(fd);
    } finally { closeSync(fd); }
    renameSync(temporary, target);
  } catch (e) {
    rmSync(temporary, { force: true });
    throw e;
  }
}

// Wakes an installed watcher for a poll; the file is written, so a failed wake only delays the change to its next poll.
function wake() {
  if (!pluginInstall()) return;
  try { console.log(`watcher: ${String(watcher('poll')['watcher'])}`); } catch (e) { console.error(`warning: the watcher was not woken, it reads the change on its next poll: ${(e as Error).message}`); }
}

// Whether the user answers yes in the terminal.
async function asked(question: string): Promise<boolean> {
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try { return /^y(es)?$/i.test((await terminal.question(question)).trim()); } finally { terminal.close(); }
}

// The basic setup of a repository and this machine, by the plugin's setup scripts: the keys the user config lacks (agents and the model
// roles agents.mts proposes as balanced, and with Claude Code, whose sessions the watcher starts, the repository's watch entry where
// owner discovery misses it) and the labels the repository lacks. Prints one plan, applies it after one yes, then the warnings.
async function setupCommand(command: Extract<Command, { name: 'setup' }>) {
  // --apply: the plan --plan saved, whose path and agents this plan takes.
  let approved: { path: string; agents: string[] | null; items: unknown; labels: unknown } | undefined;
  if (command.apply !== undefined) {
    try { approved = JSON.parse(readFileSync(command.apply, 'utf8')) as typeof approved; } catch (e) { throw new Error(`${command.apply}: no plan of cedarloom setup --plan: ${(e as Error).message}`); }
    if (!isObject(approved) || typeof approved.path !== 'string') throw new Error(`${command.apply}: no plan of cedarloom setup --plan`);
  }
  const c = approved ? { ...command, path: approved.path, ...(approved.agents ? { agents: approved.agents } : {}) } : command;
  // The repository's top folder, as --scope project needs it: the watch entry's path.
  if (!existsSync(join(c.path, '.git'))) throw new Error(`${c.path}: not the top folder of a git repository`);
  const here = run(process.execPath, [loaderPath(), c.path, '--json']);
  if (here.status !== 0) throw new Error(`nothing planned: the config here is refused, fix it first:\n${here.stderr}`);
  const cfg = JSON.parse(here.stdout) as Resolved & { repo?: string | null; features: Record<string, boolean> };
  const repo = cfg.repo;
  if (!repo) throw new Error(`${c.path}: no origin names a supported repository`);
  const agents = (Object.keys(AGENTS) as (keyof typeof AGENTS)[]).filter((a) => (c.agents?.includes(AGENTS[a]) ?? true) && onPath(AGENTS[a]));
  if (!agents.length) throw new Error(`no agent found on PATH: ${(c.agents ?? Object.values(AGENTS)).join(', ')}`);
  const script = (name: string) => join(pluginFolder(), 'skills', 'setup', 'scripts', name);
  const items: Command[] = [];
  const steps: string[] = [];

  // The keys agents.mts prints after "balanced:", each only where the user config sets none.
  const proposal = run(process.execPath, [script('agents.mts'), ...agents]);
  if (proposal.status !== 0) throw new Error(proposal.stderr || 'the setup agents script failed');
  const balanced = /\nbalanced:(?: unchanged|\n(\{[\s\S]*?\n\}))\n/.exec(proposal.stdout);
  if (!balanced) throw new Error(`the setup agents script printed no balanced roles:\n${proposal.stdout}`);
  const proposed = (balanced[1] ? JSON.parse(balanced[1]) : {}) as { agents?: string[]; models?: Doc };
  // The bytes the plan is made from, which the write checks.
  let planned: Buffer | null = null;
  try { planned = readFileSync(userFile()); } catch { /* none yet */ }
  let user: unknown;
  try { user = JSON.parse(planned?.toString('utf8') ?? ''); } catch { /* none, or not JSON: the write refuses it */ }
  const own: Doc = isObject(user) ? user : {};
  const models = isObject(own['models']) ? own['models'] : undefined;
  // A written agents key would move where the file's grade roles run, and a new grade role without it would run on Claude Code alone.
  if (proposed.agents && models && !Object.hasOwn(own, 'agents')) steps.push(`agents: your models run on Claude Code alone; to run them on ${proposed.agents.join(', ')}, set agents and models with cedarloom config set`);
  else {
    if (proposed.agents && !models && !Object.hasOwn(own, 'agents')) items.push({ name: 'config set', scope: 'user', key: ['agents'], value: proposed.agents });
    for (const [role, value] of Object.entries(proposed.models ?? {})) if (!models || !Object.hasOwn(models, role)) items.push({ name: 'config set', scope: 'user', key: ['models', role], value });
  }

  if (agents.includes('claude')) {
    // An owner entry covers its repositories but a fork, which discovery skips; a switched-off one stays off.
    const named = [...Object.values(cfg.watch.owners).flatMap((o) => Object.keys(o.repos ?? {})), ...Object.keys(cfg.watch.repos)].some((r) => same(r, repo));
    const owner = Object.entries(cfg.watch.owners).find(([login]) => same(login, repo.split('/')[0] ?? ''))?.[1];
    if (!named && (!owner || (owner.enabled !== false && (await ownerRepositories(repo.split('/')[0] ?? '')).some((r) => same(r.nameWithOwner, repo) && r.isFork)))) items.push({ name: 'watch add', target: repo, path: c.path });
    const settingsFile = join(process.env['CLAUDE_CONFIG_DIR'] || join(homedir(), '.claude'), 'settings.json');
    const settings = readJson(settingsFile) as Doc | undefined;
    if (cfg.features['rules'] && settings?.['outputStyle'] === undefined) steps.push(`output style: add "outputStyle": "cedarloom:CedarLoom" to ${settingsFile}, the plugin's style with the working rules' section Write for the reader`);
    if (settings?.['statusLine'] === undefined) steps.push(`status line: add "statusLine": { "type": "command", "command": "cedarloom statusline" } to ${settingsFile}, the watcher's running jobs and your open steps`);
  }

  // Check @cedarloom/skills bundle presence and double-load across detected hosts (keeping copilot out of agents.mts).
  const skillsPin = readSkillsPin(pluginFolder());
  if (agents.includes('claude')) {
    const cs = claudeSkillsInstalled(skillsPin);
    if (!cs.bundle && !cs.individuals.length) steps.push(`skills bundle (Claude Code): claude plugin marketplace add ${skillsPin.repo}#v${skillsPin.version} && claude plugin install ${skillsPin.bundle}@${skillsPin.marketplace} --scope user`);
  }
  if (agents.includes('codex')) {
    const cx = codexSkillsInstalled(skillsPin);
    if (!cx.bundle && !cx.individuals.length) steps.push(`skills bundle (Codex): codex plugin marketplace add ${skillsPin.repo}@v${skillsPin.version} && codex plugin add ${skillsPin.bundle}@${skillsPin.marketplace}`);
    else if (cx.bundle && cx.individuals.length) steps.push(`skills double-load (Codex): both ${skillsPin.bundle} and ${cx.individuals.join(', ')} are installed; keep either the bundle or individual plugins, not both`);
  }
  if (agents.includes('antigravity')) {
    const ag = agySkillsInstalled(skillsPin);
    if (!ag.bundle && !ag.individuals.length) steps.push(`skills bundle (Antigravity): ${agySkillsInstall(`v${skillsPin.version}`, skillsPin.repo)}`);
    else if (ag.bundle && ag.individuals.length) steps.push(`skills double-load (Antigravity): both ${skillsPin.bundle} and ${ag.individuals.join(', ')} are installed; keep either the bundle or individual plugins, not both`);
  }
  const copilotSkills = copilotSkillsInstalled(skillsPin);
  if (onPath('copilot') || copilotSkills.bundle || copilotSkills.individuals.length) {
    if (!copilotSkills.bundle && !copilotSkills.individuals.length) steps.push(`skills bundle (Copilot CLI): copilot plugin marketplace add ${skillsPin.repo} && copilot plugin install ${skillsPin.bundle}@${skillsPin.marketplace}`);
    else if (copilotSkills.bundle && copilotSkills.individuals.length) steps.push(`skills double-load (Copilot CLI): both ${skillsPin.bundle} and ${copilotSkills.individuals.join(', ')} are installed; keep either the bundle or individual plugins, not both`);
  }

  if (cfg.extensions?.length) {
    const extChecks = await extensionFindings(pluginFolder(), cfg.extensions);
    for (const check of extChecks) steps.push(check.text);
  }

  const missing = run(process.execPath, [script('labels.mts'), 'missing'], { input: JSON.stringify(await host<string[] | null>('issues', 'labelNames', repo, repo)) });
  if (missing.status !== 0) throw new Error(missing.stderr || 'the setup labels script failed');
  const labels = missing.stdout.split('\n').filter(Boolean);

  console.log(`cedarloom setup: ${repo} in ${c.path}; agents: ${agents.join(', ')}`);
  // The agents with their room and both proposals; write strict's lists with config set.
  console.log(proposal.stdout.slice(0, balanced.index).trimEnd());
  if (items.length) console.log([`user config ${userFile()}:`, ...items.map((i) => `  ${i.name === 'config set' ? `set ${i.key.join('.')} ${JSON.stringify(i.value)}` : `watch add ${repo} ${c.path}`}`)].join('\n'));
  if (labels.length) console.log([`labels to create in ${repo}:`, ...labels.map((l) => `  ${l}`)].join('\n'));
  if (steps.length) console.log(['your steps:', ...steps.map((s) => `  ${s}`)].join('\n'));
  const plan = { path: c.path, agents: c.agents ?? null, items, labels };
  if (c.plan !== undefined) {
    writeFileSync(c.plan, `${JSON.stringify(plan, null, 2)}\n`);
    console.log(`plan: ${c.plan}; cedarloom setup --apply ${c.plan} applies it while a new plan is the same`);
  }
  // The approved plan applies as it is, without a question, and only while a plan made now is the same: what changed since is the user's to approve.
  const unchanged = approved && JSON.stringify([items, labels]) === JSON.stringify([approved.items, approved.labels]);
  if (!items.length && !labels.length) console.log('nothing to change');
  else if (approved && !unchanged) {
    console.error(`nothing applied: this plan differs from the plan in ${c.apply ?? ''}; approve this one and apply it`);
    process.exitCode = 1;
  } else if (!approved && !c.yes && !process.stdin.isTTY) console.log('nothing applied: no terminal to ask; run it again with --yes to apply this plan');
  else if (approved || c.yes || (await asked('Apply this plan? [y/N] '))) {
    if (items.length) write(items, planned);
    if (labels.length) {
      const created = run(process.execPath, [script('labels.mts'), 'create', repo, ...labels.map((l) => l.split('\t')[0] ?? '')]);
      process.stdout.write(created.stdout);
      if (created.status !== 0) {
        console.error(created.stderr || 'the setup labels script failed');
        process.exitCode = 1;
      }
    }
  } else console.log('nothing applied');

  const warned = run(process.execPath, [script('warnings.mts'), repo]);
  const warnings = warned.status === 0 ? warned.stdout.split('\n').filter(Boolean) : [`the warnings were not read: ${warned.stderr.split('\n')[0] ?? ''}`];
  console.log(['warnings:', ...[...warnings, 'On a machine other people use too, run agents in a sandbox or under a separate OS user.'].map((w) => `  ${w}`)].join('\n'));
}

// The watcher's local issue queue (the plugin's watcher/queue.mts reads it): queue.json in its state folder, a list of
// owner/repo#number, the first to start first. An edit goes through the watcher's queue command, under the lock its own writes take,
// and prints the queue, which wakes the watcher; without one, the start order.
function queue(c: Extract<Command, { name: 'queue' | 'queue add' | 'queue move' | 'queue remove' }>) {
  if (c.name !== 'queue') {
    const { queue: entries } = watcher<{ queue: string[] }>('queue', c.name.slice('queue '.length), c.issue, ...('position' in c && c.position !== undefined ? [String(c.position)] : []));
    console.log(entries.length ? entries.map((e, i) => `${i + 1}. ${e}`).join('\n') : 'queue: empty');
    return wake();
  }
  const file = join(stateFolder(), 'queue.json');
  let list: unknown = [];
  try { list = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`${file}: not read, fix or remove it first: ${(e as Error).message}`); }
  if (!(Array.isArray(list) && list.every((e) => typeof e === 'string'))) throw new Error(`${file}: not a list of owner/repo#number, fix or remove it first`);
  const entries = list;
  const starts = startOrder();
  const unreached = entries.filter((e) => !starts.some((r) => r.source === 'queue' && same(`${r.repo}#${r.number}`, e)));
  if (c.json) return console.log(JSON.stringify({ starts, unreached }, null, 2));
  console.log(`Start order of the last poll (${starts.length})${starts.length ? `\n${startTable(starts)}` : ''}`);
  if (unreached.length) console.log(`\nQueued, not reached by the last poll (${unreached.length})\n${unreached.map((e, i) => `${i + 1}. ${printable(e)}`).join('\n')}`);
}

// A row of order.json, which the watcher writes on each poll (startAll in the plugin's watcher/cedarloom.mts): its starts in the start
// order, each held with its reason or null when it started; source queue marks the local queue's entries.
type StartRow = { class: string; source: string; repo: string; number: number | null; title: string; priority: string; held: string | null };
function startOrder(): StartRow[] {
  const file = join(stateFolder(), 'order.json');
  let rows: unknown = [];
  try { rows = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`${file}: not read: ${(e as Error).message}`); }
  const text = (v: unknown) => typeof v === 'string';
  const isRow = (r: Record<string, unknown> | null) => r !== null && typeof r === 'object' && ['class', 'source', 'repo', 'title', 'priority'].every((k) => text(r[k]))
    && (r['number'] === null || Number.isInteger(r['number'])) && (r['held'] === null || text(r['held']));
  if (!(Array.isArray(rows) && rows.every(isRow))) throw new Error(`${file}: not a list of starts; the watcher writes it again on its next poll`);
  return rows as StartRow[];
}
// An entry of ready.json, which the watcher writes on each read of a repository's ready issues (pollIssues in the plugin's
// watcher/cedarloom.mts): priority, the cl:p label; size, the body's Size line; blockers, the open issues that block it (`#12`, or
// `owner/repo#12` in another repository), null where that read read none.
type ReadyIssue = { number: number; title: string; priority: string | null; size: string | null; blockers: string[] | null };
function readyBoard(): { repo: string; read: string; issues: ReadyIssue[] }[] {
  const file = join(stateFolder(), 'ready.json');
  let board: unknown = {};
  try { board = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`${file}: not read: ${(e as Error).message}`); }
  const text = (v: unknown) => typeof v === 'string';
  const textOrNull = (v: unknown) => v === null || text(v);
  const isIssue = (i: unknown) => isObject(i) && Number.isInteger(i['number']) && (i['number'] as number) > 0 && text(i['title']) && textOrNull(i['priority']) && textOrNull(i['size'])
    && (i['blockers'] === null || (Array.isArray(i['blockers']) && i['blockers'].every(text)));
  const entries = isObject(board) ? Object.values(board) : null;
  if (!entries?.every((e) => isObject(e) && text(e['repo']) && REPO.test(e['repo']) && text(e['read']) && Array.isArray(e['issues']) && e['issues'].every(isIssue))) {
    throw new Error(`${file}: not the ready issues by repository; the watcher writes it again on its next read`);
  }
  return entries as { repo: string; read: string; issues: ReadyIssue[] }[];
}
// The rows as a table, each start's hold on the line under it.
const startTable = (rows: StartRow[]) => table(['#', 'CLASS', 'SOURCE', 'PRIORITY', 'WHAT', 'TITLE'],
  rows.map((r, i) => [String(i + 1), r.class, r.source, r.priority, `${r.repo}${r.number === null ? '' : `#${r.number}`}`, r.title]), 5, rows.map((r) => r.held ?? 'started'));

const shown = (value: unknown) => (value === null || value === undefined ? 'never' : String(value));

// The counts status writes and the plugin's watcher/status-line.mts prints, in the watcher's state folder.
const statusFile = () => join(stateFolder(), 'status-line.json');
// The status line refreshes older counts, so a waiting step shows within minutes and no render reads the host.
const STATUS_TTL = 5 * 60_000;
const statusPrint = (args: string[], options: SpawnSyncOptions = {}) => run(process.execPath, [join(pluginFolder(), 'watcher', 'status-line.mts'), ...args], options);

// The counts: when they were read, the jobs list shows running, the owner's open steps and the next start.
type Counts = { at: string; running: number; steps: number; next: string | null };

// The counts read live, and with print their count line. Counts with a step that was not read replace no earlier ones, which then
// show their age.
async function liveCounts(print: boolean): Promise<Counts> {
  const next = startOrder().find((r) => r.held !== null);
  let notRead = 0;
  const steps = await openSteps((text) => { notRead += 1; warn(text); });
  const summary = { at: new Date().toISOString(), running: watcher<Job[]>('list').filter((j) => j.status === 'running' || j.status === 'taken').length, steps: steps.length, next: next ? `${next.repo}${next.number === null ? '' : `#${next.number}`}` : null };
  const file = statusFile();
  const own = `${file}.${process.pid}`;
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(own, JSON.stringify(summary));
  const line = print ? statusPrint([own]) : null;
  if (notRead) rmSync(own);
  else renameSync(own, file);
  if (line && line.status !== 0) throw new Error(line.stderr || 'the plugin\'s status line failed');
  if (line) process.stdout.write(line.stdout);
  return summary;
}

// The stored counts while they are younger than STATUS_TTL by their own time, not the file's, which statusline moves when it starts a
// refresh; null when they are older or missing.
function storedCounts(): Counts | null {
  try {
    const counts = JSON.parse(readFileSync(statusFile(), 'utf8')) as Counts;
    const age = Date.now() - Date.parse(counts.at);
    return age >= 0 && age < STATUS_TTL ? counts : null;
  } catch { return null; }
}

// The stored count line while its counts are fresh (storedCounts); false when they are not or it is not printed.
function storedLine(): boolean {
  if (!storedCounts()) return false;
  const line = statusPrint([]);
  if (line.status !== 0) return false;
  process.stdout.write(line.stdout);
  return true;
}

// The watcher script's resources: the plugin's watcher/resources.mts Resources; the CLI imports no plugin code.
type Use = { rssBytes: number; cpuPercent: number; processes: number };
type Resources = {
  machine: { totalBytes: number; usedBytes: number; compressedBytes: number | null; freeBytes?: number; pressure: string | null; load: number; cores: number };
  holds?: { compressedBytes: number; freeBytes: number } | null;
  total: Use;
  components: (Use & { id: string; vmBytes?: number | null; shared?: boolean | null; children: (Use & { id?: string; job?: string; repo?: string; number?: number | null; agent?: string | null; model?: string | null })[] })[];
};
const size = (bytes: number) => (bytes >= 2 ** 30 ? gib(bytes) : `${Math.round(bytes / 2 ** 20)} MiB`);
const cpu = (u: Use) => `${u.cpuPercent.toFixed(1)}% CPU`;
const totalLine = (r: Resources) => `total cedarloom: ${size(r.total.rssBytes)}, ${cpu(r.total)}, ${r.total.processes} processes`;
const resourceMachineLine = ({ machine: m }: Resources) => `machine: ${gib(m.usedBytes)} of ${gib(m.totalBytes)} used${m.compressedBytes === null ? '' : `, ${gib(m.compressedBytes)} compressed`}${m.pressure === null ? '' : `, pressure ${m.pressure}`}, load ${m.load.toFixed(1)} on ${m.cores} cores`;
// The sandbox runtime's VM size and whether other tools' containers run in it.
const sandboxNote = (c: Resources['components'][number]) => [c.vmBytes ? `VM ${gib(c.vmBytes)}` : '', c.shared ? 'shared' : ''].filter(Boolean).join(', ');

function resources(json: boolean, since: string | undefined) {
  const r = watcher<Resources>('resources', ...(since === undefined ? [] : ['--since', since]));
  if (json) return console.log(JSON.stringify(r, null, 2));
  console.log(totalLine(r));
  console.log(resourceMachineLine(r));
  const row = (name: string, u: Use, note: string) => [name, String(u.processes), size(u.rssBytes), `${u.cpuPercent.toFixed(1)}%`, note];
  console.log(table(['COMPONENT', 'PROCESSES', 'MEMORY', 'CPU', 'NOTE'], r.components.flatMap((c) => [
    row(c.id, c, c.id === 'sandbox' ? sandboxNote(c) : ''),
    ...c.children.map((k) => row(`  ${k.job === undefined ? k.id ?? '' : `${k.repo ?? ''}${k.number == null ? '' : `#${k.number}`}`}`, k, [k.agent, k.model].filter(Boolean).join(' '))),
  ]), 4));
}

// The watcher script's resources, null with a warning when they cannot be read.
function resourcesRead(): Resources | null {
  try { return watcher<Resources>('resources'); } catch (e) { warn(`resources: ${(e as Error).message}`); return null; }
}

// macOS kern.memorystatus_vm_pressure_level labels, as capacity.mts names them.
const PRESSURE: Record<number, string> = { 1: 'normal', 2: 'warn', 4: 'critical' };
// One status line for the machine-wide readings from watcher status; null when absent or unreadable.
function machineLine(m: unknown): string | null {
  if (!isObject(m)) return null;
  const { free, available, compressor, total, pressure, load, cores, diskFree } = m;
  if (typeof free !== 'number' || typeof total !== 'number' || typeof load !== 'number' || typeof cores !== 'number') return null;
  const parts = [
    `free ${gib(free)} of ${gib(total)}`,
    ...(typeof available === 'number' && available !== free ? [`available ${gib(available)}`] : []),
    ...(typeof compressor === 'number' ? [`compressor ${gib(compressor)}`] : []),
    `load ${load.toFixed(1)} of ${cores} cores`,
    ...(typeof pressure === 'number' && pressure in PRESSURE ? [`pressure ${PRESSURE[pressure]}`] : []),
    ...(typeof diskFree === 'number' ? [`disk ${gib(diskFree)} free`] : []),
  ];
  return `machine: ${parts.join(', ')}`;
}

async function status(json: boolean) {
  const s = watcher('status');
  if (json) {
    let counts: Counts | null = null;
    try { counts = storedCounts() ?? await liveCounts(false); } catch (e) { warn(`counts: ${(e as Error).message}`); }
    const agent = pluginAgent();
    return console.log(JSON.stringify({ counts, ...s, resources: resourcesRead(), version: VERSION, plugin: { agent, version: installOf(agent)?.version ?? null } }, null, 2));
  }
  try { if (!storedLine()) await liveCounts(true); } catch (e) { warn(`count line: ${(e as Error).message}`); }
  console.log(s['running'] ? `watcher: running, process ${String(s['pid'])}` : 'watcher: not running');
  // Absent before a first start; null after a SIGKILL or a power loss.
  if ('ended' in s) console.log(`last end: ${String(s['ended'] ?? 'not logged')}`);
  console.log(`last poll ended: ${shown(s['polled'])}`);
  const host = machineLine(s['machine']);
  if (host) console.log(host);
  console.log(`log: ${String(s['log'])}`);
  if (s['ownerAsk'] === 'bypass') console.log('ownerAsk: bypass');
  const r = resourcesRead();
  if (r) {
    console.log(`${totalLine(r)}; ${resourceMachineLine(r)}`);
    console.log(r.components.map((c) => `${c.id} ${size(c.rssBytes)}${c.id === 'workers' ? ` in ${c.children.length} jobs` : ''}${c.id === 'sandbox' && sandboxNote(c) ? ` (${sandboxNote(c)})` : ''}`).join(', '));
  }
  const agent = pluginAgent();
  console.log(`cedarloom ${VERSION}; ${PLUGIN} ${installOf(agent)?.version ?? 'not installed'} in ${PLUGIN_AGENTS[agent].name}`);
}

// Claude Code's status line: the counts status last wrote. Older than STATUS_TTL, or none yet, they start one status in the
// background; the file's time moves first, so the renders meanwhile start none.
function statusLine() {
  const file = statusFile();
  let age = Infinity;
  try { age = Date.now() - statSync(file).mtimeMs; } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  let refresh = age > STATUS_TTL;
  if (refresh && age === Infinity) {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    // Another render created it first and refreshes.
    try { writeFileSync(file, '', { flag: 'wx' }); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; refresh = false; }
  } else if (refresh) utimesSync(file, new Date(), new Date());
  process.exitCode = statusPrint([], { stdio: 'inherit' }).status;
  if (refresh && process.exitCode === 0) spawn(process.execPath, [realpathSync(process.argv[1] ?? ''), 'status'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

// The watcher's log, at the path its status names, through tail.
// shortcut: a signal to this process alone (not Ctrl-C, which reaches the group) leaves tail -f running; follow in Node if that bites.
function logs(follow: boolean, lines: number) {
  const file = String(watcher('status')['log']);
  if (!existsSync(file)) return console.log(`no watcher log yet: ${file}`);
  const out = run('tail', ['-n', String(lines), ...(follow ? ['-f'] : []), file], { stdio: 'inherit' });
  if (out.status !== 0) throw new Error(out.stderr || `tail ${file} failed`);
}

// A job of the watcher's `list`: metrics, for each usage metric switched on, its use as the watcher's last poll that found it running
// read it (null: not read) and its cap in force (null: none); active and waits: its run's active time and its waits per cause until
// the list, in minutes; lastProgress: when a poll last saw progress (null: none).
type Metrics = Record<string, { used: number | null; cap: number | null }>;
export type Job = { repo: string; pr?: number; followUp?: true; alerts?: string[]; red?: string; issue?: number; schedule?: string; sessionProvider: string; branch: string; worktree: string | null; session?: { id: string; open: string } | null; started: string; status: string; job: string; metrics: Metrics; active: number; waits: Record<string, number>; lastProgress: string | null };
// Each metric as the tables name it.
const NAMES: Record<string, string> = { tokens: 'tokens', outputTokens: 'output tokens', minutes: 'active minutes' };
// A running job's use of each metric against its cap, as tokens 152k of 2000k or active minutes 40 of 90; - for another, or one with neither.
const k = (n: number) => `${Math.round(n / 1000)}k`;
const usage = (j: Job) => {
  const shown = Object.entries(j.metrics).filter(([, u]) => u.used !== null || u.cap !== null).map(([m, u]) => {
    const n = (v: number) => (m === 'minutes' ? String(v) : k(v));
    return `${NAMES[m] ?? m} ${u.used === null ? '?' : n(u.used)}${u.cap === null ? '' : ` of ${n(u.cap)}`}`;
  });
  return j.status !== 'running' || !shown.length ? '-' : shown.join(', ');
};
// A job's task, session provider, status and id.
const task = (j: Job) => {
  const what = j.pr !== undefined ? `${j.repo}#${j.pr}` : j.schedule ? `${j.repo} scheduled ${j.schedule}` : j.red ? `${j.repo} red ${j.red.slice(0, 7)}` : j.alerts ? `${j.repo} alerts ${j.alerts.join(', ')}` : `${j.repo} issue #${j.issue}`;
  return [what, j.sessionProvider, j.status, j.job];
};
const row = (j: Job) => [...task(j), usage(j)].join('\t');

function list(json: boolean) {
  const jobs = watcher<Job[]>('list');
  if (json) return console.log(JSON.stringify(jobs, null, 2));
  if (!jobs.length) return console.log('no workers');
  for (const j of jobs) {
    console.log(row(j));
    if (j.session?.open) console.log(`  ${printable(j.session.open)}`);
  }
}

// Sets the owner's usage caps of a task through the watcher's cap, which refuses a cap at or under what its job used of a metric, a
// number its stop past another metric's cap or the caps switch leave without effect, and x2 without a cap, and wakes the watcher so
// its next poll enforces it.
function cap(task: string, value: string) {
  const out = watcher<{ task: string; job: string; metrics: Metrics; needsOwner?: string }>('cap', task, value);
  for (const [m, u] of Object.entries(out.metrics)) console.log(`${task}: usage cap of ${NAMES[m] ?? m} ${u.cap === null ? 'unlimited' : u.cap}${u.used === null ? '' : `, ${u.used} used by job ${out.job} at the last poll`}`);
  if (out.needsOwner) console.log(`needs-owner: ${out.needsOwner}`);
  wake();
}

// Takes a task's running job from the watcher, or hands it back, through the watcher's take and release (taken.json), and wakes the
// watcher so its next poll holds the job or goes on with it.
function take(verb: 'take' | 'release', task: string) {
  const out = watcher<{ task: string; job?: string; taken?: string; released?: true }>(verb, task);
  console.log(out.released ? `${task}: released, the watcher goes on with it from its next poll` : `${task}: job ${out.job} taken at ${out.taken}, held from the watcher's next poll until \`cedarloom release ${task}\``);
  wake();
}

// Adds the readyIssues.label of the issue's repository, as the watcher reads its config, once the start checks pass: the issue open,
// without cl:session or needs-owner, readyIssues on, the repository watched and the host login able to push there, since the watcher
// starts only on a label set with write access. Else it prints each failed check and adds nothing. cl:removal-ok, the owner's consent
// to remove an issue that the guard keeps from every session, it never adds.
async function ready(issue: string) {
  const [repo = '', n = ''] = issue.split('#');
  const owner = repo.split('/')[0] ?? '';
  const [file, item, permission] = await Promise.all([
    cedarloomFile(repo),
    host<{ state: string; labels: { name: string }[] }>('issues', 'view', repo, repo, Number(n)),
    host<string>('repository', 'viewerPermission', repo, repo),
  ]);
  const cfg = await repoConfigOf(repo, file);
  // An owner's listing tells whether its discovery watches the repository (watched), and names it as the host does.
  const listing = Object.keys(cfg.watch.owners).some((o) => same(o, owner)) ? (await ownerRepositories(owner)).find((l) => same(l.nameWithOwner, repo)) : undefined;
  const r: Listed = listing ?? { nameWithOwner: repo, isArchived: false, isFork: false, viewerPermission: permission || null };
  const labels = item.labels.map((l) => l.name.toLowerCase());
  const { enabled, label } = cfg.readyIssues;
  const failed = [
    item.state !== 'OPEN' && `${issue} is not open`,
    labels.includes('cl:session') && `${issue} has cl:session: work on it runs`,
    labels.includes('needs-owner') && `${issue} has needs-owner: it waits for you to remove the label`,
    !enabled && `readyIssues is off for ${r.nameWithOwner}`,
    !watched(cfg, r) && `${r.nameWithOwner} is not watched: cedarloom watch add`,
    !PUSH.includes(r.viewerPermission ?? '') && `the host login's access to ${r.nameWithOwner} is ${r.viewerPermission ?? 'none'}, not write: the watcher starts only on a label set with write access`,
    same(label, 'cl:removal-ok') && 'readyIssues.label is cl:removal-ok, the owner\'s consent to remove an issue, which only the owner adds',
  ].filter((f) => typeof f === 'string');
  if (failed.length) throw new Error(`${issue}: no label added:\n${failed.join('\n')}`);
  await host('issues', 'addLabel', r.nameWithOwner, r.nameWithOwner, Number(n), label);
  console.log(`${r.nameWithOwner}#${n}: labelled ${label}`);
  if (cfg.watch.paused.some((p) => same(p, r.nameWithOwner))) console.log(`${r.nameWithOwner} is paused: the issue waits until cedarloom resume ${r.nameWithOwner}`);
  wake();
}

// Reads the newest CedarLoom question on an open pull request or issue again, validates the choice through the installed plugin's
// question script, posts the letter (and optional text) as the host login with no agent marker, and wakes the watcher.
async function answer(c: Extract<Command, { name: 'answer' }>) {
  const script = join(pluginFolder(), 'core', 'question.mts');
  const [target = '', n = ''] = c.target.split('#');
  const { repo, ...read } = await host<{ repo: string; kind: 'Issue' | 'PullRequest' }>('issues', 'questionRead', target, target, Number(n), 'needs-owner');
  if (!REPO.test(repo)) throw new Error(`${c.target}: unexpected repository name from the host: ${printable(repo)}`);
  const payload = { ...read, letter: c.letter, ...(c.text === undefined ? {} : { text: c.text }), ...(c.question === undefined ? {} : { question: c.question }) };
  const checked = run(process.execPath, [script, 'answer'], { input: JSON.stringify(payload) });
  if (checked.status !== 0) throw new Error(`${repo}#${n}: not answered: ${printable(checked.stderr) || `exit status ${checked.status}`}`);
  const result = JSON.parse(checked.stdout) as { letter: string; label: string; body: string };
  const url = await host<string>('issues', read.kind === 'Issue' ? 'comment' : 'commentPullRequest', repo, repo, Number(n), result.body);
  console.log(printable(`${repo}#${n}: answered ${result.letter} (${result.label})${url ? ` ${url}` : ''}`));
  wake();
}

// Files one issue in repo from file: its first line, without a heading's #, the title, the lines after it the body, and prints its
// link. The body must pass the plugin's ready check of an issue (text.mts ready), else the command prints the failures and files
// nothing. The issue gets no label: cedarloom ready adds the ready label, and no command adds cl:removal-ok, which the guard keeps
// from every session.
async function issueNew(repo: string, file: string) {
  const [first = '', ...rest] = readFileSync(file, 'utf8').replace(/\r\n?/g, '\n').split('\n');
  const title = first.replace(/^#+\s/, '').trim();
  if (!title) throw new Error(`${file}: not filed, its first line, the title, is empty`);
  const body = rest.join('\n').replace(/^\s*\n/, '').trimEnd();
  const folder = mkdtempSync(join(tmpdir(), 'cedarloom-issue-'));
  try {
    writeFileSync(join(folder, 'body.md'), body);
    const checked = run(process.execPath, [join(pluginFolder(), 'skills', 'workflow', 'scripts', 'text.mts'), 'ready', join(folder, 'body.md')]);
    if (checked.status !== 0) throw new Error(`${file}: not filed, the body fails the ready check:\n${checked.stderr}`);
  } finally { rmSync(folder, { recursive: true, force: true }); }
  console.log(await host<string>('issues', 'create', repo, repo, title, [], body));
}

// The jobs an update keeps running: a worker or scheduled run that runs, is paused, waits for an answer or was taken by a person.
export const inProgress = (jobs: Job[]) => jobs.filter((j) => ['running', 'needs-you', 'paused', 'taken'].includes(j.status));

function stop() {
  const s = watcher<{ watcher: string; service?: string; workers: { stopped?: boolean }[]; notStopped: { job: string; repo: string; pr?: number; message: string }[]; kept: { job: string; repo: string; pr?: number }[]; leftover?: string }>('stop');
  console.log(`watcher: ${s.watcher}; workers stopped: ${s.workers.filter((w) => w.stopped).length}`);
  if (s.service) console.log(`service ${s.service}`);
  if (s.leftover) console.log(s.leftover);
  for (const n of s.notStopped) console.log(`not stopped: ${n.repo}${n.pr === undefined ? '' : `#${n.pr}`} worker ${n.job}: ${n.message}`);
  for (const k of s.kept) console.log(`kept running, taken: ${k.repo}${k.pr === undefined ? '' : `#${k.pr}`} worker ${k.job}`);
}

function start(debug: boolean) {
  const s = watcher('start', ...(debug ? ['--debug'] : []));
  // Under a user service, its file; without one, the supervisor's process.
  console.log(`watcher started, ${typeof s['service'] === 'string' ? `service ${s['service']}` : `process ${String(s['pid'])}`}, log ${String(s['log'])}`);
  if (typeof s['note'] === 'string') console.log(s['note']);
  if (typeof s['warning'] === 'string') console.error(s['warning']);
}

// Reads the latest published version of @cedarloom/cli from npm; returns null when npm has no version yet (E404/ETARGET).
function npmPublishedVersion(npm: string): string | null {
  const viewed = run(npm, ['view', PACKAGE, 'version'], NPM_LIMITS);
  if (viewed.status !== 0) {
    if (/\b(?:E404|ETARGET)\b/.test(viewed.stderr)) return null;
    throw new Error(`npm view ${PACKAGE} version failed: ${printable(viewed.stderr.trim())}`);
  }
  const version = viewed.stdout.trim();
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`npm view ${PACKAGE} version returned no release version: ${printable(version)}`);
  return version;
}

// Best-effort read of the latest release version (releasedTag), null when it is not read or its tag names no version.
async function latestReleaseVersion(): Promise<string | null> {
  try { return /^v?(\d+\.\d+\.\d+)$/.exec(await releasedTag(15_000))?.[1] ?? null; } catch { return null; }
}

// Updates every installed host's plugin and this command to the one version `npm view @cedarloom/cli version` reports, from its
// release tag `v<version>`, then restarts a running watcher from the new folder. A release still waiting on npm is never installed
// anywhere. Its workers keep running: each runs outside the watcher, and the new watcher picks them up from jobs.json. Where the
// plugin agent replaces the folder in place, the watcher ends before the install.
async function update() {
  const npm = onPath('npm');
  if (!npm) throw new Error(`npm not found on PATH: cannot read ${PACKAGE} version`);
  const version = npmPublishedVersion(npm);
  if (version === null) {
    console.log(`${PACKAGE} waits for npm: nothing installed; run cedarloom update again once npm has it`);
    return;
  }
  const tag = `v${version}`;
  const active = pluginAgent();
  const installed = (Object.keys(PLUGIN_AGENTS) as PluginAgent[]).filter((h) => installOf(h) !== undefined);
  const hosts = installed.length ? installed : [active];
  const latest = await latestReleaseVersion();
  const newerWaiting = latest !== null && below(versionOf(version)!, versionOf(latest)!);
  const allAtNpm = VERSION === version && hosts.every((h) => installOf(h)?.version === version);
  if (newerWaiting && allAtNpm) {
    console.log(`v${latest} waits for npm (${PACKAGE} on npm is ${version}); nothing installed`);
    return;
  }
  // Preflight every target host CLI before changing anything, so a missing program never leaves hosts drifted.
  const bins = new Map<PluginAgent, string>();
  for (const host of hosts) {
    const bin = onPath(PLUGIN_AGENTS[host].program);
    if (!bin) throw new Error(`${PLUGIN_AGENTS[host].program} not found on PATH: cannot update ${PLUGIN_AGENTS[host].name}`);
    bins.set(host, bin);
  }
  const watched = installOf(active) !== undefined;
  const running = watched && watcher('status')['running'] === true;
  const kept = watched ? inProgress(watcher<Job[]>('list')) : [];
  // Without usage or session provider: the installed plugin, still the version before the update, need not list the fields this
  // command reads.
  if (kept.length) console.log(`kept running:\n${kept.map((j) => { const [what, , status, job] = task(j); return [what, status, job].join('\t'); }).join('\n')}`);
  const endFirst = running && PLUGIN_AGENTS[active].inPlace === true;
  if (endFirst && !ended('plugin not updated: the watcher ends after the poll it runs; its workers keep running. Run cedarloom update again once cedarloom status says not running, then cedarloom start.')) return;
  for (const host of hosts) {
    const bin = bins.get(host)!;
    if (host === 'claude') {
      // Refresh the cedarloom marketplace first so we can read the target tag's skills-version.json before updating cedarloom@cedarloom.
      const addOwn = run(bin, ['plugin', 'marketplace', 'add', `${REPO_SOURCE}#${tag}`], { stdio: 'inherit', ...NPM_LIMITS });
      if (addOwn.status !== 0) throw new Error(`claude plugin marketplace add ${REPO_SOURCE}#${tag} failed`);
      const marketLoc = claudeMarketplaceLocation(MARKETPLACE);
      const targetPin = readSkillsPin(marketLoc ? join(marketLoc, 'plugins', PLUGIN) : installOf('claude')?.folder);
      const cmds: { args: string[]; optional?: true }[] = [
        { args: ['plugin', 'marketplace', 'add', `${targetPin.repo}#v${targetPin.version}`] },
        { args: ['plugin', 'update', `${PLUGIN}@${MARKETPLACE}`, '--scope', 'user'] },
        { args: ['plugin', 'update', `${targetPin.bundle}@${targetPin.marketplace}`, '--scope', 'user'], optional: true },
      ];
      for (const { args, optional } of cmds) {
        const out = run(bin, args, { stdio: 'inherit', ...NPM_LIMITS });
        if (out.status !== 0 && !optional) throw new Error(`claude ${args.join(' ')} failed`);
      }
      continue;
    }
    for (const { cmd: [, ...args], optional } of PLUGIN_AGENTS[host].update?.(tag) ?? []) {
      const out = run(bin, args, { stdio: 'inherit', ...NPM_LIMITS });
      if (out.status !== 0 && !optional) throw new Error(`${PLUGIN_AGENTS[host].program} ${args.join(' ')} failed`);
    }
    const postPin = readSkillsPin(installOf(host)?.folder);
    if (host === 'codex') {
      const cx = codexSkillsInstalled(postPin);
      const targets = !cx.bundle && cx.individuals.length ? cx.individuals : [postPin.bundle];
      const cmds: { args: string[]; optional?: true }[] = [
        { args: ['plugin', 'marketplace', 'remove', postPin.marketplace], optional: true },
        { args: ['plugin', 'marketplace', 'add', `${postPin.repo}@v${postPin.version}`] },
        ...targets.map((name) => ({ args: ['plugin', 'add', `${name}@${postPin.marketplace}`] })),
      ];
      for (const { args, optional } of cmds) {
        const out = run(bin, args, { stdio: 'inherit', ...NPM_LIMITS });
        if (out.status !== 0 && !optional) throw new Error(`${PLUGIN_AGENTS[host].program} ${args.join(' ')} failed`);
      }
    } else if (host === 'antigravity') {
      const ag = agySkillsInstalled(postPin);
      const urls = !ag.bundle && ag.individuals.length
        ? ag.individuals.map((name) => `https://github.com/${postPin.repo}/tree/v${postPin.version}/plugins/${name}`)
        : [`https://github.com/${postPin.repo}/tree/v${postPin.version}`];
      for (const url of urls) {
        const out = run(bin, ['plugin', 'install', url], { stdio: 'inherit', ...NPM_LIMITS });
        if (out.status !== 0) throw new Error(`${PLUGIN_AGENTS[host].program} plugin install ${url} failed`);
      }
    }
  }
  updateCommand(npm, version);
  const copilotBin = onPath('copilot');
  if (copilotBin) {
    const activePin = readSkillsPin(installOf(active)?.folder);
    const copilotSkills = copilotSkillsInstalled(activePin);
    if (copilotSkills.bundle) {
      for (const args of [['plugin', 'marketplace', 'add', activePin.repo], ['plugin', 'install', `${activePin.bundle}@${activePin.marketplace}`]]) {
        const out = run(copilotBin, args, { stdio: 'inherit', ...NPM_LIMITS });
        if (out.status !== 0) throw new Error(`copilot ${args.join(' ')} failed`);
      }
    }
  }
  if (newerWaiting) console.log(`v${latest} still waits for npm; installed ${version} everywhere. Run cedarloom update again once npm has ${latest}.`);
  if (!running) return;
  // The new version's loader reads the config before the old watcher ends: a config it refuses would keep the new watcher from starting.
  const check = run(process.execPath, [loaderPath(), '--json'], { cwd: tmpdir() });
  if (check.status !== 0) {
    process.exitCode = 1;
    return console.error(`${endFirst ? 'watcher not restarted' : 'watcher kept running on the version before'}: the new version refuses the user config: ${check.stderr}\nFix the config, then run cedarloom ${endFirst ? 'start' : 'update again'}.`);
  }
  if (!endFirst && !ended('watcher not restarted: it ends after the poll it runs; its workers keep running. Run cedarloom start once cedarloom status says not running.')) return;
  start(false);
}
// Ends the watcher for an update; false with the message, exit status 1, while it still runs its poll.
function ended(message: string) {
  const prev = process.env['CEDARLOOM_END_REASON'];
  process.env['CEDARLOOM_END_REASON'] = 'update';
  try {
    if (watcher<{ watcher: string }>('end').watcher !== 'ending') return true;
  } finally {
    if (prev === undefined) delete process.env['CEDARLOOM_END_REASON'];
    else process.env['CEDARLOOM_END_REASON'] = prev;
  }
  process.exitCode = 1;
  console.error(message);
  return false;
}
const NPM_LIMITS = { timeout: 300_000, killSignal: 'SIGKILL' } as const;

// Installs this command at the published npm version when it came from npm's global folder, else names the command to run.
// Neither failure stops the update: the watcher still restarts.
function updateCommand(npm: string, version: string) {
  if (version === VERSION) return;
  const install = ['install', '--global', `${PACKAGE}@${version}`];
  const root = run(npm, ['root', '--global'], LIMITS);
  const folder = root.status === 0 ? join(root.stdout.trim(), PACKAGE) : '';
  // A registry install leaves a folder there; npm link and a folder install leave a link, which an install would replace.
  const fromNpm = isAbsolute(folder) && lstatSync(folder, { throwIfNoEntry: false })?.isSymbolicLink() === false && real(folder) === real(fileURLToPath(new URL('..', import.meta.url)));
  if (!fromNpm) {
    return console.log(`the cedarloom command ${VERSION} did not come from npm's global folder and stays as it is; to update it: npm ${install.join(' ')}`);
  }
  const out = run(npm, install, NPM_LIMITS);
  if (out.status === 0) return console.log(`the cedarloom command: updated to ${version}`);
  if (/\bETARGET\b/.test(out.stderr)) return warn(`the cedarloom command stays at ${VERSION}: npm does not serve ${PACKAGE}@${version} yet, it does a few minutes after the release; then run: cedarloom update`);
  warn(`the cedarloom command stays at ${VERSION}: npm ${install.join(' ')} failed:\n${out.stderr.split('\n').map(printable).join('\n')}`);
}
// The watcher starts no worker at or below this free disk (DISK_FLOOR in the plugin's watcher/cedarloom.mts).
const DISK_FLOOR = 20 * 2 ** 30;
// The cswap usage states that need a login, as the plugin's watcher/account-usage.mts names them.
const LOGIN_STATES = ['relogin_required', 'no_credentials'];
const gib = (bytes: number) => `${(bytes / 2 ** 30).toFixed(1)} GiB`;
// A row of the watcher's clean --dry-run: one job folder and what the daily cleanup would do with it.
type CleanRow = { job: string; repo: string | null; pr: number | null; age: number; bytes: number | null; verdict: string; reason: string };
const LIMITS = { timeout: 5_000, killSignal: 'SIGKILL' } as const;
// The worker agents of the plugin's providers/agent/contract.mts (WORKERS); the CLI imports no plugin code.
const WORKER_AGENTS = ['claude', 'codex', 'antigravity'];

type Check = { id: string; status: 'pass' | 'fail' | 'skipped' | 'advice'; text: string; directory?: { source: string | null; installedCommit: string | null; rating: Rating | null } };

// Claude's usage lines through the cswap accounts provider, as the watcher reads them: the plugin's providers/accounts/run.mts
// prints each cswap account's lines, from cswap's settings and the account's own threshold, or why they are unreadable, which holds Claude starts.
async function usageLinesOfAccounts(plugin: Install, line: (id: string, ok: boolean | null, text: string) => Check): Promise<Check> {
  const out = await started(process.execPath, [join(plugin.folder, 'providers', 'accounts', 'run.mts'), 'read', '--provider', 'claude=cswap', 'claude'], { timeout: 30_000, killSignal: 'SIGKILL' });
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
async function doctor(json: boolean) {
  const line = (id: string, ok: boolean | null, text: string): Check => ({ id, status: ok === null ? 'skipped' : ok ? 'pass' : 'fail', text });
  const first: Check[] = [];
  let own: Install | undefined;
  try {
    const agent = pluginAgent(), name = PLUGIN_AGENTS[agent].name;
    own = installOf(agent);
    if (!own) first.push(line('plugin', false, `${PLUGIN}@${MARKETPLACE} is not installed in ${name}, the plugin agent: ${PLUGIN_AGENTS[agent].install}`));
    else first.push(line('plugin', own.version === VERSION, `${PLUGIN} ${own.version} in ${name}, the plugin agent${own.version === VERSION ? '' : `, cedarloom is ${VERSION}`}`));
  } catch (e) { first.push(line('plugin', false, (e as Error).message)); }
  // Usage as the watcher reads it: on unless host.json turns usage off. A missing host.json, or one that is no JSON, leaves it on.
  // shortcut: a JSON host.json that the watcher refuses for another key still turns the check off here; validate it as parseHost does if that misleads.
  let usageOff = false;
  try { usageOff = JSON.parse(readFileSync(join(stateFolder(), 'host.json'), 'utf8'))?.usage?.enabled === false; } catch { /* the watcher reads accounts */ }
  const cfgPromise = own ? started(process.execPath, [loaderPath(), '--json'], { timeout: 60_000, killSignal: 'SIGKILL' }) : undefined;

  const login = async () => {
    try { return [line('login', true, `logged in to the repository host as ${await host<string>('repository', 'login', null)}`)]; } catch (e) { return [line('login', false, (e as Error).message)]; }
  };
  const accounts = async () => {
    if (usageOff) return [line('cswap', null, 'usage check off: usage.enabled is false in host.json')];
    if (!own) return [line('cswap', null, 'plugin is not installed')];
    let resolved: Resolved | undefined;
    if (cfgPromise) {
      const cfg = await cfgPromise;
      if (cfg.status === 0) try { resolved = JSON.parse(cfg.stdout) as Resolved; } catch { /* handled below */ }
    }
    const claudeAccount = resolved?.accounts?.['claude'];
    if (claudeAccount?.layer === 'user' && claudeAccount.provider === 'signed-in') return [line('cswap', null, 'accounts.claude is signed-in')];
    const out = await started(process.execPath, [join(own.folder, 'providers', 'accounts', 'run.mts'), 'check', '--provider', 'claude=cswap', 'claude'], { timeout: 15_000, killSignal: 'SIGKILL' });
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
    try { min = versionOf(String(JSON.parse(readFileSync(join(plugin.folder, '.claude-plugin', 'plugin.json'), 'utf8'))?.engines?.['claude-code'] ?? '')); } catch { /* reported below */ }
    const claude = onPath('claude');
    const [cc, cfg, watching] = await Promise.all([
      claude ? started(claude, ['--version'], LIMITS) : { status: 127, stdout: '', stderr: 'claude is not on the PATH' },
      cfgPromise ?? started(process.execPath, [loaderPath(), '--json'], { timeout: 60_000, killSignal: 'SIGKILL' }),
      watcherAsync('status').then((s) => { const running = s['running'] === true; return line('watcher', running, `watcher ${running ? 'running' : 'not running: cedarloom start'}`); }, (e: unknown) => line('watcher', false, `watcher status not read: ${(e as Error).message}`)),
    ]);
    const have = cc.status === 0 ? versionOf(cc.stdout) : undefined;
    const checks = [
      !min ? line('claude-code', false, `Claude Code minimum not read from ${PLUGIN}'s plugin.json`)
        : !have ? line('claude-code', false, cc.status === 127 ? cc.stderr : `claude --version printed no version (exit status ${cc.status})`)
          : line('claude-code', !below(have, min), `Claude Code ${have.join('.')}${below(have, min) ? `, below the minimum ${min.join('.')}: claude update` : ''}`),
      line('config', cfg.status === 0, cfg.status === 0 ? `user config ${userFile()}` : `user config: ${cfg.stderr}`),
    ];
    if (cfg.status === 0) {
      // The repositories the user config names; the rest of watch.owners need discovery, which the watcher does.
      let doc: { repos?: Doc; notify?: Doc } = {};
      try { doc = JSON.parse(readFileSync(userFile(), 'utf8')); } catch { /* none: the loader accepted that */ }
      checks.push(heartbeat(doc.notify?.['heartbeat'] !== undefined));
      const resolved = JSON.parse(cfg.stdout) as Resolved;
      const repos = [...new Set([...entryNames(resolved), ...Object.keys(doc.repos ?? {})].filter((r) => !r.startsWith('//')))];
      const local = Object.entries(doc.repos ?? {}).filter(([r, entry]) => !r.startsWith('//') && isObject(entry) && entry['providers'] !== undefined).map(([r]) => r);
      const [usage, rulesets, unlisted, hosts] = await Promise.all([usageLines(plugin, resolved), rulesetChecks(repos), unlistedAgents(plugin, resolved), providerChecks(resolved, local)]);
      checks.push(...hosts, ...usage, ...unlisted, ...rulesets);
    }
    return [...checks, watching];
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
    const out = await started(process.execPath, [join(plugin.folder, 'providers', 'accounts', 'run.mts'), 'read', ...flags, ...missing], { timeout: 30_000, killSignal: 'SIGKILL' });
    let read: unknown;
    try { read = JSON.parse(out.stdout); } catch { /* none read: none noted */ }
    const signedIn = (Array.isArray(read) ? read : []).filter((r): r is Doc => isObject(r) && r['state'] === 'read' && Array.isArray(r['accounts'])
      && r['accounts'].some((a) => isObject(a) && a['active'] === true && a['status'] === 'ok')).map((r) => String(r['agent'])).filter((a) => missing.includes(a));
    return signedIn.length ? [{ id: 'agents', status: 'advice', text: `${signedIn.join(', ')} signed in but not in the user config's agents, so no graded role runs there: cedarloom config set agents '${JSON.stringify([...resolved.agents, ...signedIn])}'` }] : [];
  };
  const rulesetChecks = async (repos: string[]): Promise<Check[]> => {
    const read = await hostEach<unknown[]>('repository', 'rulesets', repos.map((repo) => ({ repo, args: [repo] })));
    return repos.map((repo, i): Check => {
      const rulesets = read[i];
      // GitHub Free shows no rulesets of a private repository: it answers 403 with an upgrade message. Nothing the owner fixes.
      if (rulesets instanceof Error && /Upgrade to GitHub .*\(HTTP 403\)/.test(rulesets.message)) return { id: `ruleset:${repo}`, status: 'advice', text: `${repo}: rulesets cannot be read on this GitHub plan` };
      if (!Array.isArray(rulesets)) return line(`ruleset:${repo}`, false, `${repo}: rulesets not read: ${rulesets?.message ?? 'no answer'}`);
      return line(`ruleset:${repo}`, rulesets.length > 0, `${repo}: ${rulesets.length ? `rulesets: ${rulesets.length}` : 'no ruleset: protect the default branch with one that requires the checks'}`);
    });
  };
  // Each agent's hooks: registered and trusted as config compare reads them, and run once with planted input; the agents at once.
  const hooks = async (): Promise<Check[]> => {
    try {
      const { rows, folders } = await compare();
      return await Promise.all((Object.entries(folders) as [AgentName, string][]).map(async ([agent, folder]) => {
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
    const proj = await started(process.execPath, [loaderPath(), cwd, '--json'], { timeout: 60_000, killSignal: 'SIGKILL' });
    if (proj.status !== 0) return [];
    let resolvedCfg: Resolved | undefined;
    try { resolvedCfg = JSON.parse(proj.stdout) as Resolved; } catch { return []; }
    if (!resolvedCfg.extensions?.length) return [];
    return extensionFindings(own.folder, resolvedCfg.extensions);
  };

  const parts = await Promise.all([login(), accounts(), Promise.resolve(disk()), own ? installed(own) : Promise.resolve([]), hooks(), usage(), directoryFindings(), requestedExtensions()]);
  const checks = [...first, ...parts.flat()];
  if (json) console.log(JSON.stringify({ checks }, null, 2));
  else for (const check of checks) console.log(`${{ pass: 'ok  ', fail: 'FAIL', skipped: 'skip', advice: 'note' }[check.status]} ${check.text}`);
  return checks.some((c) => c.status === 'fail');
}
const real = (path: string) => { try { return realpathSync(path); } catch { return path; } };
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
  const scan = await started(process.execPath, [join(plugin.folder, 'monitor', 'scan.mts'), '--since', `${UNUSED_DAYS}d`, '--json'], { timeout: 120_000, killSignal: 'SIGKILL' });
  let rows: unknown;
  try { rows = JSON.parse(scan.stdout)?.usage; } catch { /* reported below */ }
  if (scan.status !== 0 || !Array.isArray(rows)) return scan.stderr.split('\n')[0] || `the usage scan exited with status ${scan.status}`;
  const usage = rows.filter(isObject);
  // A failed write costs the next doctor a scan, not this one its checks.
  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(`${file}.${process.pid}`, JSON.stringify({ day, version: plugin.version, usage }), { mode: 0o600 });
    renameSync(`${file}.${process.pid}`, file);
  } catch (e) { console.error(`warning: ${file}: not written: ${(e as Error).message}`); }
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

  // Check @cedarloom/skills bundle presence and bundle+individual double-loading on Codex, Antigravity and Copilot CLI.
  let pinFolder: string | undefined;
  try { pinFolder = installOf(pluginAgent())?.folder; } catch { /* invalid pluginAgent */ }
  const skillsPin = readSkillsPin(pinFolder);
  const codexSkills = codexSkillsInstalled(skillsPin, tables);
  if (codexSkills.bundle && codexSkills.individuals.length) {
    advise('skills:double-load:codex', `skills bundle double-load in Codex: ${skillsPin.bundle} and ${codexSkills.individuals.join(', ')} are both installed; remove either the bundle or the individual plugins so each skill loads once`);
  } else if (installOf('codex') && !codexSkills.bundle && !codexSkills.individuals.length) {
    advise('skills:missing-bundle:codex', `skills bundle missing in Codex: run codex plugin marketplace add ${skillsPin.repo}@v${skillsPin.version} && codex plugin add ${skillsPin.bundle}@${skillsPin.marketplace}`);
  }
  const agyListed = agyPlugins();
  const agySkills = agySkillsInstalled(skillsPin, agyListed);
  if (agySkills.bundle && agySkills.individuals.length) {
    advise('skills:double-load:antigravity', `skills bundle double-load in Antigravity: ${skillsPin.bundle} and ${agySkills.individuals.join(', ')} are both installed; remove either the bundle or the individual plugins so each skill loads once`);
  } else if (agyListed.some((p) => p['name'] === PLUGIN) && !agySkills.bundle && !agySkills.individuals.length) {
    advise('skills:missing-bundle:antigravity', `skills bundle missing in Antigravity: run ${agySkillsInstall(`v${skillsPin.version}`, skillsPin.repo)}`);
  }
  const copilotSkills = copilotSkillsInstalled(skillsPin);
  if (copilotSkills.bundle && copilotSkills.individuals.length) {
    advise('skills:double-load:copilot', `skills bundle double-load in Copilot CLI: ${skillsPin.bundle} and ${copilotSkills.individuals.join(', ')} are both installed; remove either the bundle or the individual plugins so each skill loads once`);
  } else if (onPath('copilot') && !copilotSkills.bundle && !copilotSkills.individuals.length) {
    advise('skills:missing-bundle:copilot', `skills bundle missing in Copilot CLI: run copilot plugin marketplace add ${skillsPin.repo} && copilot plugin install ${skillsPin.bundle}@${skillsPin.marketplace}`);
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
// A file that fails `valid` is never returned or cached: a cached one is fetched again, a fetched one throws, as does a
// download over maxBytes, refused before the rest of its body is read.
async function directoryFile<T>(path: string, maxBytes: number, valid: (doc: unknown) => doc is T): Promise<T> {
  const file = join(directoryCache(), path);
  // One handle for the age and the text, so both are of the same file.
  let fd: number | undefined;
  try {
    fd = openSync(file, 'r');
    if (Date.now() - fstatSync(fd).mtimeMs < 24 * HOUR) {
      const cached = JSON.parse(readFileSync(fd, 'utf8')) as unknown;
      if (valid(cached)) return cached;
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
  const text = new TextDecoder().decode(Buffer.concat(chunks));
  const doc = JSON.parse(text) as unknown;
  if (!valid(doc)) throw new Error(`${path} is not in the Directory's format`);
  // The cache is best effort: an unwritable one leaves the data read. A rename keeps a concurrent reader off a partial file.
  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(`${file}.${process.pid}`, text);
    renameSync(`${file}.${process.pid}`, file);
  } catch { /* read again next time */ }
  return doc;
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
// An item's Directory rating from its index entry and its record. The rated commit is the record's ratedCommit, else, on a record
// from before it, the default branch head the collector read, unless the marketplace pins the item to a commit or ref.
async function ratingOf(kind: string, id: string, entry: Doc): Promise<Rating> {
  if (typeof entry['score'] !== 'number' || !Number.isFinite(entry['score'])) throw new Error('its index entry holds no score');
  const r = await directoryFile(`records/${kind}/${id}.json`, 2 ** 20, (d): d is Doc & { flags: string[] } =>
    isObject(d) && Array.isArray(d['flags']) && d['flags'].every((f) => typeof f === 'string'));
  const head = isObject(r['maintenance']) && (r['pin'] === undefined || r['pin'] === 'marketplace-commit' || r['pin'] === 'none') ? r['maintenance']['headSha'] : undefined;
  const rated = r['ratedCommit'] ?? head;
  return { id, score: entry['score'], flags: r.flags, ratedCommit: typeof rated === 'string' && SHA.test(rated) ? rated : null };
}

// Doctor's advice per installed third-party item: its Directory score and safety flags, a note when the installed commit is not
// the rated one, or that it is unrated. Advice only: a flag fails no check, and a skipped line says what the Directory did not give.
async function directoryFindings(): Promise<Check[]> {
  let items: Installed[], listed: Doc[];
  try {
    items = installedItems();
    if (!items.length) return [];
    const index = await directoryFile('index.json', 32 * 2 ** 20, (d): d is { items: unknown[] } => isObject(d) && Array.isArray(d['items']) && d['items'].some(isObject));
    listed = index.items.filter(isObject);
  } catch (e) {
    return [{ id: 'directory', status: 'skipped', text: printable(`Directory ratings not read: ${(e as Error).message}`) }];
  }
  return Promise.all(items.map(async ({ kind, name, agent, source, id, commit }): Promise<Check> => {
    const check = `directory:${kind}:${agent ? `${agent.toLowerCase().replace(' ', '-')}:` : ''}${name}`;
    const label = `Directory: ${name} (${kind}${agent ? ` in ${agent}` : ''}${source ? `, ${source}` : ''})`;
    const entry = id && DIRECTORY_ID.test(id) ? listed.find((i) => i['kind'] === kind && i['id'] === id) : undefined;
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
const normGitUrl = (u: string) => u.trim().replace(/\/+$/, '').replace(/\.git$/i, '').toLowerCase();
const urlIdOf = (url: string) => {
  const raw = url.trim().replace(/\/+$/, '').replace(/\.git$/i, '').split(/[/:]/).pop()?.toLowerCase() ?? '';
  if (EXT_ID.test(raw)) return raw;
  const cleaned = raw.replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
  return EXT_ID.test(cleaned) ? cleaned : 'extension';
};

// Doctor and setup advice for extensions requested by a project's cedarloom.json: reports each missing or unapproved extension
// with its Directory rating from doctor's cache (or none when unlisted/unavailable). Never installs or approves anything.
async function extensionFindings(folder: string, requested: string[]): Promise<Check[]> {
  if (!requested.length) return [];
  const extScript = join(folder, 'extensions', 'ext.mts');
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
  let listed: Doc[] = [];
  try {
    const index = await directoryFile('index.json', 32 * 2 ** 20, (d): d is { items: unknown[] } => isObject(d) && Array.isArray(d['items']) && d['items'].some(isObject));
    listed = index.items.filter(isObject);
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
      if (item['kind'] !== 'extension') return false;
      const owner = typeof item['owner'] === 'string' ? item['owner'] : '';
      const repo = typeof item['repo'] === 'string' ? item['repo'] : '';
      const name = typeof item['name'] === 'string' ? item['name'] : '';
      if (ghRepo && owner && repo && same(`${owner}/${repo}`, ghRepo)) return true;
      return item['id'] === reqId || same(name, reqId);
    });
    let rating: Rating | null = null;
    if (entry && typeof entry['id'] === 'string' && DIRECTORY_ID.test(entry['id'])) {
      try { rating = await ratingOf('extension', entry['id'], entry); } catch { rating = null; }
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

// watch list: each watched repository, by name, with whether it is paused and whether the watcher merges there, as mergeOn reads it:
// each default branch's cedarloom.json, read at once, then one loader process for all of them.
async function watchList(json: boolean) {
  const cfg = resolved();
  const names = (await watchedRepos(cfg)).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
  // A file not read ends the command.
  const configs = await configsOf(new Map([...await cedarloomFiles(names)].map(([repo, file]) => { if (file instanceof Error) throw file; return [repo, file]; })));
  const repos = names.map((repo) => ({ repo, paused: cfg.watch.paused.some((p) => same(p, repo)), merge: configIn(configs, repo).merge }));
  if (json) {
    // Where the watcher works in each, as its clones command names it.
    const folders = await watcherAsync<Record<string, { clone: string; cloned: boolean }>>('clones', JSON.stringify(names));
    return console.log(JSON.stringify({ repos: repos.map((r) => ({ ...r, ...folders[r.repo] })) }, null, 2));
  }
  const width = Math.max(0, ...repos.map((r) => r.repo.length));
  for (const r of repos) console.log(`${r.repo.padEnd(width)}  merge ${r.merge ? 'on' : 'off'}${r.paused ? '  paused' : ''}`);
}
// owner.json, which the watcher writes as it labels a pull request needs-owner (ownerLabel in the plugin's watcher/cedarloom.mts): by
// owner/repo#n in lower case, the line it logged for it and, for a worker it stopped past its usage cap, that cap's metric, else null.
type Owned = { reason: string; cap: string | null };
function ownerReasons(): Map<string, Owned> {
  const file = join(stateFolder(), 'owner.json');
  let owned: unknown = {};
  try { owned = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`${file}: not read: ${(e as Error).message}`); }
  const entries = isObject(owned) ? Object.entries(owned) : null;
  if (!entries?.every(([, o]) => isObject(o) && typeof o['reason'] === 'string' && (o['cap'] === null || typeof o['cap'] === 'string'))) throw new Error(`${file}: not the watcher's needs-owner reasons`);
  return new Map(entries.map(([k, o]) => [k.toLowerCase(), o as Owned]));
}

const ago = (time: string) => {
  const m = Math.max(0, Math.floor((Date.now() - Date.parse(time)) / 60_000));
  return Number.isNaN(m) ? '?' : m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`;
};
// By code points, so no emoji is split; a wide character still counts as one column.
const cut = (text: string, width: number) => (Array.from(text).length <= width ? text : `${Array.from(text).slice(0, Math.max(0, width - 3)).join('')}...`);
// Rows under their header, each column as wide as its widest cell, with control and bidirectional characters escaped. The flex
// column takes what width leaves it, at least 8, and is cut to it; a last column that is not flex (a URL) follows uncut. A row's
// detail follows it on a line of its own, indented and cut to width.
function table(head: string[], rows: string[][], flex: number, details: string[] = [], width = 80): string {
  const cells = [head, ...rows].map((r) => r.map(printable));
  const widths = head.map((_, i) => Math.max(...cells.map((r) => Array.from(r[i] ?? '').length)));
  const last = head.length - 1;
  const room = width - widths.reduce((sum, w, i) => sum + (i === flex || i === last ? 0 : w + 2), 0) - (flex === last ? 0 : 2);
  widths[flex] = Math.min(widths[flex] ?? 0, Math.max(8, room));
  return cells.map((r, k) => {
    const pad = (c: string, w: number) => `${c}${' '.repeat(Math.max(0, w - Array.from(c).length))}`;
    const line = r.map((c, i) => (i === last && i !== flex ? c : pad(cut(c, widths[i] ?? 0), i === last ? 0 : widths[i] ?? 0))).join('  ').trimEnd();
    const detail = k > 0 && details[k - 1] ? `\n  ${cut(printable(details[k - 1] ?? ''), width - 2)}` : '';
    return line + detail;
  }).join('\n');
}

// The leaves of a JSON value as dotted paths and their text, in its order; null is empty.
const leaves = (v: unknown, path = ''): [string, string][] => (v !== null && typeof v === 'object' && !Array.isArray(v)
  ? Object.entries(v).flatMap(([k, x]) => leaves(x, path ? `${path}.${k}` : k))
  : [[path, v === null ? '' : String(v)]]);
// The kaizen script's JSON as columns: a window's measures one per line, a series one column per period by its start, rows one line per
// job with a column per signal.
function printMeasures(doc: Doc | Doc[], rows: boolean) {
  if (rows && Array.isArray(doc) && !doc.length) return console.log('no jobs');
  const docs = (Array.isArray(doc) ? doc : [doc]).map((d) => new Map(leaves(d)));
  const paths = [...new Set(docs.flatMap((d) => [...d.keys()]))];
  let cells: string[][];
  if (rows) cells = [paths.map((p) => p.toUpperCase()), ...docs.map((d) => paths.map((p) => d.get(p) ?? ''))];
  else if (Array.isArray(doc)) {
    const measures = paths.filter((p) => !p.startsWith('window.'));
    cells = [['MEASURE', ...docs.map((d) => (d.get('window.since') ?? '').slice(0, 16).replace('T', ' '))], ...measures.map((p) => [p, ...docs.map((d) => d.get(p) ?? '')])];
  } else cells = [['MEASURE', 'VALUE'], ...paths.map((p) => [p, docs[0]!.get(p) ?? ''])];
  cells = cells.map((r) => r.map(printable));
  const widths = cells[0]!.map((_, i) => Math.max(...cells.map((r) => Array.from(r[i]!).length)));
  for (const r of cells) console.log(r.map((c, i) => `${c}${' '.repeat(widths[i]! - Array.from(c).length)}`).join('  ').trimEnd());
}

// The score script's report: a table of each scorer's days, then the failed runs with the judge's reason under each.
type TokenTotals = { input: number; output: number; cacheWrite: number; unread: number };
type ScoreReport = {
  window: { since: string; until: string };
  tokens: { judge: TokenTotals; kaizen: TokenTotals };
  scorers: { scorer: string; days: { day: string; graded: number; passed: number }[] }[];
  failed: { at: string; scorer: string; label: string; reason: string; repo: string | null; issue: number | null; pr: number | null; job: string | null }[];
};
function printScores(r: ScoreReport) {
  console.log(`rubric scores from ${r.window.since} to ${r.window.until}${r.scorers.length ? '' : ': none'}`);
  for (const s of r.scorers) console.log(`\n${printable(s.scorer)}\n${table(['DAY', 'GRADED', 'PASSED', 'RATE'], s.days.map((d) => [d.day, String(d.graded), String(d.passed), `${Math.round((d.passed / d.graded) * 100)}%`]), 3)}`);
  const failed = r.failed.map((f) => [f.at.slice(0, 16).replace('T', ' '), f.scorer, f.label, f.repo === null ? 'local session' : `${f.repo}${f.issue === null ? '' : `#${f.issue}`}`]);
  if (failed.length) console.log(`\nFailed (${failed.length})\n${table(['AT', 'SCORER', 'LABEL', 'WHERE'], failed, 3, r.failed.map((f) => f.reason))}`);
  const line = (name: string, t: TokenTotals, unit: string) => `${name} tokens: input ${t.input}, output ${t.output}, cache write ${t.cacheWrite}${t.unread ? `, ${t.unread} ${unit} unread` : ''}`;
  console.log(`\n${line('judge', r.tokens.judge, 'rows')}\n${line('kaizen', r.tokens.kaizen, 'runs')}`);
}

// The improve script's report: the ranked causes with their issues, the rank's reason under each, then the counts.
type Improvements = {
  window: { since: string; until: string };
  causes: { cause: string; score: number; reason: string; issue: { number: number; url: string; state: string } | null }[];
  counts: { open: number; closed: number };
};
function printImprovements(r: Improvements) {
  console.log(`ranked causes from ${r.window.since} to ${r.window.until}${r.causes.length ? '' : ': none'}`);
  const rows = r.causes.map((c) => [String(c.score), c.cause, c.issue?.state ?? '', c.issue?.url ?? '']);
  if (rows.length) console.log(`\n${table(['SCORE', 'CAUSE', 'STATE', 'URL'], rows, 1, r.causes.map((c) => c.reason))}`);
  console.log(`\nissues: ${r.counts.open} open, ${r.counts.closed} closed`);
}

// The follow-up comment the watcher posts and counts (countLine and COUNT in the plugin's watcher/watch.mts).
const FOLLOW_UP = /^CedarLoom follow-up \d+ of \d+\b/;
// The state of a pull request head's checks: none, success (allGreen), failure where a run ended not green, else pending.
// shortcut: an older failed run of a check that runs again reads as failure; pick the newest run of each, as allGreen does, if that misleads.
const checksState = (checks: PrCheck[]) => (!checks.length ? 'none' : allGreen(checks) ? 'success' : checks.some((c) => c.state === 'completed' && !GOOD.includes(c.conclusion ?? '')) ? 'failure' : 'pending');
// A scope's use against its limits after the watcher's last poll (Scope in the plugin's watcher/order.mts): the host has no maxWorkers there.
type Scope = { name: string; maxWorkers?: number; maxOpenPullRequests: number; workers: number; open: number; starting: number };
type Overview = Awaited<ReturnType<typeof overview>>;
// The causes a task waits for, as the plugin's watcher/tasks.mts gives them (docs/monitor.md#task-records).
const CAUSES = ['queue', 'owner', 'ci', 'limit'] as const;
type TaskWaitCause = (typeof CAUSES)[number];

// What the watcher does, from its status, list and log and the host reads, at once: the open and recently merged pull requests of the
// host login in the watched repositories, and the titles of the issues and pull requests its jobs work on. A host read that fails warns
// and leaves its part empty.
async function overview(since: number) {
  const s = watcher('status');
  const cfg = resolved();
  const jobs = inProgress(watcher<Job[]>('list'));
  // Notes or reasons that cannot be read warn and leave those parts empty, as the host reads do theirs.
  let notes = new Map<string, Note>(), owned = new Map<string, Owned>();
  try { notes = watcherNotes(); } catch (e) { warn((e as Error).message); }
  try { owned = ownerReasons(); } catch (e) { warn((e as Error).message); }
  // While the watcher runs, status gives no end: the newest run of status's runs that ended gives it.
  const lastRun = ((s['runs'] as { end: string | null; cause: string | null; planned?: boolean | null }[] | undefined) ?? []).findLast((r) => r.end !== null);
  let permissions: string | undefined;
  const probeAgent = cfg.models?.build?.candidates?.find((c) => c.agent !== 'opencode')?.agent ?? 'claude';
  const probed = run(process.execPath, [join(pluginFolder(), 'providers', 'session', 'run.mts'), cfg.session, 'capabilities', '--agent', probeAgent], { timeout: 15_000, killSignal: 'SIGKILL' });
  if (probed.status !== 0) warn(`session provider capabilities not read: ${printable(probed.stderr.split('\n')[0] || `exit status ${probed.status}`)}`);
  else {
    try {
      const caps = JSON.parse(probed.stdout) as { permissionMode?: unknown };
      if (caps.permissionMode === false) permissions = "the provider's app";
    } catch { warn('session provider capabilities not read: invalid JSON'); }
  }
  const health = { running: s['running'] === true, pid: (s['pid'] as number | undefined) ?? null, polled: (s['polled'] as string | null) ?? null, ended: 'ended' in s ? (s['ended'] as string | null) : lastRun ? `${lastRun.end} ended: ${lastRun.planned ? `planned (${lastRun.cause})` : lastRun.cause}` : null, sessionProvider: cfg.session, ...(permissions ? { permissions } : {}), maxWorkers: cfg.maxWorkers, log: String(s['log']) };
  const kindOf = (j: Job) => (j.schedule ? 'scheduled' : j.alerts || j.red ? 'fix' : j.followUp ? 'follow-up' : 'worker');
  // Whole numbers only.
  const numbersOf = (j: Job) => [...(j.issue === undefined ? [] : [j.issue]), ...(j.pr === undefined ? [] : [j.pr])].filter((n) => Number.isInteger(n) && n > 0);

  // The notes that say a start or merges are held, the newest line of each key since the watcher's start; an issue a job works on is
  // no longer held.
  const taken = new Set(jobs.flatMap((j) => numbersOf(j).map((n) => `${j.repo}#${n}`.toLowerCase())));
  const holds = [...notes.values()].filter((l) => (l.hold === 'start' || l.hold === 'merges') && !taken.has(l.key.toLowerCase()));
  // A start order that cannot be read warns and leaves next empty, as the host reads do theirs.
  let order: StartRow[] = [];
  try { order = startOrder(); } catch (e) { warn((e as Error).message); }
  // The hold text of each ready issue and follow-up the last poll held, from the start order: while a hold keeps its reason class, the
  // log holds its changed text at level debug only. Only these starts log under owner/repo#number; an alert's number is the alert's.
  const current = new Map(order.flatMap((r) => (r.held !== null && r.number !== null && ['ready', 'follow-up'].includes(r.class) ? [[`${r.repo}#${r.number}`.toLowerCase(), r.held] as const] : [])));
  const itemOf = (key: string) => { const m = /^(\S+)#(\d+)$/.exec(key); return m?.[1] && REPO.test(m[1]) ? { repo: m[1], n: Number(m[2]) } : null; };
  const redRepo = (l: Note) => (l.hold === 'merges' && REPO.test(l.key.split(' ')[0] ?? '') ? l.key.split(' ')[0] : undefined);

  // The items whose titles and states are read, of each repository: its jobs' and held items and, for a red default branch line, that
  // branch's checks now (head); the names come from jobs.json and the log and are checked first.
  const refs = new Map<string, { repo: string; numbers: Set<number>; head: boolean }>();
  const ref = (repo: string) => refs.get(repo.toLowerCase()) ?? refs.set(repo.toLowerCase(), { repo, numbers: new Set(), head: false }).get(repo.toLowerCase())!;
  for (const j of jobs) if (REPO.test(j.repo)) numbersOf(j).forEach((n) => ref(j.repo).numbers.add(n));
  // The ready issues read their state and how many open issues they block.
  let board: ReturnType<typeof readyBoard> = [];
  try { board = readyBoard(); } catch (e) { warn((e as Error).message); }
  for (const b of board) b.issues.forEach((i) => ref(b.repo).numbers.add(i.number));
  for (const l of holds) {
    const item = itemOf(l.key), red = redRepo(l);
    if (item) ref(item.repo).numbers.add(item.n);
    if (red) ref(red).head = true;
  }
  // One cutoff, to the second, for the reads and the filter.
  const from = `${new Date(Date.now() - since).toISOString().slice(0, 19)}Z`;
  type Item = { title: string; state: string };
  type Ref = { repo: string; number: number };
  const items = [...refs.values()].flatMap((r) => [...r.numbers].map((number): Ref => ({ repo: r.repo, number })));
  const readyItems = board.flatMap((b) => b.issues.map((i): Ref => ({ repo: b.repo, number: i.number })));
  const reds = [...refs.values()].filter((r) => r.head).map((r) => r.repo);
  const ask = (list: Ref[]) => list.map((i) => ({ repo: i.repo, args: [i.repo, i.number] }));
  let login = '';
  let repos: string[] = [];
  try { [login, repos] = await Promise.all([host<string>('repository', 'login', null), watchedRepos(cfg, readPolledPulls())]); } catch (e) { warn(`pull requests not read: ${(e as Error).message}`); }
  type OpenPr = { number: number; title: string; url: string; author: { login: string } | null; mergeStateStatus: string; labels: { name: string }[]; checks: PrCheck[]; createdAt?: string };
  type Merged = { number: number; title: string; url: string; closedAt: string | null };
  const [openRead, mergedRead, itemRead, blockRead, headRead] = await Promise.all([
    hostEach<({ prs: OpenPr[] | null } | null)[]>('repository', 'openPullRequests', login ? repos.map((repo) => ({ repo, args: [[{ repo, list: 100 }]] })) : []),
    // shortcut: the newest 100 merged pull requests of the login in each repository; read on once the watcher merges more within since.
    hostEach<Merged[]>('repository', 'pullRequests', login ? repos.map((repo) => ({ repo, args: [repo, { state: 'merged', author: login, limit: 100 }] })) : []),
    hostEach<Item>('issues', 'read', ask(items)),
    hostEach<{ state: string }[]>('issues', 'blocking', ask(readyItems)),
    hostEach<{ head: { state: string | null } | null } | null>('repository', 'defaultBranch', reds.map((repo) => ({ repo, args: [repo, []] }))),
  ]);
  // A read that failed warns where it leaves a part empty; an item's, a default branch's or its blocked issues' only leaves it unread.
  const value = <T,>(answer: T | Error | undefined, what?: string): T | undefined => {
    if (answer instanceof Error && what) warn(`${what} not read: ${answer.message}`);
    return answer instanceof Error ? undefined : answer;
  };
  const itemOfRef = new Map(items.map((i, k) => [`${i.repo}#${i.number}`.toLowerCase(), value(itemRead[k])]));
  const lookup = (repo: string, n: number) => itemOfRef.get(`${repo}#${n}`.toLowerCase());
  const mine = repos.flatMap((repo, k) => (value(openRead[k], `${repo}: open pull requests`)?.[0]?.prs ?? []).filter((p) => p.author?.login === login).map((p) => ({ repo, p })));
  const comments = await hostEach<{ author: string | null; body: string }[]>('issues', 'comments', mine.map(({ repo, p }) => ({ repo, args: [repo, p.number, false] })));

  const pullRequests = mine.map(({ repo, p }, k) => {
    const reason = p.labels.some((l) => l.name.toLowerCase() === 'needs-owner') ? owned.get(`${repo}#${p.number}`.toLowerCase()) ?? { reason: 'needs-owner, reason not logged', cap: null } : null;
    const read = value(comments[k], `${repo}#${p.number}: comments`);
    return {
      repo, number: p.number, title: p.title, url: p.url,
      createdAt: typeof p.createdAt === 'string' && p.createdAt ? p.createdAt : null,
      checks: checksState(p.checks), mergeState: p.mergeStateStatus.toLowerCase(),
      watcher: current.get(`${repo}#${p.number}`.toLowerCase()) ?? notes.get(`${repo}#${p.number}`.toLowerCase())?.text ?? null,
      // null where the comments were not read.
      followUps: read ? read.filter((c) => c.author === login && FOLLOW_UP.test(c.body)).length : null,
      needsOwner: reason?.reason ?? null,
      // Its needs-owner came from the stop of its worker past its usage cap of metric cap, which `cap` lifts.
      capped: (reason?.cap ?? null) !== null,
      cap: reason?.cap ?? null,
    };
  }).sort((a, b) => a.repo.localeCompare(b.repo) || a.number - b.number);
  const merged = repos.flatMap((repo, k) => (value(mergedRead[k], `${repo}: merged pull requests`) ?? []).filter((p) => p.closedAt !== null && Date.parse(p.closedAt) >= Date.parse(from))
    .map((p) => ({ repo, number: p.number, title: p.title, url: p.url, mergedAt: p.closedAt! }))).sort((a, b) => b.mergedAt.localeCompare(a.mergedAt));
  // The hours per wait cause of the tasks that ended within since, from the plugin's watcher/tasks.mts; tasks it cannot list warn and leave null.
  let waits: Record<TaskWaitCause, number> | null = null;
  const listed = run(process.execPath, [join(pluginFolder(), 'watcher', 'tasks.mts'), '--json', '--since', from], { maxBuffer: 2 ** 30 });
  try {
    if (listed.status !== 0) throw new Error(listed.stderr.split('\n')[0] || `exit status ${listed.status}`);
    const ended = (JSON.parse(listed.stdout) as { end: string | null; waits: Record<TaskWaitCause, number> }[]).filter((t) => t.end !== null);
    waits = Object.fromEntries(CAUSES.map((c) => [c, Math.round(ended.reduce((s, t) => s + t.waits[c], 0) * 100) / 100])) as Record<TaskWaitCause, number>;
  } catch (e) { warn(`task waits not read: ${(e as Error).message}`); }

  const inProgressJobs = jobs.map((j) => ({ kind: kindOf(j), repo: j.repo, numbers: numbersOf(j), titles: numbersOf(j).map((n) => lookup(j.repo, n)?.title ?? ''), ...(j.schedule ? { schedule: j.schedule } : {}), ...(j.alerts ? { alerts: j.alerts } : {}), sessionProvider: j.sessionProvider, branch: j.branch, worktree: j.worktree, started: j.started, status: j.status, job: j.job, metrics: j.metrics, active: j.active, waits: j.waits, lastProgress: j.lastProgress }));
  // Once it was read, a hold on an issue or pull request that is no longer open, or on a default branch no longer red, is over; one
  // not read (deleted or transferred too) keeps its hold.
  const heads = new Map(reds.map((repo, k) => [repo.toLowerCase(), value(headRead[k])]));
  const over = (l: Note) => {
    const item = itemOf(l.key), red = redRepo(l);
    if (item) { const read = lookup(item.repo, item.n); return read !== undefined && read.state !== 'OPEN'; }
    const head = heads.get((red ?? '').toLowerCase());
    return head !== undefined && !['FAILURE', 'ERROR'].includes(head?.head?.state ?? '');
  };
  const held = holds.filter((l) => !over(l)).map((l) => ({ at: l.key, time: l.at, reason: current.get(l.key.toLowerCase()) ?? l.text }));
  // Once it was read, an issue no longer open is no longer ready; blocks, the open issues it blocks: null while not read.
  const blocking = new Map(readyItems.map((i, k) => [`${i.repo}#${i.number}`.toLowerCase(), value(blockRead[k])]));
  const ready = board.map((b) => ({ repo: b.repo, read: b.read, issues: b.issues.flatMap((i) => {
    const found = lookup(b.repo, i.number);
    if (found !== undefined && found.state !== 'OPEN') return [];
    return [{ ...i, blocks: blocking.get(`${b.repo}#${i.number}`.toLowerCase())?.filter((x) => x.state === 'OPEN').length ?? null }];
  }) }));
  return { since: from, health, limits: (s['scopes'] as Scope[] | undefined) ?? [], waits, inProgress: inProgressJobs, pullRequests, merged, held, ready, next: order.slice(0, 10) };
}

function printOverview(o: Overview) {
  const h = o.health;
  console.log(`watcher: ${h.running ? `running, process ${h.pid}` : 'not running'}; last poll ${h.polled ? `${ago(h.polled)} ago (${h.polled})` : 'never'}`);
  console.log(`last end: ${h.ended === null ? 'none logged' : printable(h.ended)}`);
  console.log(`session ${h.sessionProvider}, maxWorkers ${h.maxWorkers}, ${o.inProgress.length} in progress`);
  if (h.permissions) console.log(`permissions: ${h.permissions}`);
  // The tasks ended since o.since, as the merged section's.
  console.log(`ops waits: ${o.waits === null ? 'not read' : CAUSES.map((c) => `${c} ${o.waits![c]}h`).join(', ')}`);
  const section = (title: string, rows: unknown[], text: () => string) => console.log(`\n${title} (${rows.length})${rows.length ? `\n${text()}` : ''}`);
  const limits = o.limits.map((l) => [l.name, `${l.workers}${l.maxWorkers === undefined ? '' : `/${l.maxWorkers}`}`, `${l.open}+${l.starting}/${l.maxOpenPullRequests}`]);
  section('Limits: workers, open pull requests + starting ones', limits, () => table(['SCOPE', 'WORKERS', 'OPEN'], limits, 0));
  const work = o.inProgress.map((j) => [j.kind, j.sessionProvider, ago(j.started), j.status, usage(j), `${j.repo}${j.numbers.map((n) => ` #${n}`).join('')}`]);
  section('In progress', work, () => table(['KIND', 'SESSION', 'AGE', 'STATUS', 'USAGE', 'WHAT'], work, 5, o.inProgress.map((j) => [j.schedule, ...(j.alerts ?? []).map((a) => `alert ${a}`), ...j.titles].filter(Boolean).join('; '))));
  const prs = o.pullRequests.map((p) => [`${p.repo}#${p.number}`, p.checks, p.mergeState, String(p.followUps ?? '?'), p.title, p.url]);
  section('Open pull requests', prs, () => table(['PR', 'CHECKS', 'MERGE', 'FU', 'TITLE', 'URL'], prs, 4, o.pullRequests.map((p) => (p.capped ? `${p.needsOwner}; to go on: cedarloom cap ${p.repo}#${p.number} ${p.cap === 'tokens' ? '<tokens|x2|unlimited>' : '<x2|unlimited>'}` : p.needsOwner ?? p.watcher ?? ''))));
  const merged = o.merged.map((p) => [`${p.repo}#${p.number}`, `${ago(p.mergedAt)} ago`, p.title, p.url]);
  section(`Merged since ${o.since}`, merged, () => table(['PR', 'MERGED', 'TITLE', 'URL'], merged, 2));
  const held = o.held.map((l) => [`${ago(l.time)} ago`, l.at]);
  const ready = o.ready.map((b) => {
    const unread = b.issues.filter((i) => i.blockers === null).length;
    return [b.repo, String(b.issues.length), `${b.issues.filter((i) => i.blockers?.length).length}${unread ? ` (${unread} not read)` : ''}`, `${ago(b.read)} ago`];
  });
  section('Ready issues: ready, blocked by an open issue', ready, () => table(['REPOSITORY', 'READY', 'BLOCKED', 'READ'], ready, 0));
  section('Held starts', held, () => table(['SINCE', 'WHERE'], held, 1, o.held.map((l) => l.reason)));
  section('Next starts, the first 10 of the last poll', o.next, () => startTable(o.next));
}

type AgentName = 'claude-code' | 'codex' | 'antigravity' | 'opencode';
// A row of config compare: CedarLoom's suggested value of an agent's key, the machine's, and for a difference the fix. missing: a
// value is not set or not read (null), or the agent is not installed.
type Row = { agent: AgentName; key: string; suggested: unknown; actual: unknown; state: 'match' | 'differs' | 'missing'; fix?: string };
const compared = (agent: AgentName, key: string, suggested: unknown, actual: unknown, fix: string): Row => {
  const state = suggested === null || actual === null ? 'missing' : JSON.stringify(suggested) === JSON.stringify(actual) ? 'match' : 'differs';
  return { agent, key, suggested, actual, state, ...(state === 'match' ? {} : { fix }) };
};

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

const readJson = (file: string): unknown => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return undefined; } };
const versionText = (text: string) => versionOf(text)?.join('.') ?? null;

// Each agent's CedarLoom config beside the suggested one, read only: the plugin's version against the latest release, its source,
// whether it and its hooks are on, the features and each model role as the config loader resolves them for this folder. The release,
// the Codex trust check and the loaders run at once; each installed agent's rows wait for the reads they need.
async function compare(): Promise<{ rows: Row[]; folders: Partial<Record<AgentName, string>> }> {
  const rows: Row[] = [];
  const agentRows: Promise<Row[]>[] = [];
  // Each installed agent's plugin folder, in the order of the agents below.
  const folders: Partial<Record<AgentName, string>> = {};
  const releasing = releasedTag(15_000).then((tag) => {
    const latest = versionText(tag);
    return { latest, versionFix: (fix: string) => (latest === null ? `latest release not read: no version in ${JSON.stringify(tag)}` : fix) };
  }, (e: unknown) => ({ latest: null, versionFix: () => `latest release not read: ${(e as Error).message}` }));
  const absent = (agent: AgentName, fix: string) => rows.push({ agent, key: 'installed', suggested: true, actual: false, state: 'missing', fix });
  const installedAgents: AgentName[] = [];
  const active = pluginAgent();
  // cedarloom update brings every installed host plugin and the command to the npm version.
  const updateFix = () => 'cedarloom update';
  const sourceMatches = (actual: string | null) => actual !== null && (actual === SOURCE || new RegExp(`^${REPO_SOURCE.replace('/', '\\/')}#v\\d+\\.\\d+\\.\\d+$`).test(actual));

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
    const checking = started(process.execPath, [join(installOf(active)?.folder ?? folders.codex, 'providers', 'agent', 'codex.mts')], { timeout: 30_000, killSignal: 'SIGKILL' });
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
  if (openFolder === undefined) absent('opencode', `git clone --branch stable https://github.com/${SOURCE.split('#')[0]}.git <folder>/cedarloom && node <folder>/cedarloom/plugins/${PLUGIN}/opencode/install.mts, then add "<folder>/cedarloom/plugins/${PLUGIN}" to plugins in ${openFile}`);
  else {
    installedAgents.push('opencode');
    folders.opencode = openFolder;
    const matches = (pattern: string) => pattern === '*' || pattern === PLUGIN || (pattern.endsWith('.*') && PLUGIN.startsWith(pattern.slice(0, -1)));
    let on = true;
    for (const e of entries.slice(at + 1)) if (typeof e === 'string' && entryFolder(e) === undefined && matches(e.replace(/^-/, ''))) on = !e.startsWith('-');
    const version = (readJson(join(openFolder, 'package.json')) as Doc)['version'];
    agentRows.push(releasing.then(({ latest, versionFix }) => [
      compared('opencode', 'installed', true, true, ''),
      compared('opencode', 'version', latest, typeof version === 'string' ? version : null, versionFix(`git -C ${quoted(openFolder)} pull && node ${quoted(join(openFolder, 'opencode', 'install.mts'))}`)),
      compared('opencode', 'enabled', true, on, `add "${PLUGIN}" after the last "-" entry that matches it in plugins in ${openFile}`),
    ]));
  }

  // The folder of the plugin agent's install, else the first agent's, whose config loader resolves the features and model roles.
  const loader = folders[active === 'claude' ? 'claude-code' : active] ?? Object.values(folders)[0];
  const loaderFile = loader && (loaderOf(loader) ?? new Error(`config not read: ${join(loader, 'hooks', 'claude-code.json')} names no config loader`));
  type Resolved = { files: Record<string, string>; grades: Record<string, Record<string, Doc>>; models: Record<'build' | 'light', Doc> & { review: Doc[] }; verifier: Doc; features: Record<string, boolean> };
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
  // repos section (files.local names it as <user config> repos["<owner/repo>"]), else the user config.
  const projectFile = actual.files['project'];
  const localRepo = /repos\[(".*")\]$/.exec(actual.files['local'] ?? '')?.[1];
  const featureFix = (key: string, on: boolean) => {
    const setIn = (doc: unknown) => isObject(doc) && isObject(doc['features']) && typeof doc['features'][key] === 'boolean';
    if (projectFile && setIn(readJson(projectFile))) return `edit features.${key} in ${projectFile}`;
    const repo = localRepo === undefined ? undefined : String(JSON.parse(localRepo));
    const repos = (readJson(userFile()) as { repos?: Doc } | undefined)?.repos;
    if (repo !== undefined && setIn(repos?.[repo])) return `cedarloom config set --scope local features.${key} ${on}`;
    return `cedarloom config set features.${key} ${on}`;
  };
  for (const agent of installedAgents) {
    for (const [key, on] of Object.entries(suggested.features)) rows.push(compared(agent, `features.${key}`, on, actual.features[key] ?? null, featureFix(key, on)));
    // OpenCode's defaults hold no grade row and setup proposes no roles on it, so its roles have no suggestion to compare.
    if (agent === 'opencode') continue;
    // A candidate's model and effort; a graded role's row on the agent, else its first candidate there, else the agent's default, as the
    // loader's session line names build and light; for a graded reviewer, the row on the agent, without the usage room pick.
    const model = (c: Doc | undefined) => (c ? [c['model'], c['effort']].filter(Boolean).join(' ') : 'default');
    const own = agent === 'claude-code' ? 'claude' : agent;
    const pair = (r: Resolved, v: Doc) => model((typeof v['grade'] === 'string' ? r.grades[own]?.[v['grade']] : undefined) ?? (v['candidates'] as Doc[]).find((c) => c['agent'] === own));
    // Each reviewer as its grade and row on the agent, its candidate list in order, or a command by its text.
    const reviewers = (r: Resolved) => r.models.review.map((v) => (v['command'] !== undefined ? `command ${String(v['command'])}` : typeof v['grade'] === 'string' ? `${v['grade']} ${pair(r, v)}` : (v['candidates'] as Doc[]).map((c) => [c['agent'], c['model'], c['effort']].filter(Boolean).join(' ')).join(' or '))).join('; ');
    const verifier = (r: Resolved) => (agent === 'claude-code' ? model(r.verifier) : 'default');
    // A default role differs only by the user config's row of its grade.
    const fix = (role: string, v: Doc | undefined) => {
      const layer = v?.['layer'];
      if (layer === 'user') return `cedarloom config set models.${role} null`;
      if ((layer === 'default' || layer === undefined) && typeof v?.['grade'] === 'string') return `cedarloom config set grades.${own}.${v['grade']} null`;
      return `edit models.${role} in ${actual.files[String(layer)] ?? 'the layer cedarloom config show names'}`;
    };
    for (const role of ['build', 'light'] as const) rows.push(compared(agent, `models.${role}`, pair(suggested, suggested.models[role]), pair(actual, actual.models[role]), fix(role, actual.models[role])));
    rows.push(compared(agent, 'models.review', reviewers(suggested), reviewers(actual), fix('review', actual.models.review.find((r) => r['layer'] !== 'default') ?? actual.models.review[0])));
    rows.push(compared(agent, 'verifier', verifier(suggested), verifier(actual), 'follows models.review: its strongest Claude candidate'));
  }
  const order: AgentName[] = ['claude-code', 'codex', 'antigravity', 'opencode'];
  return { rows: rows.sort((a, b) => order.indexOf(a.agent) - order.indexOf(b.agent)), folders };
}

// The forbidden call doctor plants in the guard's input.
const PLANTED = 'gh pr merge 1 --squash';
type HookEntry = { matcher?: string; hooks?: HookEntry[]; command?: string; args?: string[] };
// The hooks agent runs at a session's startup and before its shell tool, as argvs from the plugin's hook file in folder, with the
// folder each runs in and the shell tool's name.
function hooksOf(agent: AgentName, folder: string): { event: string; argv: string[]; cwd: string; tool: string }[] {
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
    .map((h) => ({ event, cwd, tool, argv: h.args ? [program(h.command ?? ''), ...h.args.map((a) => a.replaceAll('${CLAUDE_PLUGIN_ROOT}', folder))] : ['/bin/sh', '-c', h.command ?? ''] }));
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
      await Promise.all(hooks.map(async ({ event, argv: [file = '', ...args], cwd, tool }, i) => {
        if (event !== step) return;
        const input = agent === 'antigravity'
          ? { hookEventName: event, cwd: process.cwd(), ...(event === 'PreToolUse' ? { toolCall: { name: tool, args: { CommandLine: PLANTED } } } : {}) }
          : { hook_event_name: event, session_id: 'cedarloom-doctor', cwd: process.cwd(), ...(event === 'PreToolUse' ? { tool_name: tool, tool_input: { command: PLANTED }, permission_mode: 'default' } : { source: 'startup' }) };
        outs[i] = await started(file, args, { cwd, env, input: JSON.stringify(input), timeout: 30_000, killSignal: 'SIGKILL' });
      }));
    }
    for (const [i, { event, argv: [file = '', ...args] }] of hooks.entries()) {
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

// Above report.mts's own two calls of 10 minutes each and its GitHub reads of at most 2 minutes, so a stalled scan ends with its message there.
// The output goes straight to this process's own: the report's data runs to megabytes, past any buffer.
const REPORT_LIMITS: SpawnSyncOptions = { timeout: 1_440_000, killSignal: 'SIGKILL', stdio: ['ignore', 'inherit', 'pipe'] };
// The usage table of scan.mts, or with --json the data report.mts prints, with its warnings; a refusal or timeout exits 1.
function usageReport(c: Extract<Command, { name: 'report' }>) {
  const args = [`--since=${c.since}`, ...(c.agent === undefined ? [] : [`--agent=${c.agent}`]), ...(c.project === undefined ? [] : [`--project=${c.project}`]), ...(c.hashProjects ? ['--hash-projects'] : [])];
  const script = c.json ? 'report.mts' : 'scan.mts';
  const out = run(process.execPath, [join(pluginFolder(), 'monitor', script), ...args], REPORT_LIMITS);
  if (out.status !== 0) throw new Error(out.stderr || `${script} failed`);
  if (out.stderr) console.error(out.stderr);
}

type UsageWindow = { pct: number; resetsAt: string | null };
type UsageDoc = { agents: { agent: string; readAt: string; accounts: { account: number; fiveHour: UsageWindow; sevenDay: UsageWindow; lines: { fiveHour: number; weekly: number; from: string } }[] }[] };
// The plugin's watcher/usage-report.mts: its JSON, or one row per account.
function usageCommand(json: boolean) {
  const out = run(process.execPath, [join(pluginFolder(), 'watcher', 'usage-report.mts')]);
  if (out.status !== 0) throw new Error(out.stderr || 'the usage report failed');
  if (json) return process.stdout.write(out.stdout);
  const { agents } = JSON.parse(out.stdout) as UsageDoc;
  if (!agents.length) return console.log('no usage reading kept yet: the watcher keeps one per agent at its capacity check before a start');
  const time = (iso: string | null) => (iso === null ? '-' : `${iso.slice(0, 16).replace('T', ' ')}Z`);
  const rows = agents.flatMap((h) => h.accounts.map((a) => [h.agent, String(a.account), `${Math.round(a.fiveHour.pct)}%`, time(a.fiveHour.resetsAt), `${Math.round(a.sevenDay.pct)}%`, time(a.sevenDay.resetsAt), `${a.lines.fiveHour}/${a.lines.weekly}% ${a.lines.from}`, time(h.readAt)]));
  console.log(table(['AGENT', 'ACCOUNT', '5-HOUR', 'RESET', '7-DAY', 'RESET', 'LINES', 'READ'], rows, 6, [], 120));
}

async function main(c: Command) {
  switch (c.name) {
    case 'help': return console.log(`${USAGE}\n\n${agentLine()}`);
    case 'version': return console.log(VERSION);
    case 'start': return start(c.debug);
    case 'stop': allowMismatch(); return stop();
    case 'status': return status(c.json);
    // Claude Code shows stdout only after exit status 0: a status line that fails says why there instead of going blank.
    case 'statusline': try { return statusLine(); } catch (e) { return console.log(`cedarloom: ${(e as Error).message.split('\n')[0]}`); }
    case 'list': return list(c.json);
    case 'resources': return resources(c.json, c.since);
    case 'cap': return cap(c.task, c.value);
    case 'take': case 'release': return take(c.name, c.task);
    case 'ready': return ready(c.issue);
    case 'answer': return answer(c);
    case 'ready-check': {
      const out = run(process.execPath, [join(pluginFolder(), 'skills', 'workflow', 'scripts', 'text.mts'), 'ready', c.file, ...(c.redFirst ? ['--red-first'] : [])], { stdio: 'inherit', windowsHide: true });
      if (out.stderr) console.error(out.stderr);
      process.exitCode = out.status;
      return;
    }
    case 'issue new': return issueNew(c.repo, c.file);
    case 'issue': {
      const out = run(process.execPath, [join(pluginFolder(), 'providers', 'issues', 'issue.mts'), ...c.args], { stdio: 'inherit', windowsHide: true });
      if (out.stderr) console.error(out.stderr);
      process.exitCode = out.status;
      return;
    }
    case 'kaizen improve': {
      const out = run(process.execPath, [join(pluginFolder(), 'monitor', 'improve.mts'), ...c.args], { stdio: 'inherit', windowsHide: true });
      if (out.stderr) console.error(out.stderr);
      process.exitCode = out.status;
      return;
    }
    case 'logs': return logs(c.follow, c.lines);
    case 'logs json': {
      const out = run(process.execPath, [join(pluginFolder(), 'watcher', 'cedarloom.mts'), 'logs', ...c.args], { maxBuffer: 2 ** 30 });
      if (out.status !== 0) throw new Error(out.stderr || 'the watcher\'s logs failed');
      return console.log(JSON.stringify(JSON.parse(out.stdout), null, 2));
    }
    case 'poll': return console.log(`watcher: ${String(watcher('poll')['watcher'])}`);
    case 'update': allowMismatch(); return update();
    case 'doctor': allowMismatch(); if (await doctor(c.json)) process.exitCode = 1; return;
    case 'usage': return usageCommand(c.json);
    case 'clean': {
      const out = await watcherAsync<{ rows?: CleanRow[]; watcher?: string }>('clean', ...(c.dryRun ? ['--dry-run'] : []));
      if (c.json) return console.log(JSON.stringify(out, null, 2));
      if (!out.rows) return console.log(`cleanup requested: the watcher ${out.watcher ?? 'was not woken'}`);
      if (!out.rows.length) return console.log('no job folders');
      return console.log(table(['JOB', 'REPOSITORY', 'PR', 'AGE', 'SIZE', 'VERDICT'], out.rows.map((r) => [r.job.slice(0, 8), r.repo ?? '-', r.pr === null ? '-' : `#${r.pr}`, `${r.age}d`, r.bytes === null ? '?' : gib(r.bytes), r.verdict]), 1, out.rows.map((r) => r.reason)));
    }
    case 'mishaps': {
      const out = run(process.execPath, [join(pluginFolder(), 'monitor', 'mishap.mts'), 'list', ...(c.json ? ['--json'] : [])], { maxBuffer: 2 ** 30 });
      if (out.status !== 0) throw new Error(out.stderr || 'the mishap list failed');
      return process.stdout.write(out.stdout);
    }
    case 'todo': return todo(c);
    case 'merge steps': return mergeSteps();
    case 'watch list': return watchList(c.json);
    case 'report': return usageReport(c);
    // The plugin's lint prints its findings and exits 0, 1 on an error or 2 on a usage error; its status is this command's.
    case 'lint': {
      const out = run(process.execPath, [join(pluginFolder(), 'lint.mts'), c.path, ...(c.json ? ['--json'] : [])], { maxBuffer: 2 ** 30 });
      process.stdout.write(out.stdout);
      if (out.stderr) console.error(out.stderr);
      process.exitCode = out.status;
      return;
    }
    // The plugin's bench prints its progress and the matrix as it goes; its status is this command's.
    case 'bench run': {
      const out = run(process.execPath, [join(pluginFolder(), 'bench', 'bench.mts'), 'run', ...(c.suite === undefined ? [] : [c.suite]), ...(c.k === undefined ? [] : ['--k', String(c.k)]), ...(c.split === undefined ? [] : ['--split', c.split]), ...(c.compare === undefined ? [] : ['--compare', c.compare])], { stdio: 'inherit' });
      process.exitCode = out.status;
      return;
    }
    case 'bench': {
      const out = run(process.execPath, [join(pluginFolder(), 'bench', 'bench.mts'), ...c.args], { stdio: 'inherit' });
      process.exitCode = out.status;
      return;
    }
    case 'ext': {
      const out = run(process.execPath, [join(pluginFolder(), 'extensions', 'ext.mts'), ...c.args], { stdio: 'inherit' });
      process.exitCode = out.status;
      return;
    }
    case 'backlog': {
      const out = run(process.execPath, [join(pluginFolder(), 'watcher', 'backlog.mts'), ...c.args], { stdio: 'inherit', windowsHide: true });
      if (out.stderr) console.error(out.stderr);
      process.exitCode = out.status;
      return;
    }
    case 'proposals': {
      const out = run(process.execPath, [join(pluginFolder(), 'watcher', 'proposals.mts'), ...c.args], { stdio: 'inherit', windowsHide: true });
      if (out.stderr) console.error(out.stderr);
      process.exitCode = out.status;
      return;
    }
    case 'tasks': case 'choices': {
      const out = run(process.execPath, [join(pluginFolder(), 'watcher', `${c.name}.mts`), ...c.args], { maxBuffer: 2 ** 30 });
      if (out.status !== 0) throw new Error(out.stderr || `the watcher's ${c.name} failed`);
      return process.stdout.write(out.stdout);
    }
    case 'measures': {
      const out = run(process.execPath, [join(pluginFolder(), 'monitor', 'kaizen.mts'), ...c.args], { maxBuffer: 2 ** 30 });
      if (out.status !== 0) throw new Error(out.stderr || 'the kaizen script failed');
      return c.json ? process.stdout.write(out.stdout) : printMeasures(JSON.parse(out.stdout) as Doc | Doc[], c.args.includes('--rows'));
    }
    case 'scores': {
      const out = run(process.execPath, [join(pluginFolder(), 'monitor', 'score.mts'), 'report', ...c.args], { maxBuffer: 2 ** 30 });
      if (out.status !== 0) throw new Error(out.stderr || 'the score script failed');
      return c.json ? process.stdout.write(out.stdout) : printScores(JSON.parse(out.stdout) as ScoreReport);
    }
    case 'score': {
      const out = run(process.execPath, [join(pluginFolder(), 'monitor', 'score.mts'), '--task', c.target, ...(c.dryRun ? ['--dry-run'] : [])], { maxBuffer: 2 ** 30 });
      if (out.status !== 0) throw new Error(out.stderr || 'the score script failed');
      // A judge call that failed is logged and skipped: its line goes on.
      process.stderr.write(out.stderr);
      if (c.json) return process.stdout.write(out.stdout);
      const answer = JSON.parse(out.stdout) as { jobs?: { job: string | null; scorers: string[]; tokens: number }[]; tokens?: number; rows?: { job: string | null; scorer: string; label: string; score: number; passed: boolean; reason: string }[] };
      if (answer.jobs) {
        for (const j of answer.jobs) console.log(printable(`${j.job ?? 'session'}: ${j.scorers.join(', ')} (about ${j.tokens} tokens)`));
        return console.log(`${answer.jobs.length ? `about ${answer.tokens ?? 0} input tokens in all` : 'nothing to grade'}: a dry run, no judge call`);
      }
      for (const r of answer.rows ?? []) console.log(printable(`${r.job ?? 'session'}: ${r.scorer} ${r.label} (${r.score}${r.passed ? ', passed' : ''}): ${r.reason}`));
      return answer.rows?.length ? undefined : console.log('nothing graded: no job of the task was due, or each judge call failed (see the lines above)');
    }
    case 'improvements': {
      const out = run(process.execPath, [join(pluginFolder(), 'monitor', 'improve.mts'), 'report', ...c.args], { maxBuffer: 2 ** 30 });
      if (out.status !== 0) throw new Error(out.stderr || 'the improve script failed');
      return c.json ? process.stdout.write(out.stdout) : printImprovements(JSON.parse(out.stdout) as Improvements);
    }
    case 'overview': {
      const o = await overview(c.since);
      return c.json ? console.log(JSON.stringify(o, null, 2)) : printOverview(o);
    }
    case 'config show': {
      const out = run(process.execPath, [loaderPath(), process.cwd(), ...(c.json ? ['--json'] : [])], { stdio: 'inherit' });
      process.exitCode = out.status;
      return;
    }
    case 'config schema': {
      const out = run(process.execPath, [loaderPath(), '--schema'], { stdio: 'inherit' });
      process.exitCode = out.status;
      return;
    }
    case 'capabilities': {
      const out = run(process.execPath, [loaderPath(), process.cwd(), '--capabilities'], { stdio: 'inherit', timeout: 15_000, killSignal: 'SIGKILL', windowsHide: true });
      if (out.stderr) console.error(out.stderr);
      process.exitCode = out.status;
      return;
    }
    case 'config compare': return console.log(JSON.stringify({ rows: (await compare()).rows }, null, 2));
    case 'setup': return setupCommand(c);
    case 'queue': case 'queue add': case 'queue move': case 'queue remove': return queue(c);
    default: return write(c);
  }
}

// Compared as real paths: npm links the command to this file.
const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  try {
    await main(parse(process.argv.slice(2)));
  } catch (e) {
    console.error(e instanceof Usage ? `${e.message}\n\n${USAGE}` : (e as Error).message);
    process.exitCode = e instanceof Usage ? 2 : 1;
  }
}

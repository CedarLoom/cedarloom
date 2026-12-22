#!/usr/bin/env node
// The cedarloom command (cli/README.md): runs the watcher and the config loader of the installed CedarLoom plugin as child
// processes from its install folder, and edits the user config. Its modules import no plugin code and keep no state of their own
// but doctor's cache of the CedarLoom Directory's data and of the day's usage scan (doctor.mts), the status line's counts and the
// head repository of each run todo read (todo.mts).
import { spawn, type SpawnSyncOptions } from 'node:child_process';
import { chmodSync, closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { writeFileAtomic } from './atomic.mts';
import { changeOf, type ConfigChange, record } from './actions.mts';
import { run, runLine } from './process.mts';
import { AGENTS, type Command, type Doc, edit, isObject, keyOf, parse, REPO, same, Usage, USAGE } from './command.mts';
import { agentIn, agentLine, allowMismatch, agySkillsInstall, below, claudeExtraMarketplaceFile, claudeHasKnownMarketplace, claudeLoadErrors, claudeMarketplaceLocation, claudeUserMarketplaceRef, configIn, configsOf, host, hostEach, installedList, installOf, type Labels, labelsFor, labelsOf, loaderPath, MARKETPLACE, missingFile, onPath, PACKAGE, PLUGIN, PLUGIN_AGENTS, pluginAgent, type PluginAgent, pluginFolder, pluginInstall, readSkillsPin, REPO_SOURCE, repoConfigOf, type Resolved, resolved, resolving, type SkillsPin, skillsTag, stateFolder, userFile, VERSION, versionOf, watcher, watcherAsync, pluginScript, configuredHosts } from './plugin.mts';
import { allGreen, cedarloomFile, cedarloomFiles, endedByUpdate, GOOD, labelled, type Listed, mergeSteps, type Note, openSteps, ownerRepositories, type PrCheck, printable, PUSH, readPolledPulls, releasedTag, todo, warn, watched, watchedRepos, watcherNotes } from './todo.mts';
import { agySkillsInstalled, codexSkillsInstalled, compare, copilotSkillsInstalled, doctor, extensionFindings, gib, LIMITS, readJson, real } from './doctor.mts';
function claudeSkillsInstalled(pin: SkillsPin): boolean {
  const records = (readJson(installedList()) as { plugins?: Record<string, unknown[]> } | undefined)?.plugins ?? {};
  return Object.hasOwn(records, `${pin.bundle}@${pin.marketplace}`);
}
// Changes the config file of c's scope (the user config for any other command or a list of them, as setup writes) by c, after the
// watcher's own loader accepted the result, through a temporary file and a rename, config set and setup keeping the file it replaces
// as <file>.bak, and wakes a running watcher so it reads it.
// planned: for setup, the user config's bytes its plan was made from, null for none.
let configChange: ConfigChange | undefined;
function write(c: Command | Command[], planned?: Buffer | null, quiet = false) {
  const one = Array.isArray(c) ? undefined : c;
  const scope = one?.name === 'config set' ? one.scope : 'user';
  // The repository here: the owner and local scopes' section, and the layers a project value is checked over.
  const repo = scope === 'user' ? null : repoHere();
  if ((scope === 'local' || scope === 'owner') && !repo) throw new Error(`--scope ${scope}: no origin here names a supported repository`);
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
  // The local scope writes the repository's repos section, the owner scope its owner's owners section, each found ignoring case.
  const sectionOf = (name: 'repos' | 'owners', key: string) => [name, keyOf(isObject(doc[name]) ? doc[name] : {}, key)];
  const section = repo && scope === 'local' ? sectionOf('repos', repo) : repo && scope === 'owner' ? sectionOf('owners', repo.split('/')[0]!) : [];
  // edit changes doc in place.
  const before = structuredClone(doc);
  let edited: Doc;
  try { edited = edit(doc, one?.name === 'config set' && section.length ? { ...one, key: [...section, ...one.key] } : c); } catch (e) { throw new Error(`${file}: ${(e as Error).message}`); }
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
    const loaded = () => (scope === 'project'
      ? run(process.execPath, [loader, '--repository', candidate, ...named, '--json'], { cwd: check })
      : run(process.execPath, [loader, ...(scope === 'local' || scope === 'owner' ? ['--repository', join(process.cwd(), 'cedarloom.json')] : []), ...named, '--json'], { cwd: check, env: { ...process.env, XDG_CONFIG_HOME: check } }));
    const out = loaded();
    if (out.status !== 0) {
      // A write that repairs a config already refused goes through: it takes a refusal away and adds none, or removes a key, which
      // can show the refusal of a later check.
      const refusals = (stderr: string) => stderr.replaceAll(candidate, file).split('\n').filter(Boolean);
      const now = refusals(out.stderr);
      let before: string[] = [];
      if (old) {
        writeFileSync(candidate, old.bytes);
        const was = loaded();
        if (was.status !== 0) before = refusals(was.stderr);
      }
      const removes = one?.name === 'config set' && one.value === null;
      if (!before.some((line) => !now.includes(line)) || (!removes && now.some((line) => !before.includes(line)))) throw new Error(`not written: the loader refuses the result:\n${now.join('\n')}`);
      console.error(`warning: ${file}: still refused:\n${now.join('\n')}`);
    } else {
      // A project key this plugin version does not know is written, as a newer version's may be, and named.
      const { ignored } = JSON.parse(out.stdout) as { ignored: string[] };
      if (ignored.length) console.error(`warning: ${file}: keys this plugin version does not know, ignored: ${ignored.join(', ')}`);
    }
  } finally {
    rmSync(check, { recursive: true, force: true });
  }
  // Onto a link's target, so a linked user config (dotfiles, say) stays a link. The project config is replaced in place, so a link
  // the clone holds there is replaced, not followed.
  let target = file;
  if (scope !== 'project') try { target = realpathSync(file); } catch { mkdirSync(dirname(file), { recursive: true, mode: 0o700 }); }
  // config set and setup keep the file they replace, as read above, beside it with its mode; a crash leaves the older backup whole.
  // The new file keeps that mode too, so a config the user made private (it can hold tokens and a signing key) stays private; a
  // user config written for the first time is the user's alone, in a folder created for them alone.
  const backup = (!one || one.name === 'config set') && old ? `${target}.bak` : undefined;
  if (backup && old) writeFileAtomic(backup, old.bytes, old.mode);
  writeFileAtomic(target, next, old?.mode ?? (scope === 'project' ? undefined : 0o600));
  configChange = changeOf(scope, c, before, edited, section, repo);
  if (!quiet) {
    console.log(`written: ${file}`);
    if (backup) console.log(`backup: ${backup}`);
  }
  wake(quiet ? () => undefined : console.log);
}

// triggers events: the plugin's event catalog for the folder here, with the repository's labels for the label fields. labels is null
// with no repository, an issues provider that keeps no label list (null from labelNames) or a failed read, whose error labelsError names.
async function triggerEvents(json: boolean) {
  const out = run(process.execPath, [pluginScript('packages/watcher/src/triggers-cli.mts'), 'events', '--json']);
  if (out.status !== 0) throw new Error(out.stderr.trimEnd() || `the watcher's triggers events failed with exit status ${out.status}`);
  const doc = JSON.parse(out.stdout) as { repo: string | null; events: { name: string; category: string; description: string; supported: boolean; unsupportedReason: string | null }[] };
  let labels: string[] | null = null, labelsError: string | null = null;
  if (doc.repo) try { labels = await host<string[] | null>('issues', 'labelNames', doc.repo, doc.repo); } catch (e) { labelsError = (e as Error).message; }
  if (json) return console.log(JSON.stringify({ ...doc, labels, labelsError }));
  for (const e of doc.events) console.log(`${e.name} (${e.category}): ${e.description}${e.supported ? '' : ` [${e.unsupportedReason ?? 'unsupported'}]`}`);
  console.log(printable(labelsError ? `labels: not read, ${labelsError}` : `labels: ${labels !== null ? labels.join(', ') || 'none' : doc.repo ? 'the issues provider keeps no label list' : 'no repository here'}`));
}

// The repository here, as the loader finds it from origin; null without one. Where the config here is refused, it is read again
// without the user config, so the command that repairs that one still names the repository.
function repoHere(): string | null {
  const read = (env: NodeJS.ProcessEnv) => run(process.execPath, [loaderPath(), process.cwd(), '--json'], { env });
  let here = read(process.env);
  if (here.status !== 0) {
    const empty = mkdtempSync(join(tmpdir(), 'cedarloom-'));
    try {
      const alone = read({ ...process.env, XDG_CONFIG_HOME: empty });
      if (alone.status === 0) here = alone;
    } finally { rmSync(empty, { recursive: true, force: true }); }
  }
  if (here.status !== 0) throw new Error(`not written: the config here is refused, fix it first:\n${here.stderr}`);
  const { repo } = JSON.parse(here.stdout) as { repo?: string | null };
  if (repo === undefined) throw new Error('the installed plugin names no repository here; update both to one version: cedarloom update');
  return repo;
}

// The entries over the user config's trigger name that the loader would refuse once its definition goes: each owner's and
// repository's section in the user config, and the project config of the folder here; with login, only the sections of that
// owner's repositories, whose definition an owner section may hold. Other clones' project configs cannot be seen from here.
function triggerOverrides(name: string, login?: string): string[] {
  const sets = (doc: unknown) => {
    const triggers = isObject(doc) && isObject(doc['flow']) ? doc['flow']['triggers'] : undefined;
    return isObject(triggers) && Object.hasOwn(triggers, name);
  };
  const user = readJson(userFile());
  const found = (login === undefined ? ['owners', 'repos'] as const : ['repos'] as const).flatMap((section) => {
    const entries = isObject(user) && isObject(user[section]) ? user[section] : {};
    const ofOwner = ([key]: [string, unknown]) => login === undefined || key.toLowerCase().startsWith(`${login.toLowerCase()}/`);
    return Object.entries(entries).filter((entry) => ofOwner(entry) && sets(entry[1])).map(([key]) => `${section}.${key}.flow.triggers.${name} in ${userFile()}`);
  });
  // Only a regular file: a FIFO there would hang the read.
  const project = join(process.cwd(), 'cedarloom.json');
  if (existsSync(project) && lstatSync(project).isFile() && sets(readJson(project))) found.push(`flow.triggers.${name} in ${project}`);
  return found;
}

// Wakes an installed watcher for a poll; the file is written, so a failed wake only delays the change to its next poll.
// log: where its line goes, stderr beside a --json answer.
function wake(log = console.log) {
  if (!pluginInstall()) return;
  try { log(`watcher: ${String(watcher('poll')['watcher'])}`); } catch (e) { console.error(`warning: the watcher was not woken, it reads the change on its next poll: ${(e as Error).message}`); }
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
  let approved: { path: string; agents: string[] | null; items: unknown; labels: unknown; hosts: unknown } | undefined;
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
  const script = (name: string) => pluginScript(`skills/setup/scripts/${name}`);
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

  // Check @cedarloom/skills plugin presence across detected hosts (keeping copilot out of agents.mts).
  const skillsPin = readSkillsPin(pluginFolder());
  if (agents.includes('claude') && !claudeSkillsInstalled(skillsPin)) {
    steps.push(`skills plugin (Claude Code): claude plugin marketplace add ${skillsPin.repo}#${skillsTag(skillsPin)} && claude plugin install ${skillsPin.bundle}@${skillsPin.marketplace} --scope user`);
  }
  if (agents.includes('codex') && !codexSkillsInstalled(skillsPin)) {
    steps.push(`skills plugin (Codex): codex plugin marketplace add ${skillsPin.repo}@${skillsTag(skillsPin)} && codex plugin add ${skillsPin.bundle}@${skillsPin.marketplace}`);
  }
  if (agents.includes('antigravity') && !agySkillsInstalled(skillsPin)) {
    steps.push(`skills plugin (Antigravity): ${agySkillsInstall(skillsTag(skillsPin), skillsPin.repo)}`);
  }
  if (onPath('copilot') && !copilotSkillsInstalled(skillsPin)) {
    steps.push(`skills plugin (Copilot CLI): copilot plugin marketplace add ${skillsPin.repo}#${skillsTag(skillsPin)} && copilot plugin install ${skillsPin.bundle}@${skillsPin.marketplace}`);
  }

  if (cfg.extensions?.length) {
    const extChecks = await extensionFindings(pluginFolder(), cfg.extensions);
    for (const check of extChecks) steps.push(check.text);
  }

  const missing = run(process.execPath, [script('labels.mts'), 'missing', repo], { input: JSON.stringify(await host<string[] | null>('issues', 'labelNames', repo, repo)) });
  if (missing.status !== 0) throw new Error(missing.stderr || 'the setup labels script failed');
  const labels = missing.stdout.split('\n').filter(Boolean);

  console.log(`cedarloom setup: ${repo} in ${c.path}; agents: ${agents.join(', ')}`);
  // The agents with their room and both proposals; write strict's lists with config set.
  console.log(proposal.stdout.slice(0, balanced.index).trimEnd());
  if (items.length) console.log([`user config ${userFile()}:`, ...items.map((i) => `  ${i.name === 'config set' ? `set ${i.key.join('.')} ${JSON.stringify(i.value)}` : `watch add ${repo} ${c.path}`}`)].join('\n'));
  if (labels.length) console.log([`labels to create in ${repo}:`, ...labels.map((l) => `  ${l}`)].join('\n'));
  // The hosts the agents name, once this plan's agents are set, with their CLI and no install of this version: a worker loads its
  // host's own install, which applying brings, as cedarloom update at this version does.
  const agentsSet = items.find((i): i is Extract<Command, { name: 'config set' }> => i.name === 'config set' && i.key.join('.') === 'agents')?.value;
  const named = Array.isArray(agentsSet) ? (Object.keys(PLUGIN_AGENTS) as PluginAgent[]).filter((h) => agentsSet.includes(h)) : configuredHosts();
  const hosts = named.filter((h) => onPath(PLUGIN_AGENTS[h].program) && installOf(h)?.version !== VERSION);
  if (hosts.length) console.log(`plugin to install at ${VERSION} in: ${hosts.map((h) => PLUGIN_AGENTS[h].name).join(', ')}`);
  if (steps.length) console.log(['your steps:', ...steps.map((s) => `  ${s}`)].join('\n'));
  const plan = { path: c.path, agents: c.agents ?? null, items, labels, hosts };
  if (c.plan !== undefined) {
    writeFileSync(c.plan, `${JSON.stringify(plan, null, 2)}\n`);
    console.log(`plan: ${c.plan}; cedarloom setup --apply ${c.plan} applies it while a new plan is the same`);
  }
  // The approved plan applies as it is, without a question, and only while a plan made now is the same: what changed since is the user's to approve.
  const unchanged = approved && JSON.stringify([items, labels, hosts]) === JSON.stringify([approved.items, approved.labels, approved.hosts]);
  if (!items.length && !labels.length && !hosts.length) console.log('nothing to change');
  else if (approved && !unchanged) {
    console.error(`nothing applied: this plan differs from the plan in ${c.apply ?? ''}; approve this one and apply it`);
    process.exitCode = 1;
  } else if (!approved && !c.yes && !process.stdin.isTTY) console.log('nothing applied: no terminal to ask; run it again with --yes to apply this plan');
  else if (approved || c.yes || (await asked('Apply this plan? [y/N] '))) {
    if (items.length) write(items, planned);
    if (hosts.length) {
      const installed = run(process.execPath, [realpathSync(process.argv[1] ?? ''), 'update'], { stdio: 'inherit', env: { ...process.env, [HANDED_ON]: VERSION, [HANDED_HOSTS]: hosts.join(',') } });
      if (installed.status !== 0) process.exitCode = 1;
    }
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

// The watcher's local issue queue (the plugin's packages/watcher/src/queue.mts reads it): queue.json in its state folder, a list of
// issues as owner/repo#number or KEY-number, the first to start first. An edit goes through the watcher's queue command, under the lock its own writes take,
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
  if (!(Array.isArray(list) && list.every((e) => typeof e === 'string'))) throw new Error(`${file}: not a list of issues, fix or remove it first`);
  const entries = list;
  const starts = startOrder();
  const unreached = entries.filter((e) => !starts.some((r) => r.source === 'queue' && r.issue !== null && same(r.issue, e)));
  if (c.json) return console.log(JSON.stringify({ starts, unreached }, null, 2));
  console.log(`Start order of the last poll (${starts.length})${starts.length ? `\n${startTable(starts)}` : ''}`);
  if (unreached.length) console.log(`\nQueued, not reached by the last poll (${unreached.length})\n${unreached.map((e, i) => `${i + 1}. ${printable(e)}`).join('\n')}`);
}

// The batches of the plugin's packages/watcher/src/batch.mts: what its last read of each repository planned, and the groups started by hand, which a start
// or a drop edits under the watcher's lock and wakes it.
type Planned = { issues: number[]; risk: string; flow: string; by: string; files: string[] };
function batch(c: Extract<Command, { name: 'batch' | 'batch start' | 'batch drop' }>) {
  if (c.name !== 'batch') {
    const { hand } = watcher<{ hand: string[][] }>('batch', c.name.slice('batch '.length), ...('issues' in c ? c.issues : [c.issue]));
    console.log(hand.length ? hand.map((g) => `by hand: ${g.map(printable).join(', ')}`).join('\n') : 'by hand: none');
    return wake();
  }
  const out = watcher<{ planned: { repo: string; read: string; batches: Planned[] }[]; hand: string[][] }>('batch');
  if (c.json) return console.log(JSON.stringify(out, null, 2));
  const rows = out.planned.flatMap((p) => p.batches.map((b) => `${printable(p.repo)}: ${b.issues.map((n) => `#${n}`).join(', ')} (${b.risk}, ${b.flow}, ${printable(b.by)}, ${b.files.length} files)`));
  console.log(`Planned batches at the last read (${rows.length})${rows.length ? `\n${rows.join('\n')}` : ''}`);
  if (out.hand.length) console.log(`\nStarted by hand (${out.hand.length})\n${out.hand.map((g) => g.map(printable).join(', ')).join('\n')}`);
}

// A row of order.json, which the watcher writes on each poll (startAll in the plugin's packages/watcher/src/starts.mts): its starts in the start
// order, each held with its reason or null when it started; source queue marks the local queue's entries; issue, a ready start's issue
// as the queue writes it (owner/repo#12, PROJ-12), else null.
type StartRow = { class: string; source: string; repo: string; number: number | null; issue: string | null; title: string; priority: string; held: string | null };
function startOrder(): StartRow[] {
  const file = join(stateFolder(), 'order.json');
  let rows: unknown = [];
  try { rows = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`${file}: not read: ${(e as Error).message}`); }
  const text = (v: unknown) => typeof v === 'string';
  const isRow = (r: Record<string, unknown> | null) => r !== null && typeof r === 'object' && ['class', 'source', 'repo', 'title', 'priority'].every((k) => text(r[k]))
    && (r['number'] === null || Number.isInteger(r['number'])) && (r['issue'] === null || text(r['issue'])) && (r['held'] === null || text(r['held']));
  if (!(Array.isArray(rows) && rows.every(isRow))) throw new Error(`${file}: not a list of starts; the watcher writes it again on its next poll`);
  return rows as StartRow[];
}
// An entry of ready.json, which the watcher writes on each read of a repository's ready issues (pollIssues in the plugin's
// packages/watcher/src/issues.mts): priority, the cl:p label; size, the body's Size line; labels, its label names; risk, the risk class its body
// names; assignees, the logins it is assigned to; goal, the body's Goal line; done, the first line of each Done when item; blockers, the open issues that block it (`#12`, or
// `owner/repo#12` in another repository), null where that read read none.
type ReadyIssue = { number: number; title: string; priority: string | null; size: string | null; labels: string[]; assignees: string[]; risk: string; goal: string | null; done: string[]; blockers: string[] | null };
function readyBoard(): { repo: string; read: string; issues: ReadyIssue[] }[] {
  const file = join(stateFolder(), 'ready.json');
  let board: unknown = {};
  try { board = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`${file}: not read: ${(e as Error).message}`); }
  const text = (v: unknown) => typeof v === 'string';
  const textOrNull = (v: unknown) => v === null || text(v);
  const texts = (v: unknown) => Array.isArray(v) && v.every(text);
  const isIssue = (i: unknown) => isObject(i) && Number.isInteger(i['number']) && (i['number'] as number) > 0 && text(i['title']) && textOrNull(i['priority']) && textOrNull(i['size'])
    && (i['blockers'] === null || texts(i['blockers']))
    && texts(i['labels']) && texts(i['assignees']) && ['routine', 'elevated', 'critical'].includes(i['risk'] as string)
    && textOrNull(i['goal']) && texts(i['done']);
  const entries = isObject(board) ? Object.values(board) : null;
  if (!entries?.every((e) => isObject(e) && text(e['repo']) && REPO.test(e['repo']) && text(e['read']) && Array.isArray(e['issues']) && e['issues'].every(isIssue))) {
    throw new Error(`${file}: not the ready issues by repository; the watcher writes it again on its next read`);
  }
  return entries as { repo: string; read: string; issues: ReadyIssue[] }[];
}
// What a row starts: its issue, else its repository and number.
const whatOf = (r: StartRow) => r.issue ?? `${r.repo}${r.number === null ? '' : `#${r.number}`}`;
// The rows as a table, each start's hold on the line under it.
const startTable = (rows: StartRow[]) => table(['#', 'CLASS', 'SOURCE', 'PRIORITY', 'WHAT', 'TITLE'],
  rows.map((r, i) => [String(i + 1), r.class, r.source, r.priority, whatOf(r), r.title]), 5, rows.map((r) => r.held ?? 'started'));

const shown = (value: unknown) => (value === null || value === undefined ? 'never' : String(value));

// The counts status writes and the plugin's packages/watcher/src/status-line.mts prints, in the watcher's state folder.
const statusFile = () => join(stateFolder(), 'status-line.json');
// The status line refreshes older counts, so a waiting step shows within minutes and no render reads the host.
const STATUS_TTL = 5 * 60_000;
const statusPrint = (args: string[], options: SpawnSyncOptions = {}) => run(process.execPath, [pluginScript('packages/watcher/src/status-line.mts'), ...args], options);

// The counts: when they were read, the jobs list shows running, the owner's open steps, the next start and each red default branch
// with the watcher's note of it (its commit, failed checks and fix).
type Counts = { at: string; running: number; steps: number; next: string | null; red: string[] };

// The counts read live, and with print their count line; null when a step was not read, as they then undercount. Such counts replace
// no earlier ones, which then show their age.
async function liveCounts(print: boolean): Promise<Counts | null> {
  const next = startOrder().find((r) => r.held !== null);
  let notRead = 0;
  const steps = await openSteps((text) => { notRead += 1; warn(text); });
  const summary = { at: new Date().toISOString(), running: watcher<Job[]>('list').filter((j) => j.status === 'running' || j.status === 'taken').length, steps: steps.length, next: next ? whatOf(next) : null, red: [...watcherNotes().values()].filter((n) => n.hold === 'merges').map((n) => `${n.key}: ${n.text}`) };
  const file = statusFile();
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  // Counts that were not all read replace no file: the line is made from a copy that goes after it.
  const scratch = notRead && print ? mkdtempSync(join(tmpdir(), 'cedarloom-')) : undefined;
  const shown = scratch ? join(scratch, 'status-line.json') : file;
  if (!notRead || scratch) writeFileAtomic(shown, JSON.stringify(summary));
  let line: ReturnType<typeof statusPrint> | null;
  try { line = print ? statusPrint([shown]) : null; } finally { if (scratch) rmSync(scratch, { recursive: true, force: true }); }
  if (line && line.status !== 0) throw new Error(line.stderr || 'the plugin\'s status line failed');
  if (line) process.stdout.write(line.stdout);
  return notRead ? null : summary;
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

// The watcher script's resources: the plugin's packages/watcher/src/resources.mts Resources; the CLI imports no plugin code.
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

// The counts of the owner's attention marks by state; null with a warning when they cannot be read.
function attentionCounts(): Record<Marks['marks'][number]['state'], number> | null {
  try {
    const { marks } = watcher<Marks>('attention', 'list');
    return { seen: marks.filter((m) => m.state === 'seen').length, resolved: marks.filter((m) => m.state === 'resolved').length };
  } catch (e) { warn(`attention: ${(e as Error).message}`); return null; }
}

async function status(json: boolean) {
  const s = watcher('status');
  if (json) {
    let counts: Counts | null = null;
    try { counts = storedCounts() ?? await liveCounts(false); } catch (e) { warn(`counts: ${(e as Error).message}`); }
    const agent = pluginAgent();
    return console.log(JSON.stringify({ counts, ...s, attention: attentionCounts(), resources: resourcesRead(), version: VERSION, plugin: { agent, version: installOf(agent)?.version ?? null } }, null, 2));
  }
  try { if (!storedLine()) await liveCounts(true); } catch (e) { warn(`count line: ${(e as Error).message}`); }
  console.log(s['running'] ? `watcher: running, process ${String(s['pid'])}` : 'watcher: not running');
  if (endedByUpdate(s)) console.log('an update ended the watcher and did not start it again: cedarloom start');
  // Absent before a first start; null after a SIGKILL or a power loss.
  if ('ended' in s) console.log(`last end: ${String(s['ended'] ?? 'not logged')}`);
  console.log(`last poll ended: ${shown(s['polled'])}`);
  const host = machineLine(s['machine']);
  if (host) console.log(host);
  console.log(`log: ${String(s['log'])}`);
  const marks = attentionCounts();
  if (marks) console.log(`attention: ${marks.seen} seen, ${marks.resolved} resolved`);
  if (s['needsHuman'] === 'never') console.log('needsHuman: never');
  const r = resourcesRead();
  if (r) {
    console.log(`${totalLine(r)}; ${resourceMachineLine(r)}`);
    console.log(r.components.map((c) => `${c.id} ${size(c.rssBytes)}${c.id === 'workers' ? ` in ${c.children.length} jobs` : ''}${c.id === 'sandbox' && sandboxNote(c) ? ` (${sandboxNote(c)})` : ''}`).join(', '));
  }
  const agent = pluginAgent();
  const own = installOf(agent);
  const refused = own && agent === 'claude' ? claudeLoadErrors() : [];
  console.log(`cedarloom ${VERSION}; ${PLUGIN} ${own?.version ?? 'not installed'} in ${PLUGIN_AGENTS[agent].name}${refused.length ? `, failed to load: ${printable(refused.join('; '))}` : ''}`);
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
type Job = { repo: string; pr?: number; followUp?: true; issue?: number; schedule?: string; sessionProvider: string; branch: string; worktree: string | null; session?: { id: string; open: string } | null; started: string; status: string; job: string; metrics: Metrics; active: number; waits: Record<string, number>; lastProgress: string | null };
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
  const what = j.pr !== undefined ? `${j.repo}#${j.pr}` : j.schedule ? `${j.repo} scheduled ${j.schedule}` : j.issue !== undefined ? `${j.repo} issue #${j.issue}` : `${j.repo} ${j.branch}`;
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
  if (out.needsOwner) console.log(`needs-human: ${out.needsOwner}`);
  wake();
}

// Takes a task's running job from the watcher, its worker stopped, through the watcher's run-journal claim, and wakes the watcher so
// its next poll holds the job. open: then runs the open command of the session link the job's provider reports, in this terminal, else
// names the worktree.
function take(task: string, json: boolean, open: boolean) {
  const out = watcher<{ task: string; job: string; state: string; worktree: string | null; generation: number; session: { open: string } | null }>('take', task);
  const at = out.worktree ? `its worktree is ${out.worktree}` : 'its provider names no worktree';
  if (json) console.log(JSON.stringify(out));
  else console.log(`${task}: job ${out.job} taken, its worker stopped; ${at}, yours until \`cedarloom handback ${task}\``);
  wake(json ? console.error : console.log);
  if (!open) return;
  // Under --json, stdout holds the JSON alone.
  if (!out.session?.open) return (json ? console.error : console.log)(`${task}: no session link from its session provider to open; ${at}`);
  // Under --json the open command's own output goes to stderr, beside the JSON.
  const opened = runLine(out.session.open, { stdio: json ? ['inherit', 2, 'inherit'] : 'inherit' });
  if (opened.status !== 0) throw new Error(`${task}: the session's open command exited ${opened.status}${opened.stderr ? `: ${opened.stderr}` : ''}`);
}

// Hands a task taken back to the watcher through its run-journal claim, after the push or reset asked for, and wakes the watcher so
// its next poll goes on with the job from its status.
function handback(c: Extract<Command, { name: 'handback' }>) {
  const out = watcher<{ task: string; released: true; pushed?: string; reset?: string; branch?: string }>('handback', c.task, ...(c.push ? ['--push'] : []), ...(c.discard ? ['--discard'] : []), ...(c.stage === undefined ? [] : [`--stage=${c.stage}`]), ...(c.summary === undefined ? [] : [`--summary=${c.summary}`]));
  if (c.json) console.log(JSON.stringify(out));
  else console.log(`${c.task}: handed back${out.pushed ? `, ${out.pushed.slice(0, 7)} pushed to ${out.branch}` : out.reset ? `, its worktree reset to ${out.reset.slice(0, 7)} of origin's ${out.branch}` : ''}; the watcher goes on with it from its next poll${c.stage ? ` at ${c.stage}` : ''}`);
  wake(c.json ? console.error : console.log);
}

// Resolves a task's open owner gate through the watcher's gate command and wakes the watcher, so its next poll merges an approved
// pull request, or goes on with the flow run whose gate it was (run and gate, no pr). A refusal exits 2.
function gate(args: string[], json: boolean) {
  let out: { task: string; pr?: number; run?: string; gate?: string; head: string; decision: string };
  try {
    out = watcher('gate', ...args);
  } catch (e) {
    console.error((e as Error).message.trim());
    process.exitCode = 2;
    return;
  }
  console.log(json ? JSON.stringify(out) : `${out.task}: ${out.run === undefined ? `owner gate of #${out.pr}` : `gate ${out.gate} of flow run ${out.run}`} ${out.decision} at ${out.head}`);
  wake(json ? console.error : console.log);
}

// Ends one task's running or waiting job without stopping other workers, records it in tasks.jsonl, and wakes the watcher.
function cancel(task: string) {
  const out = watcher<{ task: string; job: string; stopped: boolean } | { task: string; run: string; stopped: true }>('cancel', task);
  console.log('run' in out ? `${task}: flow run ${out.run} stopped` : `${task}: job ${out.job} cancelled`);
  wake();
}

// Adds the ready label of the issue's repository, as the watcher reads its config, once the start checks pass: the issue open,
// without the session or needs-human label, the default trigger build on, the repository watched and the host login able to push there, since the
// watcher starts only on a label set with write access. Else it prints each failed check and adds nothing.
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
  const { ready: label, session, needsHuman } = cfg.labels;
  const failed = [
    item.state !== 'OPEN' && `${issue} is not open`,
    labelled(item, session) && `${issue} has ${session}: work on it runs`,
    labelled(item, needsHuman) && `${issue} has ${needsHuman}: it waits for you to remove the label`,
    !cfg.flow.triggers.build.enabled && `the default trigger build is off for ${r.nameWithOwner}: cedarloom triggers enable build`,
    !watched(cfg, r) && `${r.nameWithOwner} is not watched: cedarloom watch add`,
    !PUSH.includes(r.viewerPermission ?? '') && `the host login's access to ${r.nameWithOwner} is ${r.viewerPermission ?? 'none'}, not write: the watcher starts only on a label set with write access`,
  ].filter((f) => typeof f === 'string');
  if (failed.length) throw new Error(`${issue}: no label added:\n${failed.join('\n')}`);
  await host('issues', 'addLabel', r.nameWithOwner, r.nameWithOwner, Number(n), label);
  console.log(`${r.nameWithOwner}#${n}: labelled ${label}`);
  if (cfg.watch.paused.some((p) => same(p, r.nameWithOwner))) console.log(`${r.nameWithOwner} is paused: the issue waits until cedarloom resume ${r.nameWithOwner}`);
  wake();
}

// Adds (hold) or removes (release) the deferred label of the issue's repository, as the watcher reads its config: while an open
// issue has it, the watcher's ready read holds its start, a queued issue's too, with that label as the reason.
async function hold(issue: string, on: boolean) {
  const [repo = '', n = ''] = issue.split('#');
  const [{ deferred }, item] = await Promise.all([labelsFor(repo), host<{ state: string; labels: { name: string }[] }>('issues', 'view', repo, repo, Number(n))]);
  if (on && item.state !== 'OPEN') throw new Error(`${issue} is not open`);
  if (labelled(item, deferred) === on) return console.log(`${issue}: ${on ? 'already holds' : 'holds no'} ${deferred}`);
  await host('issues', on ? 'addLabel' : 'removeLabel', repo, repo, Number(n), deferred);
  console.log(`${issue}: ${on ? 'labelled' : 'unlabelled'} ${deferred}`);
  wake();
}

// Reads the newest CedarLoom question on an open pull request or issue again, validates the choice through the installed plugin's
// question script, posts the letter (and optional text) as the host login with no agent marker, and wakes the watcher.
async function answer(c: Extract<Command, { name: 'answer' }>) {
  const script = pluginScript('packages/shared/src/question.mts');
  // An outside tracker's issue goes by KEY-n, its key a providers.issueMap key; its labels are those of the repository the map names.
  const key = c.target.includes('#') ? null : /^(.+)-(\d+)$/.exec(c.target);
  const [target = '', n = ''] = key ? [key[1], key[2]] : c.target.split('#');
  const mapped = key ? Object.entries((await resolving()).issueMap ?? {}).find(([k]) => k.toLowerCase() === target.toLowerCase())?.[1].repo : target;
  if (!mapped) throw new Error(`${c.target}: ${target} is not in providers.issueMap`);
  const { needsHuman } = await labelsFor(mapped);
  const { repo, ...read } = await host<{ repo: string; kind: 'Issue' | 'PullRequest' }>('issues', 'questionRead', target, target, Number(n), needsHuman);
  if (!REPO.test(repo) && !(key && repo.toLowerCase() === target.toLowerCase())) throw new Error(`${c.target}: unexpected repository name from the host: ${printable(repo)}`);
  const payload = { ...read, letter: c.letter, ...(c.text === undefined ? {} : { text: c.text }), ...(c.question === undefined ? {} : { question: c.question }) };
  const checked = run(process.execPath, [script, 'answer'], { input: JSON.stringify(payload) });
  if (checked.status !== 0) throw new Error(`${repo}#${n}: not answered: ${printable(checked.stderr) || `exit status ${checked.status}`}`);
  const result = JSON.parse(checked.stdout) as { letter: string; label: string; body: string };
  const url = await (read.kind === 'Issue' ? host<string>('issues', 'comment', repo, repo, Number(n), result.body) : host<string>('repository', 'commentPullRequest', repo, repo, Number(n), result.body));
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
    const checked = run(process.execPath, [pluginScript('skills/workflow/scripts/text.mts'), 'ready', join(folder, 'body.md')]);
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
  for (const k of s.kept) console.log(`kept, taken: ${k.repo}${k.pr === undefined ? '' : `#${k.pr}`} worker ${k.job}`);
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

// Where an update is, and the command that gets the user further should it stop there.
type Step = { at?: string; next?: string; ended?: boolean };
// A failure names the step it stopped at and that command, never cedarloom update alone, which just failed.
async function update() {
  const step: Step = {};
  try { await updateSteps(step); } catch (e) {
    // A watcher this update ended runs again, whatever stopped the update.
    if (step.ended) await restart();
    if (!step.at) throw e;
    throw new Error(`cedarloom update stopped ${step.at}: ${(e as Error).message}\nTo go on: ${step.next}`);
  }
}

// Updates every installed host's plugin and this command to the one version `npm view @cedarloom/cli version` reports, from its
// generated release tag `plugin-v<version>`, then restarts a running watcher from the new folder. A release still waiting on npm is never installed
// anywhere. Its workers keep running: each runs outside the watcher, and the new watcher picks them up from jobs.json. Where the
// plugin agent replaces the folder in place, the watcher ends before the install. The command moves first: the new one runs
// the rest. At its own version too it repairs an install that lacks a file.
async function updateSteps(step: Step) {
  // The process restart() starts: it only ends the watcher and starts it.
  if (process.env[RESTART] !== undefined) {
    delete process.env[RESTART];
    Object.assign(step, { at: 'restarting the watcher', next: 'cedarloom status, then cedarloom start' });
    if (endAfterPoll()) start(false);
    return;
  }
  // The version a command that installed this one hands on: this run then moves only the plugins, to that version.
  const handedOn = process.env[HANDED_ON];
  // The hosts a setup hands on with its version, those its plan named: that run moves those alone.
  const handedHosts = process.env[HANDED_HOSTS];
  // The version of this command, which the update that runs it just installed or fetched.
  const installedAt = process.env[INSTALLED];
  delete process.env[HANDED_ON];
  delete process.env[HANDED_HOSTS];
  delete process.env[INSTALLED];
  const named = handedHosts === undefined ? undefined : handedHosts.split(',');
  if (named && (handedOn === undefined || !named.every((h) => Object.hasOwn(PLUGIN_AGENTS, h)))) throw new Error(`${HANDED_HOSTS} is set without ${HANDED_ON}, or names a host that is none of ${Object.keys(PLUGIN_AGENTS).join(', ')}: ${printable(handedHosts ?? '')}`);
  if (handedOn !== undefined && !/^\d+\.\d+\.\d+$/.test(handedOn)) throw new Error(`${HANDED_ON} is no version: ${printable(handedOn)}`);
  // Another update can replace the installed command before this one starts: its steps then belong to another release.
  const pinned = handedOn ?? installedAt;
  if (pinned !== undefined && pinned !== VERSION) throw new Error(`handed ${pinned} on, but the cedarloom command is ${VERSION}: run cedarloom update`);
  // Written when the new command's plugin steps fail, removed once a run's plugin steps pass: until then no update skips them.
  const unfinished = join(stateFolder(), 'update-unfinished');
  // A handed-on run moves only the plugins, to the version it was handed, and needs no npm.
  const npm = onPath('npm');
  if (!npm && handedOn === undefined) throw new Error(`npm not found on PATH: cannot read ${PACKAGE} version`);
  Object.assign(step, { at: 'reading the newest release', next: 'npm view @cedarloom/cli version, then cedarloom update' });
  const version = pinned ?? npmPublishedVersion(npm!);
  if (version === null) {
    console.log(`${PACKAGE} waits for npm: nothing installed; run cedarloom update again once npm has it`);
    return;
  }
  // Before any read of the new plugin, whose files only the new command is sure to read.
  if (handedOn === undefined && version !== VERSION) return handOff(npm!, version, step);
  const tag = `plugin-v${version}`;
  Object.assign(step, { at: 'reading the installed plugins', next: 'cedarloom doctor' });
  const active = pluginAgent();
  // Every host with an install, then every other host the user config's agents name, which runs workers that load their host's own
  // install. A named host whose CLI is missing gets no install here: doctor and todo report it.
  const all = Object.keys(PLUGIN_AGENTS) as PluginAgent[];
  const installed = all.filter((h) => installOf(h) !== undefined);
  const added = all.filter((h) => !installed.includes(h) && configuredHosts().includes(h) && onPath(PLUGIN_AGENTS[h].program));
  const wanted = named ? (named as PluginAgent[]) : [...installed, ...added];
  const hosts = wanted.length ? wanted : [active];
  const latest = await latestReleaseVersion();
  const newerWaiting = latest !== null && below(versionOf(version)!, versionOf(latest)!);
  const allAtNpm = VERSION === version && hosts.every((h) => installOf(h)?.version === version);
  const whole = () => hosts.every((h) => missingFile(installOf(h)?.folder ?? '') === undefined);
  if (newerWaiting && allAtNpm && handedOn === undefined && !existsSync(unfinished) && whole()) {
    // The command stays at npm's version: the app follows the command's version.
    updateApp(npm!, npmGlobalFolder(npm!), VERSION);
    console.log(`v${latest} waits for npm (${PACKAGE} on npm is ${version}); the plugins and the command stay at ${version}`);
    return;
  }
  // Preflight every target host CLI before changing anything, so a missing program never leaves hosts drifted.
  const bins = new Map<PluginAgent, string>();
  for (const host of hosts) {
    Object.assign(step, { at: `before changing ${PLUGIN_AGENTS[host].name}`, next: `command -v ${PLUGIN_AGENTS[host].program}, then cedarloom update once it names a file` });
    const bin = onPath(PLUGIN_AGENTS[host].program);
    if (!bin) throw new Error(`${PLUGIN_AGENTS[host].program} not found on PATH: cannot update ${PLUGIN_AGENTS[host].name}`);
    bins.set(host, bin);
  }
  Object.assign(step, { at: 'reading the watcher', next: 'cedarloom doctor' });
  // A handed-on run leaves the watcher to the command that started it.
  const watched = handedOn === undefined && installOf(active) !== undefined;
  const isRunning = () => watcher('status')['running'] === true;
  // A broken install may not answer: the plugins come first then, and the watcher is read again after them.
  let running: boolean | undefined = watched ? undefined : false;
  let kept: Job[] = [];
  if (watched) try {
    running = isRunning();
    kept = inProgress(watcher<Job[]>('list'));
  } catch (e) { console.error(`warning: the watcher is not read before the update: ${(e as Error).message}`); }
  // Without usage or session provider: the installed plugin, still the version before the update, need not list the fields this
  // command reads.
  if (kept.length) console.log(`kept running:\n${kept.map((j) => { const [what, , status, job] = task(j); return [what, status, job].join('\t'); }).join('\n')}`);
  Object.assign(step, { at: 'ending the watcher', next: 'cedarloom stop, then cedarloom update' });
  if (running && PLUGIN_AGENTS[active].inPlace === true) {
    if (endAfterPoll()) step.ended = true;
    else running = false;
  }
  let claudeDriftedFile: string | undefined;
  mkdirSync(stateFolder(), { recursive: true });
  writeFileSync(unfinished, `${version}\n`);
  for (const host of hosts) {
    try {
    const bin = bins.get(host)!;
    Object.assign(step, { at: `updating the plugin in ${PLUGIN_AGENTS[host].name}`, next: 'cedarloom doctor' });
    // An agent's command of this step: a failure names it, to run by hand.
    const agentRun = (args: string[], options: SpawnSyncOptions) => {
      step.next = `${PLUGIN_AGENTS[host].program} ${args.join(' ')} to see and fix why it fails, then cedarloom update`;
      return run(bin, args, options);
    };
    if (host === 'claude') {
      // Refresh the cedarloom marketplace first so we can read the target tag's skills-version.json before updating cedarloom@cedarloom.
      // When Claude Code managed or user settings declare a registered marketplace under extraKnownMarketplaces, `marketplace add`
      // from another source/ref is refused; refresh it in place with `marketplace update` instead. Run from a private 0700 folder
      // under stateFolder() (with any relative CLAUDE_CONFIG_DIR resolved first) so project settings in cwd or shared /tmp never
      // steer a user-scope update.
      const claudeCwd = mkdtempSync(join(stateFolder(), 'claude-update-'));
      chmodSync(claudeCwd, 0o700);
      const claudeEnv = process.env['CLAUDE_CONFIG_DIR']
        ? { ...process.env, CLAUDE_CONFIG_DIR: resolve(process.env['CLAUDE_CONFIG_DIR']) }
        : process.env;
      const claudeOpts = { cwd: claudeCwd, env: claudeEnv, stdio: 'inherit' as const, ...NPM_LIMITS };
      try {
        // The ref of a marketplace the user settings declare: moved, then added at, when moves allows it.
        // The source the user settings declare market at, once moved to ref where moves allows it.
        const declaredAt = (market: string, repo: string, ref: string, moves?: RegExp): string | undefined => {
          // Settings that cannot be written, such as a link into a read-only folder, keep the ref: the marketplace then updates there.
          try { return claudeUserMarketplaceRef(market, repo, ref, moves); } catch (e) {
            console.error(`warning: ${market} not moved to ${ref}, the Claude Code user settings were not written: ${(e as Error).message}`);
            return undefined;
          }
        };
        const refreshMarket = (market: string, repo: string, ref: string, optionalWhenUnregisteredExtra?: true, moves?: RegExp) => {
          // A marketplace the user's settings declare at ref takes `marketplace add` at it like an undeclared one, from the source
          // as declared.
          const declared = declaredAt(market, repo, ref, moves);
          const extraFile = declared === undefined ? claudeExtraMarketplaceFile(market) : undefined;
          const useUpdate = extraFile !== undefined && claudeHasKnownMarketplace(market);
          const args = useUpdate ? ['plugin', 'marketplace', 'update', market] : ['plugin', 'marketplace', 'add', `${declared ?? repo}#${ref}`];
          const out = agentRun(args, claudeOpts);
          if (out.status !== 0) {
            const note = extraFile ? ` (declared under extraKnownMarketplaces in ${extraFile})` : '';
            if (optionalWhenUnregisteredExtra && extraFile !== undefined && !useUpdate) {
              console.error(`warning: claude ${args.join(' ')} failed${note}; skipping optional ${market} refresh`);
              return undefined;
            }
            throw new Error(`claude ${args.join(' ')} failed${note}`);
          }
          return useUpdate ? extraFile : undefined;
        };
        // A cedarloom marketplace at a generated plugin-v<x.y.z> moves to this release; one that follows a branch such as the
        // README's #stable stays on it.
        const extraFile = refreshMarket(MARKETPLACE, REPO_SOURCE, tag, undefined, /^plugin-v\d+\.\d+\.\d+$/);
        const marketLoc = claudeMarketplaceLocation(MARKETPLACE);
        const targetPin = readSkillsPin(marketLoc ? join(marketLoc, 'plugins', 'claude-code') : installOf('claude')?.folder);
        // The skills marketplace moves to the release the plugin requires: one that follows another ref, such as the README's
        // #stable, serves skills releases outside the plugin's range, and Claude Code then refuses to load the plugin.
        const skillsExtraFile = refreshMarket(targetPin.marketplace, targetPin.repo, skillsTag(targetPin), true);
        // `plugin update` leaves an install at its own version as it is, so one that lacks a file is installed again. Its data
        // folder, which holds the away state of each session, stays.
        const own = installOf('claude');
        const lacks = own?.version === version ? missingFile(own.folder) : undefined;
        if (lacks) console.log(`${PLUGIN} ${version} in ${PLUGIN_AGENTS.claude.name} lacks ${lacks}: installing it again`);
        // A host the config names without an install takes one; its dependency, the skills bundle, comes with it.
        const cmds: { args: string[]; optional?: true }[] = [
          ...(lacks ? [{ args: ['plugin', 'uninstall', `${PLUGIN}@${MARKETPLACE}`, '--scope', 'user', '--keep-data'] }] : []),
          { args: ['plugin', lacks || own === undefined ? 'install' : 'update', `${PLUGIN}@${MARKETPLACE}`, '--scope', 'user'] },
          { args: ['plugin', 'update', `${targetPin.bundle}@${targetPin.marketplace}`, '--scope', 'user'], optional: true },
        ];
        for (const { args, optional } of cmds) {
          const out = agentRun(args, claudeOpts);
          if (out.status !== 0 && !optional) throw new Error(`claude ${args.join(' ')} failed`);
        }
        const repaired = lacks ? installOf('claude') : undefined;
        const left = repaired && missingFile(repaired.folder);
        if (repaired && left) {
          step.next = `delete ${repaired.folder}, then cedarloom update`;
          throw new Error(`the plugin still lacks ${left} after its reinstall`);
        }
        const installedClaude = installOf('claude')?.version;
        if (extraFile && installedClaude && installedClaude !== version) {
          claudeDriftedFile = extraFile;
          console.error(`warning: Claude Code installed ${installedClaude} instead of ${version} because extraKnownMarketplaces in ${extraFile} declares ${MARKETPLACE}`);
        }
        if (skillsExtraFile) {
          const skillsRecords = (readJson(installedList()) as { plugins?: Record<string, { scope?: string; version?: string }[]> } | undefined)?.plugins?.[`${targetPin.bundle}@${targetPin.marketplace}`];
          const installedSkills = skillsRecords?.find((i) => i.scope === 'user')?.version;
          if (installedSkills && installedSkills !== targetPin.version) {
            console.error(`warning: Claude Code installed ${targetPin.bundle} ${installedSkills} instead of ${targetPin.version} because extraKnownMarketplaces in ${skillsExtraFile} declares ${targetPin.marketplace}`);
          }
        }
      } finally {
        rmSync(claudeCwd, { recursive: true, force: true });
      }
      continue;
    }
    for (const { cmd: [, ...args], optional } of PLUGIN_AGENTS[host].update?.(tag) ?? []) {
      const out = agentRun(args, { stdio: 'inherit', ...NPM_LIMITS });
      if (out.status !== 0 && !optional) throw new Error(`${PLUGIN_AGENTS[host].program} ${args.join(' ')} failed`);
    }
    const postPin = readSkillsPin(installOf(host)?.folder);
    if (host === 'codex') {
      const cmds: { args: string[]; optional?: true }[] = [
        { args: ['plugin', 'marketplace', 'remove', postPin.marketplace], optional: true },
        { args: ['plugin', 'marketplace', 'add', `${postPin.repo}@${skillsTag(postPin)}`] },
        { args: ['plugin', 'add', `${postPin.bundle}@${postPin.marketplace}`] },
      ];
      for (const { args, optional } of cmds) {
        const out = agentRun(args, { stdio: 'inherit', ...NPM_LIMITS });
        if (out.status !== 0 && !optional) throw new Error(`${PLUGIN_AGENTS[host].program} ${args.join(' ')} failed`);
      }
    } else if (host === 'antigravity') {
      const url = `https://github.com/${postPin.repo}/tree/${skillsTag(postPin)}`;
      const out = agentRun(['plugin', 'install', url], { stdio: 'inherit', ...NPM_LIMITS });
      if (out.status !== 0) throw new Error(`${PLUGIN_AGENTS[host].program} plugin install ${url} failed`);
    }
    } catch (e) {
      // A host that had no install stops no other: the command and the installed hosts still move, and todo names it.
      if (installed.includes(host)) {
        if (installOf(host)) throw e;
        throw new Error(`${(e as Error).message}; ${PLUGIN_AGENTS[host].name} now has no ${PLUGIN} plugin, so its sessions run unguarded`);
      }
      console.error(`warning: the plugin was not installed in ${PLUGIN_AGENTS[host].name}: ${(e as Error).message}; to install it: ${PLUGIN_AGENTS[host].install}`);
      process.exitCode = 1;
    }
  }
  rmSync(unfinished, { force: true });
  if (handedOn !== undefined || !npm) return;
  Object.assign(step, { at: 'after the plugins', next: 'cedarloom doctor' });
  updateApp(npm, npmGlobalFolder(npm), VERSION);
  const copilotBin = onPath('copilot');
  if (copilotBin) {
    const activePin = readSkillsPin(installOf(active)?.folder);
    if (copilotSkillsInstalled(activePin)) {
      // Copilot refuses to add a marketplace name it has registered, so the old one goes first; --force takes its plugin with it.
      const add = ['plugin', 'marketplace', 'add', `${activePin.repo}#${skillsTag(activePin)}`];
      const install = ['plugin', 'install', `${activePin.bundle}@${activePin.marketplace}`];
      const cmds: { args: string[]; optional?: true }[] = [
        { args: ['plugin', 'marketplace', 'remove', activePin.marketplace, '--force'], optional: true },
        { args: add },
        { args: install },
      ];
      for (const { args, optional } of cmds) {
        Object.assign(step, { at: 'updating cedarloom-skills in the Copilot CLI', next: `${args === install ? '' : `copilot ${add.join(' ')} && `}copilot ${install.join(' ')} to see and fix why it fails` });
        const out = run(copilotBin, args, { stdio: 'inherit', ...NPM_LIMITS });
        if (out.status !== 0 && !optional) throw new Error(`copilot ${args.join(' ')} failed`);
      }
    }
  }
  if (newerWaiting) {
    console.log(claudeDriftedFile
      ? `v${latest} still waits for npm; updated other installs to ${version} (Claude Code follows extraKnownMarketplaces in ${claudeDriftedFile}). Run cedarloom update again once npm has ${latest}.`
      : `v${latest} still waits for npm; installed ${version} everywhere. Run cedarloom update again once npm has ${latest}.`);
  }
  if (installOf(active) === undefined) return;
  Object.assign(step, { at: 'reading the watcher', next: 'cedarloom doctor' });
  running ??= isRunning();
  // The new version's loader reads the config before the old watcher ends: a config it refuses would keep the new watcher from
  // starting. Its refusal, which names each key, comes last.
  Object.assign(step, { at: 'reading the user config', next: 'cedarloom config show' });
  const check = run(process.execPath, [loaderPath(), '--json'], { cwd: tmpdir() });
  const refused = [...new Set([check.status === 0 ? '' : check.stderr, ...await sectionRefusals()].join('\n').split('\n').filter(Boolean))].join('\n');
  const report = (before: string, after: string) => {
    process.exitCode = 1;
    console.error(`${before}the new version refuses the user config: ${refused}\nFix ${userFile()}${after}.`);
  };
  const updated = `updated to ${version}, but `;
  if (check.status !== 0) {
    // A watcher ended before the install cannot start on a refused config.
    if (step.ended) return report('watcher not restarted: ', ', then run cedarloom start');
    return report(running ? 'watcher kept running on the version before: ' : updated, running ? ', then run cedarloom update again' : '');
  }
  Object.assign(step, { at: 'restarting the watcher', next: 'cedarloom status, then cedarloom start' });
  if (running) await restart();
  // A refused section stops its repositories only, not the watcher.
  if (refused) report(updated, '');
}
// The refusals of the user config's owners and repos sections, which the loader reads only for a repository of theirs.
async function sectionRefusals(): Promise<string[]> {
  let doc: unknown;
  // A file that cannot be read is the plain check's to name.
  try { doc = JSON.parse(readFileSync(userFile(), 'utf8')); } catch { return []; }
  const keys = (name: string) => Object.keys(isObject(doc) && isObject(doc[name]) ? doc[name] : {});
  const repos = [...keys('repos'), ...keys('owners').map((login) => `${login}/_`)].filter((r) => REPO.test(r));
  if (!repos.length) return [];
  const configs = await configsOf(new Map(repos.map((r) => [r, null])));
  return [...configs].flatMap(([repo, cfg]) => (cfg instanceof Error ? [cfg.message.slice(repo.length + 2)] : []));
}
// Ends the watcher for an update and waits, however long, for the poll it runs; false where `cedarloom stop` ended it, meanwhile or
// since the update read it running.
function endAfterPoll(): boolean {
  const exitCode = process.exitCode;
  const prev = process.env['CEDARLOOM_END_REASON'];
  process.env['CEDARLOOM_END_REASON'] = 'update';
  let ending: boolean;
  try {
    ending = watcher<{ watcher: string }>('end').watcher === 'ending';
  } finally {
    if (prev === undefined) delete process.env['CEDARLOOM_END_REASON'];
    else process.env['CEDARLOOM_END_REASON'] = prev;
  }
  // `end` exits 1 while the poll runs, which is no failure of this wait.
  process.exitCode = exitCode;
  if (ending) console.log('waiting for the watcher to end the poll it runs; the update starts it again after that. Its workers keep running; cedarloom stop keeps it stopped.');
  const pause = new Int32Array(new SharedArrayBuffer(4));
  let status = watcher('status');
  while (ending && status['running'] === true) {
    Atomics.wait(pause, 0, 0, 2000);
    status = watcher('status');
  }
  return !/\bended: planned \(stop\)/.test(String(status['ended']));
}
// Restarts the watcher from a process group of its own, so it starts again though this command is interrupted or its caller ends
// it, as the app does after 5 minutes. Its failure, which it prints, is this command's exit status.
function restart() {
  const env: NodeJS.ProcessEnv = { ...process.env, [RESTART]: '1' };
  // Orca ends every process that carries its session's tag when it closes that session.
  delete env['ORCA_PROVIDER_TREE'];
  const child = spawn(process.execPath, [realpathSync(process.argv[1] ?? ''), 'update'], { detached: true, stdio: ['ignore', 'inherit', 'inherit'], env, windowsHide: true });
  return new Promise<void>((done, failed) => {
    child.on('error', failed);
    child.on('exit', (code) => { if (code !== 0) process.exitCode = code ?? 1; done(); });
  });
}
const NPM_LIMITS = { timeout: 300_000, killSignal: 'SIGKILL' } as const;
const HANDED_ON = 'CEDARLOOM_UPDATE_HANDED_ON';
const HANDED_HOSTS = 'CEDARLOOM_UPDATE_HOSTS';
const INSTALLED = 'CEDARLOOM_UPDATE_INSTALLED';
const RESTART = 'CEDARLOOM_UPDATE_RESTART';
// The CedarLoom app's npm package, which update keeps current where it is installed globally.
const APP = '@cedarloom/app';

// npm's global folder, empty when npm does not name one.
function npmGlobalFolder(npm: string) {
  const root = run(npm, ['root', '--global'], LIMITS);
  const folder = root.stdout.trim();
  return root.status === 0 && isAbsolute(folder) ? folder : '';
}

// Moves the command to version and has that command run the update. One not from npm's global folder stays as it is: the release
// runs once from npm's cache.
function handOff(npm: string, version: string, step: Step) {
  const install = ['install', '--global', `${PACKAGE}@${version}`];
  Object.assign(step, { at: `installing the cedarloom command ${version}, before changing anything`, next: `npm ${install.join(' ')}, then cedarloom update` });
  const global = npmGlobalFolder(npm);
  const folder = global && join(global, PACKAGE);
  // A registry install leaves a folder there; npm link and a folder install leave a link, which an install would replace.
  const fromNpm = folder !== '' && lstatSync(folder, { throwIfNoEntry: false })?.isSymbolicLink() === false && real(folder) === real(fileURLToPath(new URL('..', import.meta.url)));
  const env: NodeJS.ProcessEnv = { ...process.env, [INSTALLED]: version };
  const fetched = (args: string[], options: SpawnSyncOptions = {}) => {
    const out = run(npm, args, { ...NPM_LIMITS, ...options });
    if (out.status !== 0) throw new Error(/\bETARGET\b/.test(out.stderr) ? `npm does not serve ${PACKAGE}@${version} yet, it does a few minutes after the release` : `npm ${args.join(' ')} failed:\n${out.stderr.split('\n').map(printable).join('\n')}`);
  };
  let next;
  if (fromNpm) {
    fetched(install);
    console.log(`the cedarloom command: updated to ${version}`);
    next = run(process.execPath, [realpathSync(process.argv[1] ?? ''), 'update'], { stdio: 'inherit', env });
  } else {
    // npm reads the project .npmrc of its folder, which could name any registry: it runs in the private state folder, so the
    // folders the environment names relative to this one are resolved first.
    for (const key of ['CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_PLUGIN_CACHE_DIR', 'CODEX_HOME', 'COPILOT_HOME']) if (env[key]) env[key] = resolve(env[key]);
    mkdirSync(stateFolder(), { recursive: true, mode: 0o700 });
    const exec = ['exec', '--yes', `--package=${PACKAGE}@${version}`, '--', 'cedarloom'];
    // Fetched first, so a failed download names its step.
    fetched([...exec, '--version'], { env, cwd: stateFolder() });
    console.log(`the cedarloom command ${VERSION} did not come from npm's global folder and stays as it is; cedarloom ${version} runs this update from npm's cache. To update the command: npm ${install.join(' ')}`);
    next = run(npm, [...exec, 'update'], { stdio: 'inherit', env, cwd: stateFolder() });
  }
  // The run that was handed the update names its own failures; this one reports only a run that did not start.
  if (next.stderr) console.error(next.stderr);
  process.exitCode = next.status;
}
// The app's version on npm that equals command, the cedarloom version whose documents the app reads; null while npm does not serve
// it, as for a few minutes after a release.
function appAt(npm: string, command: string): string | null {
  const out = run(npm, ['view', `${APP}@${command}`, 'version'], NPM_LIMITS);
  if (out.status !== 0) {
    if (/\bE(404|TARGET)\b/.test(out.stderr)) return null;
    throw new Error(`npm view ${APP} failed: ${printable(out.stderr.split('\n')[0] ?? '')}`);
  }
  return out.stdout.trim() === command ? command : null;
}
// Installs, where npm's global folder holds a registry install of the CedarLoom app, the app at command, the cedarloom version installed
// after this update: the app reads the documents of its own version.
// A linked app is named with its npm command and stays; a missing one is not installed. A failure warns, and the update goes on.
function updateApp(npm: string, global: string, command: string) {
  const folder = global && join(global, APP);
  const found = folder === '' ? undefined : lstatSync(folder, { throwIfNoEntry: false });
  if (!found) return;
  if (!found.isDirectory()) return console.log(`${APP} in npm's global folder is a link and stays as it is`);
  let target: string | null;
  try { target = appAt(npm, command); } catch (e) { return warn(`${APP} stays as it is: ${(e as Error).message}`); }
  if (target === null) return console.log(`${APP} stays as it is: npm does not serve ${APP}@${command} yet; run cedarloom update again later`);
  const install = ['install', '--global', `${APP}@${target}`];
  const version = () => (readJson(join(folder, 'package.json')) as { version?: unknown } | undefined)?.version;
  const before = version();
  if (before === target) return console.log(`${APP}: ${target}, the version of cedarloom`);
  const out = run(npm, install, NPM_LIMITS);
  if (out.status !== 0) return warn(`${APP} stays at ${String(before)}: npm ${install.join(' ')} failed:\n${out.stderr.split('\n').map(printable).join('\n')}`);
  console.log(`${APP}: ${String(before)} to ${String(version())}, the version of cedarloom; restart a running app to use it`);
}
// A row of the watcher's clean --dry-run: one job folder and what the daily cleanup would do with it.
type CleanRow = { job: string; repo: string | null; pr: number | null; age: number; bytes: number | null; verdict: string; reason: string };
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
// owner.json, which the watcher writes as it labels a pull request needs-human (ownerLabel in the plugin's packages/watcher/src/common.mts): by
// owner/repo#n in lower case, the line it logged for it and, for a worker it stopped past its usage cap, that cap's metric, else null.
type Owned = { reason: string; cap: string | null };
function ownerReasons(): Map<string, Owned> {
  const file = join(stateFolder(), 'owner.json');
  let owned: unknown = {};
  try { owned = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`${file}: not read: ${(e as Error).message}`); }
  const entries = isObject(owned) ? Object.entries(owned) : null;
  if (!entries?.every(([, o]) => isObject(o) && typeof o['reason'] === 'string' && (o['cap'] === null || typeof o['cap'] === 'string'))) throw new Error(`${file}: not the watcher's needs-human reasons`);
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

// The follow-up comment the watcher posts and counts (countLine and COUNT in the plugin's packages/watcher/src/merge/comments.mts).
const FOLLOW_UP = /^CedarLoom follow-up \d+ of \d+\b/;
// The state of a pull request head's checks: none, success (allGreen), failure where a run ended not green, else pending.
// shortcut: an older failed run of a check that runs again reads as failure; pick the newest run of each, as allGreen does, if that misleads.
// A login as the plugin's watcher compares it (authorLogin in its packages/shared/src/precheck.mts): an app's app/<slug> is <slug>[bot], any case.
const loginKey = (login: string) => login.replace(/^app\/(.+)$/i, '$1[bot]').toLowerCase();
// The checks of a review bot (reviewBots.logins), which the watcher never waits on: a check outside a workflow that one of them wrote.
const isBotCheck = (bots: string[]) => (c: PrCheck) => !c.workflow && !!c.by && bots.some((b) => loginKey(b) === loginKey(c.by!));
const checksState = (checks: PrCheck[]) => (!checks.length ? 'none' : allGreen(checks) ? 'success' : checks.some((c) => c.state === 'completed' && !GOOD.includes(c.conclusion ?? '')) ? 'failure' : 'pending');
// A scope's use against its limits after the watcher's last poll (Scope in the plugin's packages/shared/src/order.mts): the host has no maxWorkers there.
type Scope = { name: string; maxWorkers?: number; maxOpenPullRequests: number; workers: number; open: number; starting: number };
type Overview = Awaited<ReturnType<typeof overview>>;
// The causes a task waits for, as the plugin's packages/watcher/src/tasks.mts gives them (docs/monitor.md#task-records).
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
  const probed = run(process.execPath, [pluginScript('packages/providers/src/session/run.mts'), cfg.session, 'capabilities', '--agent', probeAgent], { timeout: 15_000, killSignal: 'SIGKILL' });
  if (probed.status !== 0) warn(`session provider capabilities not read: ${printable(probed.stderr.split('\n')[0] || `exit status ${probed.status}`)}`);
  else {
    try {
      const caps = JSON.parse(probed.stdout) as { permissionMode?: unknown };
      if (caps.permissionMode === false) permissions = "the provider's app";
    } catch { warn('session provider capabilities not read: invalid JSON'); }
  }
  const health = { running: s['running'] === true, pid: (s['pid'] as number | undefined) ?? null, polled: (s['polled'] as string | null) ?? null, ended: 'ended' in s ? (s['ended'] as string | null) : lastRun ? `${lastRun.end} ended: ${lastRun.planned ? `planned (${lastRun.cause})` : lastRun.cause}` : null, sessionProvider: cfg.session, ...(permissions ? { permissions } : {}), maxWorkers: cfg.maxWorkers, log: String(s['log']) };
  const kindOf = (j: Job) => (j.schedule ? 'scheduled' : j.followUp ? 'follow-up' : 'worker');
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
  // log holds its changed text at level debug only. Only these starts log under what they start (whatOf); an alert's number is the alert's.
  const current = new Map(order.flatMap((r) => (r.held !== null && r.number !== null && ['ready', 'follow-up'].includes(r.class) ? [[whatOf(r).toLowerCase(), r.held] as const] : [])));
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
  let names = new Map<string, Labels | Error>();
  // The watcher's last poll, whose config of each repository names its review bots (none once it is older than two polls).
  const polled = readPolledPulls();
  try {
    [login, repos] = await Promise.all([host<string>('repository', 'login', null), watchedRepos(cfg, polled)]);
    names = await labelsOf(repos);
    const good: string[] = [];
    for (const repo of repos) {
      const own = names.get(repo);
      if (!own || own instanceof Error) warn(`${repo}: labels not read: ${own instanceof Error ? own.message : 'no config printed'}`);
      else good.push(repo);
    }
    repos = good;
  } catch (e) { login = ''; warn(`pull requests not read: ${(e as Error).message}`); }
  type OpenPr = { number: number; title: string; url: string; author: { login: string } | null; mergeStateStatus: string; reviewDecision: string; labels: { name: string }[]; checks: PrCheck[]; createdAt?: string };
  type Merged = { number: number; title: string; url: string; closedAt: string | null };
  const [openRead, mergedRead, itemRead, blockRead, headRead] = await Promise.all([
    hostEach<({ prs: OpenPr[] | null } | null)[]>('repository', 'openPullRequests', login ? repos.map((repo) => ({ repo, args: [[{ repo, list: 100 }]] })) : []),
    // shortcut: the newest 100 merged pull requests of the login in each repository; read on once the watcher merges more within since.
    hostEach<Merged[]>('repository', 'pullRequests', login ? repos.map((repo) => ({ repo, args: [repo, { state: 'merged', author: login, limit: 100 }] })) : []),
    hostEach<Item>('issues', 'read', ask(items)),
    hostEach<{ repo: string; number: number; state: string }[]>('issues', 'blocking', ask(readyItems)),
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
    const reason = labelled(p, (names.get(repo) as Labels).needsHuman) ? owned.get(`${repo}#${p.number}`.toLowerCase()) ?? { reason: 'needs-human, reason not logged', cap: null } : null;
    const read = value(comments[k], `${repo}#${p.number}: comments`);
    const isBot = isBotCheck(polled?.fresh.get(repo.toLowerCase())?.reviewBots ?? []);
    const botRuns = p.checks.filter(isBot);
    return {
      repo, number: p.number, title: p.title, url: p.url,
      createdAt: typeof p.createdAt === 'string' && p.createdAt ? p.createdAt : null,
      checks: checksState(p.checks.filter((c) => !isBot(c))), mergeState: p.mergeStateStatus.toLowerCase(),
      // The review bots' checks not green, which the watcher does not wait on.
      botChecks: [...new Set(botRuns.map((c) => c.name))].filter((name) => !allGreen(botRuns.filter((c) => c.name === name))).sort(),
      // null where no review is required.
      review: p.reviewDecision ? p.reviewDecision.toLowerCase() : null,
      watcher: current.get(`${repo}#${p.number}`.toLowerCase()) ?? notes.get(`${repo}#${p.number}`.toLowerCase())?.text ?? null,
      // null where the comments were not read.
      followUps: read ? read.filter((c) => c.author === login && FOLLOW_UP.test(c.body)).length : null,
      needsOwner: reason?.reason ?? null,
      // Its needs-human label came from the stop of its worker past its usage cap of metric cap, which `cap` lifts.
      capped: (reason?.cap ?? null) !== null,
      cap: reason?.cap ?? null,
    };
  }).sort((a, b) => a.repo.localeCompare(b.repo) || a.number - b.number);
  const merged = repos.flatMap((repo, k) => (value(mergedRead[k], `${repo}: merged pull requests`) ?? []).filter((p) => p.closedAt !== null && Date.parse(p.closedAt) >= Date.parse(from))
    .map((p) => ({ repo, number: p.number, title: p.title, url: p.url, mergedAt: p.closedAt! }))).sort((a, b) => b.mergedAt.localeCompare(a.mergedAt));
  // The hours per wait cause of the tasks that ended within since, from the plugin's packages/watcher/src/tasks.mts; tasks it cannot list warn and leave null.
  let waits: Record<TaskWaitCause, number> | null = null;
  const listed = run(process.execPath, [pluginScript('packages/watcher/src/tasks.mts'), '--json', '--since', from], { maxBuffer: 2 ** 30 });
  try {
    if (listed.status !== 0) throw new Error(listed.stderr.split('\n')[0] || `exit status ${listed.status}`);
    const ended = (JSON.parse(listed.stdout) as { end: string | null; waits: Record<TaskWaitCause, number> }[]).filter((t) => t.end !== null);
    waits = Object.fromEntries(CAUSES.map((c) => [c, Math.round(ended.reduce((s, t) => s + t.waits[c], 0) * 100) / 100])) as Record<TaskWaitCause, number>;
  } catch (e) { warn(`task waits not read: ${(e as Error).message}`); }
  // The guard's action log counted per day and action from the day of from on, from the watcher script (docs/monitor.md#action-log);
  // one it cannot read warns and leaves null.
  let actions: { days: { day: string; counts: Record<string, number> }[] } | null = null;
  try { actions = watcher('actions', '--since', from); } catch (e) { warn(`action log not read: ${(e as Error).message}`); }

  const inProgressJobs = jobs.map((j) => ({ kind: kindOf(j), repo: j.repo, numbers: numbersOf(j), titles: numbersOf(j).map((n) => lookup(j.repo, n)?.title ?? ''), ...(j.schedule ? { schedule: j.schedule } : {}), sessionProvider: j.sessionProvider, branch: j.branch, worktree: j.worktree, started: j.started, status: j.status, job: j.job, metrics: j.metrics, active: j.active, waits: j.waits, lastProgress: j.lastProgress }));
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
  // blocking, those issues as blockers are written (`#12`, or `owner/repo#12` in another repository); hold, whether it has its
  // repository's deferred label, null where that name is not read.
  const ready = board.map((b) => ({ repo: b.repo, read: b.read, issues: b.issues.flatMap((i) => {
    const own = [...names].find(([r]) => same(r, b.repo))?.[1];
    const found = lookup(b.repo, i.number);
    if (found !== undefined && found.state !== 'OPEN') return [];
    const open = blocking.get(`${b.repo}#${i.number}`.toLowerCase())?.filter((x) => x.state === 'OPEN');
    const refOf = (x: { repo: string; number: number }) => `${same(x.repo, b.repo) ? '' : x.repo}#${x.number}`;
    return [{ ...i, hold: own === undefined || own instanceof Error ? null : i.labels.some((l) => same(l, own.deferred)), blocks: open?.length ?? null, blocking: open?.map(refOf) ?? null }];
  }) }));
  return { since: from, health, limits: (s['scopes'] as Scope[] | undefined) ?? [], waits, actions, inProgress: inProgressJobs, pullRequests, merged, held, ready, next: order.slice(0, 10) };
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
  section('In progress', work, () => table(['KIND', 'SESSION', 'AGE', 'STATUS', 'USAGE', 'WHAT'], work, 5, o.inProgress.map((j) => [j.schedule, ...j.titles].filter(Boolean).join('; '))));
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

// Above report.mts's own two calls of 10 minutes each and its GitHub reads of at most 2 minutes, so a stalled scan ends with its message there.
// The output goes straight to this process's own: the report's data runs to megabytes, past any buffer.
const REPORT_LIMITS: SpawnSyncOptions = { timeout: 1_440_000, killSignal: 'SIGKILL', stdio: ['ignore', 'inherit', 'pipe'] };
// The usage table of scan.mts, or with --json the data report.mts prints, with its warnings; a refusal or timeout exits 1.
function usageReport(c: Extract<Command, { name: 'report' }>) {
  const args = [`--since=${c.since}`, ...(c.agent === undefined ? [] : [`--agent=${c.agent}`]), ...(c.project === undefined ? [] : [`--project=${c.project}`]), ...(c.hashProjects ? ['--hash-projects'] : [])];
  const script = c.json ? 'report.mts' : 'scan.mts';
  const out = run(process.execPath, [pluginScript(`packages/monitor/src/${script}`), ...args], REPORT_LIMITS);
  if (out.status !== 0) throw new Error(out.stderr || `${script} failed`);
  if (out.stderr) console.error(out.stderr);
}

type UsageWindow = { pct: number; resetsAt: string | null };
type UsageDoc = { agents: { agent: string; readAt: string; accounts: { account: number; fiveHour: UsageWindow; sevenDay: UsageWindow; lines: { fiveHour: number; weekly: number; from: string } }[] }[] };
// The plugin's packages/watcher/src/usage-report.mts: its JSON, or one row per account.
function usageCommand(json: boolean) {
  const out = run(process.execPath, [pluginScript('packages/watcher/src/usage-report.mts')]);
  if (out.status !== 0) throw new Error(out.stderr || 'the usage report failed');
  if (json) return process.stdout.write(out.stdout);
  const { agents } = JSON.parse(out.stdout) as UsageDoc;
  if (!agents.length) return console.log('no usage reading kept yet: the watcher keeps one per agent at its capacity check before a start');
  const time = (iso: string | null) => (iso === null ? '-' : `${iso.slice(0, 16).replace('T', ' ')}Z`);
  const rows = agents.flatMap((h) => h.accounts.map((a) => [h.agent, String(a.account), `${Math.round(a.fiveHour.pct)}%`, time(a.fiveHour.resetsAt), `${Math.round(a.sevenDay.pct)}%`, time(a.sevenDay.resetsAt), `${a.lines.fiveHour}/${a.lines.weekly}% ${a.lines.from}`, time(h.readAt)]));
  console.log(table(['AGENT', 'ACCOUNT', '5-HOUR', 'RESET', '7-DAY', 'RESET', 'LINES', 'READ'], rows, 6, [], 120));
}

type AccountsDoc = { agents: { agent: string; provider: string; state: 'read' | 'unknown'; why?: string; accounts: { id: string; active: boolean; disabled: boolean; status: string; readAt: string | null; fiveHour: UsageWindow | null; sevenDay: UsageWindow | null; models: Record<string, { fiveHour: UsageWindow | null; sevenDay: UsageWindow | null }>; lines: { fiveHour: number; weekly: number; from: string } }[] }[] };
// The plugin's packages/watcher/src/accounts-report.mts: its JSON, or one row per account with its model windows below it, then each agent that
// shows no account and why.
function accountsCommand(json: boolean) {
  const out = run(process.execPath, [pluginScript('packages/watcher/src/accounts-report.mts')]);
  if (out.status !== 0) throw new Error(out.stderr || 'the accounts report failed');
  if (json) {
    process.stdout.write(out.stdout);
    return;
  }
  const { agents } = JSON.parse(out.stdout) as AccountsDoc;
  const time = (iso: string | null | undefined) => (iso ? `${iso.slice(0, 16).replace('T', ' ')}Z` : '-');
  const use = (w: UsageWindow | null) => (w ? `${Math.round(w.pct)}%` : '-');
  const accounts = agents.flatMap((h) => h.accounts.map((a) => ({ h, a })));
  const rows = accounts.map(({ h, a }) => [h.agent, h.provider, a.id, a.active ? 'yes' : '', a.disabled ? 'off' : a.status, use(a.fiveHour), time(a.fiveHour?.resetsAt), use(a.sevenDay), time(a.sevenDay?.resetsAt), `${a.lines.fiveHour}/${a.lines.weekly}% ${a.lines.from}`, time(a.readAt)]);
  const models = accounts.map(({ a }) => Object.entries(a.models).map(([m, w]) => `${m} ${use(w.fiveHour)}/${use(w.sevenDay)}`).join(', '));
  if (rows.length) console.log(table(['AGENT', 'PROVIDER', 'ID', 'ACTIVE', 'STATUS', '5-HOUR', 'RESET', '7-DAY', 'RESET', 'LINES', 'READ'], rows, 2, models, 120));
  for (const h of agents) if (!h.accounts.length) console.log(printable(`${h.agent} (${h.provider}): ${h.state === 'unknown' ? `not read: ${h.why}` : 'no accounts'}`));
}

type Marks = { marks: { id: string; state: 'seen' | 'resolved'; at: string }[] };
// The owner's attention marks, or an edit of them, through the plugin's packages/watcher/src/cedarloom.mts: its JSON, or a row per mark or the edit.
function attention({ verb, ids, json }: Extract<Command, { name: 'attention' }>) {
  const { marks } = watcher<Marks>('attention', verb, ...ids);
  if (json) return console.log(JSON.stringify({ marks }, null, 2));
  if (verb !== 'list') return console.log(`${verb === 'restore' ? 'restored' : `marked ${verb === 'seen' ? 'seen' : 'resolved'}`}: ${ids.join(', ')}`);
  if (!marks.length) return console.log('no attention marks');
  console.log(table(['ID', 'STATE', 'SET'], marks.map((m) => [m.id, m.state, m.at]), 0));
}

// The owner's model overrides (the plugin's packages/watcher/src/overrides.mts): set and clear go through the watcher's model command, which checks
// them against the issue's risk class and writes overrides.json under its lock, then wake the watcher.
type Overrides = { overrides: Record<string, { from: 'cli' | 'app'; at: string; until?: string; texts: string[] }>; grades: Record<string, unknown> };
function model({ verb, issue, texts, app, json, expect, until }: Extract<Command, { name: 'model' }>) {
  if (verb === 'choices') {
    const choices = watcher<{ risk: string; choices: string[]; steps: string[]; grades: unknown; efforts: unknown }>('model', 'choices', issue);
    return console.log(json ? JSON.stringify(choices, null, 2) : `${issue} (${choices.risk}): ${choices.choices.join(' ') || 'none'}`);
  }
  const guard = expect === undefined ? [] : ['--expect', expect];
  const { overrides, grades } = watcher<Overrides>('model', ...(verb === 'list' ? ['list'] : verb === 'set' ? ['set', issue, app ? 'app' : 'cli', ...texts, ...guard, ...(until === undefined ? [] : ['--until', until])] : ['clear', issue, ...guard]));
  if (json) console.log(JSON.stringify({ overrides, grades }, null, 2));
  else if (verb !== 'list') console.log(verb === 'set' ? `model override of ${issue}: ${texts.join(' ')}` : `model override of ${issue}: cleared`);
  else if (!Object.keys(overrides).length) console.log('no model overrides');
  else console.log(table(['ISSUE', 'OVERRIDE', 'FROM', 'SET', 'UNTIL'], Object.entries(overrides).map(([k, o]) => [k, o.texts.join(' '), o.from, o.at, o.until ?? '']), 0));
  if (verb !== 'list') wake(json ? console.error : console.log);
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
    case 'take': return take(c.task, c.json, c.open);
    case 'handback': return handback(c);
    case 'gate': return gate(c.args, c.json === true);
    case 'cancel': return cancel(c.task);
    case 'ready': return ready(c.issue);
    case 'hold': case 'release': return hold(c.issue, c.name === 'hold');
    case 'model': return model(c);
    case 'answer': return answer(c);
    case 'ready-check': {
      const out = run(process.execPath, [pluginScript('skills/workflow/scripts/text.mts'), 'ready', c.file, ...(c.redFirst ? ['--red-first'] : [])], { stdio: 'inherit', windowsHide: true });
      if (out.stderr) console.error(out.stderr);
      process.exitCode = out.status;
      return;
    }
    case 'issue new': return issueNew(c.repo, c.file);
    case 'issue': {
      const out = run(process.execPath, [pluginScript('packages/providers/src/tracker/issue.mts'), ...c.args], { stdio: 'inherit', windowsHide: true });
      if (out.stderr) console.error(out.stderr);
      process.exitCode = out.status;
      return;
    }
    case 'kaizen improve': {
      const out = run(process.execPath, [pluginScript('packages/monitor/src/improve.mts'), ...c.args], { stdio: 'inherit', windowsHide: true });
      if (out.stderr) console.error(out.stderr);
      process.exitCode = out.status;
      return;
    }
    case 'logs': return logs(c.follow, c.lines);
    case 'logs json': {
      const out = run(process.execPath, [pluginScript('packages/watcher/src/cedarloom.mts'), 'logs', ...c.args], { maxBuffer: 2 ** 30 });
      if (out.status !== 0) throw new Error(out.stderr || 'the watcher\'s logs failed');
      return console.log(JSON.stringify(JSON.parse(out.stdout), null, 2));
    }
    case 'poll': return console.log(`watcher: ${String(watcher('poll')['watcher'])}`);
    case 'update': allowMismatch(); return update();
    case 'doctor': allowMismatch(); if (await doctor(c.json)) process.exitCode = 1; return;
    case 'usage': return usageCommand(c.json);
    case 'accounts': return accountsCommand(c.json);
    case 'clean': {
      const out = await watcherAsync<{ rows?: CleanRow[]; watcher?: string }>('clean', ...(c.dryRun ? ['--dry-run'] : []));
      if (c.json) return console.log(JSON.stringify(out, null, 2));
      if (!out.rows) return console.log(`cleanup requested: the watcher ${out.watcher ?? 'was not woken'}`);
      if (!out.rows.length) return console.log('no job folders');
      return console.log(table(['JOB', 'REPOSITORY', 'PR', 'AGE', 'SIZE', 'VERDICT'], out.rows.map((r) => [r.job.slice(0, 8), r.repo ?? '-', r.pr === null ? '-' : `#${r.pr}`, `${r.age}d`, r.bytes === null ? '?' : gib(r.bytes), r.verdict]), 1, out.rows.map((r) => r.reason)));
    }
    case 'mishaps': {
      const out = run(process.execPath, [pluginScript('packages/monitor/src/mishap.mts'), 'list', ...(c.json ? ['--json'] : [])], { maxBuffer: 2 ** 30 });
      if (out.status !== 0) throw new Error(out.stderr || 'the mishap list failed');
      return process.stdout.write(out.stdout);
    }
    case 'health': {
      const out = run(process.execPath, [pluginScript('packages/monitor/src/health.mts'), ...(c.json ? ['--json'] : [])], { maxBuffer: 2 ** 30 });
      if (out.status !== 0) throw new Error(out.stderr || 'the health check failed');
      return process.stdout.write(out.stdout);
    }
    case 'todo': return todo(c);
    case 'merge steps': return mergeSteps();
    case 'watch list': return watchList(c.json);
    case 'report': return usageReport(c);
    // The skills linter prints its findings and exits 0, 1 on an error or 2 on a usage error; its status is this command's.
    case 'lint': {
      const out = run(process.execPath, [pluginScript('packages/shared/src/skill-run.mts'), 'audit', 'lint.mts', c.path, ...(c.json ? ['--json'] : [])], { maxBuffer: 2 ** 30 });
      process.stdout.write(out.stdout);
      if (out.stderr) console.error(out.stderr);
      process.exitCode = out.status;
      return;
    }
    // The plugin's bench prints its progress and the matrix as it goes; its status is this command's.
    case 'bench run': {
      const out = run(process.execPath, [pluginScript('packages/bench/src/bench.mts'), 'run', ...c.args], { stdio: 'inherit' });
      process.exitCode = out.status;
      return;
    }
    case 'bench': {
      const out = run(process.execPath, [pluginScript('packages/bench/src/bench.mts'), ...c.args], { stdio: 'inherit' });
      process.exitCode = out.status;
      return;
    }
    case 'ext': {
      // A signal that stops this command stops ext.mts too, which then kills the process group of the extension code it runs.
      const child = spawn(process.execPath, [pluginScript('packages/extensions/src/ext.mts'), ...c.args], { stdio: 'inherit', windowsHide: true });
      const pass = (signal: NodeJS.Signals) => { child.kill(signal); };
      for (const signal of ['SIGHUP', 'SIGINT', 'SIGTERM'] as const) process.on(signal, pass);
      process.exitCode = await new Promise<number>((done) => {
        child.on('error', () => done(127));
        child.on('close', (status) => done(status ?? 1));
      });
      return;
    }
    case 'backlog': {
      const out = run(process.execPath, [pluginScript('packages/watcher/src/backlog.mts'), ...c.args], { stdio: 'inherit', windowsHide: true });
      if (out.stderr) console.error(out.stderr);
      process.exitCode = out.status;
      return;
    }
    case 'proposals': case 'flow': case 'run': {
      const log = c.name === 'run' && c.args[0] === 'log';
      const script = c.name === 'flow' ? 'packages/flow/src/flows.mts' : `packages/watcher/src/${log ? 'log-tail' : c.name === 'run' ? 'run-show' : 'proposals'}.mts`;
      const out = run(process.execPath, [pluginScript(script), ...(log ? c.args.slice(1) : c.args)], { stdio: 'inherit', windowsHide: true });
      if (out.stderr) console.error(out.stderr);
      process.exitCode = out.status;
      return;
    }
    case 'triggers': {
      if (c.sub === 'events') return triggerEvents(c.json);
      const args = [c.sub, ...(c.nameArg === undefined ? [] : [c.nameArg]), ...(c.json ? ['--json'] : [])];
      const out = run(process.execPath, [pluginScript('packages/watcher/src/triggers-cli.mts'), ...args], { stdio: 'inherit', windowsHide: true });
      process.exitCode = out.status ?? 1;
      return;
    }
    case 'triggers toggle': {
      const script = pluginScript('packages/watcher/src/triggers-cli.mts');
      const check = run(process.execPath, [script, 'show', c.trigger, '--json']);
      if (check.status !== 0) {
        if (check.stderr) console.error(check.stderr.trimEnd());
        process.exitCode = check.status ?? 1;
        return;
      }
      write({ name: 'config set', scope: c.scope, key: ['flow', 'triggers', c.trigger, 'enabled'], value: c.enable }, undefined, c.json);
      const after = run(process.execPath, [script, 'show', c.trigger, '--json']);
      if (after.status !== 0) {
        if (after.stderr) console.error(after.stderr.trimEnd());
        process.exitCode = after.status ?? 1;
        return;
      }
      const effective = Boolean((JSON.parse(after.stdout) as { enabled?: boolean }).enabled);
      const payload = { name: c.trigger, scope: c.scope, enabled: c.enable, effective };
      if (c.json) console.log(JSON.stringify(payload));
      else console.log(`${c.trigger}: set enabled=${String(c.enable)} in ${c.scope} (effective: ${effective ? 'enabled' : 'disabled'})`);
      return;
    }
    case 'triggers remove': {
      const owner = c.scope === 'owner' ? repoHere()?.split('/')[0] : undefined;
      const overrides = c.scope === 'user' ? triggerOverrides(c.trigger) : owner !== undefined ? triggerOverrides(c.trigger, owner) : [];
      if (overrides.length) throw new Error(`not written: ${overrides.join(' and ')} still change trigger ${c.trigger}; remove them first (--scope owner, local or project)`);
      write({ name: 'config set', scope: c.scope, key: ['flow', 'triggers', c.trigger], value: null, present: true }, undefined, c.json);
      if (c.json) console.log(JSON.stringify({ name: c.trigger, scope: c.scope, removed: true }));
      else console.log(`${c.trigger}: removed from the ${c.scope} config`);
      return;
    }
    case 'tasks': case 'choices': case 'history': {
      const out = run(process.execPath, [pluginScript(`packages/watcher/src/${c.name}.mts`), ...c.args], { maxBuffer: 2 ** 30 });
      if (out.status !== 0) throw new Error(out.stderr || `the watcher's ${c.name} failed`);
      return process.stdout.write(out.stdout);
    }
    case 'measures': {
      const out = run(process.execPath, [pluginScript('packages/monitor/src/kaizen.mts'), ...c.args], { maxBuffer: 2 ** 30 });
      if (out.status !== 0) throw new Error(out.stderr || 'the kaizen script failed');
      return c.json ? process.stdout.write(out.stdout) : printMeasures(JSON.parse(out.stdout) as Doc | Doc[], c.args.includes('--rows'));
    }
    case 'scores': {
      const out = run(process.execPath, [pluginScript('packages/monitor/src/score.mts'), 'report', ...c.args], { maxBuffer: 2 ** 30 });
      if (out.status !== 0) throw new Error(out.stderr || 'the score script failed');
      return c.json ? process.stdout.write(out.stdout) : printScores(JSON.parse(out.stdout) as ScoreReport);
    }
    case 'score': {
      const args = c.unscored ? ['--unscored', ...(c.since === undefined ? [] : ['--since', c.since]), ...(c.repo === undefined ? [] : ['--repo', c.repo])] : c.targets.flatMap((t) => ['--task', t]);
      const out = run(process.execPath, [pluginScript('packages/monitor/src/score.mts'), ...args, ...(c.dryRun ? ['--dry-run'] : [])], { maxBuffer: 2 ** 30 });
      if (out.status !== 0) throw new Error(out.stderr || 'the score script failed');
      // A judge call that failed is logged and skipped: its line goes on.
      process.stderr.write(out.stderr);
      if (c.json) return process.stdout.write(out.stdout);
      type Answer = { task: string; jobs?: { job: string | null; scorers: string[]; tokens: number }[]; tokens?: number; rows?: { job: string | null; scorer: string; label: string; score: number; passed: boolean; reason: string }[]; error?: string };
      const parsed = JSON.parse(out.stdout) as Answer | { tasks: Answer[]; tokens?: number };
      const tasks = 'tasks' in parsed ? parsed.tasks : [parsed];
      if (!tasks.length && !c.dryRun) console.log('no unscored task');
      for (const t of tasks) {
        const lines = [...(t.jobs ?? []).map((j) => `${j.job ?? 'session'}: ${j.scorers.join(', ')} (about ${j.tokens} tokens)`), ...(t.rows ?? []).map((r) => `${r.job ?? 'session'}: ${r.scorer} ${r.label} (${r.score}${r.passed ? ', passed' : ''}): ${r.reason}`)];
        const head = tasks.length > 1 ? `${t.task}: ` : '';
        if (t.error !== undefined) console.log(printable(`${head}refused: ${t.error}`));
        else if (!lines.length) { if (!c.dryRun || tasks.length > 1) console.log(printable(`${head}${c.dryRun ? 'nothing to grade' : 'nothing graded: no job of the task was due, or each judge call failed (see the lines above)'}`)); }
        else for (const l of lines) console.log(printable(`${head}${l}`));
      }
      if (c.dryRun) console.log(`${tasks.some((t) => t.jobs?.length) ? `about ${parsed.tokens ?? 0} input tokens in all` : 'nothing to grade'}: a dry run, no judge call`);
      return;
    }
    case 'improvements': {
      const out = run(process.execPath, [pluginScript('packages/monitor/src/improve.mts'), 'report', ...c.args], { maxBuffer: 2 ** 30 });
      if (out.status !== 0) throw new Error(out.stderr || 'the improve script failed');
      return c.json ? process.stdout.write(out.stdout) : printImprovements(JSON.parse(out.stdout) as Improvements);
    }
    case 'overview': {
      const o = await overview(c.since);
      return c.json ? console.log(JSON.stringify(o, null, 2)) : printOverview(o);
    }
    case 'config show': {
      const out = run(process.execPath, [loaderPath(), process.cwd(), '--models', ...(c.json ? ['--json'] : [])], { stdio: 'inherit' });
      process.exitCode = out.status;
      return;
    }
    case 'config schema': {
      const out = run(process.execPath, [loaderPath(), '--schema'], { stdio: 'inherit' });
      process.exitCode = out.status;
      return;
    }
    case 'capabilities': {
      const out = run(process.execPath, [loaderPath(), process.cwd(), '--capabilities'], { stdio: ['ignore', 'pipe', 'inherit'], timeout: 15_000, killSignal: 'SIGKILL', windowsHide: true });
      // The loader's own stderr is inherited; run() fills it only when the loader did not run or was stopped at the timeout.
      if (out.stderr) console.error(out.stderr);
      process.exitCode = out.status;
      if (out.status !== 0) return process.stdout.write(out.stdout);
      // The contract version of the --json documents this command prints, which readers check (cli/README.md).
      const contract: unknown = JSON.parse(readFileSync(new URL('../contract/contract.json', import.meta.url), 'utf8'));
      return console.log(JSON.stringify({ ...(JSON.parse(out.stdout) as object), contract }, null, 2));
    }
    case 'config compare': return console.log(JSON.stringify({ rows: (await compare()).rows }, null, 2));
    case 'setup': return setupCommand(c);
    case 'attention': return attention(c);
    case 'queue': case 'queue add': case 'queue move': case 'queue remove': return queue(c);
    case 'batch': case 'batch start': case 'batch drop': return batch(c);
    default: return write(c);
  }
}

// Compared as real paths: npm links the command to this file.
const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  let command: Command | undefined, refusal: string | undefined;
  try {
    command = parse(process.argv.slice(2));
    await main(command);
    if (process.exitCode) refusal = `exit status ${process.exitCode}`;
  } catch (e) {
    console.error(e instanceof Usage ? `${e.message}\n\n${USAGE}` : (e as Error).message);
    process.exitCode = e instanceof Usage ? 2 : 1;
    refusal = (e as Error).message;
  }
  if (command) record(command, refusal, configChange);
}

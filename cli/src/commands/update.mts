// cedarloom update: moves the plugin of every installed host and this command to npm's version.
import { spawn, type SpawnSyncOptions } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO_NAME } from '@cedarloom/contracts/names';
import { exactly } from '../arguments.mts';
import { codexAgentsCurrent } from '../codex-agents.mts';
import { command } from '../command.mts';
import { migrate } from '../config-migrate.mts';
import { migrateConfig, migrates } from '../config-write.mts';
import { HANDED_HOSTS, HANDED_ON } from '../handed-on.mts';
import { asked } from '../host-offers.mts';
import { inProgress, type Job, task } from '../jobs.mts';
import { NPM_LIMITS, npmGlobalFolder, npmPublishedVersion, updateApp } from '../npm.mts';
import { UPDATES } from '../plugin-update.mts';
import { allowMismatch, below, configsOf, configuredHosts, installOf, loaderPath, MARKETPLACE, missingFile, PACKAGE, PACKAGE_FOLDER, PLUGIN, PLUGIN_AGENTS, pluginAgent, type PluginAgent, resolved, resolvedEnv, stateFolder, useListedInstall, userFile, VERSION, versionOf, watcher } from '../plugin.mts';
import { onPath, run } from '../process.mts';
import { releasedTag } from '../release.mts';
import { complain, trace, traced } from '../update-log.mts';
import { userDoc } from '../user-config.mts';
import { isObject, printable, real, same } from '../values.mts';
import { endAfterPoll, start } from './start.mts';

// Best-effort read of the latest release version (releasedTag), null when it is not read or its tag names no version.
const latestReleaseVersion = (): Promise<string | null> => releasedTag(15_000).then((tag) => /^v?(\d+\.\d+\.\d+)$/.exec(tag)?.[1] ?? null, () => null);

// Where an update is, and the command that gets the user further should it stop there.
// migrate: rewrites the config the user said yes to, once.
type Step = { at?: string; next?: string; ended?: boolean; migrate?: (() => void) | undefined };
// A failure names the step it stopped at and that command, never cedarloom update alone, which just failed.
async function update() {
  const step: Step = {};
  try { await updateSteps(step); } catch (e) {
    // A watcher this update ended runs again, whatever stopped the update.
    if (step.ended) {
      // The plugin may be the new one already, which refuses the earlier form.
      try { step.migrate?.(); } catch (failed) { complain(`warning: ${(failed as Error).message}`); }
      await restart();
    }
    const why = step.at ? `cedarloom update stopped ${step.at}: ${(e as Error).message}\nTo go on: ${step.next}` : (e as Error).message;
    trace(why);
    throw step.at ? new Error(why) : e;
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
    if (endAfterPoll('update')) start(false);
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
  // Written when the new command's plugin steps fail, removed once a run's plugin steps pass: until then no update skips them, nor a
  // host it names, which a stopped step can leave without the plugin.
  const unfinished = join(stateFolder(), 'update-unfinished');
  let stopped: string[] = [];
  try { stopped = readFileSync(unfinished, 'utf8').split('\n'); } catch { /* none */ }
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
  const installed = all.filter((h) => installOf(h) !== undefined || (stopped.includes(h) && onPath(PLUGIN_AGENTS[h].program)));
  const added = all.filter((h) => !installed.includes(h) && configuredHosts().includes(h) && onPath(PLUGIN_AGENTS[h].program));
  // A first install is setup's, which asks before it installs.
  if (handedOn === undefined && !installed.length) {
    complain(`no agent has the plugin ${PLUGIN}@${MARKETPLACE} yet: run cedarloom setup in your repository's folder`);
    process.exitCode = 1;
    return;
  }
  const wanted = named ? (named as PluginAgent[]) : [...installed, ...added];
  const hosts = wanted.length ? wanted : [active];
  const latest = await latestReleaseVersion();
  const newerWaiting = latest !== null && below(versionOf(version)!, versionOf(latest)!);
  const allAtNpm = VERSION === version && hosts.every((h) => installOf(h)?.version === version);
  const whole = () => hosts.every((h) => {
    const folder = installOf(h)?.folder ?? '';
    return missingFile(folder) === undefined && (h !== 'codex' || codexAgentsCurrent(folder));
  });
  if (newerWaiting && allAtNpm && handedOn === undefined && !existsSync(unfinished) && whole()) {
    // The command stays at npm's version: the app follows the command's version.
    updateApp(npm!, npmGlobalFolder(npm!), VERSION);
    console.log(`v${latest} waits for npm (${PACKAGE} on npm is ${version}); the plugins and the command stay at ${version}`);
    return;
  }
  Object.assign(step, { at: 'before changing a plugin', next: 'cedarloom update in a terminal, and answer yes' });
  await confirmMigration(step);
  // An experimental host stops no other, unless the command runs its install.
  const warnsOnly = (host: PluginAgent) => PLUGIN_AGENTS[host].experimental === true && host !== active;
  // Preflight every target host CLI before changing anything, so a missing program never leaves hosts drifted.
  const bins = new Map<PluginAgent, string>();
  for (const host of hosts) {
    Object.assign(step, { at: `before changing ${PLUGIN_AGENTS[host].name}`, next: `command -v ${PLUGIN_AGENTS[host].program}, then cedarloom update once it names a file` });
    const bin = onPath(PLUGIN_AGENTS[host].program);
    if (bin) bins.set(host, bin);
    else if (warnsOnly(host)) {
      complain(`warning: ${PLUGIN_AGENTS[host].program} not found on PATH: the plugin in ${PLUGIN_AGENTS[host].name} was not updated`);
      process.exitCode = 1;
    } else throw new Error(`${PLUGIN_AGENTS[host].program} not found on PATH: cannot update ${PLUGIN_AGENTS[host].name}`);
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
  } catch (e) { complain(`warning: the watcher is not read before the update: ${(e as Error).message}`); }
  // Without usage or session provider: the installed plugin, still the version before the update, need not list the fields this
  // command reads.
  if (kept.length) console.log(`kept running:\n${kept.map((j) => { const [what, , status, job] = task(j); return [what, status, job].join('\t'); }).join('\n')}`);
  const built = watched ? builtWithoutMode() : [];
  if (built.length) console.log(`From ${VERSION} on, a watched repository without a work mode is in mode fix: the watcher works on its open pull requests and red default branch, merges where the level of autonomy allows it and fixes security alerts only with the trigger alerts; its ready and queued issues, your own triggers and scheduled runs wait. Without a mode: ${built.join(', ')}\nTo have it build again: cedarloom mode <owner | owner/repo> build`);
  Object.assign(step, { at: 'ending the watcher', next: 'cedarloom stop, then cedarloom update' });
  if (running && PLUGIN_AGENTS[active].inPlace === true) {
    if (endAfterPoll('update')) step.ended = true;
    else running = false;
  }
  let claudeDriftedFile: string | undefined;
  mkdirSync(stateFolder(), { recursive: true });
  // A stopped host this run does not move stays named.
  const failed = all.filter((h) => stopped.includes(h) && !bins.has(h));
  writeFileSync(unfinished, [...installed, ...failed].join('\n'));
  for (const [host, bin] of bins) {
    try {
      Object.assign(step, { at: `updating the plugin in ${PLUGIN_AGENTS[host].name}`, next: 'cedarloom doctor' });
      // An agent's command of this step: a failure names it, to run by hand.
      const agentRun = (args: string[], options: SpawnSyncOptions) => {
        step.next = `${PLUGIN_AGENTS[host].program} ${args.join(' ')} to see and fix why it fails, then cedarloom update`;
        return run(bin, args, options);
      };
      claudeDriftedFile = UPDATES[host]({ version, tag, step, run: agentRun }) ?? claudeDriftedFile;
    } catch (e) {
      const { name, install } = PLUGIN_AGENTS[host], had = installed.includes(host);
      const why = `${(e as Error).message}${had && installOf(host) === undefined ? `; ${name} now has no ${PLUGIN} plugin, so its sessions run unguarded` : ''}`;
      if (warnsOnly(host)) {
        if (had) failed.push(host);
        complain(`warning: the update of the plugins in ${name} stopped: ${why}; to go on: ${step.next}`);
      } else if (had) throw new Error(why);
      // A host that had no install stops no other either: the command and the installed hosts still move, and todo names it.
      else complain(`warning: the plugin was not installed in ${name}: ${why}; to install it: ${install}`);
      process.exitCode = 1;
    }
  }
  if (failed.length) writeFileSync(unfinished, failed.join('\n'));
  else rmSync(unfinished, { force: true });
  Object.assign(step, { at: 'rewriting the config', next: 'cedarloom config migrate, then cedarloom update' });
  step.migrate?.();
  if (handedOn !== undefined || !npm) return;
  Object.assign(step, { at: 'after the plugins', next: 'cedarloom doctor' });
  updateApp(npm, npmGlobalFolder(npm), VERSION);
  if (newerWaiting) {
    console.log(claudeDriftedFile
      ? `v${latest} still waits for npm; updated other installs to ${version} (Claude Code follows extraKnownMarketplaces in ${claudeDriftedFile}). Run cedarloom update again once npm has ${latest}.`
      : `v${latest} still waits for npm; installed ${version} everywhere. Run cedarloom update again once npm has ${latest}.`);
  }
  if (installOf(active) === undefined) return;
  Object.assign(step, { at: 'reading the watcher', next: 'cedarloom doctor' });
  running ??= isRunning();
  if (!running) {
    const idle = 'the watcher is not running, and an update starts none: cedarloom start';
    console.log(idle);
    trace(idle);
  }
  // The new version's loader reads the config before the old watcher ends: a config it refuses would keep the new watcher from
  // starting. Its refusal, which names each key, comes last.
  Object.assign(step, { at: 'reading the user config', next: 'cedarloom config show' });
  const check = run(process.execPath, [loaderPath(), '--json'], { cwd: tmpdir() });
  const refused = [...new Set([check.status === 0 ? '' : check.stderr, ...await sectionRefusals()].join('\n').split('\n').filter(Boolean))].join('\n');
  const report = (before: string, after: string) => {
    process.exitCode = 1;
    complain(`${before}the new version refuses the user config: ${refused}\nFix ${userFile()}${after}.`);
  };
  const updated = `updated to ${version}, but `;
  if (check.status !== 0) {
    // A watcher ended before the install cannot start on a refused config.
    if (step.ended) return report('watcher not restarted: ', ', then run cedarloom start');
    return report(running ? 'the watcher of the version before still runs: ' : updated, running ? `, then run cedarloom start, which replaces it with ${VERSION}` : '');
  }
  Object.assign(step, { at: 'restarting the watcher', next: 'cedarloom status, then cedarloom start' });
  if (running) await restart();
  // A refused section stops its repositories only, not the watcher.
  if (refused) report(updated, '');
}
// Where the new version refuses the form of the config here, asks to rewrite it once the plugins are the new version's (step.migrate). Before
// any plugin changes, so that without a yes the watcher of the version before runs on.
async function confirmMigration(step: Step) {
  // Only a version from before the merge row decided alone prints merge; a config the installed one refuses does not tell.
  let byRow: boolean | undefined;
  try { byRow = (resolved() as { merge?: boolean }).merge === undefined; } catch { /* no install, or a refused config */ }
  if (!migrates(byRow)) return;
  const kept = 'nothing was changed, and a running watcher runs on';
  try { migrate(userDoc(), { name: 'config migrate', scope: 'user', byRow }); } catch (e) { throw new Error(`${userFile()}: ${(e as Error).message}; ${kept}`); }
  console.log(`${VERSION} keeps each setting in one place: an owner's and a repository's in owners and repos alone, not under watch too, what merges by itself in autonomy.actions.merge, and maxWorkers of this machine in the user config, not in host.json. The rewrite (cedarloom config migrate) leaves the settings in force as they are and keeps a backup of each file, <file>.bak.`);
  if (!process.stdin.isTTY) throw new Error(`${userFile()} needs that rewrite, and there is no terminal to ask in: ${kept}`);
  if (!(await asked(`Rewrite ${userFile()} in this update? [y/N] `))) throw new Error(`not rewritten, so ${kept}`);
  step.migrate = () => { step.migrate = undefined; migrateConfig('user', byRow); };
}
// The watched owners and repositories the installed plugin builds in though none names a work mode: only a plugin from before the work
// modes, whose loader prints the list paused. Whatever its triggers, it builds queued issues in each. Read before the update replaces it,
// so one update names them.
function builtWithoutMode(): string[] {
  type Entry = { enabled?: boolean };
  try {
    const { owners, repos, paused } = resolved().watch as unknown as { owners: Record<string, Entry & { repos?: Record<string, Entry> }>; repos: Record<string, Entry>; paused?: string[] };
    if (!paused) return [];
    const on = (entries: Record<string, Entry>, inherited = true) => Object.keys(entries).filter((r) => (entries[r]?.enabled ?? inherited) && !paused.some((p) => same(p, r)));
    // An owner's name stands for its repositories; those of one switched off are named alone.
    return [...on(owners), ...Object.values(owners).flatMap((o) => (o.enabled === false ? on(o.repos ?? {}, false) : [])), ...on(repos)];
  } catch { return []; /* no watcher runs from an install or on a config its own loader fails on */ }
}
// The refusals of the user config's owners and repos sections, which the loader reads only for a repository of theirs.
async function sectionRefusals(): Promise<string[]> {
  let doc: unknown;
  // A file that cannot be read is the plain check's to name.
  try { doc = JSON.parse(readFileSync(userFile(), 'utf8')); } catch { return []; }
  const keys = (name: string) => Object.keys(isObject(doc) && isObject(doc[name]) ? doc[name] : {});
  const repos = [...keys('repos'), ...keys('owners').map((login) => `${login}/_`)].filter((r) => REPO_NAME.test(r));
  if (!repos.length) return [];
  const configs = await configsOf(new Map(repos.map((r) => [r, null])));
  return [...configs].flatMap(([repo, cfg]) => (cfg instanceof Error ? [cfg.message.slice(repo.length + 2)] : []));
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

const INSTALLED = 'CEDARLOOM_UPDATE_INSTALLED';
const RESTART = 'CEDARLOOM_UPDATE_RESTART';

// Moves the command to version and has that command run the update. One not from npm's global folder stays as it is: the release
// runs once from npm's cache.
function handOff(npm: string, version: string, step: Step) {
  const install = ['install', '--global', `${PACKAGE}@${version}`];
  Object.assign(step, { at: `installing the cedarloom command ${version}, before changing anything`, next: `npm ${install.join(' ')}, then cedarloom update` });
  const global = npmGlobalFolder(npm);
  const folder = global && join(global, PACKAGE);
  // A registry install leaves a folder there; npm link and a folder install leave a link, which an install would replace.
  const fromNpm = folder !== '' && lstatSync(folder, { throwIfNoEntry: false })?.isSymbolicLink() === false && real(folder) === real(PACKAGE_FOLDER);
  const env: NodeJS.ProcessEnv = { ...resolvedEnv(), [INSTALLED]: version };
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
    // npm reads the project .npmrc of its folder, which could name any registry: it runs in the private state folder.
    mkdirSync(stateFolder(), { recursive: true, mode: 0o700 });
    const exec = ['exec', '--yes', `--package=${PACKAGE}@${version}`, '--', 'cedarloom'];
    // Fetched first, so a failed download names its step.
    fetched([...exec, '--version'], { env, cwd: stateFolder() });
    console.log(`the cedarloom command ${VERSION} did not come from npm's global folder and stays as it is; cedarloom ${version} runs this update from npm's cache. To update the command: npm ${install.join(' ')}`);
    next = run(npm, [...exec, 'update'], { stdio: 'inherit', env, cwd: stateFolder() });
  }
  // The run that was handed the update names its own failures; this one reports only a run that did not start.
  if (next.stderr) complain(next.stderr);
  process.exitCode = next.status;
}

export default command({
  help: { order: 240, text: `  update                           update the plugin in the plugin agent (pluginAgent) and this command, and restart a running watcher; its workers keep running` },
  parse(args) { exactly(args, 0, 'update'); return { name: 'update' }; },
  run() { allowMismatch(); useListedInstall(); traced(process.env[RESTART] === undefined ? '' : ' the restart of the watcher'); return update(); },
});

// cedarloom update: moves the plugin of every installed host and this command to npm's version.
import { spawn, type SpawnSyncOptions } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { REPO_NAME } from '@cedarloom/contracts/names';
import { exactly } from '../arguments.mts';
import { command } from '../command.mts';
import { HANDED_HOSTS, HANDED_ON } from '../handed-on.mts';
import { inProgress, type Job, task } from '../jobs.mts';
import { NPM_LIMITS, npmGlobalFolder, npmPublishedVersion, updateApp } from '../npm.mts';
import { UPDATES } from '../plugin-update.mts';
import { allowMismatch, below, configsOf, configuredHosts, installOf, loaderPath, missingFile, PACKAGE, PACKAGE_FOLDER, PLUGIN, PLUGIN_AGENTS, pluginAgent, type PluginAgent, resolved, stateFolder, userFile, VERSION, versionOf, watcher } from '../plugin.mts';
import { onPath, run } from '../process.mts';
import { releasedTag } from '../release.mts';
import { isObject, printable, real, same } from '../values.mts';
import { start } from './start.mts';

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
  // An experimental host stops no other, unless the command runs its install.
  const warnsOnly = (host: PluginAgent) => PLUGIN_AGENTS[host].experimental === true && host !== active;
  // Preflight every target host CLI before changing anything, so a missing program never leaves hosts drifted.
  const bins = new Map<PluginAgent, string>();
  for (const host of hosts) {
    Object.assign(step, { at: `before changing ${PLUGIN_AGENTS[host].name}`, next: `command -v ${PLUGIN_AGENTS[host].program}, then cedarloom update once it names a file` });
    const bin = onPath(PLUGIN_AGENTS[host].program);
    if (bin) bins.set(host, bin);
    else if (warnsOnly(host)) {
      console.error(`warning: ${PLUGIN_AGENTS[host].program} not found on PATH: the plugin in ${PLUGIN_AGENTS[host].name} was not updated`);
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
  } catch (e) { console.error(`warning: the watcher is not read before the update: ${(e as Error).message}`); }
  // Without usage or session provider: the installed plugin, still the version before the update, need not list the fields this
  // command reads.
  if (kept.length) console.log(`kept running:\n${kept.map((j) => { const [what, , status, job] = task(j); return [what, status, job].join('\t'); }).join('\n')}`);
  const built = watched ? await builtWithoutMode() : [];
  if (built.length) console.log(`From ${VERSION} on, a watched repository without a work mode is in mode fix: the watcher works on its open pull requests, red default branch and security alerts, and its issues marked ready wait. Until now it built in: ${built.join(', ')}\nTo have it build again: cedarloom mode <owner | owner/repo> build`);
  Object.assign(step, { at: 'ending the watcher', next: 'cedarloom stop, then cedarloom update' });
  if (running && PLUGIN_AGENTS[active].inPlace === true) {
    if (endAfterPoll()) step.ended = true;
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
        console.error(`warning: the update of the plugins in ${name} stopped: ${why}; to go on: ${step.next}`);
      } else if (had) throw new Error(why);
      // A host that had no install stops no other either: the command and the installed hosts still move, and todo names it.
      else console.error(`warning: the plugin was not installed in ${name}: ${why}; to install it: ${install}`);
      process.exitCode = 1;
    }
  }
  if (failed.length) writeFileSync(unfinished, failed.join('\n'));
  else rmSync(unfinished, { force: true });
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
// The watched owners and repositories the installed plugin builds in though none names a work mode: only a plugin from before the work
// modes, whose loader prints the list paused. Read before the update replaces it, so one update names them.
async function builtWithoutMode(): Promise<string[]> {
  type Entry = { enabled?: boolean };
  try {
    const { owners, repos, paused } = resolved().watch as unknown as { owners: Record<string, Entry & { repos?: Record<string, Entry> }>; repos: Record<string, Entry>; paused?: string[] };
    if (!paused) return [];
    const on = (entries: Record<string, Entry>, inherited = true) => Object.keys(entries).filter((r) => (entries[r]?.enabled ?? inherited) && !paused.some((p) => same(p, r)));
    // An owner's trigger switches are those of any repository of its own, here _.
    const names = new Map<string, string>();
    for (const o of on(owners)) names.set(`${o}/_`, o);
    for (const r of [...Object.values(owners).flatMap((o) => on(o.repos ?? {}, o.enabled)), ...on(repos)]) names.set(r, r);
    const configs = await configsOf(new Map([...names.keys()].map((r) => [r, null])));
    return [...names].flatMap(([repo, name]) => {
      const cfg = configs.get(repo);
      return cfg && !(cfg instanceof Error) && cfg.flow.triggers.implement.enabled ? [name] : [];
    });
  } catch { return []; /* a config the installed loader refuses starts no watcher, so it built nothing */ }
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

export default command({
  help: { order: 240, text: `  update                           update the plugin in the plugin agent (pluginAgent) and this command, and restart a running watcher; its workers keep running` },
  parse(args) { exactly(args, 0, 'update'); return { name: 'update' }; },
  run() { allowMismatch(); return update(); },
});

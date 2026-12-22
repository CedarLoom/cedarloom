// cedarloom update: moves the plugin of every installed host and this command to npm's version.
import { spawn, type SpawnSyncOptions } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { exactly, REPO } from '../arguments.mts';
import { command } from '../command.mts';
import { HANDED_HOSTS, HANDED_ON } from '../handed-on.mts';
import { inProgress, type Job, task } from '../jobs.mts';
import { NPM_LIMITS, npmGlobalFolder, npmPublishedVersion, updateApp } from '../npm.mts';
import { allowMismatch, below, claudeExtraMarketplaceFile, claudeHasKnownMarketplace, claudeMarketplaceLocation, claudeUserMarketplaceRef, configsOf, configuredHosts, installedList, installOf, loaderPath, MARKETPLACE, missingFile, PACKAGE, PACKAGE_FOLDER, PLUGIN, PLUGIN_AGENTS, pluginAgent, type PluginAgent, readSkillsPin, skillsTag, REPO_SOURCE, stateFolder, userFile, VERSION, versionOf, watcher } from '../plugin.mts';
import { onPath, run } from '../process.mts';
import { releasedTag } from '../release.mts';
import { copilotSkillsInstalled } from '../skills-bundle.mts';
import { isObject, printable, readJson, real } from '../values.mts';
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

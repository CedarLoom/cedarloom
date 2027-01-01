// cedarloom uninstall: takes out what setup and update installed, the watcher's service first, after one yes.
import { existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';
import { inSession } from '@cedarloom/hosts/agents';
import { openCodeInstall } from '@cedarloom/hosts/agent/installs';
import { HOSTS } from '@cedarloom/hosts/registry';
import { codexVersions } from '@cedarloom/shared/codex-cache';
import { running } from '@cedarloom/shared/lock';
import { configHome, dataFolder, stateFolder as cedarloomState, userFolder } from '@cedarloom/shared/state';
import { serves } from '@cedarloom/watcher/service';
import { scan } from '../arguments.mts';
import { codexAgentFiles } from '../codex-agents.mts';
import { command } from '../command.mts';
import { asked } from '../host-offers.mts';
import { inProgress, type Job, task } from '../jobs.mts';
import { NPM_LIMITS } from '../npm.mts';
import { agyPlugins, allowBrokenConfig, allowMismatch, claudeInstall, claudeUserSettings, codexHome, copilotHome, installOf, MARKETPLACE, notInstalled, PACKAGE, PLUGIN, PLUGIN_AGENTS, pluginAgent, type PluginAgent, resolvedEnv, scriptIn, SKILLS_PLUGIN, stateFolder, watcher } from '../plugin.mts';
import { onPath, run } from '../process.mts';
import { printable, readJson, warn } from '../values.mts';
import { endAfterPoll, start } from './start.mts';
import { isObject } from '@cedarloom/shared/is-object';

// Whether each agent has a plugin of the marketplace, and the arguments of its CLI that remove those it has, with the marketplace.
const id = (plugin: string) => `${plugin}@${MARKETPLACE}`;
const MARKET = ['plugin', 'marketplace', 'remove', MARKETPLACE];
const REMOVALS: Record<PluginAgent, { has(plugin: string): boolean; remove(plugins: string[]): string[][] }> = {
  claude: { has: (plugin) => claudeInstall(plugin) !== undefined, remove: (plugins) => [...plugins.map((p) => ['plugin', 'uninstall', id(p), '--scope', 'user']), MARKET] },
  codex: { has: (plugin) => codexVersions(join(codexHome(), 'plugins', 'cache', MARKETPLACE, plugin)).length > 0, remove: (plugins) => [...plugins.map((p) => ['plugin', 'remove', id(p)]), MARKET] },
  antigravity: { has: (plugin) => agyPlugins().some((p) => p['name'] === plugin), remove: (plugins) => plugins.map((p) => ['plugin', 'uninstall', p]) },
  // --force takes the plugins of the marketplace with it.
  copilot: { has: (plugin) => existsSync(join(copilotHome(), 'installed-plugins', MARKETPLACE, plugin)), remove: () => [[...MARKET, '--force']] },
};
type Found = { agent: PluginAgent; plugins: string[]; bin: string };

// Throws while a worker runs, and with purge while a task is taken, as its worktree lies in the state folder.
function refuseBusy(purge: boolean) {
  const jobs = inProgress(watcher<Job[]>('list')), taken = purge ? jobs.filter((j) => j.status === 'taken') : [];
  const workers = jobs.filter((j) => j.status !== 'taken');
  if (!workers.length && !taken.length) return;
  const lines = [...workers, ...taken].map((j) => { const [what, , status, job] = task(j); return `  ${[what, status, job].join('\t')}`; });
  throw new Error([
    'nothing removed, there is work in progress:', ...lines,
    ...(workers.length ? ['Wait for the workers, or stop them: cedarloom stop'] : []),
    ...(taken.length ? ['--purge deletes the worktrees of the tasks you took: finish them, or hand them back with cedarloom handback'] : []),
  ].join('\n'));
}
// Without the plugin nothing ends the watcher or reads its workers, so its files must show neither.
function refuseUnread(agent: PluginAgent) {
  const state = stateFolder(), record = readJson(join(state, 'watcher.json')), jobs = readJson(join(state, 'jobs.json'));
  const up = isObject(record) && [record, record['supervisor']].some((p) => isObject(p) && typeof p['pid'] === 'number' && typeof p['started'] === 'string' && running({ pid: p['pid'], started: p['started'] }));
  const open = Array.isArray(jobs) && jobs.some((j) => isObject(j) && !j['handled'] && !j['ended'] && !j['stopped']);
  if (up || open || serves(state)) throw new Error(`nothing removed: the watcher, its service or a worker is still there, and only the plugin can end it. Install the plugin again, then run cedarloom uninstall: ${notInstalled(agent)}`);
}

// Ends the watcher and removes its service. It ends alone first and starts again where a worker started since the plan: stop would kill that one.
function endWatcher(purge: boolean) {
  const runs = watcher('status')['running'] === true;
  if (runs) {
    const ended = endAfterPoll('restart', 'then the uninstall goes on');
    // One that cedarloom stop ended meanwhile stays stopped.
    try { refuseBusy(purge); } catch (e) { if (ended) start(false); throw e; }
  }
  const { service, notStopped } = watcher<{ service?: string; notStopped: { job: string; message: string }[] }>('stop');
  const why = [...(service ? [`service ${service}`] : []), ...notStopped.map((n) => `${n.job}: ${n.message}`)];
  if (why.length) throw new Error(`nothing removed, the watcher did not end cleanly:\n${why.map((w) => `  ${w}`).join('\n')}`);
}

// Runs the agents' own commands, those of active last and only once the others are done, as a run after a failed one asks its install about
// the watcher; returns what failed. They run in a private folder, so no project's settings steer them.
function removePlugins(found: Found[], active: PluginAgent): string[] {
  if (!found.length) return [];
  mkdirSync(stateFolder(), { recursive: true, mode: 0o700 });
  const cwd = mkdtempSync(join(stateFolder(), 'uninstall-')), env = resolvedEnv(), failed: string[] = [];
  try {
    for (const { agent, plugins, bin } of found.toSorted((a, b) => Number(a.agent === active) - Number(b.agent === active))) {
      const { program, name } = PLUGIN_AGENTS[agent];
      if (agent === active && failed.length) { failed.push(`${name} keeps its plugins until then`); continue; }
      for (const args of REMOVALS[agent].remove(plugins)) if (run(bin, args, { cwd, env, stdio: ['ignore', 'inherit', 'inherit'], ...NPM_LIMITS }).status !== 0) failed.push(`${program} ${args.join(' ')} failed`);
      const left = plugins.filter(REMOVALS[agent].has);
      if (left.length) failed.push(`${name} still has ${left.join(' and ')}`);
    }
  } finally { rmSync(cwd, { recursive: true, force: true }); }
  return failed;
}

// What the user put in place by hand, or what no command here can reach.
function leftToUser(unreached: Omit<Found, 'bin'>[]): string[] {
  const open = openCodeInstall(process.env, (folder) => existsSync(scriptIn(folder, HOSTS.opencode.hookFile)));
  const settings = claudeUserSettings(), line = (readJson(settings) as { statusLine?: { command?: unknown } } | undefined)?.statusLine?.command;
  return [
    ...unreached.map(({ agent, plugins }) => `${PLUGIN_AGENTS[agent].name}: ${PLUGIN_AGENTS[agent].program} is not on PATH, so ${plugins.join(' and ')} stays there`),
    ...(open ? [`OpenCode: take ${open.path} out of plugins in ${open.file}, then delete that clone and cedarloom-*.md in ${join(configHome(), 'opencode', 'agents')}`] : []),
    ...(typeof line === 'string' && line.includes('cedarloom statusline') ? [`Claude Code: take statusLine, which runs cedarloom statusline, out of ${settings}`] : []),
  ];
}

const isLink = (path: string) => lstatSync(path).isSymbolicLink();
// The folders --purge deletes, each with what it holds; of one that is a link, the link alone.
function dataFolders(): { path: string; text: string }[] {
  const folders = [
    { path: userFolder(), text: 'your config' },
    { path: cedarloomState(), text: "the records, the extensions and the workers' worktrees with what they did not push" },
    { path: dataFolder(), text: "the watcher's clones with the commits it kept" },
  ];
  return folders.filter(({ path }) => lstatSync(path, { throwIfNoEntry: false }));
}
// CEDARLOOM_STATE_DIR can name any folder, one above the home folder too.
function holdsHome(path: string): boolean {
  const below = relative(realpathSync.native(path), realpathSync.native(homedir()));
  return !below.startsWith('..') && !isAbsolute(below);
}

async function uninstall({ purge }: { purge: boolean }) {
  if (inSession(process.env)) throw new Error("an agent's session cannot uninstall CedarLoom: the user runs cedarloom uninstall in their own terminal");
  const active = pluginAgent(), readable = installOf(active) !== undefined;
  if (readable) refuseBusy(purge); else refuseUnread(active);
  const installed = (Object.keys(PLUGIN_AGENTS) as PluginAgent[])
    .map((agent) => ({ agent, plugins: [PLUGIN, SKILLS_PLUGIN].filter(REMOVALS[agent].has), bin: onPath(PLUGIN_AGENTS[agent].program) })).filter(({ plugins }) => plugins.length);
  const found = installed.flatMap(({ bin, ...rest }): Found[] => (bin === undefined ? [] : [{ ...rest, bin }]));
  const files = codexAgentFiles(), data = dataFolders(), left = leftToUser(installed.filter(({ bin }) => bin === undefined));
  const wide = purge ? data.find(({ path }) => holdsHome(path)) : undefined;
  if (wide) throw new Error(`nothing removed: ${wide.path} holds your home folder, so --purge does not delete it`);
  const service = serves(stateFolder()), runs = readable && watcher('status')['running'] === true;
  const plan = [
    ...(runs || service ? [service ? 'the watcher and the service that starts it' : 'the watcher'] : []),
    ...found.map(({ agent, plugins }) => `${PLUGIN_AGENTS[agent].name}: the plugins ${plugins.join(' and ')}`),
    ...files,
    ...(purge ? data.map(({ path, text }) => `${path}${isLink(path) ? ' (the link alone)' : ''}: ${text}`) : []),
  ];
  const say = (title: string, lines: string[]) => { if (lines.length) console.log([title, ...lines.map((l) => `  ${printable(l)}`)].join('\n')); };
  say('cedarloom uninstall removes:', plan);
  if (!purge) say('stays, unless you add --purge:', data.map(({ path, text }) => `${path}: ${text}`));
  say('yours to remove:', left);
  if (plan.length) {
    if (!process.stdin.isTTY) throw new Error('nothing removed: no terminal to ask in; run cedarloom uninstall in your own terminal');
    if (!(await asked(purge ? 'Remove all of this? Nothing brings the deleted folders back. [y/N] ' : 'Remove all of this? [y/N] '))) return console.log('nothing removed');
    if (readable) endWatcher(purge);
    const failed = removePlugins(found, active);
    for (const file of files) rmSync(file, { force: true });
    if (failed.length) throw new Error(`not all removed:\n${failed.map((f) => `  ${f}`).join('\n')}\n${purge ? 'No folder is deleted yet. ' : ''}Fix it, then run it again: cedarloom uninstall${purge ? ' --purge' : ''}`);
    if (purge) for (const { path } of dataFolders()) try { rmSync(path, { recursive: true, force: true }); } catch (e) { warn(`${path} is not deleted whole: ${(e as Error).message}`); }
  } else console.log('nothing to remove');
  console.log(`Last, remove the command itself, and the app where you have it:\nnpm uninstall --global ${PACKAGE} @cedarloom/app`);
}

export default command({
  help: { order: 245, text: `  uninstall [--purge]              remove the watcher's service, the plugins in every agent and the review agents setup put in Codex's
                                   folder, after one yes, and name the npm line that removes this command; your config, the records
                                   and the kept commits stay, unless --purge deletes them too; refused while a worker runs, and to
                                   an agent's session` },
  parse(args) { return { name: 'uninstall', purge: scan(args, { purge: {} }, 'uninstall [--purge]').has('purge') }; },
  run(c) { allowMismatch(); allowBrokenConfig(); return uninstall(c); },
});

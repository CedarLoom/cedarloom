// cedarloom watch: the repositories and owners the watcher works in.
import { resolve } from 'node:path';
import { levelOf, MERGES } from '@cedarloom/config/action-rows';
import { modeOf } from '@cedarloom/shared/order';
import { exactly, LOGIN, repoArg, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { type WatchEdit } from '../config-edit.mts';
import { write } from '../config-write.mts';
import { configIn, configsOf, resolved, watcherAsync } from '../plugin.mts';
import { readPolledPulls } from '../polled-pulls.mts';
import { cedarloomFiles, refuseUndiscovered, watchedRepos } from '../repositories.mts';
import { reads, takeStored } from '../stored.mts';
import { userDoc } from '../user-config.mts';
import { type Doc, isObject, same } from '../values.mts';

// watch list: each watched repository, by name, with its work mode and the highest risk the watcher merges there by itself:
// each default branch's cedarloom.json, read at once, then one loader process for all of them.
async function watchList(json: boolean) {
  takeStored();
  const cfg = resolved();
  const names = (await watchedRepos(cfg, readPolledPulls())).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
  // Where the watcher works in each, as its clones command names it, read beside the host's files.
  const folders = json ? watcherAsync<Record<string, { clone: string; cloned: boolean }>>('clones', JSON.stringify(names)) : undefined;
  folders?.catch(() => { /* thrown where it is awaited, after a file not read */ });
  const pages = json ? watcherAsync('pages', JSON.stringify(names)) : undefined;
  pages?.catch(() => { /* thrown where it is awaited */ });
  // A file not read ends the command.
  const configs = await configsOf(new Map([...await cedarloomFiles(names)].map(([repo, file]) => { if (file instanceof Error) throw file; return [repo, file]; })));
  const repos = names.map((repo) => ({ repo, workMode: modeOf(cfg.watch, repo), merges: levelOf(configIn(configs, repo).answers.merge) }));
  if (folders) {
    const at = await folders;
    return console.log(JSON.stringify({ repos: repos.map((r) => ({ ...r, ...at[r.repo] })), pages: await pages, reads: reads() }, null, 2));
  }
  if (!repos.length && !process.exitCode) console.log('no watched repositories; to watch one: cedarloom watch add <owner/repo> <path>');
  const width = Math.max(0, ...repos.map((r) => r.repo.length));
  for (const r of repos) console.log(`${r.repo.padEnd(width)}  ${r.workMode.padEnd(5)}  merges ${MERGES[r.merges]}`);
}

// Refuses to remove a repository that neither the user config names, by its own text, as a removal may repair one the loader refuses or stop
// watching one its host no longer finds, nor its watched owner has.
async function refuseUnknown(repo: string) {
  const part = (doc: unknown, key: string): Doc => (isObject(doc) && isObject(doc[key]) ? doc[key] : {});
  const doc = userDoc(), watch = part(doc, 'watch');
  const named = [doc, watch, ...Object.values(part(watch, 'owners'))].flatMap((at) => Object.keys(part(at, 'repos')));
  if (!named.some((name) => same(name, repo))) await refuseUndiscovered(resolved(), repo, '');
}

// What watch add says once written: the work mode target starts in, and how to let the watcher build there.
function startMode(target: string) {
  const doc = userDoc();
  const watch: Parameters<typeof modeOf>[0] = { owners: {}, repos: {}, ...(isObject(doc['watch']) ? doc['watch'] : {}) };
  const owner = !target.includes('/');
  const mode = owner ? Object.entries(watch.owners).find(([name]) => same(name, target))?.[1].workMode ?? 'fix' : modeOf(watch, target);
  const does = {
    off: 'the watcher does not watch it', watch: 'the watcher only shows it, and starts and merges nothing',
    fix: 'the watcher works on open pull requests and a red default branch, merges where the level of autonomy allows it, fixes security alerts only with the trigger alerts, and builds no issue', build: 'the watcher also builds its ready issues',
  }[mode];
  console.log(`${owner ? `repositories of ${target} without a mode of their own start` : `${target} starts`} in work mode ${mode}: ${does}`);
  if (mode !== 'build') console.log(`to let it build: cedarloom mode ${target} build`);
}

type Watch = WatchEdit | { name: 'watch list'; json: boolean };
export default command({
  help: { order: 210, text: `  watch add <owner>                watch every repository of a user or organization on the host
  watch add <owner/repo> [<path>]  watch a repository: its clone's path, or none when its owner is watched
  watch remove <owner | owner/repo>
  watch list [--json]              the repositories the watcher polls, each with its work mode and what merges there by itself` },
  parse(args): Watch {
    const [verb, target, path] = args;
    if (verb === 'list' && (args.length === 1 || (args.length === 2 && target === '--json'))) return { name: 'watch list', json: target === '--json' };
    if (verb !== 'add' && verb !== 'remove') throw new Usage('watch add | remove <owner or owner/repo> | watch list [--json]');
    const name = `watch ${verb}` as const;
    if (target !== undefined && LOGIN.test(target)) {
      exactly(args, 2, 'watch');
      return { name, target };
    }
    const repo = repoArg(target);
    if (verb === 'remove' || path === undefined) {
      exactly(args, 2, 'watch');
      return { name, target: repo };
    }
    if (!path) throw new Usage('watch add: the clone path is empty');
    exactly(args, 3, 'watch');
    return { name, target: repo, path: resolve(path) };
  },
  async run(c) {
    if (c.name === 'watch list') return watchList(c.json);
    if (c.name === 'watch remove' && c.target.includes('/')) await refuseUnknown(c.target);
    write(c);
    if (c.name !== 'watch add') return;
    startMode(c.target);
    if (c.path !== undefined && !(await watcherAsync<Record<string, { cloned: boolean }>>('clones', JSON.stringify([c.target])))[c.target]?.cloned) {
      console.log(`${c.path} is no clone of ${c.target} yet: no worker starts there until it is`);
    }
  },
  action: (c) => (c.name === 'watch list' ? undefined : { command: c.name, target: c.target }),
});

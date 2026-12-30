// cedarloom watch: the repositories and owners the watcher works in.
import { resolve } from 'node:path';
import { levelOf, MERGES } from '@cedarloom/config/action-rows';
import { entriesIn, entryOf, modeOf, ownerOf } from '@cedarloom/shared/order';
import { exactly, LOGIN, repoArg, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { type WatchEdit } from '../config-edit.mts';
import { write } from '../config-write.mts';
import { configIn, configsOf, type Labels, resolved, watcherAsync } from '../plugin.mts';
import { readPolledPulls } from '../polled-pulls.mts';
import { readyBoard } from '../ready-board.mts';
import { cedarloomFiles, problemLine, problems, refuseUndiscovered, watchedRepos } from '../repositories.mts';
import { reads, takeStored } from '../stored.mts';
import { userDoc } from '../user-config.mts';
import { isObject, same, warn } from '../values.mts';

// How many ready issues of each repository, by name in lower case, would start in the mode active, by the watcher's last read of them:
// those no label and no blocker holds; null for a repository it has not read, or one with unread blockers.
function startable(): (repo: string, labels: Labels) => number | null {
  let board: ReturnType<typeof readyBoard> = [];
  try { board = readyBoard(); } catch (e) { warn((e as Error).message); }
  return (repo, { session, needsHuman, deferred }) => {
    const open = board.find((b) => same(b.repo, repo))?.issues
      .filter((i) => !i.labels.some((l) => [session, needsHuman, deferred].some((held) => same(l, held))));
    // One whose blockers the watcher has not read may or may not start, so there is no count.
    return !open || open.some((i) => i.blockers === null) ? null : open.filter((i) => !i.blockers?.length).length;
  };
}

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
  // A file not read ends the command, but for a repository the host does not find, which is listed as missing.
  const configs = await configsOf(new Map([...await cedarloomFiles(names)].map(([repo, file]) => { if (file instanceof Error && !problems.has(repo.toLowerCase())) throw file; return [repo, file instanceof Error ? null : file]; })));
  const repos = names.map((repo) => {
    const workMode = modeOf(cfg, repo), problem = problems.get(repo.toLowerCase())?.problem;
    return { repo, workMode, merges: problem || workMode === 'off' ? 'none' as const : levelOf(configIn(configs, repo).answers.merge), ...(problem && { problem }) };
  });
  if (folders) {
    const at = await folders, wouldStart = startable();
    const modeFrom = (repo: string) => (entryOf(cfg, repo)?.workMode ? 'own' : ownerOf(cfg, repo)?.workMode ? 'owner' : 'default');
    const rows = repos.map((r) => ({ ...r, modeFrom: modeFrom(r.repo), wouldStart: r.problem ? null : wouldStart(r.repo, configIn(configs, r.repo).labels), ...at[r.repo] }));
    const owners = Object.entries(cfg.owners).flatMap(([owner, { workMode }]) => (workMode ? [{ owner, workMode }] : []));
    return console.log(JSON.stringify({ repos: rows, owners, pages: await pages, reads: reads() }, null, 2));
  }
  if (!repos.length && !process.exitCode) console.log('no watched repositories; to watch one: cedarloom watch add <owner/repo> <path>');
  const width = Math.max(0, ...repos.map((r) => r.repo.length));
  for (const r of repos) console.log(r.problem ? problemLine(r.repo, r.problem) : `${r.repo.padEnd(width)}  ${r.workMode.padEnd(8)}  merges ${MERGES[r.merges]}`);
}

// Refuses to remove a repository that neither the user config names, by its own text, as a removal may repair one the loader refuses or stop
// watching one its host no longer finds, nor its watched owner has.
async function refuseUnknown(repo: string) {
  const { repos } = userDoc();
  if (!Object.keys(isObject(repos) ? repos : {}).some((name) => same(name, repo))) await refuseUndiscovered(resolved(), repo, '');
}

// What watch add says once written: the work mode target starts in, and how to let the watcher build there.
function startMode(target: string) {
  const watch = entriesIn(userDoc()), owner = !target.includes('/');
  const mode = modeOf(watch, owner ? `${target}/*` : target);
  const does = {
    off: 'the watcher only shows it, and starts and merges nothing',
    maintain: 'the watcher works on open pull requests and a red default branch, merges where the level of autonomy allows it, fixes security alerts only with the trigger alerts, and builds no issue', active: 'the watcher also builds its ready issues',
  }[mode];
  console.log(`${owner ? `repositories of ${target} without a mode of their own start` : `${target} starts`} in work mode ${mode}: ${does}`);
  if (mode !== 'active') console.log(`to let it build: cedarloom mode ${target} active`);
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

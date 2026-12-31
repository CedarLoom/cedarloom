// cedarloom watch: the repositories and owners the watcher works in.
import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { levelOf, MERGES } from '@cedarloom/config/action-rows';
import { originRepo } from '@cedarloom/config/origin';
import { originOf } from '@cedarloom/contracts/names';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';
import { withLock } from '@cedarloom/shared/lock';
import { entriesIn, entryOf, isLeftAlone, type Mode, modeOf, ownerOf, watchesOwner, watchesRepo } from '@cedarloom/shared/order';
import { exactly, LOGIN, repoArg, scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { type Removed, type WatchEdit } from '../config-edit.mts';
import { write } from '../config-write.mts';
import { createLabels, labelName, missingLabels } from '../labels.mts';
import { configIn, configsOf, type Labels, resolved, stateFolder, watcherAsync } from '../plugin.mts';
import { readPolledPulls } from '../polled-pulls.mts';
import { readyBoard } from '../ready-board.mts';
import { cedarloomFiles, discovered, type Listed, ownerRepositories, problemLine, problems, refuseUndiscovered, watchedRepos } from '../repositories.mts';
import { reads, takeStored } from '../stored.mts';
import { userDoc } from '../user-config.mts';
import { isObject, readJson, same, warn } from '../values.mts';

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

// Why a repository of a watched owner is left out.
const whyLeftOut = (r: Listed) => (r.isArchived ? 'archived' : r.isFork ? 'fork' : discovered(r) ? 'excluded' : 'readonly');
// The repositories watching owner brings in, and those it leaves out.
async function ownerParts(owner: string) {
  // The file's own entries: the loader drops a lone watched false while its owner is not watched yet.
  const watch = entriesIn(userDoc()), listed = await ownerRepositories(owner);
  const takes = (r: Listed) => discovered(r) && !isLeftAlone(watch, r.nameWithOwner);
  return { repos: listed.filter(takes).map((r) => r.nameWithOwner), leftOut: listed.filter((r) => !takes(r)).map((r) => ({ repo: r.nameWithOwner, why: whyLeftOut(r) })) };
}

// An owner or a repository by its name or its address, also one without https://, on a supported host: on another one the same name is
// somebody else's.
function named(value: string): string {
  const at = value.replace(/\/+$/, '');
  // An owner's address is that of a repository without its last part.
  const name = [at, `https://${at}`].map((url) => originOf(url)?.repo ?? originOf(`${url}/x`)?.repo.slice(0, -2)).find(Boolean) ?? at;
  return LOGIN.test(name) ? name : repoArg(name);
}

// watch plan: what watch add of a folder's repository, a repository or an owner would bring. It writes nothing.
async function watchPlan({ target, folder, json }: { target?: string; folder?: string; json: boolean }) {
  if (folder !== undefined && !existsSync(join(folder, '.git'))) throw new Error(`${folder}: not the top folder of a git repository`);
  const name = folder === undefined ? target! : originRepo(folder);
  if (name === undefined) throw new Error(`${folder}: no origin names a supported repository`);
  const owner = !name.includes('/'), watch = entriesIn(userDoc()), key = owner ? `${name}/*` : name;
  const ownerWatched = watchesOwner(ownerOf(watch, key));
  // Discovery of a watched owner skips some of its repositories, such as a fork, which an entry of its own then watches.
  const found = async () => (await ownerParts(name.split('/')[0]!)).repos.some((repo) => same(repo, name));
  const watched = owner ? ownerWatched : watchesRepo(entryOf(watch, name)) || (ownerWatched && await found());
  const parts = owner ? await ownerParts(name) : { repos: [name], leftOut: [] };
  const labels: { repo: string; names: string[] }[] = [], unread: string[] = [];
  for (const repo of parts.repos) {
    try {
      const names = (await missingLabels(repo)).map(labelName);
      if (names.length) labels.push({ repo, names });
    } catch (e) {
      // A repository named alone that is not read does not exist, or this login cannot see it.
      if (!owner) throw e;
      // Not warn: the plan names it, and an exit 1 would take the whole plan from its reader.
      console.error(`warning: ${repo}: labels not read: ${(e as Error).message}`);
      unread.push(repo);
    }
  }
  const plan = { target: name, path: folder ?? null, watched, workMode: watched ? modeOf(watch, key) : null, ...parts, labels, unread };
  if (json) return console.log(JSON.stringify(plan, null, 2));
  console.log(watched ? `${name}: watched already, in work mode ${plan.workMode}` : name);
  if (owner) console.log(`comes in: ${plan.repos.join(', ') || 'none'}`);
  for (const { repo, why } of plan.leftOut) console.log(`left out: ${repo} (${why})`);
  for (const { repo, names } of labels) console.log(`labels missing in ${repo}: ${names.join(', ')}`);
}

// What each watch remove took out, by target in lower case, for watch restore.
const removedFile = () => join(stateFolder(), 'watcher', 'watch-removed.json');
const removed = (): Record<string, Removed> => {
  const doc = readJson(removedFile());
  return isObject(doc) ? (doc as Record<string, Removed>) : {};
};
function keep(target: string, took: Removed | undefined) {
  mkdirSync(dirname(removedFile()), { recursive: true, mode: 0o700 });
  withLock(`${removedFile()}.lock`, () => {
    const all = removed();
    if (took) all[target.toLowerCase()] = took;
    else delete all[target.toLowerCase()];
    writeFileAtomic(removedFile(), `${JSON.stringify(all, null, 2)}\n`, { mode: 0o600 });
  }, 30_000);
}

// The labels watch add --labels creates: of the repository, or of each the owner brings in.
async function labelAll(target: string) {
  for (const repo of target.includes('/') ? [target] : (await ownerParts(target)).repos) {
    try {
      createLabels(repo, await missingLabels(repo));
    } catch (e) {
      console.error(`${repo}: labels not created: ${(e as Error).message}`);
      process.exitCode = 1;
    }
  }
}

type Add = { name: 'watch add'; target: string; path?: string; mode?: Mode; labels?: true };
type Watch = Add | { name: 'watch remove'; target: string } | { name: 'watch restore'; target: string } | { name: 'watch list'; json: boolean }
  | { name: 'watch plan'; target?: string; folder?: string; json: boolean };
const PLAN = 'watch plan <owner | owner/repo | address> | --folder <path> [--json]';
export default command({
  help: { order: 210, text: `  watch add <owner> [--mode <mode>] [--labels]
                                   watch every repository of a user or organization on the host
  watch add <owner/repo> [<path>] [--mode <mode>] [--labels]
                                   watch a repository: its clone's path, or none when its owner is watched; --mode: off, maintain or
                                   active; --labels: create the CedarLoom labels it lacks
  watch plan <owner | owner/repo | address> | --folder <path> [--json]
                                   what watch add would bring in and leave out, and the labels missing; writes nothing
  watch remove <owner | owner/repo>
  watch restore <owner | owner/repo>
                                   put back what the last watch remove of it took out, with all its settings
  watch list [--json]              the repositories the watcher polls, each with its work mode and what merges there by itself` },
  parse(args): Watch {
    if (args[0] === 'plan') {
      const flags = scan(args.slice(1), { json: {}, folder: { value: 'plain' } }, PLAN, { max: 1 });
      const [value] = flags.positionals, folder = flags.one('folder');
      if ((value === undefined) === (folder === undefined) || folder === '') throw new Usage(PLAN);
      const of = folder === undefined ? { target: named(value!) } : { folder: resolve(folder.replace(/^~(?=$|\/)/, homedir())) };
      return { name: 'watch plan', json: flags.has('json'), ...of };
    }
    // watch add's own options, taken out before its arguments are counted.
    const rest = [...args], add: Pick<Add, 'mode' | 'labels'> = {};
    if (rest[0] === 'add') {
      const at = rest.indexOf('--mode');
      if (at >= 0) {
        const [, mode] = rest.splice(at, 2);
        if (mode !== 'off' && mode !== 'maintain' && mode !== 'active') throw new Usage(`watch add --mode: off, maintain or active, not ${mode ?? '(none)'}`);
        add.mode = mode;
      }
      if (rest.includes('--labels')) {
        rest.splice(rest.indexOf('--labels'), 1);
        add.labels = true;
      }
    }
    const [verb, target, path] = rest;
    if (verb === 'list' && (rest.length === 1 || (rest.length === 2 && target === '--json'))) return { name: 'watch list', json: target === '--json' };
    if (verb !== 'add' && verb !== 'remove' && verb !== 'restore') throw new Usage(`watch add | remove | restore <owner or owner/repo> | ${PLAN} | watch list [--json]`);
    const name = `watch ${verb}` as const;
    if (target !== undefined && LOGIN.test(target)) {
      exactly(rest, 2, 'watch');
      return { ...add, name, target };
    }
    const repo = repoArg(target);
    if (verb !== 'add' || path === undefined) {
      exactly(rest, 2, 'watch');
      return { ...add, name, target: repo };
    }
    if (!path) throw new Usage('watch add: the clone path is empty');
    exactly(rest, 3, 'watch');
    return { ...add, name: 'watch add', target: repo, path: resolve(path) };
  },
  async run(c) {
    if (c.name === 'watch list') return watchList(c.json);
    if (c.name === 'watch plan') return watchPlan(c);
    if (c.name === 'watch restore') {
      const saved = removed()[c.target.toLowerCase()];
      if (!saved) throw new Error(`${c.target}: no watch remove of it to take back, so nothing is written`);
      write({ name: c.name, target: c.target, saved });
      return keep(c.target, undefined);
    }
    if (c.name === 'watch remove') {
      if (c.target.includes('/')) await refuseUnknown(c.target);
      const remove: WatchEdit = { name: c.name, target: c.target };
      write(remove);
      return keep(c.target, remove.took);
    }
    const { labels, ...add } = c;
    write(add);
    startMode(c.target);
    if (labels) await labelAll(c.target);
    if (c.path !== undefined && !(await watcherAsync<Record<string, { cloned: boolean }>>('clones', JSON.stringify([c.target])))[c.target]?.cloned) {
      console.log(`${c.path} is no clone of ${c.target} yet: no worker starts there until it is`);
    }
  },
  action: (c) => (c.name === 'watch list' || c.name === 'watch plan' ? undefined : { command: c.name, target: c.target }),
});

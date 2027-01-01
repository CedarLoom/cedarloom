// cedarloom watch: the repositories and owners the watcher works in.
import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { levelOf, MERGES } from '@cedarloom/config/action-rows';
import { ORIGINS, originOf } from '@cedarloom/contracts/names';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';
import { Failure } from '@cedarloom/shared/failure';
import { withLock } from '@cedarloom/shared/lock';
import { entriesIn, entryOf, type Mode, modeOf, ownerOf, watchesOwner, watchesRepo } from '@cedarloom/shared/order';
import { LOGIN, repoArg, scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { type Removed, type WatchEdit } from '../config-edit.mts';
import { write } from '../config-write.mts';
import { createLabels, labelName, missingLabels } from '../labels.mts';
import { configIn, configsOf, type Labels, resolved, stateFolder, userConfigsOf, watcherAsync } from '../plugin.mts';
import { readPolledPulls } from '../polled-pulls.mts';
import { run } from '../process.mts';
import { readyBoard } from '../ready-board.mts';
import { atHost, cedarloomFiles, leftOut, ownerRepositories, problemLine, problems, refuseGone, refuseUndiscovered, watchedRepos } from '../repositories.mts';
import { reads, takeStored } from '../stored.mts';
import { userDoc } from '../user-config.mts';
import { type Doc, readJson, same, warn } from '../values.mts';
import { isObject } from '@cedarloom/shared/is-object';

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
  if (!repos.length && !process.exitCode) console.log('no watched repositories; to watch one: cedarloom watch add <owner/repo>');
  const width = Math.max(0, ...repos.map((r) => r.repo.length));
  for (const r of repos) console.log(r.problem ? problemLine(r.repo, r.problem) : `${r.repo.padEnd(width)}  ${r.workMode.padEnd(8)}  merges ${MERGES[r.merges]}`);
}

// Refuses to remove a repository that neither the user config names, by its own text, as a removal may repair one the loader refuses or stop
// watching one its host no longer finds, nor its watched owner has.
async function refuseUnknown(repo: string) {
  const { repos } = userDoc();
  if (!Object.keys(isObject(repos) ? repos : {}).some((name) => same(name, repo))) await refuseUndiscovered(resolved(), repo, '');
}

// The repositories watching owner brings in, and those it leaves out with why.
async function ownerParts(owner: string) {
  // The user config's own entries: the loader leaves out a removed repository whose owner is not watched.
  const cfg = entriesIn(userDoc());
  const listed = (await atHost(ownerRepositories(owner))).map((r) => ({ repo: r.nameWithOwner, reason: leftOut(cfg, r) }));
  return { watches: listed.filter((r) => !r.reason).map((r) => r.repo), leftOut: listed.flatMap(({ repo, reason }) => (reason ? [{ repo, reason }] : [])) };
}

// watch add <owner> --dry-run: the owner's parts. Writes nothing.
async function dryRun(owner: string, json: boolean) {
  const { watches, leftOut: left } = await ownerParts(owner);
  if (json) return console.log(JSON.stringify({ owner, watches, leftOut: left }, null, 2));
  console.log([`would watch ${watches.length} of ${watches.length + left.length} repositories of ${owner}:`, ...watches.map((r) => `  ${r}`), ...(left.length ? ['left out:', ...left.map((r) => `  ${r.repo}  ${REASONS[r.reason]}`)] : [])].join('\n'));
}
const REASONS = { fork: 'fork', archived: 'archived', 'no-push': 'no push right', removed: 'removed with watch remove' };

// An owner or a repository by its name or its address, also one without https://, on a supported host: on another one the same name is
// somebody else's. address: the one its host is read from, none for a name.
function named(value: string): { target: string; address?: string } {
  const at = value.replace(/\/+$/, '');
  for (const address of [at, `https://${at}`]) {
    // An owner's address is that of a repository without its last part.
    const repo = originOf(address)?.repo, ofOwner = originOf(`${address}/x`)?.repo.slice(0, -2), name = repo ?? ofOwner;
    if (name) return { target: LOGIN.test(name) ? name : repoArg(name), address: repo ? address : `${address}/x` };
  }
  return { target: LOGIN.test(at) ? at : repoArg(at) };
}
// Refuses an address on another host than the repository provider of target, an owner or a repository: there the same name is somebody else's.
async function refuseOtherHost(target: string, address: string) {
  const cfg = target.includes('/') ? configIn(await userConfigsOf([target]), target) : resolved();
  const provider = cfg.providers?.['repository'] ?? 'github';
  if (!ORIGINS[provider]?.(address)) throw new Error(`the address is on another host than your repository provider ${provider}: set providers.repository, then run this again`);
}

// watch plan's names of the reasons.
const WHY = { fork: 'fork', archived: 'archived', 'no-push': 'readonly', removed: 'excluded' } as const;
// watch plan: what watch add of a folder's repository, a repository or an owner would bring. It writes nothing.
async function watchPlan({ target, address, folder, json }: { target?: string; address?: string; folder?: string; json: boolean }) {
  if (folder !== undefined && !existsSync(join(folder, '.git'))) throw new Error(`${folder}: not the top folder of a git repository`);
  const at = folder === undefined ? address : run('git', ['-C', folder, 'remote', 'get-url', 'origin']).stdout.trim();
  const name = folder === undefined ? target! : originOf(at!)?.repo;
  if (name === undefined) throw new Error(`${folder}: no origin names a supported repository`);
  if (at !== undefined) await refuseOtherHost(name, at);
  const owner = !name.includes('/'), watch = entriesIn(userDoc()), key = owner ? `${name}/*` : name;
  const ownerWatched = watchesOwner(ownerOf(watch, key));
  // Discovery of a watched owner skips some of its repositories, such as a fork, which an entry of its own then watches.
  const found = async () => (await ownerParts(name.split('/')[0]!)).watches.some((repo) => same(repo, name));
  const watched = owner ? ownerWatched : watchesRepo(entryOf(watch, name)) || (ownerWatched && await found());
  const of = owner ? await ownerParts(name) : { watches: [name], leftOut: [] };
  const parts = { repos: of.watches, leftOut: of.leftOut.map(({ repo, reason }) => ({ repo, why: WHY[reason] })) };
  // The owner's mode does not reach these.
  const ownModes = owner ? parts.repos.flatMap((repo) => { const workMode = entryOf(watch, repo)?.workMode; return workMode ? [{ repo, workMode }] : []; }) : [];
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
  const plan = { target: name, path: folder ?? null, watched, workMode: watched ? modeOf(watch, key) : null, ...parts, ownModes, labels, unread };
  if (json) return console.log(JSON.stringify(plan, null, 2));
  console.log(watched ? `${name}: watched already, in work mode ${plan.workMode}` : name);
  if (owner) console.log(`comes in: ${plan.repos.join(', ') || 'none'}`);
  for (const { repo, workMode } of ownModes) console.log(`keeps its own work mode: ${repo} (${workMode})`);
  for (const { repo, why } of plan.leftOut) console.log(`left out: ${repo} (${why})`);
  for (const { repo, names } of labels) console.log(`labels missing in ${repo}: ${names.join(', ')}`);
}

// What each watch remove took out, by target in lower case, for watch restore.
const removedFile = () => join(stateFolder(), 'watch-removed.json');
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
  for (const repo of target.includes('/') ? [target] : (await ownerParts(target)).watches) {
    try {
      createLabels(repo, await missingLabels(repo));
    } catch (e) {
      console.error(`${repo}: labels not created: ${(e as Error).message}`);
      process.exitCode = 1;
    }
  }
}

// The owners and repos entries a removal changed, as they were: cedarloom config set <key> <value> puts each back, null takes it out.
const changedEntries = (before: Doc, after: Doc) => (['owners', 'repos'] as const).flatMap((section) => {
  const [was, now] = [before, after].map((doc) => (isObject(doc[section]) ? doc[section] : {})) as [Doc, Doc];
  return Object.keys({ ...was, ...now }).filter((name) => !isDeepStrictEqual(was[name], now[name])).map((name) => ({ key: `${section}.${name}`, value: was[name] ?? null }));
});

// The work mode target starts in.
const startsIn = (target: string) => modeOf(entriesIn(userDoc()), target.includes('/') ? target : `${target}/*`);
// What watch add says once written: that mode, and how to let the watcher build there.
function startMode(target: string) {
  const owner = !target.includes('/'), mode = startsIn(target);
  const does = {
    off: 'the watcher only shows it, and starts and merges nothing',
    maintain: 'the watcher works on open pull requests and a red default branch, merges where the level of autonomy allows it, fixes security alerts only with the trigger alerts, and builds no issue', active: 'the watcher also builds its ready issues',
  }[mode];
  console.log(`${owner ? `repositories of ${target} without a mode of their own start` : `${target} starts`} in work mode ${mode}: ${does}`);
  if (mode !== 'active') console.log(`to let it build: cedarloom mode ${target} active`);
}

type Watch =
  | { name: 'watch add'; target: string; path?: string; address?: string; mode?: Mode; labels: boolean; dryRun: boolean; json: boolean }
  | { name: 'watch remove'; target: string; json: boolean }
  | { name: 'watch restore'; target: string }
  | { name: 'watch plan'; target?: string; address?: string; folder?: string; json: boolean }
  | { name: 'watch list'; json: boolean };
const PLAN = 'watch plan <owner | owner/repo | address> | --folder <path> [--json]';
const USAGE = `watch add <owner> [--dry-run] [--json] | watch add <owner or owner/repo or address> [<path>] [--mode <off | maintain | active>] [--labels | --json] | watch remove <owner or owner/repo> [--json] | watch restore <owner or owner/repo> | ${PLAN} | watch list [--json]`;

// The repository a git address names on any known host.
function addressed(address: string) {
  const found = originOf(address);
  if (!found) throw new Failure('the address names no repository on a host CedarLoom knows; for a host of your own, set the variable that names it (GH_HOST, GITLAB_HOST, GITEA_HOST, FORGEJO_HOST or AZURE_DEVOPS_ORG_URL)', { code: 'host.unknown', params: {} });
  return found.repo;
}

function parsePlan(args: string[]): Watch {
  const flags = scan(args, { json: {}, folder: { value: 'plain' } }, PLAN, { max: 1 });
  const [value] = flags.positionals, folder = flags.one('folder');
  if ((value === undefined) === (folder === undefined)) throw new Usage(PLAN);
  const of = folder === undefined ? named(value!) : { folder: resolve(folder.replace(/^~(?=$|\/)/, homedir())) };
  return { name: 'watch plan', json: flags.has('json'), ...of };
}

function parseAdd(args: string[]): Watch {
  const s = scan(args, { json: {}, 'dry-run': {}, labels: {}, mode: { value: 'plain' } }, USAGE, { max: 2, literal: true });
  const [target, path] = s.positionals, mode = s.one('mode'), json = s.has('json'), dry = s.has('dry-run'), labels = s.has('labels');
  const owner = target !== undefined && LOGIN.test(target);
  if (mode !== undefined && mode !== 'off' && mode !== 'maintain' && mode !== 'active') throw new Usage(`watch add --mode: off, maintain or active, not ${mode}`);
  if (dry && (!owner || path !== undefined || mode !== undefined || labels)) throw new Usage(USAGE);
  // The labels' creation prints lines of its own.
  if (labels && json) throw new Usage(USAGE);
  // Only an address holds a colon.
  const address = target?.includes(':') ? target : undefined;
  const name = owner ? target : repoArg(address === undefined ? target : addressed(address));
  if (path === '') throw new Usage('watch add: the clone path is empty');
  if (owner && path !== undefined) throw new Usage(USAGE);
  return { name: 'watch add', target: name, dryRun: dry, json, labels, ...(mode !== undefined && { mode }), ...(address !== undefined && { address }), ...(path !== undefined && { path: resolve(path) }) };
}

function parseWatch([verb, ...rest]: string[]): Watch {
  if (verb === 'plan') return parsePlan(rest);
  if (verb === 'add') return parseAdd(rest);
  if (verb !== 'remove' && verb !== 'restore' && verb !== 'list') throw new Usage(USAGE);
  const s = scan(rest, verb === 'restore' ? {} : { json: {} }, USAGE, { max: verb === 'list' ? 0 : 1, literal: true });
  const json = s.has('json'), [value] = s.positionals;
  if (verb === 'list') return { name: 'watch list', json };
  const target = value !== undefined && LOGIN.test(value) ? value : repoArg(value);
  return verb === 'restore' ? { name: 'watch restore', target } : { name: 'watch remove', target, json };
}

async function watchAdd(c: Extract<Watch, { name: 'watch add' }>) {
  const { target, path, address, mode } = c;
  if (c.dryRun) return dryRun(target, c.json);
  if (target.includes('/')) {
    if (address !== undefined) await refuseOtherHost(target, address);
    await refuseGone(target);
  }
  write({ name: c.name, target, ...(path !== undefined && { path }), ...(mode !== undefined && { mode }) }, undefined, c.json);
  if (c.json) return console.log(JSON.stringify({ target, workMode: startsIn(target) }, null, 2));
  startMode(target);
  if (c.labels) await labelAll(target);
  if (path !== undefined && !(await watcherAsync<Record<string, { cloned: boolean }>>('clones', JSON.stringify([target])))[target]?.cloned) {
    console.log(`${path} is no clone of ${target} yet: no worker starts there until it is`);
  }
}

export default command({
  help: { order: 210, text: `  watch add <owner> [--mode <mode>] [--labels | --json]
                                   watch every repository of a user or organization on the host
  watch add <owner> --dry-run [--json]
                                   only list which, and those left out with why
  watch add <owner/repo> [<path>] [--mode <mode>] [--labels | --json]
                                   watch a repository the host has, named also by its address: in your
                                   clone at path, else in the watcher's own; --mode: off, maintain or
                                   active; --labels: create the CedarLoom labels it lacks
  watch plan <owner | owner/repo | address> | --folder <path> [--json]
                                   what watch add would bring in and leave out, and the labels missing; writes nothing
  watch remove <owner | owner/repo> [--json]
  watch restore <owner | owner/repo>
                                   put back what the last watch remove of it took out, with all its settings
  watch list [--json]              the repositories the watcher polls, each with its work mode and what merges there by itself` },
  parse: parseWatch,
  async run(c) {
    if (c.name === 'watch list') return watchList(c.json);
    if (c.name === 'watch plan') return watchPlan(c);
    if (c.name === 'watch add') return watchAdd(c);
    if (c.name === 'watch restore') {
      const saved = removed()[c.target.toLowerCase()];
      if (!saved) throw new Error(`${c.target}: no watch remove of it to take back, so nothing is written`);
      write({ name: c.name, target: c.target, saved });
      return keep(c.target, undefined);
    }
    if (c.target.includes('/')) await refuseUnknown(c.target);
    const remove: WatchEdit = { name: c.name, target: c.target };
    const { before, after } = write(remove, undefined, c.json, () => keep(c.target, remove.took));
    if (c.json) console.log(JSON.stringify({ removed: changedEntries(before, after) }, null, 2));
  },
  action: (c) => (c.name === 'watch list' || c.name === 'watch plan' || (c.name === 'watch add' && c.dryRun) ? undefined : { command: c.name, target: c.target }),
});

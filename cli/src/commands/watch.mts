// cedarloom watch: the repositories and owners the watcher works in.
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { levelOf, MERGES } from '@cedarloom/config/action-rows';
import { ORIGINS, originOf } from '@cedarloom/contracts/names';
import { Failure } from '@cedarloom/shared/failure';
import { entriesIn, entryOf, modeOf, ownerOf } from '@cedarloom/shared/order';
import { LOGIN, repoArg, scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { write } from '../config-write.mts';
import { configIn, configsOf, type Labels, resolved, watcherAsync } from '../plugin.mts';
import { readPolledPulls } from '../polled-pulls.mts';
import { readyBoard } from '../ready-board.mts';
import { atHost, cedarloomFiles, leftOut, ownerRepositories, problemLine, problems, refuseGone, refuseUndiscovered, watchedRepos } from '../repositories.mts';
import { reads, takeStored } from '../stored.mts';
import { userDoc } from '../user-config.mts';
import { type Doc, isObject, same, warn } from '../values.mts';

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

// watch add <owner> --dry-run: the repositories watching the owner would add, and those it would leave out with why. Writes nothing.
async function watchPlan(owner: string, json: boolean) {
  // The user config's own entries: the loader leaves out a removed repository whose owner is not watched.
  const cfg = entriesIn(userDoc());
  const listed = (await atHost(ownerRepositories(owner))).map((r) => ({ repo: r.nameWithOwner, reason: leftOut(cfg, r) }));
  const watches = listed.filter((r) => !r.reason).map((r) => r.repo);
  const left = listed.filter((r) => r.reason);
  if (json) return console.log(JSON.stringify({ owner, watches, leftOut: left }, null, 2));
  console.log([`would watch ${watches.length} of ${listed.length} repositories of ${owner}:`, ...watches.map((r) => `  ${r}`), ...(left.length ? ['left out:', ...left.map((r) => `  ${r.repo}  ${REASONS[r.reason!]}`)] : [])].join('\n'));
}
const REASONS = { fork: 'fork', archived: 'archived', 'no-push': 'no push right', removed: 'removed with watch remove' };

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
  | { name: 'watch add'; target: string; path?: string; address?: string; dryRun: boolean; json: boolean }
  | { name: 'watch remove'; target: string; json: boolean }
  | { name: 'watch list'; json: boolean };
const USAGE = 'watch add <owner> [--dry-run] | watch add <owner/repo or address> [<path>] | watch remove <owner or owner/repo> | watch list, each with [--json]';

// The repository a git address names on any known host.
function addressed(address: string) {
  const found = originOf(address);
  if (!found) throw new Failure('the address names no repository on a host CedarLoom knows; for a host of your own, set the variable that names it (GH_HOST, GITLAB_HOST, GITEA_HOST, FORGEJO_HOST or AZURE_DEVOPS_ORG_URL)', { code: 'host.unknown', params: {} });
  return found.repo;
}

function parseWatch(args: string[]): Watch {
  const [verb, ...rest] = args;
  if (verb !== 'add' && verb !== 'remove' && verb !== 'list') throw new Usage(USAGE);
  const s = scan(rest, { json: {}, 'dry-run': {} }, USAGE, { max: verb === 'add' ? 2 : verb === 'remove' ? 1 : 0, literal: true });
  const [target, path] = s.positionals, json = s.has('json'), dryRun = s.has('dry-run');
  const owner = target !== undefined && LOGIN.test(target);
  if (dryRun && (verb !== 'add' || !owner || path !== undefined)) throw new Usage(USAGE);
  if (verb === 'list') return { name: 'watch list', json };
  // Only an address holds a colon.
  const address = verb === 'add' && target?.includes(':') ? target : undefined;
  const named = owner ? target : repoArg(address === undefined ? target : addressed(address));
  if (verb === 'remove') return { name: 'watch remove', target: named, json };
  if (path === '') throw new Usage('watch add: the clone path is empty');
  if (owner && path !== undefined) throw new Usage(USAGE);
  return { name: 'watch add', target: named, dryRun, json, ...(address !== undefined && { address }), ...(path !== undefined && { path: resolve(path) }) };
}

async function watchAdd(c: Extract<Watch, { name: 'watch add' }>) {
  const { target, path, address } = c;
  if (c.dryRun) return watchPlan(target, c.json);
  if (target.includes('/')) {
    const provider = resolved().providers?.['repository'] ?? 'github';
    if (address !== undefined && !ORIGINS[provider]?.(address)) throw new Error(`the address is on another host than your repository provider ${provider}: set providers.repository, then run this again`);
    await refuseGone(target);
  }
  write({ name: c.name, target, ...(path !== undefined && { path }) }, undefined, c.json);
  if (c.json) return console.log(JSON.stringify({ target, workMode: startsIn(target) }, null, 2));
  startMode(target);
  if (path !== undefined && !(await watcherAsync<Record<string, { cloned: boolean }>>('clones', JSON.stringify([target])))[target]?.cloned) {
    console.log(`${path} is no clone of ${target} yet: no worker starts there until it is`);
  }
}

export default command({
  help: { order: 210, text: `  watch add <owner> [--dry-run] [--json]
                                   watch every repository of a user or organization on the host
                                   (--dry-run: only list which, and those left out with why)
  watch add <owner/repo> [<path>] [--json]
                                   watch a repository the host has, named also by its address: in your
                                   clone at path, else in the watcher's own
  watch remove <owner | owner/repo> [--json]
  watch list [--json]              the repositories the watcher polls, each with its work mode and what merges there by itself` },
  parse: parseWatch,
  async run(c) {
    if (c.name === 'watch list') return watchList(c.json);
    if (c.name === 'watch add') return watchAdd(c);
    if (c.target.includes('/')) await refuseUnknown(c.target);
    const { before, after } = write({ name: c.name, target: c.target }, undefined, c.json);
    if (c.json) console.log(JSON.stringify({ removed: changedEntries(before, after) }, null, 2));
  },
  action: (c) => (c.name === 'watch list' || (c.name === 'watch add' && c.dryRun) ? undefined : { command: c.name, target: c.target }),
});

// The repositories the watcher works in, from the user config and the host.
import { REPO_NAME, REPOSITORY_GONE } from '@cedarloom/contracts/names';
import { Failure } from '@cedarloom/shared/failure';
import { entryOf, isLeftAlone, type Watch, watchesRepo } from '@cedarloom/shared/order';
import { configsOf, entryNames, host, repoConfigOf, type Resolved } from './plugin.mts';
import { type PolledPulls, readPolledPulls } from './polled-pulls.mts';
import { storedEach } from './stored.mts';
import { userDoc } from './user-config.mts';
import { same, warn } from './values.mts';
import { isObject } from '@cedarloom/shared/is-object';

// Why a watched repository is of no use, as the commands name it, once each, with the command that stops watching it.
export type Problem = 'missing' | 'archived';
const PROBLEMS: Record<Problem, string> = { missing: 'not found on the host: deleted or moved, or your login cannot see it', archived: 'archived, so nothing merges there' };
export const problemLine = (repo: string, problem: Problem) => `${repo}: ${PROBLEMS[problem]}; to stop watching it: cedarloom watch remove ${repo}`;
// Those this command found, by name in lower case.
export const problems = new Map<string, { repo: string; problem: Problem }>();
export const foundProblem = (repo: string, problem: Problem) => { problems.set(repo.toLowerCase(), { repo, problem }); };

// A repository an owner owns, as the repository provider lists it.
export type Listed = { nameWithOwner: string; isArchived: boolean; isFork: boolean; viewerPermission: string | null };
export const ownerRepositories = (owner: string) => host<Listed[]>('repository', 'ownerRepositories', null, owner);

// shortcut: the login hint of gh, glab and az alone; add another host CLI's when its provider's missing login must have the code.
const LOGIN_COMMAND = /\b(?:gh|glab) auth login\b|\baz login\b/;
// A read of the repository host, its failure coded login.missing where the host's CLI names the command that logs in.
export async function atHost<T>(read: Promise<T>): Promise<T> {
  try { return await read; } catch (e) {
    const { message } = e as Error, command = LOGIN_COMMAND.exec(message)?.[0];
    if (command) throw new Failure(message, { code: 'login.missing', params: { command } });
    throw e;
  }
}
// Refuses a repository the host does not find.
export async function refuseGone(repo: string) {
  try { await atHost(host('repository', 'defaultBranch', repo, repo, ['cedarloom.json'])); } catch (e) {
    if ((e as Error).message.includes(REPOSITORY_GONE)) throw new Failure(`${repo}: no such repository on the host, or your login cannot see it`, { code: 'repository.unknown', params: { repo } });
    throw e;
  }
}

const PUSH = ['ADMIN', 'MAINTAIN', 'WRITE'];
// Whether discovery takes r of a watched owner (watchable in the plugin's packages/watcher/src/watch.mts): not archived or a fork, one it can push to.
export type LeftOut = 'removed' | 'fork' | 'archived' | 'no-push';
const skipped = (r: Listed): LeftOut | undefined => (r.isFork ? 'fork' : r.isArchived ? 'archived' : PUSH.includes(r.viewerPermission ?? '') ? undefined : 'no-push');
const discovered = (r: Listed) => !skipped(r);
// Why watching its owner would leave r out: an entry of its own that watches it wins, then one that leaves it alone, else discovery's rule.
export const leftOut = (cfg: Watch, r: Listed): LeftOut | undefined => (watchesRepo(entryOf(cfg, r.nameWithOwner)) ? undefined : isLeftAlone(cfg, r.nameWithOwner) ? 'removed' : skipped(r));
// Whether the watcher polls r: one its own entry watches, else one of a watched owner it discovers and that is not left alone.
const watched = (cfg: Resolved, r: Listed) => entryNames(cfg).some((k) => same(k, r.nameWithOwner))
  || (Object.keys(cfg.owners).some((o) => same(o, r.nameWithOwner.split('/')[0] ?? '')) && discovered(r) && !isLeftAlone(cfg, r.nameWithOwner));
// Refuses a repository of a watched owner that no entry of its own watches and that discovery skips, such as a fork: the watcher does not poll it.
// next: what to do about it.
export async function refuseUndiscovered(cfg: Watch, repo: string, next = `; watch it first: cedarloom watch add ${repo}`, list = ownerRepositories) {
  const owner = Object.keys(cfg.owners).find((o) => same(o, repo.split('/')[0] ?? ''));
  if (owner === undefined || watchesRepo(entryOf(cfg, repo)) || readPolledPulls()?.fresh.has(repo.toLowerCase())) return;
  if (!(await list(owner)).some((r) => same(r.nameWithOwner, repo) && discovered(r))) throw new Error(`${repo}: not watched, as the watcher finds no such repository of ${owner} it may push to that is no fork and not archived${next}`);
}
// Refuses to take out repo's own work mode where only that has the watcher poll it: discovery of its watched owner skips it.
export async function refuseDropped(cfg: Watch, repo: string, list = ownerRepositories) {
  const entry = entryOf(cfg, repo);
  const owner = Object.keys(cfg.owners).find((o) => same(o, repo.split('/')[0] ?? ''));
  const { workMode, ...rest } = entry ?? {};
  if (owner === undefined || !workMode || watchesRepo(rest)) return;
  if (!(await list(owner)).some((r) => same(r.nameWithOwner, repo) && discovered(r))) throw new Error(`${repo}: only its work mode has the watcher poll it, so it cannot follow; to stop watching it: cedarloom watch remove ${repo}`);
}
// The watched repositories: those their own entry watches, and each watched owner's own ones, not archived or forks, that
// it can push to and that is not left alone. When polled holds a fresh discovery entry in pulls.json for such an owner, all of
// that owner's entries in pulls.json stand for its listing without calling the host, so any stale repository among them still reads live.
export async function watchedRepos(cfg: Resolved, polled?: PolledPulls | null): Promise<string[]> {
  const all = new Map<string, string>();
  const owners = Object.keys(cfg.owners);
  const uncached: string[] = [];
  const cachedByOwner = new Map<string, string[]>();
  for (const owner of owners) {
    if (polled?.owners.has(owner.toLowerCase())) cachedByOwner.set(owner, polled.known.filter((r) => same(r.split('/')[0] ?? '', owner) && !isLeftAlone(cfg, r)));
    else uncached.push(owner);
  }
  // Each uncached owner's listing at once; one not listed is left out.
  const listed = new Map<string, Listed[]>();
  await Promise.all(uncached.map(async (owner) => {
    try { listed.set(owner, await ownerRepositories(owner)); } catch (e) { warn(`${owner}: repositories not listed: ${(e as Error).message}`); }
  }));
  for (const owner of owners) {
    const fromFile = cachedByOwner.get(owner);
    if (fromFile) {
      for (const repo of fromFile) all.set(repo.toLowerCase(), repo);
      continue;
    }
    for (const r of listed.get(owner) ?? []) {
      if (REPO_NAME.test(r.nameWithOwner) && same(r.nameWithOwner.split('/')[0] ?? '', owner) && watched(cfg, r)) all.set(r.nameWithOwner.toLowerCase(), r.nameWithOwner);
    }
  }
  for (const repo of entryNames(cfg)) all.set(repo.toLowerCase(), repo);
  return [...all.values()];
}

// The cedarloom.json of each repository's default branch, as the watcher reads it: null where it has none or the repository has no
// commits; an Error where it is not read, or the host gives no whole text of it.
export async function cedarloomFiles(repos: string[]): Promise<Map<string, string | null | Error>> {
  const read = await storedEach<{ archived?: true; files: (string | null | false)[] } | null>('repository', 'defaultBranch', repos.map((repo) => ({ repo, args: [repo, ['cedarloom.json']] })));
  return new Map(repos.map((repo, i) => {
    const branch = read[i];
    if (branch instanceof Error && branch.message.includes(REPOSITORY_GONE)) foundProblem(repo, 'missing');
    if (branch instanceof Error || branch === undefined) return [repo, new Error(`${repo}: cedarloom.json not read: ${branch?.message ?? 'no answer'}`)];
    if (branch?.archived) foundProblem(repo, 'archived');
    const file = branch?.files[0] ?? null;
    return [repo, file === false ? new Error(`${repo}: cedarloom.json not read: no text file, or one the host cuts`) : file];
  }));
}
// One repository's cedarloom.json (cedarloomFiles), its failure thrown.
export async function cedarloomFile(repo: string): Promise<string | null> {
  const file = (await cedarloomFiles([repo])).get(repo) ?? null;
  if (file instanceof Error) throw file;
  return file;
}
// The repositories the user config holds a repos entry for.
export function repoSections(): string[] {
  const { repos } = userDoc();
  return Object.keys(isObject(repos) ? repos : {});
}
// The repositories the user config names that the watcher polls: one its own entry watches, or that has an entry under a watched owner. The
// rest of a watched owner's need discovery.
export const namedRepos = (cfg: Resolved): string[] => [...new Set([
  ...entryNames(cfg),
  ...repoSections().filter((repo) => Object.keys(cfg.owners).some((login) => same(login, repo.split('/')[0] ?? '')) && !isLeftAlone(cfg, repo)),
].filter((repo) => !repo.startsWith('//')))];
// Each of repos with its config as the watcher reads it, by the cedarloom.json of its default branch, or why it is not read.
export async function repoConfigs(repos: string[]): Promise<{ repo: string; config: Resolved | Error }[]> {
  const files = await cedarloomFiles(repos), configs = await configsOf(new Map([...files].flatMap(([repo, file]) => (file instanceof Error ? [] : [[repo, file] as const]))));
  return repos.map((repo) => { const file = files.get(repo); return { repo, config: file instanceof Error ? file : configs.get(repo) ?? new Error(`${repo}: no config printed`) }; });
}
// The repository a label is to start work in, as the watcher reads it: its config, its name as the host gives it, and why the default
// trigger would start nothing there, one line per reason. trigger null: a start from the queue, which needs neither a trigger nor the
// access. The work mode is the caller's to judge: a start may wait for another one.
export async function startIn(repo: string, trigger: 'implement' | 'refine' | null): Promise<{ cfg: Resolved; name: string; refusals: string[] }> {
  const owner = repo.split('/')[0] ?? '';
  const [file, permission] = await Promise.all([cedarloomFile(repo), trigger && host<string>('repository', 'viewerPermission', repo, repo)]);
  const cfg = await repoConfigOf(repo, file);
  // An owner's listing tells whether its discovery watches the repository (watched), and names it as the host does.
  const listing = Object.keys(cfg.owners).some((o) => same(o, owner)) ? (await ownerRepositories(owner)).find((l) => same(l.nameWithOwner, repo)) : undefined;
  const r: Listed = listing ?? { nameWithOwner: repo, isArchived: false, isFork: false, viewerPermission: permission || null };
  const refusals = [
    trigger && !cfg.flow.triggers[trigger]!.enabled && `the default trigger ${trigger} is off for ${r.nameWithOwner}: cedarloom triggers enable ${trigger}`,
    !watched(cfg, r) && `${r.nameWithOwner} is not watched: cedarloom watch add`,
    trigger && !PUSH.includes(r.viewerPermission ?? '') && `the host login's access to ${r.nameWithOwner} is ${r.viewerPermission ?? 'none'}, not write: the watcher starts only on a label set with write access`,
  ].filter((f) => typeof f === 'string');
  return { cfg, name: r.nameWithOwner, refusals };
}

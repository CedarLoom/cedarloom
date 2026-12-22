// The owner's open steps across the watched repositories: pull requests to merge or to look at and owner issues, as todo lists and
// scripts them, and the merge command that merges the mergeable ones after one question.
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { writeFileAtomic } from './atomic.mts';
import { gate, started } from './process.mts';
import { type Command, HOUR, isObject, LOGIN, REPO, same, Usage } from './command.mts';
import { below, otherIssueHosts, configIn, scriptIn, configsOf, enabledOf, entryNames, host, hostEach, type Labels, labelsFor, labelsOf, MARKETPLACE, PLUGIN, pluginInstall, REPO_SOURCE, repoConfigOf, type Resolved, resolving, stateFolder, versionOf, watcherAsync, configuredHosts, installOf, onPath, PLUGIN_AGENTS, type PluginAgent, VERSION } from './plugin.mts';

// A repository an owner owns, as the repository provider lists it.
export type Listed = { nameWithOwner: string; isArchived: boolean; isFork: boolean; viewerPermission: string | null };
export const ownerRepositories = (owner: string) => host<Listed[]>('repository', 'ownerRepositories', null, owner);
// The owner's steps: each kind finds its open steps from live state and checks one again when the script runs it. A kind with a
// command runs in the script after a y/N, one of the merge kind in cedarloom merge instead; one with a page is printed at the script's
// end. A new kind is one entry of TODO_KINDS.
type OpenQuestion = { id: string; recommended?: string; options: { letter: string; label: string; recommended?: boolean }[] };
type Step = { kind: string; target: string; reason: string; command?: string[]; page?: string; sensitive?: string[]; unblocks?: number; createdAt?: string | null; question?: OpenQuestion };
type Kind = { id: string; targets: (notRead: (text: string) => void, refresh?: boolean) => Promise<string[]>; open: (target: string) => Promise<string | null>; command?: (target: string) => Promise<string[] | null>; page?: (target: string) => Promise<string | null>; sensitive?: (target: string) => Promise<string[]>; createdAt?: (target: string) => Promise<string | null>; question?: (target: string) => Promise<OpenQuestion | null> };
export const warn = (text: string) => { console.error(`warning: ${text}`); process.exitCode = 1; };
// The plugin's scripts run at most 4 at once: each is a Node process.
const scriptGate = gate(4);
export const PUSH = ['ADMIN', 'MAINTAIN', 'WRITE'];
// Whether the watcher polls r: a repository with a watch entry, else one of a watch.owners login it would list (watchable in the
// plugin's packages/watcher/src/watch.mts): not archived or a fork, one it can push to, switched on.
export const watched = (cfg: Resolved, r: Listed) => entryNames(cfg).some((k) => same(k, r.nameWithOwner))
  || (Object.keys(cfg.watch.owners).some((o) => same(o, r.nameWithOwner.split('/')[0] ?? '')) && !r.isArchived && !r.isFork
    && PUSH.includes(r.viewerPermission ?? '') && enabledOf(cfg, r.nameWithOwner));
// The watched repositories: those with a watch entry, and each switched-on watch.owners login's own ones, not archived or forks, that
// it can push to; of them those switched on. When polled holds a fresh discovery entry in pulls.json for a switched-on owner, all of
// that owner's entries in pulls.json stand for its listing without calling the host, so any stale repository among them still reads live.
export async function watchedRepos(cfg: Resolved, polled?: PolledPulls | null): Promise<string[]> {
  const { watch } = cfg;
  const all = new Map<string, string>();
  const owners = Object.keys(watch.owners).filter((o) => watch.owners[o]?.enabled !== false);
  const uncached: string[] = [];
  const cachedByOwner = new Map<string, string[]>();
  for (const owner of owners) {
    if (polled?.owners.has(owner.toLowerCase())) cachedByOwner.set(owner, polled.known.filter((r) => same(r.split('/')[0] ?? '', owner) && enabledOf(cfg, r)));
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
      if (REPO.test(r.nameWithOwner) && same(r.nameWithOwner.split('/')[0] ?? '', owner) && watched(cfg, r)) all.set(r.nameWithOwner.toLowerCase(), r.nameWithOwner);
    }
  }
  for (const repo of entryNames(cfg)) all.set(repo.toLowerCase(), repo);
  return [...all.values()];
}
// A check of a pull request's head as the repository provider gives it (the plugin's repository contract): workflow null for a commit
// status, conclusion null while pending.
// by: who wrote it, read where the provider says (the plugin's Check); pulls.json's list read leaves it out.
export type PrCheck = { name: string; workflow: string | null; state: 'pending' | 'completed'; conclusion: string | null; runId: number | null; startedAt: string; completedAt: string; url: string; by?: string | null };
// A pull request as todo reads it: files, the paths of its changed files the read gives, of changedFiles in all.
type Pr = { number: number; url: string; state: string; isDraft: boolean; isCrossRepository: boolean; headRefName: string; baseRefName: string; labels: { name: string }[]; mergeStateStatus: string; reviewDecision: string; checks: PrCheck[]; headRefOid: string; files: { path: string }[]; changedFiles: number; createdAt?: string | null };
// The head branch of a release pull request of release-please or changesets (RELEASE_PROVIDERS in the plugin's packages/watcher/src/merge/release.mts): the
// watcher leaves it to the owner unless actions.release passes it, whatever repository config the provider has.
const RELEASE_BRANCH = /^(?:release-please--|changeset-release\/)/;
// A pull request that may be a needs-human step, or a merge step whatever merge says (ownersMerge): no session label on it, and the
// needs-human label, or no draft (as mergeable needs) from a fork or a release pull request (RELEASE_BRANCH).
const isOwnersStep = (pr: Pick<Pr, 'labels' | 'isDraft' | 'isCrossRepository' | 'headRefName'>, l: Labels) =>
  !labelled(pr, l.session) && (labelled(pr, l.needsHuman) || (!pr.isDraft && (pr.isCrossRepository || RELEASE_BRANCH.test(pr.headRefName))));
// Any other pull request without a session label and no draft is a merge step only where merge is off.
const isMergeStep = (pr: Pick<Pr, 'labels' | 'isDraft'>, l: Labels) => !labelled(pr, l.session) && !pr.isDraft;
// The watcher's pulls.json: per repository its poll time and config, and per open pull request (owner/repo#n) its listed fields,
// its checks in the plugin's neutral shape and updatedAt. openPrs takes a repository from it while its entry is younger than two polls (6 minutes).
// sensitivePaths: those that hold the repository's merges, as the poll wrote them (none where its sensitivePaths row does not ask);
// ownerPaths: each kind of the built-in owner-only list with the level its row reaches and the config's allow and block paths.
// reviewBots: the review bots' logins of its config (reviewBots.logins).
type PolledBucket = { repo: string; polled: string; merge?: boolean; sensitivePaths?: string[]; ownerPaths?: Record<string, OwnerList>; reviewBots?: string[]; prs: Pr[] };
type OwnerList = { level: string; allow: string[]; block: string[] };
type PolledPulls = { owners: Set<string>; fresh: Map<string, PolledBucket>; known: string[] };
const pullsFile = () => join(stateFolder(), 'pulls.json');
const isCheck = (c: unknown): c is PrCheck => isObject(c) && typeof c['name'] === 'string' && (c['workflow'] === null || typeof c['workflow'] === 'string')
  && (c['state'] === 'pending' || c['state'] === 'completed') && (c['conclusion'] === null || typeof c['conclusion'] === 'string')
  && (c['runId'] === null || Number.isInteger(c['runId'])) && typeof c['startedAt'] === 'string' && typeof c['completedAt'] === 'string' && typeof c['url'] === 'string';
const PULLS_TTL = 2 * 3 * 60_000;
export function readPolledPulls(): PolledPulls | null {
  let doc: unknown;
  try { doc = JSON.parse(readFileSync(pullsFile(), 'utf8')); } catch { return null; }
  if (!isObject(doc) || !isObject(doc['repos']) || !isObject(doc['pulls'])) return null;
  const now = Date.now();
  const owners = new Set<string>();
  if (isObject(doc['owners'])) {
    for (const [owner, at] of Object.entries(doc['owners'])) {
      if (!LOGIN.test(owner) || typeof at !== 'string') continue;
      const age = now - Date.parse(at);
      if (age >= 0 && age < PULLS_TTL) owners.add(owner.toLowerCase());
    }
  }
  const fresh = new Map<string, PolledBucket>();
  const known: string[] = [];
  for (const [repo, entry] of Object.entries(doc['repos'])) {
    if (!REPO.test(repo) || !isObject(entry) || typeof entry['polled'] !== 'string') continue;
    known.push(repo);
    const age = now - Date.parse(entry['polled']);
    if (!(age >= 0 && age < PULLS_TTL)) continue;
    const bucket: PolledBucket = { repo, polled: entry['polled'], prs: [] };
    if (typeof entry['merge'] === 'boolean') bucket.merge = entry['merge'];
    if (Array.isArray(entry['sensitivePaths']) && entry['sensitivePaths'].every((s) => typeof s === 'string')) bucket.sensitivePaths = entry['sensitivePaths'];
    if (isObject(entry['ownerPaths']) && Object.values(entry['ownerPaths']).every((l) => isObject(l) && typeof l['level'] === 'string' && Array.isArray(l['allow']) && Array.isArray(l['block']))) bucket.ownerPaths = entry['ownerPaths'] as Record<string, OwnerList>;
    if (Array.isArray(entry['reviewBots']) && entry['reviewBots'].every((s) => typeof s === 'string')) bucket.reviewBots = entry['reviewBots'];
    fresh.set(repo.toLowerCase(), bucket);
  }
  const invalid = new Set<string>();
  for (const [k, v] of Object.entries(doc['pulls'])) {
    const m = /^(.+)#(\d+)$/.exec(k);
    if (!m?.[1] || !REPO.test(m[1])) continue;
    const lower = m[1].toLowerCase();
    const bucket = fresh.get(lower);
    if (!bucket || invalid.has(lower)) continue;
    const n = Number(m[2]);
    const validLabels = isObject(v) && Array.isArray(v['labels']) && v['labels'].every((l) => isObject(l) && typeof l['name'] === 'string');
    const validChecks = isObject(v) && Array.isArray(v['checks']) && v['checks'].every(isCheck);
    const validFiles = isObject(v) && (v['files'] === undefined || (Array.isArray(v['files']) && v['files'].every((f) => isObject(f) && typeof f['path'] === 'string')));
    const validChanged = isObject(v) && (v['changedFiles'] === undefined || (typeof v['changedFiles'] === 'number' && v['changedFiles'] >= 0));
    const validReview = isObject(v) && (v['reviewDecision'] === undefined || v['reviewDecision'] === null || typeof v['reviewDecision'] === 'string');
    const validState = isObject(v) && (v['state'] === undefined || typeof v['state'] === 'string');
    const validCreated = isObject(v) && (v['createdAt'] === undefined || v['createdAt'] === null || typeof v['createdAt'] === 'string');
    if (!isObject(v) || v['number'] !== n || !Number.isInteger(n) || n <= 0 || typeof v['url'] !== 'string' || typeof v['isDraft'] !== 'boolean' || typeof v['isCrossRepository'] !== 'boolean'
      || typeof v['headRefName'] !== 'string' || typeof v['baseRefName'] !== 'string' || typeof v['headRefOid'] !== 'string'
      || typeof v['mergeStateStatus'] !== 'string' || typeof v['updatedAt'] !== 'string' || !validLabels || !validChecks || !validFiles || !validChanged || !validReview || !validState || !validCreated) {
      invalid.add(lower);
      continue;
    }
    const files = (v['files'] as { path: string }[] | undefined) ?? [];
    bucket.prs.push({
      number: n,
      url: v['url'],
      state: (v['state'] as string | undefined) ?? 'OPEN',
      isDraft: v['isDraft'],
      isCrossRepository: v['isCrossRepository'],
      headRefName: v['headRefName'],
      baseRefName: v['baseRefName'],
      labels: v['labels'] as { name: string }[],
      mergeStateStatus: v['mergeStateStatus'],
      reviewDecision: (v['reviewDecision'] as string | null | undefined) ?? '',
      checks: v['checks'] as PrCheck[],
      headRefOid: v['headRefOid'],
      files,
      changedFiles: (v['changedFiles'] as number | undefined) ?? files.length,
      createdAt: typeof v['createdAt'] === 'string' && v['createdAt'] ? v['createdAt'] : null,
    });
  }
  for (const lower of invalid) fresh.delete(lower);
  // A repository with open pull requests must carry its resolved config from the watcher, else read it live so its committed cedarloom.json applies.
  for (const [lower, bucket] of fresh) {
    if (bucket.prs.length && (bucket.merge === undefined || bucket.sensitivePaths === undefined || bucket.ownerPaths === undefined)) fresh.delete(lower);
    else bucket.prs.sort((a, b) => b.number - a.number);
  }
  return { owners, fresh, known };
}
// Pull requests by owner/repo#number: the listing's, read once per run.
const prs = new Map<string, Pr>();
let listedPrs: Promise<string[]> | undefined;
// An open pull request as the repository provider lists it, with its repository's count of open ones.
type OpenRead = { count: number | null; prs: Omit<Pr, 'state' | 'files' | 'changedFiles'>[] | null };
// The open pull requests of the watched repositories that may be an owner's step, newest first, in their order. Without refresh, a
// repository whose entry in the watcher's pulls.json is younger than two polls comes from that file without calling the host; older
// or missing repositories (and all of them with refresh) are read from the host: the newest 100 open pull requests of each, the reads
// at once, then the changed files of those that may be steps and the cedarloom.json of their repositories. A repository whose pull
// requests are not read is left out, and a pull request whose files are not read, each named to notRead. Read once: both kinds that
// list pull requests share it, and a failure reaches each.
const openPrs = (notRead: (text: string) => void, refresh = false) => (listedPrs ??= readOpenPrs(notRead, refresh));
async function readOpenPrs(notRead: (text: string) => void, refresh = false): Promise<string[]> {
  const userCfg = await resolving();
  const cached = refresh ? null : readPolledPulls();
  const repos = await watchedRepos(userCfg, cached);
  const resolvedLabels = await labelsOf(repos);
  const names = new Map<string, Labels>();
  const freshRepos: [string, PolledBucket][] = [];
  const staleRepos: string[] = [];
  for (const repo of repos) {
    const own = resolvedLabels.get(repo);
    if (!own || own instanceof Error) {
      notRead(`${repo}: labels not read: ${own instanceof Error ? own.message : 'no config printed'}`);
      continue;
    }
    names.set(repo, own);
    const bucket = cached?.fresh.get(repo.toLowerCase());
    if (bucket) freshRepos.push([repo, bucket]);
    else staleRepos.push(repo);
  }
  const byRepo = new Map<string, string[]>();
  const step = (repo: string, pr: Pick<Pr, 'labels' | 'isDraft' | 'isCrossRepository' | 'headRefName'>) => isOwnersStep(pr, names.get(repo)!) || isMergeStep(pr, names.get(repo)!);
  // Repositories from pulls.json: populate repoConfigs without calling the host, then keep ownersStep and, where merge is off, mergeStep.
  const freshWithSteps = freshRepos.map(([repo, bucket]): [string, PolledBucket, Pr[]] => [repo, bucket, bucket.prs.filter((pr) => step(repo, pr))]).filter(([, , list]) => list.length);
  for (const [repo, bucket] of freshWithSteps) {
    // The poll's paths hold already: its sensitivePaths row counts as asking.
    repoConfigs.set(repo, Promise.resolve({ ...userCfg, merge: bucket.merge!, sensitivePaths: bucket.sensitivePaths!, ownerPaths: Object.fromEntries(Object.entries(bucket.ownerPaths!).map(([kind, { allow, block }]) => [kind, { allow, block }])), answers: { ...userCfg.answers, sensitivePaths: { critical: 'ask' }, ...Object.fromEntries(Object.entries(bucket.ownerPaths!).map(([kind, { level }]) => [kind, { critical: level === 'never' ? 'allow' : 'ask' }])) } }));
  }
  const mergeOff = async (repo: string) => { try { return !(await repoConfig(repo)).merge; } catch { return true; } };
  for (const [repo, bucket, list] of freshWithSteps) {
    const off = !bucket.merge;
    const targets: string[] = [];
    for (const pr of list) {
      if (!isOwnersStep(pr, names.get(repo)!) && !off) continue;
      const target = `${repo}#${pr.number}`;
      prs.set(target, pr);
      targets.push(target);
    }
    byRepo.set(repo, targets);
  }
  if (staleRepos.length) {
    const read = await hostEach<(OpenRead | null)[]>('repository', 'openPullRequests', staleRepos.map((repo) => ({ repo, args: [[{ repo, list: 100 }]] })));
    const possible = staleRepos.flatMap((repo, i): [string, string, Pr][] => {
      const answer = read[i];
      const page = answer instanceof Error ? null : answer?.[0]?.prs;
      if (!page) {
        notRead(`${repo}: pull requests not read: ${answer instanceof Error ? answer.message : 'the host found no such repository'}`);
        return [];
      }
      // shortcut: the newest 100 open pull requests only; read on once a repository has more.
      if ((answer instanceof Error ? 0 : answer?.[0]?.count ?? 0) > 100) warn(`${repo}: only the newest 100 open pull requests are read`);
      return page.filter((pr) => step(repo, pr)).map((pr) => [`${repo}#${pr.number}`, repo, { ...pr, state: 'OPEN', files: [], changedFiles: 0 }]);
    });
    const withSteps = [...new Set(possible.map(([, repo]) => repo))];
    const files = await cedarloomFiles(withSteps);
    const configs = configsOf(new Map(withSteps.flatMap((repo) => { const f = files.get(repo); return f instanceof Error ? [] : [[repo, f ?? null] as const]; })));
    for (const repo of withSteps) {
      const file = files.get(repo);
      const cfg = file instanceof Error ? Promise.reject(file) : configs.then((all) => configIn(all, repo));
      // Awaited by the steps that need it; a failure is theirs.
      cfg.catch(() => { /* named by its step */ });
      repoConfigs.set(repo, cfg);
    }
    // A repository whose config is not read keeps its other pull requests too, so each merge step names the failure.
    const off = new Set((await Promise.all(withSteps.map(async (repo) => ((await mergeOff(repo)) ? [repo] : [])))).flat());
    const steps = possible.filter(([, repo, pr]) => isOwnersStep(pr, names.get(repo)!) || off.has(repo));
    const changed = await hostEach<string[]>('repository', 'pullRequestFiles', steps.map(([, repo, pr]) => ({ repo, args: [repo, pr.number] })));
    steps.forEach(([target, repo, pr], i) => {
      const paths = changed[i];
      if (paths instanceof Error || paths === undefined) return notRead(`${target}: changed files not read: ${paths?.message ?? 'no answer'}`);
      prs.set(target, { ...pr, files: paths.map((path) => ({ path })), changedFiles: paths.length });
      byRepo.set(repo, [...(byRepo.get(repo) ?? []), target]);
    });
  }
  return repos.flatMap((repo) => byRepo.get(repo) ?? []);
}
// The head repository of each run, by run id, as run-heads.json in the watcher's state folder keeps it with the time it was read:
// it never changes, so a run is read from the host once, and the file keeps the entries of the last 30 days.
type RunHead = { repo: string; at: string };
const runHeadsFile = () => join(stateFolder(), 'run-heads.json');
const RUN_HEADS_KEPT = 30 * 24 * HOUR;
let runHeads: Map<number, RunHead> | undefined;
// A file that cannot be read or holds no entries is read as empty: a run it lacks is read from the host again.
function knownHeads(): Map<number, RunHead> {
  if (runHeads) return runHeads;
  let doc: unknown = {};
  try { doc = JSON.parse(readFileSync(runHeadsFile(), 'utf8')); } catch { /* none yet, or written again below */ }
  const since = Date.now() - RUN_HEADS_KEPT;
  runHeads = new Map(Object.entries(isObject(doc) ? doc : {}).flatMap(([id, e]): [number, RunHead][] => (
    Number(id) > 0 && isObject(e) && typeof e['repo'] === 'string' && (e['repo'] === '' || REPO.test(e['repo'])) && typeof e['at'] === 'string' && Date.parse(e['at']) > since ? [[Number(id), { repo: e['repo'], at: e['at'] }]] : [])));
  return runHeads;
}
function keepHeads(heads: Map<number, RunHead>) {
  const file = runHeadsFile();
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileAtomic(file, JSON.stringify(Object.fromEntries(heads)));
}
// The checks that repo's own CI runs report, as the watcher reads them (ownChecks in the plugin's packages/config/src/merge.mts): a fork pull
// request's runs at the same commit are left out; a run whose head repository cannot be read counts as pending, and a check that
// names no run stays as reported. The head comes from run-heads.json, else from the host's run; a new one goes into run-heads.json, so
// todo --check reads none again.
const runReads = new Map<number, Promise<string | undefined>>();
async function ownChecks(repo: string, checks: PrCheck[]): Promise<PrCheck[]> {
  const heads = knownHeads();
  // The runs the host is asked for, at once; one read per run, though several pull requests report it.
  const unread = [...new Set(checks.flatMap((c) => (c.workflow && c.runId !== null && !heads.has(c.runId) && !runReads.has(c.runId) ? [c.runId] : [])))];
  const reading = unread.length ? hostEach<string>('repository', 'runHeadRepository', unread.map((id) => ({ repo, args: [repo, id] }))) : null;
  unread.forEach((id, i) => runReads.set(id, reading!.then((all) => { const head = all[i]; return head instanceof Error ? undefined : head; })));
  let added = false;
  const own = await Promise.all(checks.map(async (c): Promise<PrCheck[]> => {
    if (!c.workflow || c.runId === null) return [c];
    const head = heads.get(c.runId)?.repo ?? await runReads.get(c.runId);
    if (head === undefined) return [{ ...c, state: 'pending', conclusion: null }];
    if (!heads.has(c.runId)) {
      heads.set(c.runId, { repo: head, at: new Date().toISOString() });
      added = true;
    }
    return same(head, repo) ? [c] : [];
  }));
  // A failed write costs the next run its reads again, not this one its steps.
  if (added) try { keepHeads(heads); } catch (e) { console.error(`warning: ${runHeadsFile()}: not written: ${(e as Error).message}`); }
  return own.flat();
}
// A pull request as owner/repo#number: the listing's, or the one the script checks, with only its repository's own checks (ownChecks;
// a fork's own runs have the fork as head, so its checks stay). Read once per run: the kinds share it.
const prReads = new Map<string, Promise<[string, number, Pr]>>();
function prOf(target: string): Promise<[string, number, Pr]> {
  let read = prReads.get(target);
  if (!read) prReads.set(target, read = readPr(target));
  return read;
}
async function readPr(target: string): Promise<[string, number, Pr]> {
  const m = /^(.+)#(\d+)$/.exec(target);
  if (!m?.[1] || !REPO.test(m[1])) throw new Usage(`not a pull request as owner/repo#number: ${target}`);
  const repo = m[1], n = Number(m[2]);
  let pr = prs.get(target);
  if (!pr) {
    const [read, checks, paths] = await Promise.all([
      host<Omit<Pr, 'checks' | 'files' | 'changedFiles'>>('repository', 'pullRequest', repo, repo, n),
      host<PrCheck[]>('repository', 'pullRequestChecks', repo, String(n), repo),
      host<string[]>('repository', 'pullRequestFiles', repo, repo, n),
    ]);
    pr = { ...read, checks, files: paths.map((path) => ({ path })), changedFiles: paths.length };
  // The listing gives the first 100 checks only.
  } else if (pr.checks.length >= 100) pr = { ...pr, checks: await host<PrCheck[]>('repository', 'pullRequestChecks', repo, String(n), repo) };
  if (!pr.isCrossRepository) pr = { ...pr, checks: await ownChecks(repo, pr.checks) };
  return [repo, n, pr];
}
export const labelled = (item: Pick<Pr, 'labels'>, name: string) => item.labels.some((l) => l.name.toLowerCase() === name.toLowerCase());
// Green as the watcher reads checks (checkStates in the plugin's packages/config/src/merge.mts): only the newest run of each check counts, a commit
// status by its name and any other check by its name and workflow, and of runs that started in the same second one that is not green.
export const GOOD = ['SUCCESS', 'SKIPPED', 'NEUTRAL'];
export function allGreen(checks: PrCheck[]) {
  const startOf = (c: PrCheck) => [c.startedAt, c.completedAt].map(Date.parse).find((at) => at > 0) ?? Infinity;
  const green = (c: PrCheck) => c.state === 'completed' && GOOD.includes(c.conclusion ?? '');
  const newest = new Map<string, PrCheck>();
  for (const c of checks) {
    const key = c.workflow === null ? `status\n${c.name}` : `run\n${c.name}\n${c.workflow}`;
    const kept = newest.get(key);
    if (!kept || startOf(kept) < startOf(c) || (startOf(kept) === startOf(c) && green(kept))) newest.set(key, c);
  }
  return newest.size > 0 && [...newest.values()].every(green);
}
// As the watcher merges: open, no draft, no session label on it, every check green (a head with none passes) and the host's merge state CLEAN.
const mergeable = (pr: Pr, l: Labels) => pr.state === 'OPEN' && !pr.isDraft && !labelled(pr, l.session) && pr.mergeStateStatus === 'CLEAN' && (!pr.checks.length || allGreen(pr.checks));
// Why the watcher leaves a mergeable pull request to the owner whatever merge says (skipReason in the plugin's packages/watcher/src/watch.mts).
const ownersMerge = (pr: Pr, l: Labels) => (labelled(pr, l.needsHuman) ? `labelled ${l.needsHuman}` : pr.isCrossRepository ? 'from a fork' : RELEASE_BRANCH.test(pr.headRefName) ? 'a release pull request' : null);
// The cedarloom.json of each repository's default branch, as the watcher reads it: null where it has none or the repository has no
// commits; an Error where it is not read, or the host gives no whole text of it.
export async function cedarloomFiles(repos: string[]): Promise<Map<string, string | null | Error>> {
  const read = await hostEach<{ files: (string | null | false)[] } | null>('repository', 'defaultBranch', repos.map((repo) => ({ repo, args: [repo, ['cedarloom.json']] })));
  return new Map(repos.map((repo, i) => {
    const branch = read[i];
    if (branch instanceof Error || branch === undefined) return [repo, new Error(`${repo}: cedarloom.json not read: ${branch?.message ?? 'no answer'}`)];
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
// repo's config as the watcher reads it: the user config with the cedarloom.json of the default branch, when there is one. Read once
// per run; openPrs reads those of its repositories together.
const repoConfigs = new Map<string, Promise<Resolved>>();
function repoConfig(repo: string): Promise<Resolved> {
  let cfg = repoConfigs.get(repo);
  if (!cfg) repoConfigs.set(repo, cfg = cedarloomFile(repo).then((file) => repoConfigOf(repo, file)));
  return cfg;
}
const mergeOn = async (repo: string) => (await repoConfig(repo)).merge;
// The changed files that bring a removed needs-human label back: the watcher's merge gate labels a pull request again while it changes one
// (heldFiles in the plugin's packages/watcher/src/merge/hold.mts, through its script). null where it never does: no label, from a fork or
// a release pull request, or merge off.
// shortcut: the changed files by path, and no links of the base followed; read them as the watcher does (the comparison and the base's
// tree) once a missed hold shows.
const heldFiles = new Map<Pr, Promise<string[] | null>>();
function comesBack(repo: string, pr: Pr): Promise<string[] | null> {
  let files = heldFiles.get(pr);
  if (!files) heldFiles.set(pr, files = (async () => {
    if (!labelled(pr, (await labelsFor(repo)).needsHuman) || pr.isCrossRepository || RELEASE_BRANCH.test(pr.headRefName)) return null;
    const { merge, sensitivePaths, answers, ownerPaths } = await repoConfig(repo);
    // The config's sensitive paths hold only where some risk class of the sensitivePaths row asks (the plugin's levelFor).
    const held = Object.values(answers['sensitivePaths'] ?? {}).includes('ask') ? sensitivePaths : [];
    const owned = Object.fromEntries(Object.entries(ownerPaths).map(([kind, lists]) => [kind, { level: Object.values(answers[kind] ?? {}).includes('ask') ? 'always' : 'never', ...lists }]));
    return merge ? (pr.files.length ? scriptGate(() => watcherAsync<string[]>('sensitive', JSON.stringify({ files: pr.files.map((f) => f.path), sensitivePaths: held, ownerPaths: owned }))) : []) : null;
  })());
  return files;
}
// The reason's part for comesBack: at most 3 paths and a count; with none among fewer files than it changes, that the rest is unread.
async function backText(repo: string, pr: Pr): Promise<string> {
  const files = await comesBack(repo, pr);
  if (files === null) return '';
  if (files.length) return `; comes back after removal: changes ${files.slice(0, 3).join(', ')}${files.length > 3 ? ` and ${files.length - 3} more` : ''}; merge or close it yourself`;
  return pr.changedFiles > pr.files.length ? `; ${pr.files.length} of its ${pr.changedFiles} changed files read: the label may come back after removal` : '';
}
const UNMERGEABLE: Record<string, string> = { DIRTY: 'a merge conflict', BEHIND: 'behind its base', UNSTABLE: 'a failed check', CLEAN: 'a check not green' };
// Whether a commit of the pull request may have no verified signature, as the watcher reads it (unverified in the plugin's watcher):
// GitHub lists a pull request's first 250 commits only, so a listing of 250 counts too.
async function unverified(repo: string, n: number) {
  const verified = await host<string[]>('repository', 'commitVerifications', repo, repo, n);
  return verified.length >= 250 || verified.includes('false');
}
// What blocks a pull request the host reports BLOCKED: the unmet rules of its base branch, with its unresolved review threads. A
// review the host's review decision misses counts, whichever rule asks for it; names from the host are made printable.
async function blocker(repo: string, n: number, pr: Pr): Promise<string> {
  const [threads, rules] = await Promise.all([
    host<unknown[]>('repository', 'unresolvedThreads', repo, repo, n).then((t) => t.length),
    host<{ approvals: number; resolvedThreads: boolean; requiredChecks: string[]; signedCommits: boolean; unread: string[] }>('repository', 'branchRules', repo, repo, pr.baseRefName),
  ]);
  const notGreen = rules.requiredChecks.filter((name) => !allGreen(pr.checks.filter((c) => c.name === name)));
  const unsigned = rules.signedCommits && await unverified(repo, n);
  const unmet = [
    ...(threads && rules.resolvedThreads ? [`${threads} unresolved review thread(s); the rules require thread resolution`] : []),
    ...(['REVIEW_REQUIRED', 'CHANGES_REQUESTED'].includes(pr.reviewDecision) ? [`${pr.reviewDecision === 'CHANGES_REQUESTED' ? 'changes requested' : 'a required review missing'}${rules.approvals ? `; the rules require ${rules.approvals} approving review(s)` : ''}`] : []),
    ...(notGreen.length ? [`${notGreen.join(', ')} not green; the rules require these checks`] : []),
    ...(unsigned ? ['a commit without a verified signature; the rules require signed commits'] : []),
  ];
  return printable(`blocked: ${unmet.length ? unmet.join('; ') : `none of the ${pr.baseRefName} rules todo reads (thread resolution, reviews, signed commits and checks), ${threads} unresolved review thread(s)`}${rules.unread.length ? `; not read: ${rules.unread.join(', ')}` : ''}`);
}
// A read that fails (a plan without rulesets, say) keeps the step, with what was not read.
async function blocked(repo: string, n: number, pr: Pr): Promise<string> {
  try { return await blocker(repo, n, pr); } catch (e) { return printable(`blocked, its rules or review threads not read: ${(e as Error).message}`); }
}
// The tag of the newest CedarLoom release, from GitHub's REST API without a login, as the plugin is released there whatever host the
// user's repositories are on: within limit ms, a failure thrown.
export async function releasedTag(limit: number): Promise<string> {
  const answer = await fetch(`https://api.github.com/repos/${REPO_SOURCE}/releases/latest`, { headers: { accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(limit) });
  if (!answer.ok) throw new Error(`the latest release of ${REPO_SOURCE} not read: HTTP ${answer.status}`);
  const tag = ((await answer.json()) as { tag_name?: unknown } | null)?.tag_name;
  if (typeof tag !== 'string') throw new Error(`the latest release of ${REPO_SOURCE} names no tag`);
  return tag;
}
// Whether an update ended the watcher that status describes, and none has started it since.
export const endedByUpdate = (status: Record<string, unknown>) => status['running'] !== true && /\bended: planned \(update\)/.test(String(status['ended']));
const TODO_KINDS: Kind[] = [
  {
    // The repository host's login, as doctor checks it; the user logs in with the host's own CLI, as the page of the providers says.
    id: 'login', targets: async () => [''],
    open: async () => { try { await host<string>('repository', 'login', null); return null; } catch (e) { return printable((e as Error).message); } },
    page: async () => 'https://github.com/CedarLoom/cedarloom/blob/main/docs/providers/index.md#support',
  },
  {
    // The login of each issue provider whose host is not the repository provider's, by its providers.issueMap key where it has one; doctor checks it too.
    id: 'issue-login', targets: async () => (otherIssueHosts(await resolving())).map(({ name, key }) => key ?? name),
    open: async (t) => { try { await host<string>('issues', 'login', (await resolving()).issueMap?.[t] ? t : null); return null; } catch (e) { return printable((e as Error).message); } },
    page: async () => 'https://github.com/CedarLoom/cedarloom/blob/main/docs/providers/index.md#support',
  },
  {
    // A plugin that is not installed is doctor's.
    id: 'plugin-update', targets: async () => (pluginInstall() ? [''] : []), command: async () => ['cedarloom', 'update'],
    open: async () => {
      const own = pluginInstall();
      const latest = versionOf(await releasedTag(60_000));
      if (!own || !latest) throw new Error(own ? `no version in the latest release tag of ${REPO_SOURCE}` : `${PLUGIN}@${MARKETPLACE} is not installed`);
      const have = versionOf(own.version);
      return !have || below(have, latest) ? `${PLUGIN} ${own.version} is installed, ${latest.join('.')} is released` : null;
    },
  },
  {
    // A host the user config's agents name, with its CLI, whose install is missing or at another version: its workers load it.
    id: 'host-plugin', targets: async () => configuredHosts().filter((h) => onPath(PLUGIN_AGENTS[h].program)), command: async () => ['cedarloom', 'update'],
    open: async (h) => {
      if (!Object.hasOwn(PLUGIN_AGENTS, h)) throw new Usage(`no host ${printable(h)}: one of ${Object.keys(PLUGIN_AGENTS).join(', ')}`);
      const at = installOf(h as PluginAgent)?.version; return at === VERSION ? null : `${PLUGIN} ${VERSION} is not installed in ${PLUGIN_AGENTS[h as PluginAgent].name}${at ? ` (${at} is)` : ''}, which the agents of your config name`;
    },
  },
  {
    id: 'watcher', targets: async () => (pluginInstall() ? [''] : []), command: async () => ['cedarloom', 'start'],
    open: async () => {
      const status = await watcherAsync('status');
      if (status['running'] === true) return null;
      return endedByUpdate(status) ? 'the watcher is not running: an update ended it and did not start it again' : 'the watcher is not running';
    },
  },
  {
    // A green pull request the watcher leaves to the owner: cedarloom merge merges it, or, with the needs-human label, the owner by hand.
    id: 'merge', targets: openPrs,
    open: async (t) => {
      const [repo, , pr] = await prOf(t);
      const l = await labelsFor(repo);
      const why = !mergeable(pr, l) ? null : ownersMerge(pr, l) ?? ((await mergeOn(repo)) ? null : 'merge is off');
      return why && printable(`${pr.checks.length ? 'green and clean' : 'clean, no checks'}, ${why}${await backText(repo, pr)}: ${pr.url}`);
    },
    sensitive: async (t) => { const [repo, , pr] = await prOf(t); return (await comesBack(repo, pr)) ?? []; },
    command: async (t) => { const [repo, , pr] = await prOf(t); return labelled(pr, (await labelsFor(repo)).needsHuman) ? null : ['cedarloom', 'merge']; },
    page: async (t) => { const [repo, , pr] = await prOf(t); return labelled(pr, (await labelsFor(repo)).needsHuman) ? pr.url : null; },
    createdAt: async (t) => { const [, , pr] = await prOf(t); return typeof pr.createdAt === 'string' && pr.createdAt ? pr.createdAt : null; },
    question: async (t) => { const [repo, , pr] = await prOf(t); return labelled(pr, (await labelsFor(repo)).needsHuman) && (await resolving()).providers?.['issues'] === 'github' ? readOpenQuestion(t) : null; },
  },
  {
    id: 'needs-human', targets: openPrs,
    open: async (t) => {
      const [repo, n, pr] = await prOf(t);
      const l = await labelsFor(repo);
      if (pr.state !== 'OPEN' || !labelled(pr, l.needsHuman) || labelled(pr, l.session) || mergeable(pr, l)) return null;
      return `labelled ${printable(l.needsHuman)}: ${pr.mergeStateStatus === 'BLOCKED' ? await blocked(repo, n, pr) : UNMERGEABLE[pr.mergeStateStatus] ?? 'not mergeable yet'}${printable(await backText(repo, pr))}`;
    },
    sensitive: async (t) => { const [repo, , pr] = await prOf(t); return (await comesBack(repo, pr)) ?? []; },
    page: async (t) => { const [, , pr] = await prOf(t); return pr.url; },
    createdAt: async (t) => { const [, , pr] = await prOf(t); return typeof pr.createdAt === 'string' && pr.createdAt ? pr.createdAt : null; },
    question: readOpenQuestion,
  },
  {
    // A step the running watcher left to the owner (its note held for the owner), as a failed push-only run on a default branch, with
    // the first page its line links.
    id: 'owner', targets: async () => [...watcherNotes().values()].filter((n) => n.hold === 'owner').map((n) => n.key),
    open: async (t) => { const n = watcherNotes().get(t.toLowerCase()); return n?.hold === 'owner' ? n.text : null; },
    page: async (t) => /https:\/\/[^\s,]+/.exec(watcherNotes().get(t.toLowerCase())?.text ?? '')?.[0] ?? '',
  },
  {
    // An open issue that waits for the owner's answer, with its page; one with the deferred label the owner put off.
    id: 'owner-issue', targets: (notRead) => (listedIssues ??= readOwnerIssues(notRead)),
    open: async (t) => {
      const [repo, , issue] = await issueOf(t);
      const l = await labelsFor(repo);
      const on = ownerIssueLabels(l).filter((name) => issue.labels.includes(name.toLowerCase()));
      return issue.state === 'OPEN' && on.length && !issue.labels.includes(l.deferred.toLowerCase()) ? printable(`labelled ${on.join(', ')}: ${issue.title}`) : null;
    },
    page: async (t) => { const [, , issue] = await issueOf(t); return issue.url; },
    createdAt: async (t) => { const [, , issue] = await issueOf(t); return issue.createdAt; },
    question: readOpenQuestion,
  },
];

// Best-effort read of the active structured CedarLoom question on target through the installed plugin's question.mts open.
async function readOpenQuestion(target: string): Promise<OpenQuestion | null> {
  const m = /^(.+)#(\d+)$/.exec(target);
  const folder = pluginInstall()?.folder;
  if (!m?.[1] || !REPO.test(m[1]) || !folder) return null;
  try {
    const repo = m[1], n = Number(m[2]);
    const { needsHuman } = await labelsFor(repo);
    const read = await host<Record<string, unknown>>('issues', 'questionRead', repo, repo, n, needsHuman);
    const out = await scriptGate(() => started(process.execPath, [scriptIn(folder, 'packages/shared/src/question.mts'), 'open'], { input: JSON.stringify(read) }));
    if (out.status !== 0 || !out.stdout.trim()) return null;
    const parsed = JSON.parse(out.stdout) as OpenQuestion | null;
    return isObject(parsed) && typeof parsed['id'] === 'string' && Array.isArray(parsed['options']) ? parsed : null;
  } catch {
    return null;
  }
}
// The labels of an issue that waits for the owner.
const ownerIssueLabels = (l: Labels) => [l.needsHuman, l.decision];
type Issue = { title: string; state: string; labels: string[]; url: string; createdAt: string | null };
type ListedIssue = { number: number; title: string; state: string; url: string; labels: { name: string }[]; createdAt?: string | null };
// Issues by owner/repo#number: the listing's, read once per run.
const issues = new Map<string, Issue>();
let listedIssues: Promise<string[]> | undefined;
// The open issues of the watched repositories labelled with one of ownerIssueLabels, newest first, in the repositories' order: one
// read per repository and label, the reads at once. A repository not read is named to notRead and left out.
// shortcut: the newest 100 issues of a repository with each label; page when one holds more.
async function readOwnerIssues(notRead: (text: string) => void): Promise<string[]> {
  const repos = await watchedRepos(await resolving(), readPolledPulls());
  const resolvedLabels = await labelsOf(repos);
  const ok: [string, string[]][] = [];
  for (const repo of repos) {
    const own = resolvedLabels.get(repo);
    if (!own || own instanceof Error) notRead(`${repo}: owner issues not read: ${own instanceof Error ? own.message : 'no config printed'}`);
    else ok.push([repo, ownerIssueLabels(own)]);
  }
  const asks = ok.flatMap(([repo, labels]) => labels.map((label) => ({ repo, args: [repo, { state: 'open', label, limit: 100 }] })));
  const read = await hostEach<ListedIssue[]>('issues', 'list', asks);
  return ok.flatMap(([repo, labels], r) => {
    const lists = labels.map((_, l) => read[r * labels.length + l]);
    const failed = lists.find((list) => list instanceof Error || list === undefined);
    if (failed !== undefined) {
      notRead(`${repo}: owner issues not read: ${(failed as Error | undefined)?.message ?? 'no answer'}`);
      return [];
    }
    const found = new Map((lists as ListedIssue[][]).flat().map((i) => [i.number, i]));
    return [...found.values()].sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? '')).map((i) => {
      const target = `${repo}#${i.number}`;
      issues.set(target, { title: i.title, state: i.state, url: i.url, labels: i.labels.map((l) => l.name.toLowerCase()), createdAt: typeof i.createdAt === 'string' && i.createdAt ? i.createdAt : null });
      return target;
    });
  });
}
// An issue as owner/repo#number: the listing's, or the one the script checks.
async function issueOf(target: string): Promise<[string, number, Issue]> {
  const m = /^(.+)#(\d+)$/.exec(target);
  if (!m?.[1] || !REPO.test(m[1])) throw new Usage(`not an issue as owner/repo#number: ${target}`);
  const repo = m[1], n = Number(m[2]);
  const listed = issues.get(target);
  if (listed) return [repo, n, listed];
  const read = await host<{ title: string; state: string; url: string; labels: { name: string }[]; createdAt?: string }>('issues', 'read', repo, repo, n);
  return [repo, n, { title: read.title, state: read.state, url: read.url, labels: read.labels.map((l) => l.name.toLowerCase()), createdAt: typeof read.createdAt === 'string' && read.createdAt ? read.createdAt : null }];
}
const isItemTarget = (target: string) => { const m = /^(.+)#(\d+)$/.exec(target); return Boolean(m?.[1] && REPO.test(m[1])); };
// Every kind of kinds and target reads at once; the steps keep the order of TODO_KINDS and of each kind's targets.
export async function openSteps(notRead = warn, refresh = false, kinds = TODO_KINDS, includeQuestions = false): Promise<Step[]> {
  const found = await Promise.all(kinds.map(async (kind): Promise<Step[]> => {
    let targets: string[];
    try { targets = await kind.targets(notRead, refresh); } catch (e) { notRead(`${kind.id}: not read: ${(e as Error).message}`); return []; }
    const steps = await Promise.all(targets.map(async (target): Promise<Step[]> => {
      try {
        const reason = await kind.open(target);
        if (reason === null) return [];
        const sensitive = (await kind.sensitive?.(target)) ?? [];
        const command = (await kind.command?.(target)) ?? null, page = (await kind.page?.(target)) ?? null;
        const createdAt = kind.createdAt ? await kind.createdAt(target) : undefined;
        const question = includeQuestions ? ((await kind.question?.(target)) ?? null) : null;
        return [{ kind: kind.id, target, reason, ...(command ? { command } : {}), ...(page ? { page } : {}), ...(sensitive.length ? { sensitive } : {}), ...(createdAt !== undefined ? { createdAt } : {}), ...(question ? { question } : {}) }];
      } catch (e) { notRead(`${kind.id} ${target}: not read: ${(e as Error).message}`); return []; }
    }));
    return steps.flat();
  }));
  // Resolve createdAt for item targets of kinds without their own createdAt callback after all concurrent listings settle.
  const cachedCreated = new Map<string, string | null>();
  for (const [k, pr] of prs) cachedCreated.set(k.toLowerCase(), typeof pr.createdAt === 'string' && pr.createdAt ? pr.createdAt : null);
  for (const [k, issue] of issues) if (!cachedCreated.has(k.toLowerCase())) cachedCreated.set(k.toLowerCase(), issue.createdAt);
  return found.flat().map((step) => (step.createdAt === undefined && isItemTarget(step.target)
    ? { ...step, createdAt: cachedCreated.get(step.target.toLowerCase()) ?? null }
    : step));
}
// steps with the open issues each one's issue or pull request blocks (unblocks: an issue's own, a pull request's summed over the issues
// it closes), those that unblock the most first; steps without a target (setup) stay ahead, and equal ones keep their order. The reads
// run at once; an item not read is named to notRead and its step counts none.
async function byUnblocked(steps: Step[], notRead: (text: string) => void): Promise<Step[]> {
  const items = new Map<string, { repo: string; n: number; pr: boolean }>();
  for (const s of steps) {
    const m = /^(.+)#(\d+)$/.exec(s.target);
    if (m?.[1] && REPO.test(m[1])) items.set(s.target, { repo: m[1], n: Number(m[2]), pr: s.kind === 'merge' || s.kind === 'needs-human' });
  }
  const prs = [...items].filter(([, i]) => i.pr);
  const closing = await hostEach<{ repo: string; number: number }[]>('repository', 'closingIssues', prs.map(([, i]) => ({ repo: i.repo, args: [i.repo, i.n] })));
  // Each step's issues: its own, or those its pull request closes.
  const owned = new Map<string, { repo: string; number: number }[]>();
  for (const [target, i] of items) if (!i.pr) owned.set(target, [{ repo: i.repo, number: i.n }]);
  prs.forEach(([target], k) => {
    const found = closing[k];
    if (found instanceof Error || found === undefined) notRead(`${target}: blocked issues not read: ${found?.message ?? 'no answer'}`);
    else owned.set(target, found);
  });
  const asked = [...owned.values()].flat();
  const read = await hostEach<{ state: string }[]>('issues', 'blocking', asked.map((i) => ({ repo: i.repo, args: [i.repo, i.number] })));
  const blocking = new Map(asked.map((i, k) => [`${i.repo}#${i.number}`.toLowerCase(), read[k]]));
  const blocks = new Map<string, number>();
  for (const [target, list] of owned) {
    let sum = 0;
    for (const i of list) {
      const found = blocking.get(`${i.repo}#${i.number}`.toLowerCase());
      if (found instanceof Error || found === undefined) notRead(`${target}: blocked issues not read: ${found?.message ?? 'no answer'}`);
      else sum += found.filter((b) => b.state === 'OPEN').length;
    }
    blocks.set(target, sum);
  }
  const rank = (s: Step) => (s.target ? s.unblocks ?? 0 : Number.MAX_SAFE_INTEGER);
  return steps.map((s) => { const n = blocks.get(s.target) ?? 0; return n ? { ...s, unblocks: n } : s; }).sort((a, b) => rank(b) - rank(a));
}
// A step that cedarloom merge takes, not the script.
const forMergeCommand = (s: Step) => s.kind === 'merge' && s.command !== undefined;
const stepLine = (s: Step) => `${s.kind}${s.target ? ` ${s.target}` : ''}: ${s.reason}${s.unblocks ? `; unblocks ${s.unblocks} issue(s)` : ''}${s.command ? ` (run: ${s.command.join(' ')})` : s.page ? ` (by hand: ${s.page})` : ''}`;
export const quoted = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;
// One bash script: each step checks its state again through todo --check, skips when it is done, asks y/N before it acts and
// reports a failure without stopping the run; the merge steps without the needs-human label are left to cedarloom merge, and the steps no script
// can take follow at its end, each checked again the same way.
function script(steps: Step[]): string {
  const self = [process.execPath, realpathSync(process.argv[1] ?? '')].map(quoted).join(' ');
  return [
    '#!/usr/bin/env bash',
    `# The owner's open steps as cedarloom todo found them at ${new Date().toISOString()}. Each step checks its state again first.`,
    'set -u',
    `cedarloom() { ${self} "$@"; }`,
    'failed=0',
    'step() {',
    '  local kind=$1 target=$2 state answer',
    '  shift 2',
    '  if ! state=$(cedarloom todo --check "$kind" ${target:+"$target"}); then echo "FAILED $kind $target: not checked"; failed=1; return; fi',
    '  if [[ $state != open:* ]]; then echo "skip $kind $target: ${state#*: }"; return; fi',
    '  echo "$kind $target: ${state#open: }"',
    '  read -r -p "  run $* ? [y/N] " answer || answer=',
    '  if [[ $answer != [yY] ]]; then echo "  not run"; return; fi',
    '  "$@" || { echo "FAILED $kind $target: exit status $?"; failed=1; }',
    '}',
    ...steps.filter((s) => s.command && !forMergeCommand(s)).map((s) => `step ${[s.kind, s.target, ...(s.command ?? [])].map(quoted).join(' ')}`),
    ...(steps.some(forMergeCommand) ? [`echo ${quoted(`Merge steps: ${steps.filter(forMergeCommand).length}, run cedarloom merge in a terminal`)}`] : []),
    'hand() {',
    '  local kind=$1 target=$2 state',
    '  if ! state=$(cedarloom todo --check "$kind" ${target:+"$target"}); then echo "FAILED $kind $target: not checked"; failed=1; return; fi',
    '  if [[ $state == open:* ]]; then echo "$kind $target: ${state#open: } (by hand: $3)"; fi',
    '}',
    ...(steps.some((s) => s.page) ? ["echo 'Steps no script can take:'"] : []),
    ...steps.filter((s) => !s.command && s.page).map((s) => `hand ${[s.kind, s.target, s.page ?? ''].map(quoted).join(' ')}`),
    'exit $failed',
    '',
  ].join('\n');
}
export async function todo(c: Extract<Command, { name: 'todo' }>) {
  if (c.check) {
    const kind = TODO_KINDS.find((k) => k.id === c.check?.kind);
    if (!kind) throw new Usage(`not a step kind: ${c.check.kind}`);
    const reason = await kind.open(c.check.target);
    return console.log(reason === null ? 'done: no longer open' : `open: ${reason}`);
  }
  const steps = await byUnblocked(await openSteps(warn, c.refresh, TODO_KINDS, Boolean(c.json)), warn);
  if (c.json) return console.log(JSON.stringify({ steps }, null, 2));
  if (c.script) {
    writeFileSync(c.script, script(steps), { mode: 0o755 });
    return console.log(`written: ${c.script}, ${steps.filter((s) => s.command && !forMergeCommand(s)).length} steps to run, ${steps.filter((s) => !s.command).length} by hand, ${steps.filter(forMergeCommand).length} for cedarloom merge; run it with bash ${c.script}`);
  }
  if (!steps.length) return console.log('no open owner steps');
  for (const s of steps) console.log(stepLine(s));
}
// A merge step of cedarloom merge, with its pull request as listed: head, base, and whether it may change the watcher's own code (a
// file under WATCHER_CODE, or more changed files than the listing read).
export type MergeStep = { target: string; head: string; base: string; watcher: boolean };
// A merge step read again: its head and base, why it is still the owner's merge step (null: no longer one), and whether the host still
// computes its merge state (UNKNOWN), which a merge to its base leaves for a while.
export type Reread = { head: string; base: string; why: string | null; unknown: boolean };
// The watcher's own code: its package and the packages it loads, tracker- each forge's; most of config and flow is owner-only, the rest in part (packages/contracts/src/owner-paths.mts,
// which the CLI does not import: a test holds the two together).
export const WATCHER_CODE = ['watcher', 'shared', 'hosts', 'contracts', 'config', 'flow', 'providers', 'tracker-', 'session-orca'].map((name) => `packages/${name}`);
// A merge of the watcher's own code restarts the watcher, so those merge after the others.
const watcherLast = <T extends MergeStep>(steps: T[]): T[] => [...steps.filter((s) => !s.watcher), ...steps.filter((s) => s.watcher)];
// Waits for the host's merge state: at most this many reads again, each after a pause.
const UNKNOWN_READS = 5;
// The merges cedarloom merge makes of listed, the watcher's own code last, for an answer: all, the numbers of steps in that order (1 3),
// or none (empty). Each step is read again first, its merge state up to UNKNOWN_READS times more while the host computes it; a changed head
// or base, a step no longer open, a failed read or merge stops the run, which names the steps not merged. False when it stopped or the answer is none of these.
export async function mergeRun(listed: MergeStep[], answer: string, io: { reread: (target: string) => Promise<Reread>; merge: (step: MergeStep) => Promise<string | null>; say: (line: string) => void; pause: () => Promise<void> }): Promise<boolean> {
  const steps = watcherLast(listed);
  const words = answer.trim().toLowerCase().split(/[\s,]+/).filter(Boolean);
  const numbers = words.map(Number);
  let chosen: MergeStep[];
  if (!words.length || (words.length === 1 && words[0] === 'none')) chosen = [];
  else if (words.length === 1 && words[0] === 'all') chosen = steps;
  else if (numbers.every((n) => Number.isInteger(n) && n >= 1 && n <= steps.length) && new Set(numbers).size === numbers.length) chosen = steps.filter((_, i) => numbers.includes(i + 1));
  else {
    io.say(`not an answer: ${answer.trim()}; nothing merged`);
    return false;
  }
  if (!chosen.length) io.say('nothing merged');
  for (const [i, step] of chosen.entries()) {
    const stop = (why: string) => {
      io.say(`stopped at ${step.target}: ${why}; not merged: ${chosen.slice(i).map((s) => s.target).join(', ')}`);
      return false;
    };
    let now: Reread;
    try {
      now = await io.reread(step.target);
      for (let read = 0; now.unknown && read < UNKNOWN_READS; read += 1) {
        await io.pause();
        now = await io.reread(step.target);
      }
    } catch (e) { return stop(`not read again: ${(e as Error).message}`); }
    if (now.head !== step.head) return stop(`its head is ${now.head} now, not the listed ${step.head}`);
    if (now.base !== step.base) return stop(`its base is ${now.base} now, not the listed ${step.base}`);
    if (now.why === null) return stop(now.unknown ? 'the host still computes its merge state' : 'no longer a merge step of yours');
    let failed: string | null;
    try { failed = await io.merge(step); } catch (e) { failed = (e as Error).message; }
    if (failed !== null) return stop(failed);
    io.say(`merged ${step.target}`);
  }
  return true;
}
// cedarloom merge: in a terminal only, before any read, lists the merge steps without the needs-human label, the watcher's own code last, asks
// once which to merge and merges them by mergeRun, each pinned to its listed head.
export async function mergeSteps() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    process.exitCode = 1;
    return console.error('cedarloom merge asks you which to merge; run it in a terminal');
  }
  const kind = TODO_KINDS.find((k) => k.id === 'merge');
  if (!kind) throw new Error('todo has no merge kind');
  const listed: (MergeStep & { reason: string })[] = [];
  for (const s of (await openSteps(warn, true, [kind])).filter(forMergeCommand)) {
    const [, , pr] = await prOf(s.target);
    listed.push({ target: s.target, reason: s.reason, head: pr.headRefOid, base: pr.baseRefName, watcher: pr.changedFiles > pr.files.length || pr.files.some((f) => WATCHER_CODE.some((code) => f.path.startsWith(code))) });
  }
  const steps = watcherLast(listed);
  if (!steps.length) return console.log('no merge steps');
  for (const [i, s] of steps.entries()) console.log(`${i + 1}. ${s.target} ${s.reason}${s.watcher ? ' (the watcher\'s own code: last)' : ''}`);
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  let answer: string;
  try { answer = await terminal.question('merge which? all, numbers (1 3), or none: '); } finally { terminal.close(); }
  const done = await mergeRun(steps, answer, {
    reread: async (target) => {
      prs.delete(target);
      prReads.delete(target);
      const [repo, , pr] = await prOf(target);
      return { head: pr.headRefOid, base: pr.baseRefName, why: labelled(pr, (await labelsFor(repo)).needsHuman) ? null : await kind.open(target), unknown: pr.mergeStateStatus === 'UNKNOWN' };
    },
    merge: async (step) => {
      const [repo, n, pr] = await prOf(step.target);
      // A merge call may only turn auto-merge on or queue the pull request, and may fail after the host acted: merged is what the host
      // says after it, either way.
      let failed = '';
      try { await host('repository', 'mergePullRequest', repo, repo, n, step.head); } catch (e) { failed = `merge failed (${(e as Error).message}); `; }
      try {
        const after = await host<{ state: string; autoMerge: boolean }>('repository', 'pullRequest', repo, repo, n);
        if (after.state === 'MERGED') return null;
        if (after.autoMerge) {
          await host('repository', 'disableAutoMerge', repo, repo, n);
          return `${failed}the host turned auto-merge on in place of a merge; turned off again`;
        }
        return `${failed}not merged: it is ${after.state.toLowerCase()}`;
      } catch (e) {
        // Not read, or auto-merge not turned off: once more, so the stop leaves no merge for later.
        try { await host('repository', 'disableAutoMerge', repo, repo, n); } catch { /* none on, or still not reachable */ }
        return `not confirmed merged (${(e as Error).message}); auto-merge may be on: check ${pr.url}`;
      }
    },
    say: (line) => console.log(line),
    pause: () => new Promise((go) => setTimeout(go, 3000)),
  });
  if (!done) process.exitCode = 1;
}
// A note of notes.json, which the watcher writes at its start and after each poll (log in the plugin's packages/watcher/src/common.mts): the newest
// line it logged of a key since it started, at any level, with its time, the text after the key and what it says is held (start: a
// start; merges: the merges of a repository whose default branch is red, with its fix; owner: a step it leaves to the owner, as a
// failed push-only run), else null. By key in lower case.
export type Note = { at: string; key: string; text: string; hold: 'start' | 'merges' | 'owner' | null };
export function watcherNotes(): Map<string, Note> {
  const file = join(stateFolder(), 'notes.json');
  let notes: unknown = [];
  try { notes = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`${file}: not read: ${(e as Error).message}`); }
  const isNote = (n: unknown) => isObject(n) && typeof n['at'] === 'string' && typeof n['key'] === 'string' && typeof n['text'] === 'string' && [null, 'start', 'merges', 'owner'].includes(n['hold'] as string | null);
  if (!(Array.isArray(notes) && notes.every(isNote))) throw new Error(`${file}: not the watcher's notes; it writes them again after its next poll`);
  return new Map((notes as Note[]).map((n) => [n.key.toLowerCase(), n]));
}
export const printable = (text: string) => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '?');

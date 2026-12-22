// The owner's open pull requests: read from the watcher's last poll or the host, and what each waits for.
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { REPO, Usage } from './arguments.mts';
import { writeFileAtomic } from './atomic.mts';
import { configIn, configsOf, host, hostEach, type Labels, labelsFor, labelsOf, repoConfigOf, type Resolved, resolving, stateFolder, watcherAsync } from './plugin.mts';
import { type PolledBucket, type Pr, type PrCheck, readPolledPulls } from './polled-pulls.mts';
import { gate } from './process.mts';
import { cedarloomFile, cedarloomFiles, watchedRepos } from './repositories.mts';
import { HOUR, isObject, printable, same, warn } from './values.mts';

// The head branch of a release pull request of release-please or changesets (RELEASE_PROVIDERS in the plugin's packages/watcher/src/merge/release.mts): the
// watcher leaves it to the owner unless actions.release passes it, whatever repository config the provider has.
const RELEASE_BRANCH = /^(?:release-please--|changeset-release\/)/;
// A pull request that may be a needs-human step, or a merge step whatever merge says (ownersMerge): no session label on it, and the
// needs-human label, or no draft (as mergeable needs) from a fork or a release pull request (RELEASE_BRANCH).
const isOwnersStep = (pr: Pick<Pr, 'labels' | 'isDraft' | 'isCrossRepository' | 'headRefName'>, l: Labels) =>
  !labelled(pr, l.session) && (labelled(pr, l.needsHuman) || (!pr.isDraft && (pr.isCrossRepository || RELEASE_BRANCH.test(pr.headRefName))));
// Any other pull request without a session label and no draft is a merge step only where merge is off.
const isMergeStep = (pr: Pick<Pr, 'labels' | 'isDraft'>, l: Labels) => !labelled(pr, l.session) && !pr.isDraft;

// The plugin's scripts run at most 4 at once: each is a Node process.
export const scriptGate = gate(4);

// Pull requests by owner/repo#number: the listing's, read once per run.
export const prs = new Map<string, Pr>();
let listedPrs: Promise<string[]> | undefined;
// An open pull request as the repository provider lists it, with its repository's count of open ones.
type OpenRead = { count: number | null; prs: Omit<Pr, 'state' | 'files' | 'changedFiles'>[] | null };
// The open pull requests of the watched repositories that may be an owner's step, newest first, in their order. Without refresh, a
// repository whose entry in the watcher's pulls.json is younger than two polls comes from that file without calling the host; older
// or missing repositories (and all of them with refresh) are read from the host: the newest 100 open pull requests of each, the reads
// at once, then the changed files of those that may be steps and the cedarloom.json of their repositories. A repository whose pull
// requests are not read is left out, and a pull request whose files are not read, each named to notRead. Read once: both kinds that
// list pull requests share it, and a failure reaches each.
export const openPrs = (notRead: (text: string) => void, refresh = false) => (listedPrs ??= readOpenPrs(notRead, refresh));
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
export function prOf(target: string): Promise<[string, number, Pr]> {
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
export const mergeable = (pr: Pr, l: Labels) => pr.state === 'OPEN' && !pr.isDraft && !labelled(pr, l.session) && pr.mergeStateStatus === 'CLEAN' && (!pr.checks.length || allGreen(pr.checks));
// Why the watcher leaves a mergeable pull request to the owner whatever merge says (skipReason in the plugin's packages/watcher/src/watch.mts).
export const ownersMerge = (pr: Pr, l: Labels) => (labelled(pr, l.needsHuman) ? `labelled ${l.needsHuman}` : pr.isCrossRepository ? 'from a fork' : RELEASE_BRANCH.test(pr.headRefName) ? 'a release pull request' : null);

// repo's config as the watcher reads it: the user config with the cedarloom.json of the default branch, when there is one. Read once
// per run; openPrs reads those of its repositories together.
const repoConfigs = new Map<string, Promise<Resolved>>();
function repoConfig(repo: string): Promise<Resolved> {
  let cfg = repoConfigs.get(repo);
  if (!cfg) repoConfigs.set(repo, cfg = cedarloomFile(repo).then((file) => repoConfigOf(repo, file)));
  return cfg;
}
export const mergeOn = async (repo: string) => (await repoConfig(repo)).merge;
// The changed files that bring a removed needs-human label back: the watcher's merge gate labels a pull request again while it changes one
// (heldFiles in the plugin's packages/watcher/src/merge/hold.mts, through its script). null where it never does: no label, from a fork or
// a release pull request, or merge off.
// shortcut: the changed files by path, and no links of the base followed; read them as the watcher does (the comparison and the base's
// tree) once a missed hold shows.
const heldFiles = new Map<Pr, Promise<string[] | null>>();
export function comesBack(repo: string, pr: Pr): Promise<string[] | null> {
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
export async function backText(repo: string, pr: Pr): Promise<string> {
  const files = await comesBack(repo, pr);
  if (files === null) return '';
  if (files.length) return `; comes back after removal: changes ${files.slice(0, 3).join(', ')}${files.length > 3 ? ` and ${files.length - 3} more` : ''}; merge or close it yourself`;
  return pr.changedFiles > pr.files.length ? `; ${pr.files.length} of its ${pr.changedFiles} changed files read: the label may come back after removal` : '';
}
export const UNMERGEABLE: Record<string, string> = { DIRTY: 'a merge conflict', BEHIND: 'behind its base', UNSTABLE: 'a failed check', CLEAN: 'a check not green' };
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
export async function blocked(repo: string, n: number, pr: Pr): Promise<string> {
  try { return await blocker(repo, n, pr); } catch (e) { return printable(`blocked, its rules or review threads not read: ${(e as Error).message}`); }
}

// Reads target again at the next prOf.
export const forget = (target: string) => { prs.delete(target); prReads.delete(target); };

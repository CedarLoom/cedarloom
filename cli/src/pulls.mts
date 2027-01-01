// The owner's open pull requests: read from the watcher's last poll or the host, and what each waits for.
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { mergesItself, presetRow, rowOver } from '@cedarloom/config/action-rows';
import { checkStates, mergeable as merges, ownChecks, withoutBots } from '@cedarloom/config/merge';
import { REPO_NAME } from '@cedarloom/contracts/names';
import type { OwnerKind } from '@cedarloom/contracts/owner-paths';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';
import type { Answer } from '@cedarloom/shared/ranks';
import { Usage } from './arguments.mts';
import { configIn, configsOf, host, hostEach, type Labels, labelsFor, labelsOf, pluginScript, repoConfigOf, type Resolved, resolving, stateFolder, watcherAsync } from './plugin.mts';
import { LOCAL_TTL, newestOnly, type PolledBucket, polledRepos, type Pr, type PrCheck, readPolledPulls, unchanged } from './polled-pulls.mts';
import { gate, started } from './process.mts';
import { cedarloomFile, cedarloomFiles, foundProblem, watchedRepos } from './repositories.mts';
import { readAt, storedAnswer } from './stored.mts';
import { HOUR, printable, warn } from './values.mts';
import { listsAll, ownAuthors } from './whose.mts';
import { isObject } from '@cedarloom/shared/is-object';

// The head branch of a release pull request of release-please or changesets (RELEASE_PROVIDERS in the plugin's packages/watcher/src/merge/release.mts): the
// watcher leaves it to the owner unless autonomy.actions.release passes it, whatever repository config the provider has.
const RELEASE_BRANCH = /^(?:release-please--|changeset-release\/)/;
// A pull request that may be a needs-human step, or a merge step whatever merge says (ownersMerge): no session label on it, and the
// needs-human label, or no draft (as mergeable needs) from a fork or a release pull request (RELEASE_BRANCH).
const isOwnersStep = (pr: Pick<Pr, 'labels' | 'isDraft' | 'isCrossRepository' | 'headRefName'>, l: Labels) =>
  !labelled(pr, l.session) && (labelled(pr, l.needsHuman) || (!pr.isDraft && (pr.isCrossRepository || RELEASE_BRANCH.test(pr.headRefName))));
// Any other pull request without a session label and no draft is a merge step only where nothing merges by itself.
const isMergeStep = (pr: Pick<Pr, 'labels' | 'isDraft'>, l: Labels) => !labelled(pr, l.session) && !pr.isDraft;

// The plugin's scripts run at most 4 at once: each is a Node process.
export const scriptGate = gate(4);

// Pull requests by owner/repo#number: the listing's, read once per run.
export const prs = new Map<string, Pr>();
let listedPrs: Promise<string[]> | undefined;
// An open pull request as the repository provider lists it, with its repository's count of open ones.
type OpenRead = { archived?: true; count: number | null; prs: Omit<Pr, 'state' | 'files' | 'changedFiles'>[] | null };
// The open pull requests of the watched repositories that may be an owner's step, newest first, in their order. Without refresh, a
// repository whose entry in the watcher's pulls.json is younger than two polls comes from that file without calling the host; older
// or missing repositories (and all of them with refresh) are read from the host: the newest 100 open pull requests of each, the reads
// at once, then the changed files of those that may be steps and the cedarloom.json of their repositories. A repository whose pull
// requests are not read is left out, and a pull request whose files are not read, each named to notRead. Where whoseWork is not all, only
// the user's own (ownAuthors). Read once: both kinds that
// list pull requests share it, and a failure reaches each.
// After readPolledOnly, that file is the only source of openPrs, prOf and blocked: what it lacks is left out, and the host is not read,
// for the rest of this run, as the lists above are read once per run.
let polledOnly = false;
export const readPolledOnly = () => { polledOnly = true; };
export const openPrs = (notRead: (text: string) => void, refresh = false) => (listedPrs ??= readOpenPrs(notRead, refresh));
async function readOpenPrs(notRead: (text: string) => void, refresh = false): Promise<string[]> {
  const userCfg = await resolving();
  const cached = refresh ? null : readPolledPulls(polledOnly ? LOCAL_TTL : undefined);
  const repos = polledOnly ? polledRepos(cached) : await watchedRepos(userCfg, cached);
  const resolvedLabels = await labelsOf(repos);
  const names = new Map<string, Labels>();
  const own = await ownAuthors(repos.filter((repo) => !listsAll(userCfg, repo)), notRead);
  const freshRepos: [string, PolledBucket][] = [];
  const staleRepos: string[] = [];
  for (const repo of repos) {
    const labels = resolvedLabels.get(repo);
    if (!labels || labels instanceof Error) {
      notRead(`${repo}: labels not read: ${labels instanceof Error ? labels.message : 'no config printed'}`);
      continue;
    }
    if (!listsAll(userCfg, repo) && !own.has(repo)) continue;
    names.set(repo, labels);
    const bucket = polledOnly ? cached?.fresh.get(repo.toLowerCase()) : unchanged(cached, repo);
    if (bucket?.archived) foundProblem(repo, 'archived');
    if (bucket) { readAt(repo, bucket.polled); newestOnly(repo, bucket.cut, bucket.prs.length); freshRepos.push([repo, bucket]); } else staleRepos.push(repo);
  }
  const byRepo = new Map<string, string[]>();
  const step = (repo: string, pr: Pick<Pr, 'labels' | 'isDraft' | 'isCrossRepository' | 'headRefName' | 'author'>) => (own.get(repo)?.(pr.author?.login) ?? true) && (isOwnersStep(pr, names.get(repo)!) || isMergeStep(pr, names.get(repo)!));
  // Repositories from pulls.json: populate repoConfigs without calling the host, then keep ownersStep and, where nothing merges by itself, mergeStep.
  const rowOf = (answer: Answer) => rowOver(presetRow('none'), answer);
  const freshWithSteps = freshRepos.map(([repo, bucket]): [string, PolledBucket, Pr[]] => [repo, bucket, bucket.prs.filter((pr) => step(repo, pr))]).filter(([, , list]) => list.length);
  for (const [repo, bucket] of freshWithSteps) {
    // The poll's paths hold already: its sensitivePaths row counts as asking.
    repoConfigs.set(repo, Promise.resolve({ ...userCfg, reviewBots: { logins: bucket.reviewBots ?? [] }, sensitivePaths: bucket.sensitivePaths!, ownerPaths: Object.fromEntries(Object.entries(bucket.ownerPaths!).map(([kind, { allow, block }]) => [kind, { allow, block }])), answers: { ...userCfg.answers, merge: rowOf(bucket.merge ? 'notify' : 'ask'), sensitivePaths: rowOf('ask'), ...Object.fromEntries(Object.entries(bucket.ownerPaths!).map(([kind, { asks }]) => [kind, rowOf(asks ? 'ask' : 'allow')])) } }));
  }
  const mergeOff = async (repo: string) => { try { return !(await mergesHere(repo)); } catch { return true; } };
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
  if (staleRepos.length && !polledOnly) {
    const read = await hostEach<(OpenRead | null)[]>('repository', 'openPullRequests', staleRepos.map((repo) => ({ repo, args: [[{ repo, list: 100 }]] })));
    const possible = staleRepos.flatMap((repo, i): [string, string, Pr][] => {
      const answer = read[i];
      const found = answer instanceof Error ? undefined : answer?.[0];
      const problem = found === null ? 'missing' : found?.archived && 'archived';
      if (problem) { foundProblem(repo, problem); return []; }
      const page = found?.prs;
      if (!page) {
        notRead(`${repo}: pull requests not read: ${answer instanceof Error ? answer.message : 'no answer'}`);
        return [];
      }
      readAt(repo);
      // shortcut: the newest 100 open pull requests only; read on once a repository has more.
      newestOnly(repo, (answer instanceof Error ? 0 : answer?.[0]?.count ?? 0) > 100, 100);
      return page.filter((pr) => step(repo, pr)).map((pr) => [`${repo}#${pr.number}`, repo, { ...pr, state: 'OPEN', files: [], changedFiles: null }]);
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
    Number(id) > 0 && isObject(e) && typeof e['repo'] === 'string' && (e['repo'] === '' || REPO_NAME.test(e['repo'])) && typeof e['at'] === 'string' && Date.parse(e['at']) > since ? [[Number(id), { repo: e['repo'], at: e['at'] }]] : [])));
  return runHeads;
}
function keepHeads(heads: Map<number, RunHead>) {
  const file = runHeadsFile();
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileAtomic(file, JSON.stringify(Object.fromEntries(heads)));
}
// ownChecks of the package, with each run's head repository from run-heads.json, else from the host's run; a new one goes into
// run-heads.json, so todo --check reads none again.
const runReads = new Map<number, Promise<string | null>>();
async function readOwnChecks(repo: string, checks: PrCheck[]): Promise<PrCheck[]> {
  const heads = knownHeads();
  const wanted = polledOnly ? [] : [...new Set(checks.flatMap((c) => (c.workflow && c.runId !== null && !heads.has(c.runId) ? [c.runId] : [])))];
  // The runs the host is asked for, at once; one read per run, though several pull requests report it.
  const unread = wanted.filter((id) => !runReads.has(id));
  const reading = unread.length ? hostEach<string>('repository', 'runHeadRepository', unread.map((id) => ({ repo, args: [repo, id] }))) : null;
  unread.forEach((id, i) => runReads.set(id, reading!.then((all) => { const head = all[i]; return head === undefined || head instanceof Error ? null : head; })));
  let added = false;
  for (const id of wanted) {
    const head = await runReads.get(id);
    if (typeof head !== 'string') continue;
    heads.set(id, { repo: head, at: new Date().toISOString() });
    added = true;
  }
  // A failed write costs the next run its reads again, not this one its steps.
  if (added) try { keepHeads(heads); } catch (e) { console.error(`warning: ${runHeadsFile()}: not written: ${(e as Error).message}`); }
  return ownChecks(checks, repo, (run) => heads.get(run)?.repo ?? null);
}
// A pull request as owner/repo#number: the listing's, or the one the script checks, with only its repository's own checks (readOwnChecks;
// a fork's own runs have the fork as head, so its checks stay). Read once per run: the kinds share it.
const prReads = new Map<string, Promise<[string, number, Pr]>>();
export function prOf(target: string): Promise<[string, number, Pr]> {
  let read = prReads.get(target);
  if (!read) prReads.set(target, read = readPr(target));
  return read;
}
// Every check of pr's head, each with who wrote it, as the watcher reads them.
const headChecks = (repo: string, pr: Pick<Pr, 'headRefOid'>) => host<PrCheck[]>('repository', 'commitChecks', repo, repo, pr.headRefOid);
async function readPr(target: string): Promise<[string, number, Pr]> {
  const m = /^(.+)#(\d+)$/.exec(target);
  if (!m?.[1] || !REPO_NAME.test(m[1])) throw new Usage(`not a pull request as owner/repo#number: ${target}`);
  const repo = m[1], n = Number(m[2]);
  let pr = prs.get(target);
  if (!pr) {
    const [[read, checks], paths] = await Promise.all([
      host<Omit<Pr, 'checks' | 'files' | 'changedFiles'>>('repository', 'pullRequest', repo, repo, n).then(async (p) => [p, await headChecks(repo, p)] as const),
      host<string[]>('repository', 'pullRequestFiles', repo, repo, n),
    ]);
    pr = { ...read, checks, files: paths.map((path) => ({ path })), changedFiles: paths.length };
  // The listing gives the first 100 checks only.
  } else if (pr.checks.length >= 100 && !polledOnly) pr = { ...pr, checks: await headChecks(repo, pr) };
  if (!pr.isCrossRepository) pr = { ...pr, checks: await readOwnChecks(repo, pr.checks) };
  return [repo, n, pr];
}
export const labelled = (item: Pick<Pr, 'labels'>, name: string) => item.labels.some((l) => l.name.toLowerCase() === name.toLowerCase());
// Green as the watcher reads checks: the newest run of each.
export function allGreen(checks: PrCheck[]) {
  const states = checkStates(checks);
  return states.length > 0 && states.every((c) => c.state === 'green');
}
// Whether the checks and the merge state let the watcher merge pr, by its own rule (withoutBots and merges): the names of the review
// bots' checks not green, which it does not wait for, or null where it waits.
const passed = new Map<Pr, Promise<string[] | null>>();
export function passes(repo: string, pr: Pr): Promise<string[] | null> {
  let read = passed.get(pr);
  if (!read) passed.set(pr, read = readPasses(repo, pr));
  return read;
}
async function readPasses(repo: string, pr: Pr): Promise<string[] | null> {
  const green = !pr.checks.length || allGreen(pr.checks);
  // Without a check outside a workflow no bot wrote one, so no config is read.
  if (green || !['CLEAN', 'UNSTABLE'].includes(pr.mergeStateStatus) || pr.checks.every((c) => c.workflow)) return green && pr.mergeStateStatus === 'CLEAN' ? [] : null;
  const { reviewBots } = await repoConfig(repo);
  let unnamed = false;
  let own = withoutBots(pr.checks, () => reviewBots.logins, () => { unnamed = true; return pr.checks; });
  if (unnamed && !polledOnly) {
    // A failed read leaves every check counted.
    const authored = await headChecks(repo, pr).catch((e: Error) => { warn(`${repo}#${pr.number}: who wrote its checks not read: ${e.message}`); return pr.checks; });
    own = withoutBots(pr.checks, () => reviewBots.logins, () => authored);
  }
  return merges(pr.mergeStateStatus, own.bots) && (!own.checks.length || allGreen(own.checks)) ? own.bots : null;
}
// As the watcher merges: open, no draft, no session label on it, and passes.
export const mergeable = async (repo: string, pr: Pr, l: Labels) => (pr.state === 'OPEN' && !pr.isDraft && !labelled(pr, l.session) ? passes(repo, pr) : null);
// Why the watcher leaves a mergeable pull request to the owner whatever merge says (skipReason in the plugin's packages/watcher/src/watch.mts).
export const ownersMerge = (pr: Pr, l: Labels) => (labelled(pr, l.needsHuman) ? `labelled ${l.needsHuman}` : pr.isCrossRepository ? 'from a fork' : RELEASE_BRANCH.test(pr.headRefName) ? 'a release pull request' : null);

// repo's config as the watcher reads it: the user config with the cedarloom.json of the default branch, when there is one. Read once
// per run; openPrs reads those of its repositories together.
const repoConfigs = new Map<string, Promise<Resolved>>();
export function repoConfig(repo: string): Promise<Resolved> {
  let cfg = repoConfigs.get(repo);
  if (!cfg) repoConfigs.set(repo, cfg = cedarloomFile(repo).then((file) => repoConfigOf(repo, file)));
  return cfg;
}
export const mergesHere = async (repo: string) => mergesItself((await repoConfig(repo)).answers);
// The changed files that bring a removed needs-human label back: the watcher's merge gate labels a pull request again while it changes one
// (heldFiles in the plugin's packages/watcher/src/merge/hold.mts, through its script). null where it never does: no label, from a fork or
// a release pull request, or where nothing merges by itself.
// shortcut: the changed files by path, and no links of the base followed; read them as the watcher does (the comparison and the base's
// tree) once a missed hold shows.
const heldFiles = new Map<Pr, Promise<string[] | null>>();
export function comesBack(repo: string, pr: Pr): Promise<string[] | null> {
  let files = heldFiles.get(pr);
  if (!files) heldFiles.set(pr, files = (async () => {
    if (!labelled(pr, (await labelsFor(repo)).needsHuman) || pr.isCrossRepository || RELEASE_BRANCH.test(pr.headRefName)) return null;
    const { sensitivePaths, answers, ownerPaths } = await repoConfig(repo);
    // Each list holds only where its row asks at critical, the class a merge reads it at.
    const held = answers.sensitivePaths.critical === 'ask' ? sensitivePaths : [];
    const owned = Object.fromEntries(Object.entries(ownerPaths).map(([kind, lists]) => [kind, { asks: answers[kind as OwnerKind].critical === 'ask', ...lists }]));
    return mergesItself(answers) ? (pr.files.length ? scriptGate(() => watcherAsync<string[]>('sensitive', JSON.stringify({ files: pr.files.map((f) => f.path), sensitivePaths: held, ownerPaths: owned }))) : []) : null;
  })());
  return files;
}
// The reason's part for comesBack: at most 3 paths and a count; with none among fewer files than it changes, that the rest or all are unread.
export async function backText(repo: string, pr: Pr): Promise<string> {
  const files = await comesBack(repo, pr);
  if (files === null) return '';
  if (files.length) return `; comes back after removal: changes ${files.slice(0, 3).join(', ')}${files.length > 3 ? ` and ${files.length - 3} more` : ''}; merge or close it yourself`;
  if (pr.changedFiles === null) return '; its changed files are not read: the label may come back after removal';
  return pr.changedFiles > pr.files.length ? `; ${pr.files.length} of its ${pr.changedFiles} changed files read: the label may come back after removal` : '';
}
export const UNMERGEABLE: Record<string, string> = { DIRTY: 'a merge conflict', BEHIND: 'behind its base', UNSTABLE: 'a failed check', CLEAN: 'a check not green' };
// What blocks a pull request the host reports BLOCKED: the branch rules it breaks, as the plugin's check script names them, with what it
// could not check. A read that fails (a plan without rulesets, say) keeps the step, with what was not read, and warns.
export async function blocked(repo: string, n: number): Promise<string> {
  const kept = storedAnswer('page', 'blocked', repo, [repo, n]);
  if (kept) return blockedText(kept.value as BranchCheck);
  if (polledOnly) return 'blocked';
  const out = await scriptGate(() => started(process.execPath, [pluginScript('packages/watcher/src/branch-check.mts'), String(n), '-R', repo, '--json'], { timeout: 120_000, killSignal: 'SIGKILL' }));
  if (![0, 1, 3].includes(out.status ?? 2) || !out.stdout.trim()) {
    const why = printable(`its branch rules not read: ${out.stderr.trim() || 'no answer'}`);
    warn(`${repo}#${n}: ${why}`);
    return `blocked, ${why}`;
  }
  return blockedText(JSON.parse(out.stdout) as BranchCheck);
}
type BranchCheck = { violations: { rule: string; at: string; text: string }[]; unchecked: string[] };
const blockedText = ({ violations, unchecked }: BranchCheck) => printable(`blocked: ${[violations.length ? violations.map((v) => `${v.rule}: ${v.at}: ${v.text}`).join('; ') : 'it breaks none of the branch rules CedarLoom checks', ...unchecked.map((u) => `not checked: ${u}`)].join('; ')}`);

// Reads target again at the next prOf.
export const forget = (target: string) => { prs.delete(target); prReads.delete(target); };

// What a merge would land, judged at the tip of the base, and the merge itself; and the merge of the base into a head behind it.
import { type Action, answerAt } from '@cedarloom/config/config';
import { checkStates } from '@cedarloom/config/merge';
import { BRANCH } from '@cedarloom/config/policy';
import { OWNER_KIND_NAMES, type OwnerKind } from '@cedarloom/contracts/owner-paths';
import type { ComparedFile, PullRequest } from '@cedarloom/contracts/tracker';
import { escaped } from '@cedarloom/shared/child';
import { gitSigns, hookFreeGit } from '@cedarloom/shared/git';
import type { Taken } from '../choices.mts';
import { comment, COMMIT, type Config, headChecks, labelsOf, message, ownerLabel, repositoryOf, uncut } from '../common.mts';
import { chose, defaulted } from '../ends.mts';
import { addedDependencies, isManifest, manifestChanges } from '../merge-checks.mts';
import type { Pr } from '../records/pull-request.mts';
import { limited, passing } from '../starts/lost-runner.mts';
import { mergeable, skipReason, withoutBots } from '../watch.mts';
import { approve } from './approve.mts';
import { conflictedFiles } from './comments.mts';
import { classOf } from './grade.mts';
import type { OwnerLists } from './hold.mts';
import type { Release } from './release.mts';

// The kinds of the built-in owner-only list (packages/contracts/src/owner-paths.mts) with whether each row asks at critical and the config's paths for each.
export const isOwnerKind = (a: Action): a is OwnerKind => (OWNER_KIND_NAMES as readonly string[]).includes(a);
export const ownerListsOf = (cfg: Pick<Config, 'answers' | 'ownerPaths'>): OwnerLists => Object.fromEntries(OWNER_KIND_NAMES.map((kind) => [kind, { asks: answerAt(cfg.answers, kind, 'critical') === 'ask', ...cfg.ownerPaths[kind] }])) as OwnerLists;
// A default taken by a merge in place of the owner, said after the merge in one comment and recorded; the merge stands without its comment, so a
// failed post (said, the log) is recorded without a link and not posted again.
export function mergedPast(c: Taken, body: string, said: (e: unknown) => void, answers?: Config['answers']) {
  try { defaulted(c, (allow) => (allow ? '' : comment(c.repo, c.n, body)), answers); } catch (e) {
    said(e);
    chose(c, null, answers);
  }
}
// A pull request step's error the next poll handles by itself, which is no failed step to notice.
export class NextPoll extends Error {}
// The base moved so that GitHub's test merge, or the head on a host that makes none, no longer shows what a merge would land.
export class MovedUnder extends NextPoll {}
// GitHub lists at most 300 files of a comparison.
const COMPARED_FILES = 300;
// The files of a comparison, or why they cannot be judged.
function judgeable(files: ComparedFile[] | null): ComparedFile[] | string {
  if (!Array.isArray(files)) return 'the host compared no files';
  return files.length >= COMPARED_FILES ? `${files.length} changed files, the most a merge is judged by` : files;
}
// The files the squash merge of pr's judged head would land on its base, with their patches, from GitHub, or the reason there are
// none to judge. GitHub's test merge of the head into the base, compared with the commit of the base it was made on (base), is that change
// whatever the merge bases are, and each call names its commit, so nothing is read of another head. GitHub can keep a test merge on an
// earlier commit of the base for hours: it still shows the change, unless the base moved in a way that lands it elsewhere (movedUnder). Not from the clone: a worker that shares its git
// directory can rewrite the history and the objects a local diff reads. A test merge GitHub has not made yet for this head, one off
// the base's history, or one the base moved under (movedUnder) throws: no merge, and a later poll judges again. baseTip is the tip baseTipOf read for this decision; after a
// merge of this poll pollRepo still judges no other pull request of the repository, in case GitHub answers with the tip before it.
// A host that makes no test merge (merge null: Gitea, Forgejo) compares the base's tip with the head instead, which is that change once the
// head holds the tip; a head that does not throws MovedUnder, so the base gets merged into it first.
export function landedFiles(repo: string, pr: Pr, baseTip: string): { files: ComparedFile[]; base: string; merge: string } | string {
  const { head, merge } = repositoryOf(repo).testMerge(repo, pr.number);
  if (head !== pr.headRefOid) return `the head moved to ${head}`;
  if (merge === null) {
    if (repositoryOf(repo).compareStatus(repo, baseTip, head, true) === 'diverged') throw new MovedUnder(`not merged: the head does not hold ${baseTip.slice(0, 7)}, the tip of ${pr.baseRefName}`);
    const files = judgeable(repositoryOf(repo).comparedFiles(repo, baseTip, head));
    return typeof files === 'string' ? files : { files, base: baseTip, merge: head };
  }
  if (!COMMIT.test(merge)) throw new Error('not merged: GitHub has no test merge of the head');
  const parents = repositoryOf(repo).commitParents(repo, merge);
  const [base = '', of] = parents;
  if (parents.length !== 2 || of !== pr.headRefOid || (base !== baseTip && repositoryOf(repo).compareStatus(repo, base, baseTip, true) !== 'ahead')) throw new Error(`not merged: GitHub's test merge ${merge.slice(0, 7)} is not of the head into the base`);
  const files = judgeable(repositoryOf(repo).comparedFiles(repo, base, merge));
  if (typeof files === 'string') return files;
  const moved = base === baseTip ? null : movedUnder(repo, files, base, baseTip, pr.headRefOid);
  if (moved) throw new MovedUnder(`not merged: ${moved} since GitHub's test merge ${merge.slice(0, 7)}`);
  return { files, base, merge };
}
// Why files, the change a test merge on base shows, may not be what lands at tip, a later commit of the base, else null: the base changed or
// renamed a file the pull request changes, by the test merge or since its merge base. The test merge leaves out each line both held then,
// which lands where the base has since taken it back.
function movedUnder(repo: string, files: ComparedFile[], base: string, tip: string, head: string): string | null {
  const since = repositoryOf(repo).comparedFiles(repo, base, tip);
  const own = repositoryOf(repo).comparedFiles(repo, tip, head);
  if (!since || !own || Math.max(since.length, own.length) >= COMPARED_FILES) return `the base moved to ${tip.slice(0, 7)}, or the head changes, more files than GitHub compares`;
  const paths = (f: ComparedFile) => (f.previousPath === null ? [f.path] : [f.previousPath, f.path]);
  const changed = new Set([...files, ...own].flatMap(paths));
  const hit = since.find((f) => paths(f).some((p) => changed.has(p)));
  return hit ? `the base changed ${JSON.stringify(hit.path)}, which the pull request changes too,` : null;
}
// The package.json files of files whose scripts or pnpm settings the test merge changes against the commit of the base it was made on (changes,
// merge-checks.mts manifestChanges) and those that add a dependency (added, addedDependencies), each side read from GitHub pinned to its
// commit, as landedFiles reads the files; a tree GitHub truncates counts as a change.
export function manifestHolds(repo: string, files: ComparedFile[], on: string, merge: string): { changes: string[]; added: ReturnType<typeof addedDependencies> } {
  if (!files.some((f) => [f.path, f.previousPath].some((p) => p !== null && isManifest(p)))) return { changes: [], added: [] };
  const base = repositoryOf(repo).treeBlobs(repo, on, 'package.json');
  const head = repositoryOf(repo).treeBlobs(repo, merge, 'package.json');
  if (base.truncated || head.truncated) return { changes: [`unread: the tree of ${(base.truncated ? on : merge).slice(0, 7)} is more than GitHub lists`], added: [] };
  const text = (blobs: [string, string][], path: string) => { const sha = blobs.find(([p]) => p === path)?.[1]; return sha === undefined ? null : repositoryOf(repo).blobText(repo, sha); };
  // Both checks read each manifest: once each from GitHub.
  const seen = new Map<string, { base: string | null; head: string | null }>();
  const read = (path: string) => { let sides = seen.get(path); if (!sides) seen.set(path, sides = { base: text(base.blobs, path), head: text(head.blobs, path) }); return sides; };
  return { changes: manifestChanges(files, read), added: addedDependencies(files, read) };
}
// The tip of base, read from GitHub when a merge is decided: the poll's read of the default branch can be minutes old.
export function baseTipOf(repo: string, base: string): string {
  const tip = repositoryOf(repo).branchTip(repo, base);
  if (!COMMIT.test(tip)) throw new Error(`not merged: the tip of ${base} has no commit id`);
  return tip;
}
// The links of the base's tip as [path, read] pairs for sensitiveFiles (read gives a link's target), or the reason there are none to
// judge. From GitHub, pinned to the commit, for the reason landedFiles gives; a tree GitHub truncates cannot be judged.
export function baseLinks(repo: string, baseTip: string): [string, () => string][] | string {
  const tree = repositoryOf(repo).treeLinks(repo, baseTip);
  if (tree.truncated) return `the tree of ${baseTip.slice(0, 7)} is more than GitHub lists`;
  return tree.links.map(([path, sha]) => [path, () => repositoryOf(repo).blobText(repo, sha)]);
}
// Whether a failed merge is tried again on the next poll. gh's own words and GraphQL's errors are the host's answer, which can quote a check
// or a title that reads like an outage: of those only a rate limit is.
const passes = (e: unknown) => (/^(?:GraphQL:|[X!] )/.test(message(e)) ? /^GraphQL: [^"]*rate limit/i.test(message(e)) && limited(e) : passing(e));
// Merges pr pinned to the head the gate judged, never with --admin or --auto; where its base requires a merge queue (queue), enqueues it
// pinned to that head, and the queue merges it later by its own merge method; not where a take landed since the poll's read (taken).
// The review bots (bots) are never waited on (withoutBots). A part of a stack (stacked) merges by the asynchronous merge, which the legacy
// merge endpoints cannot do for one, and which queues it where the base has a merge queue. learn keeps the branch rules a refusal's text
// names and returns those new to it: the next poll checks them, so only another refusal is the owner's; a rate limit, a server error or a lost connection throws NextPoll. approves: one the host blocks for an approval is approved here (approve.mts), not merged. first: it goes to the front of the queue where the host can. Returns what happened.
export function merge(repo: string, n: number, head: string, judged: { body: string; labels: Pr['labels'] }, base: string, queue: boolean, taken: () => boolean, release: (now: Pick<Pr, 'headRefName' | 'title' | 'labels'>) => Release = () => null, bots: () => string[] = () => [], stacked = false, learn: (refusal: string) => string[] = () => [], approves = false, first = false): string {
  // Read again: a check can turn red after the list was read (merge.mts does the same).
  const now = repositoryOf(repo).pullRequest(repo, n);
  // --match-head-commit pins the head only: a retargeted pull request would land on a base the file check did not use.
  if (now.baseRefName !== base) return `not merged: the base changed to ${now.baseRefName}`;
  const read = headChecks(repo, now.headRefOid, repositoryOf(repo).commitChecks(repo, now.headRefOid));
  const own = withoutBots(read, bots, () => read);
  const checks = checkStates(own.checks);
  // A session or the owner may have taken it since the list was read.
  const skipped = now.isDraft ? 'a draft' : skipReason(now, false, labelsOf(repo), release(now));
  if (skipped) return `not merged: ${skipped}`;
  if (now.headRefOid !== head) return `not merged: the head moved to ${now.headRefOid}`;
  // judged: the text and labels the gate judged. A row, a merge risk line or a class written since counts on the next poll.
  if (now.body !== judged.body) return 'not merged: its text changed, judged on the next poll';
  if (classOf(repo, now.labels.map((l) => l.name)) !== classOf(repo, judged.labels.map((l) => l.name))) return 'not merged: its risk label changed, judged on the next poll';
  const approving = approves && now.mergeStateStatus === 'BLOCKED' && now.reviewDecision === 'REVIEW_REQUIRED';
  if (checks.some((c) => c.state !== 'green') || !(approving || mergeable(now.mergeStateStatus, own.bots) || (queue && now.mergeStateStatus === 'BEHIND'))) return 'not merged: the checks changed';
  if (taken()) return 'skip: taken';
  if (approving) {
    // GitHub would merge by an auto-merge as soon as the approval stands, without the judgement of a later poll.
    if (now.autoMerge) repositoryOf(repo).disableAutoMerge(repo, n);
    return approve(repo, n, head);
  }
  let failed = '', refusal = '';
  // The head the queue entry holds, null for none.
  let queued: string | null = null;
  // The asynchronous merge of a stack's part still runs: it ends by itself, merged or not.
  let running = false;
  // The merge met a rate limit, a server error or a lost connection, which says nothing of the pull request.
  let outage = false;
  try {
    // An auto-merge already on is not the gate's: off first, so a later head of the author's is not merged or enqueued by it unjudged.
    if ((stacked || queue) && now.autoMerge) repositoryOf(repo).disableAutoMerge(repo, n);
    uncut();
    if (stacked) {
      const result = repositoryOf(repo).mergeStack(repo, n, head);
      if (result === 'queued') queued = head;
      else if (result === 'pending') running = true;
    } else if (queue) {
      queued = repositoryOf(repo).enqueuePullRequest(repo, n, head, first);
      if (queued === null) failed = 'the merge queue gave no entry';
    } else repositoryOf(repo).mergePullRequest(repo, n, head);
  } catch (e) {
    outage = passes(e);
    refusal = String((e as { stderr?: string }).stderr || (e as Error).message);
    // A ruleset's refusal names its rules on the lines after the first.
    failed = escaped(refusal.replace(/\s+/g, ' ').trim().slice(0, 500));
  }
  // The merge command may turn auto-merge on in place of a merge, which would merge later without the gate.
  let after: PullRequest;
  try {
    after = repositoryOf(repo).pullRequest(repo, n);
    // A stack's queued answer names no head, and one queued before gives it too: the entry holds the pull request's head.
    if (stacked && queued !== null) queued = after.headRefOid;
    if (after.autoMerge && queued === null) repositoryOf(repo).disableAutoMerge(repo, n);
  } catch (e) {
    // Not read, or auto-merge not turned off: once more, so the stop leaves no merge for later.
    // A queue entry holds on until the host's queue merges it or takes it out; GitLab marks a train car as auto-merge, which stays.
    if (queued === null) try { repositoryOf(repo).disableAutoMerge(repo, n); } catch { /* none on, or still not reachable */ }
    if (outage || passes(e)) throw new NextPoll(`not confirmed merged (${message(e)}), read again on the next poll`);
    const line = `not confirmed merged (${message(e)}); auto-merge may be on: check it; labelled ${labelsOf(repo).needsHuman}`;
    ownerLabel(repo, n, 'pull request', line);
    return line;
  }
  if (outage && after.state === 'OPEN') throw new NextPoll(`not merged: ${failed}; tried again on the next poll`);
  if (after.autoMerge && queued === null) {
    const line = `not merged: the merge command turned on auto-merge, turned off again; labelled ${labelsOf(repo).needsHuman}`;
    ownerLabel(repo, n, 'pull request', line);
    return line;
  }
  if (after.state === 'MERGED') return `merged ${head}`;
  // Queued: merging, which the queue finishes or takes back; GitHub reports its merge state UNKNOWN meanwhile, so decide waits.
  if (queued === head) return `queued ${head}`;
  if (running) return `pending ${head}`;
  if (queued !== null) {
    // Its head moved: GitHub may have taken it out already, so a failed dequeue is said, not hidden.
    let out = 'taken out again';
    try { repositoryOf(repo).dequeuePullRequest(repo, n); } catch (e) { out = `not taken out (${message(e)}): check the queue`; }
    const line = `not queued: its head was ${queued} after the enqueue, not the judged ${head}; ${out}; labelled ${labelsOf(repo).needsHuman}`;
    ownerLabel(repo, n, 'pull request', line);
    return line;
  }
  if (!failed) return `not merged (${after.state})`;
  const learned = after.state === 'OPEN' ? learn(refusal) : [];
  if (learned.length) return `not merged: ${failed}; the next poll checks it for ${learned.join(', ')}`;
  const line = `not merged (${after.state}): ${failed}; labelled ${labelsOf(repo).needsHuman}`;
  // A merge GitHub refused (a method the repository forbids, say) would fail on every poll: the owner takes it.
  if (after.state === 'OPEN') ownerLabel(repo, n, 'pull request', line);
  return line;
}
// Fetches pr's base and head branches into the clone of git.
export function fetchBranches(git: (...args: string[]) => string, pr: Pick<Pr, 'baseRefName' | 'headRefName'>) {
  if (!BRANCH.test(pr.baseRefName) || !BRANCH.test(pr.headRefName)) throw new Error('a branch has no plain name');
  git('fetch', '--quiet', 'origin', `+refs/heads/${pr.baseRefName}:refs/remotes/origin/${pr.baseRefName}`, `+refs/heads/${pr.headRefName}:refs/remotes/origin/${pr.headRefName}`);
}
// Whether pr's head holds tip, the base's tip a merge judges. Where the base's rules require it, the watcher merges the base into a head
// behind it (mergeBase) and merges once the new head is green.
export function holdsTip(clone: string, pr: Pr, tip: string): boolean {
  const git = hookFreeGit(clone);
  fetchBranches(git, pr);
  // Exit 1: not an ancestor; any other failure throws.
  try { git('merge-base', '--is-ancestor', tip, pr.headRefOid); } catch (e) {
    if ((e as { status?: number }).status === 1) return false;
    throw e;
  }
  return true;
}
// Merges origin's base into pr's head in the clone, with no working tree, and pushes the merge commit, signed whenever the base's
// rules require it or git has commit.gpgsign enabled; fence runs right before the push and throws to hold it; said is its message. Returns the pushed
// commit, or on a conflict, which a conflict follow-up resolves, the files it left conflicted.
export function mergeBase(clone: string, pr: Pick<Pr, 'baseRefName' | 'headRefName' | 'headRefOid'>, signed: boolean, fence: () => void, git: (...args: string[]) => string = hookFreeGit(clone), said = `Merge branch '${pr.baseRefName}' into ${pr.headRefName}`): string | string[] {
  fetchBranches(git, pr);
  const tip = (branch: string) => git('rev-parse', '--verify', `refs/remotes/origin/${branch}^{commit}`).trim();
  const head = tip(pr.headRefName), base = tip(pr.baseRefName);
  if (head !== pr.headRefOid) throw new Error(`the head moved to ${head}`);
  let tree: string;
  // Exit 1: the merge conflicts; any other failure throws.
  try { tree = git('merge-tree', '--write-tree', '--name-only', '--no-messages', head, base).split('\n')[0] ?? ''; } catch (e) {
    if ((e as { status?: number }).status === 1) return conflictedFiles(String((e as { stdout?: unknown }).stdout ?? ''));
    throw e;
  }
  const sign = signed || gitSigns(git);
  const commit = git('commit-tree', ...(sign ? ['-S'] : []), '-p', head, '-p', base, '-m', said, tree).trim();
  fence();
  uncut();
  // No force: a head pushed since the fetch rejects the push.
  git('push', '--quiet', 'origin', `${commit}:refs/heads/${pr.headRefName}`);
  return commit;
}

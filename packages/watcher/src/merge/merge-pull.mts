// The merge of one ready pull request: its base's queue and stack, what holds it for the owner, and what is said after it.
import { levelFor } from '@cedarloom/config/config';
import { GRADE_HIGH, type Graded, gradeComment, inHours } from '@cedarloom/config/grade';
import type { ComparedFile } from '@cedarloom/contracts/tracker';
import { inForce } from '@cedarloom/contracts/tracker-rules';
import { hookFreeGit } from '@cedarloom/shared/git';
import { sameRepo } from '@cedarloom/shared/repository';
import { comment, message, note, repositoryOf } from '../common.mts';
import { type On, ownerTakes, type PullAct } from '../poll/pull-poll.mts';
import { kaizenIssues } from '../proposals.mts';
import { runsOf } from '../records/flow-runs.mts';
import { ownerGate } from '../run-journal.mts';
import { isFlowRun, stackParent } from '../runs/facts.mts';
import { stacksOn } from '../stack.mts';
import { reviewAfterOf } from '../starts/brief.mts';
import { lastPost } from '../watch.mts';
import { TOOK } from './comments.mts';
import { issuesOfPull, mergeGrade } from './grade.mts';
import { mergeHold } from './hold.mts';
import { baseLinks, baseTipOf, fetchBranches, holdsTip, isOwnerKind, landedFiles, manifestHolds, merge, mergeBase, mergedAtNever, MovedUnder, NextPoll, ownerListsOf } from './land.mts';
import { type Hold, holdLine, MERGE_HELD, mergeHolds, verifiedTree } from './merge-before.mts';
import { refusedRules } from './rule-check.mts';

// Merges the pull request, or puts it in its base's merge queue, once its base holds still and nothing holds it.
export function mergePull(a: PullAct, d: On<'merge'>): string {
  const { r: { repo, poll, cfg, names, base, defaultHead }, pr, flowRuns, queueOf, fence } = a;
  // A part of a stack, one a run stacked on the part below or one with a run's part on it, merges by the asynchronous merge, which takes
  // every open part below it too: so only once the part below merged, never while it is open (a retarget by hand, say).
  const parents = flowRuns.flatMap((r) => stackParent(r) ?? []);
  const stacked = stacksOn(cfg) && (parents.length > 0 || runsOf(poll).some((r) => r.status === 'open' && isFlowRun(r.runId) && sameRepo(r.repo, repo) && stackParent(r) === pr.number));
  const lower = parents.at(-1);
  if (lower !== undefined && repositoryOf(repo).pullRequest(repo, lower).state !== 'MERGED') throw new NextPoll(`not merged: the part below it, #${lower}, has not merged`);
  const tip = baseTipOf(repo, base);
  // The poll judged the default branch's state (red or not) and its config at defaultHead: a base that moved since waits.
  if (tip !== defaultHead?.oid) throw new NextPoll(`not merged: ${base} moved to ${tip.slice(0, 7)} since this poll read it, judged on the next poll`);
  // A base that requires a merge queue: the same checks of what lands, then an enqueue in place of the merge. Every ready pull request
  // is enqueued in the same poll, and the queue groups them and tests each on the base's tip, so no branch gets the base merged in. A head
  // the queue or a person took out without a failure of its own (decidePull starts the follow-up of one) is not enqueued again: the
  // owner looks, with the host's reason.
  const { required, away: left } = queueOf();
  const away = left();
  if (away) {
    fence();
    // The host's words, as one short line in one code span.
    const reason = away.reason?.replace(/[\x00-\x1f\x7f-\x9f\s`]+/g, ' ').trim().slice(0, 200).trimEnd();
    const line = `not queued again, labelled ${names.needsHuman}: ${pr.headRefOid.slice(0, 7)} left the merge queue of ${base} unmerged${reason ? `: \`${reason}\`` : ''}`;
    ownerTakes(a, line);
    return line;
  }
  if (!required && outdated(a, tip)) return updateHead(a, tip);
  return judgeMerge(a, d, { tip, queue: required, stacked });
}
// Whether pr's head must get the base's tip merged in before it merges: the host says it is behind, or the base's rules ask for an
// up-to-date branch and it does not hold the tip. Rules that cannot be read ask for none, as the host still says behind.
function outdated({ r: { repo, poll, base, clone, rulesOf, ownOf }, pr }: PullAct, tip: string): boolean {
  if (pr.mergeStateStatus === 'BEHIND') return true;
  let required = false;
  try { required = inForce(rulesOf(base), ownOf(base)).upToDate; } catch (e) { note(poll, `${repo} ${base} rules`, `not read, taken as no up-to-date rule: ${message(e)}`, 'warn'); }
  return required && !holdsTip(clone(), pr, tip);
}
// Merges the base into a head behind it, one pull request of a repository per poll, as each push starts a CI run and the first merge
// leaves the others behind again; it merges on a later poll, once green. A conflict waits for GitHub to report it.
// shortcut: GitHub reports such a conflict only once it makes a new test merge; start the conflict follow-up here if one waits long.
function updateHead({ r, pr, fence }: PullAct, tip: string): string {
  const { base, clone, signs, mergeMessage } = r;
  if (r.updated) return `wait: ${base} moved to ${tip.slice(0, 7)}, it gets merged in on a later poll, one branch per poll`;
  const pushed = mergeBase(clone(), pr, signs(pr.baseRefName), fence, undefined, mergeMessage(pr));
  if (Array.isArray(pushed)) return `wait: ${base} moved to ${tip.slice(0, 7)}, and merging it in conflicts in ${pushed.join(', ')}: the conflict follow-up takes it once GitHub reports it`;
  r.updated = true;
  return `wait: ${base} moved to ${tip.slice(0, 7)}, merged it in as ${pushed.slice(0, 7)}, merges once that head is green`;
}
// How long a head with a merge queue waits for GitHub to make a test merge again that no longer shows what would land.
const STALE_HOLD = 60 * 60_000;
// How the base takes the merge: at tip, through its merge queue or not, and as part of a stack or not.
type MergeWay = { tip: string; queue: boolean; stacked: boolean };
// What a merge would land, judged by its paths, its grade and the merge.before steps: the owner's, a wait, or the merge.
function judgeMerge(a: PullAct, d: On<'merge'>, way: MergeWay): string {
  const { r: { repo, poll, cfg, names, base, clone, repoBot, appUnread, redFixes }, pr, at, flowRuns, labelledCritical, holder, approved, release, all, fence } = a;
  const { tip } = way;
  let line: string;
  let landed: ReturnType<typeof landedFiles>;
  // Without a queue the base merged into the head gives a test merge to judge; with one the pull request waits until GitHub makes it
  // again, and goes to the owner once that held its head for STALE_HOLD, as nothing else would say that it is held.
  const stale = (poll.stale ??= new Map());
  try {
    landed = landedFiles(repo, pr, tip);
    stale.delete(at);
  } catch (e) {
    if (!(e instanceof MovedUnder)) throw e;
    if (!way.queue) return updateHead(a, tip);
    const before = stale.get(at), held = before?.head === pr.headRefOid ? before : { head: pr.headRefOid, since: Date.now() };
    stale.set(at, held);
    if (Date.now() - held.since < STALE_HOLD) throw e;
    fence();
    line = `${e.message}, labelled ${names.needsHuman}: merge ${base} into it, or merge it yourself`;
    ownerTakes(a, line, 'owner merge');
    return line;
  }
  const links = typeof landed === 'string' ? landed : baseLinks(repo, tip);
  const files = typeof landed === 'string' ? landed : typeof links === 'string' ? links : landed.files;
  const manifests = typeof landed === 'string' || typeof files === 'string' ? { changes: [], added: [] } : manifestHolds(repo, landed.files, landed.base, landed.merge);
  // The level of the merge row: a high-grade merge and merge.before holds are judged at critical.
  const mergeAt = levelFor(cfg.answers, 'merge');
  const hold = mergeHold(files, typeof links === 'string' ? [] : links, manifests.changes, cfg.sensitivePaths, { sensitive: levelFor(cfg.answers, 'sensitivePaths'), owned: ownerListsOf(cfg), merge: mergeAt, dependencies: levelFor(cfg.answers, 'dependencies'), dependencyScope: cfg.scopes.dependencies }, d.pass === true, manifests.added, release);
  // No grade holds the default branch red for its own fix; a fix the owner must merge is named as the fix, and its notice says so at once.
  // A bot's pull request, maybe the App's, waits for its login: graded without it, the App's would read as another author's;
  // so does a red fix branch's, which may be the App's own fix.
  if (appUnread(pr) && ((hold.owner === null && d.fix !== 'own') || redFixes.includes(pr.headRefName))) throw new NextPoll('not graded: the GitHub App bot login was not read this poll');
  // A pull request whose issue a kaizen proposal was filed as goes to the owner whatever its grade, at every level. A proposals.jsonl
  // that cannot be read throws: no pull request merges until it can.
  const filed = hold.owner === null ? kaizenIssues() : new Set<string>();
  const grades = hold.owner === null && d.fix !== 'own';
  const issues: ReturnType<typeof issuesOfPull> = grades || filed.size ? issuesOfPull(repo, pr, poll.jobs, flowRuns) : new Map();
  const own = grades ? mergeGrade(repo, pr, issues, poll.jobs, flowRuns, labelledCritical, poll.self ?? '', repoBot) : null;
  const kaizen = [...issues.keys()].filter((ref) => filed.has(ref));
  const graded: Graded | null = kaizen.length ? { grade: 'high', reasons: [`${kaizen.join(', ')} is a filed kaizen proposal`, ...(own?.reasons ?? [])], lines: own?.lines ?? [] } : own;
  const why = graded ? `merge grade ${graded.grade}${graded.reasons.length ? ` (${graded.reasons.join('; ')})` : ''}` : '';
  fence();
  // The owner approved the owner gate of this head: it merges past its high grade.
  const approvedHigh = graded?.grade === 'high' && approved(pr.headRefOid);
  let holds: Hold[] = [];
  const fixOf = d.fix ? `the fix of red ${base}, ` : '';
  const step = d.fix ? 'red default branch' : 'owner merge';
  if (hold.owner !== null) {
    line = `not merged, labelled ${names.needsHuman}: ${fixOf}${hold.owner}`;
    ownerTakes(a, line, step);
  } else if (graded?.grade === 'high' && (mergeAt !== 'never' || kaizen.length > 0) && !approvedHigh) {
    // The comment first, once per head: one that fails leaves the label off, so the next poll posts it.
    if (!lastPost(all, poll.self ?? '', `${GRADE_HIGH} ${pr.headRefOid}:`)) comment(repo, pr.number, gradeComment(pr.headRefOid, graded, names.needsHuman));
    fence();
    line = `not merged, labelled ${names.needsHuman}: ${kaizen.length ? fixOf : ''}${why}`;
    // The owner gate of the head, in the run that holds it, where one does and waits at no gate of its own: one decision at a time.
    const held = holder();
    if (held && !held.waits) ownerGate(held, repo, pr.number, pr.headRefOid, why);
    ownerTakes(a, line, kaizen.length ? step : 'owner merge');
  } else if (graded?.grade === 'medium' && !inHours(cfg.mergeHours, new Date())) {
    line = `wait: ${why}, merges within mergeHours ${cfg.mergeHours}`;
  } else if ((holds = mergeHolds(cfg.flow.points.merge.before, { repo, pr: pr.number, head: pr.headRefOid, tree: () => { fetchBranches(hookFreeGit(clone()), pr); return verifiedTree(clone(), pr.headRefOid); }, base: { ref: base, sha: tip }, files: (files as ComparedFile[]).map((f) => f.path) }, (text) => note(poll, `${at} merge.before`, text, 'warn'))).length && (mergeAt !== 'never' || holds.some((h) => h.step.atNever === 'hold'))) {
    // At never only the steps set to hold keep it open, with one comment per head; elsewhere the owner takes it. Its steps ran
    // since the fence above.
    fence();
    const named = (mergeAt === 'never' ? holds.filter((h) => h.step.atNever === 'hold') : holds).map(holdLine).join('; ');
    if (mergeAt === 'never') {
      if (!lastPost(all, poll.self ?? '', `${MERGE_HELD} ${pr.headRefOid}:`)) comment(repo, pr.number, `${MERGE_HELD} ${pr.headRefOid}: ${named}. It stays open while these steps hold, also where nobody is asked.`);
      line = `not merged: merge.before held by ${named}`;
    } else {
      line = `not merged, labelled ${names.needsHuman}: merge.before held by ${named}`;
      ownerTakes(a, line, 'owner merge');
    }
  } else return landMerge(a, way, { hold, graded, why, approvedHigh, holds });
  return line;
}
type Judged = { hold: ReturnType<typeof mergeHold>; graded: ReturnType<typeof mergeGrade> | null; why: string; approvedHigh: boolean; holds: Hold[] };
// Merges it, and says on it what the merge went past.
function landMerge(a: PullAct, { queue, stacked }: MergeWay, { hold, graded, why, approvedHigh, holds }: Judged): string {
  const { r, pr, at, releaseFor, release, takenNow } = a;
  const { repo, poll, cfg, base } = r;
  const enqueued = (poll.enqueued ??= new Map());
  const taken = [hold.taken, graded?.grade === 'high' && !approvedHigh ? why : null, holds.length ? `merge.before ${holds.map(holdLine).join('; ')}` : null].filter((s) => s !== null).join('; ') || null;
  // Set first: a merge can land and the read after it fail. An enqueue moves no base, so the next pull request enqueues too.
  r.merged = true;
  let line = merge(repo, pr.number, pr.headRefOid, base, queue, takenNow, releaseFor, () => cfg.reviewBots.logins, stacked, (text) => r.learn(base, refusedRules(text)));
  if (line === 'skip: taken' || line.startsWith('queued ')) r.merged = false;
  // Queued, the merge is the queue's: what is said after a merge is said now; the pull request stays open until it lands.
  const entered = line.startsWith('queued ') || line.startsWith('pending ');
  if (line.startsWith('queued ')) enqueued.set(at, pr.headRefOid);
  if (line.startsWith('merged ')) {
    r.mergedNumbers.add(pr.number);
    r.scoped.mine = r.scoped.mine.filter((p) => p !== pr);
  }
  if (line.startsWith('merged ') || entered) {
    if (graded?.grade === 'medium') line += `; ${why}`;
    if (approvedHigh) line += `; the owner approved its gate at ${pr.headRefOid} past ${why}`;
    // At never, the sensitive paths, weakened tests and high grade it merged past, said after the merge, so a merge that fails says nothing.
    // One past sensitive paths alone is answered by the sensitivePaths row, one past new dependencies alone by the dependencies
    // row, any other by the merge row.
    if (taken !== null) {
      line += `; ${cfg.needsHuman === 'never' ? 'needsHuman never' : 'actions'} took the merge past ${taken}`;
      mergedAtNever({ repo, n: pr.number, kind: taken === hold.taken && hold.took.every((a) => a === 'sensitivePaths') ? 'sensitive merge' : taken === hold.taken && hold.took.every(isOwnerKind) ? 'owner-path merge' : taken === hold.taken && hold.took.every((a) => a === 'dependencies') ? 'dependency merge' : 'merge', ask: 'never', reason: taken, ...(taken === hold.taken && hold.took.some(isOwnerKind) ? { action: hold.took.find((a) => cfg.answers[a].critical === 'notify') ?? hold.took.find(isOwnerKind) ?? hold.took[0] } : {}) }, `${TOOK} the merge instead of asking: ${taken}. Review it yourself.`, (e) => note(poll, `${at} needsHuman never comment`, `not posted: ${message(e)}`, 'warn'), cfg.answers);
    }
    // A release pull request merges by the release row alone, which notify lists among the choices.
    if (release?.passes) {
      line += '; actions.release took the merge of a release pull request';
      mergedAtNever({ repo, n: pr.number, kind: 'release merge', ask: 'never', reason: 'a release pull request' }, `${TOOK} the merge of this release pull request instead of asking (actions.release). Review the release yourself.`, (e) => note(poll, `${at} release merge comment`, `not posted: ${message(e)}`, 'warn'));
    }
    // The watcher's own red fix past sensitive paths says so once, after the merge.
    if (hold.passed !== null) {
      line += `; the fix of red ${base} merged past ${hold.passed}`;
      try { comment(repo, pr.number, `This fix of red \`${base}\` merged past ${hold.passed}: the watcher's own fix flow run's, ${reviewAfterOf('critical', cfg) ? 'reviewed as critical work and ' : ''}green at ${pr.headRefOid} with every check that fails on \`${base}\`. Review it yourself.`); } catch (e) { note(poll, `${at} red fix comment`, `not posted: ${message(e)}`, 'warn'); }
    }
  }
  return line;
}

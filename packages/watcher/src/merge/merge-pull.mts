// The merge of one ready pull request: its base's queue and stack, what holds it for the owner, and what is said after it.
import { createHash } from 'node:crypto';
import { type Action, answerAt, takenAt } from '@cedarloom/config/config';
import { GRADE_HIGH, type Graded, gradeComment, inHours, mergeAsks } from '@cedarloom/config/grade';
import type { ComparedFile } from '@cedarloom/contracts/tracker';
import { inForce } from '@cedarloom/contracts/tracker-rules';
import { MAX_SUMMARY } from '@cedarloom/flow/journal';
import { hookFreeGit } from '@cedarloom/shared/git';
import { heldRows } from '@cedarloom/shared/issue-text';
import { sameRepo } from '@cedarloom/shared/repository';
import { type Risk, RISKS } from '@cedarloom/shared/ranks';
import { byAgent } from '@cedarloom/shared/thread';
import { comment, message, note, repositoryOf } from '../common.mts';
import { chose, defaulted, recordAsk, texts } from '../ends.mts';
import { type On, ownerTakes, type PullAct } from '../poll/pull-poll.mts';
import { kaizenIssues } from '../proposals.mts';
import { runsOf } from '../records/flow-runs.mts';
import { gateSummary, ownerGate, unsandboxed } from '../run-journal.mts';
import { isFlowRun, stackParent } from '../runs/facts.mts';
import { stacksOn } from '../stack.mts';
import { lastPost } from '../watch.mts';
import { MERGE_WAITS, mergeComment, ROWS_HELD, rowsComment, TOOK } from './comments.mts';
import { issuesOfPull, mergeGrade, mergeRisk } from './grade.mts';
import { mergeHold } from './hold.mts';
import { baseLinks, baseTipOf, fetchBranches, holdsTip, isOwnerKind, landedFiles, manifestHolds, merge, mergeBase, mergedPast, MovedUnder, NextPoll, ownerListsOf } from './land.mts';
import { type Hold, holdLine, MERGE_HELD, mergeHolds, verifiedTree } from './merge-before.mts';
import { misfits } from './rows.mts';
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
  // is enqueued in the same poll, and the queue groups them and tests each on the base's tip, so a branch gets the base merged in only where
  // GitHub's test merge of it stays stale (judgeMerge). A head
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
function updateHead(a: PullAct, tip: string): string {
  const { r, pr, fence } = a;
  const { base, clone, signs, mergeMessage } = r;
  if (r.updated) return `wait: ${base} moved to ${tip.slice(0, 7)}, it gets merged in on a later poll, one branch per poll`;
  const pushed = mergeBase(clone(), pr, signs(pr.baseRefName), fence, undefined, mergeMessage(pr));
  if (Array.isArray(pushed)) return `wait: ${base} moved to ${tip.slice(0, 7)}, and merging it in conflicts in ${pushed.join(', ')}: the conflict follow-up takes it once GitHub reports it`;
  r.updated = true;
  return `wait: ${base} moved to ${tip.slice(0, 7)}, merged it in as ${pushed.slice(0, 7)}, merges once that head is green`;
}
// How long a head with a merge queue waits for GitHub to make a test merge again that no longer shows what would land, before the base gets
// merged into it, and before the owner takes one that this did not help.
const STALE_WAIT = 10 * 60_000;
const STALE_HOLD = 60 * 60_000;
// How the base takes the merge: at tip, through its merge queue or not, and as part of a stack or not.
type MergeWay = { tip: string; queue: boolean; stacked: boolean };
// The most held rows a comment, a gate and a log line name, the most characters of them all, which fit a gate's summary, and of each.
const ROWS_SHOWN = 10;
const ROWS_LENGTH = 1620;
const ROW_SHOWN = 140;
const GRADE_SHOWN = 250;
const ROWS_ASKED = 'Done when rows not met or not checked: ';
// A text of a row as it is named to the owner, a cut one with the hash of its whole text, so an approval of one covers no other.
const shownRow = (text: string) => {
  const row = text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').replaceAll('"', "'").trim();
  return row.length > ROW_SHOWN ? `${row.slice(0, ROW_SHOWN)}... [${createHash('sha256').update(row).digest('hex').slice(0, 12)}]` : row;
};
// The Done when rows that hold the merge, each in quotes: those body says are not met or not checked, and what does not fit (rows.mts
// misfits), with its reason in brackets; none where every row is met and fits.
const rowsOf = (body: string, unfit: ReturnType<typeof misfits>): string[] => [...new Set([...heldRows(body).map((row) => `"${shownRow(row)}"`), ...unfit.map(({ row, why }) => `"${shownRow(row)}" (${shownRow(why)})`)])];
// What a merge would land, judged by its paths, its grade, the Done when rows of its text and the merge.before steps: the owner's, a wait, or the merge.
function judgeMerge(a: PullAct, d: On<'merge'>, way: MergeWay): string {
  const { r: { repo, poll, cfg, names, base, clone, repoBot, appUnread, redFixes }, pr, at, flowRuns, labelledCritical, riskOf, holder, approved, release, all, fence } = a;
  const { tip } = way;
  // A red default branch's fix the owner must merge is named as the fix, and its notice says so at once, whatever holds it.
  const named = d.fix ? `the fix of red ${base}, ` : '', step = d.fix ? 'red default branch' : 'owner merge';
  let line: string;
  let landed: ReturnType<typeof landedFiles>;
  // The base merged into the head gives a test merge to judge: at once without a queue, with one only once GitHub did not make it again
  // within STALE_WAIT. A head that takes no push goes to the owner after STALE_HOLD, as nothing else would say that it is held.
  const stale = (poll.stale ??= new Map());
  try {
    landed = landedFiles(repo, pr, tip);
    stale.delete(at);
  } catch (e) {
    if (!(e instanceof MovedUnder)) throw e;
    if (!way.queue) return updateHead(a, tip);
    const before = stale.get(at), held = before?.head === pr.headRefOid ? before : { head: pr.headRefOid, since: Date.now() };
    stale.set(at, held);
    const waited = Date.now() - held.since;
    if (waited < STALE_WAIT) throw e;
    try {
      const said = updateHead(a, tip);
      // Not updated: the merge conflicts.
      if (a.r.updated || waited < STALE_HOLD) return said;
    } catch (x) {
      if (x instanceof NextPoll) throw x;
      note(poll, `${at} merge`, `${base} not merged in code: ${message(x)}`, 'warn');
    }
    if (waited < STALE_HOLD) throw e;
    fence();
    line = `${named}${e.message}, labelled ${names.needsHuman}: merge ${base} into it, or merge it yourself`;
    ownerTakes(a, line, step);
    return line;
  }
  const links = typeof landed === 'string' ? landed : baseLinks(repo, tip);
  const files = typeof landed === 'string' ? landed : typeof links === 'string' ? links : landed.files;
  const manifests = typeof landed === 'string' || typeof files === 'string' ? { changes: [], added: [] } : manifestHolds(repo, landed.files, landed.base, landed.merge);
  // Done when rows and merge.before holds are judged at critical, as a high grade is; an ordinary merge at its own risk (asksMerge).
  const asksCritical = answerAt(cfg.answers, 'merge', 'critical') === 'ask';
  const hold = mergeHold(files, typeof links === 'string' ? [] : links, manifests.changes, cfg.sensitivePaths, { answers: cfg.answers, owned: ownerListsOf(cfg), dependencyScope: cfg.scopes.dependencies }, manifests.added, release);
  // A bot's pull request, maybe the App's, waits for its login: graded without it, the App's would read as another author's;
  // so does a red fix branch's, which may be the App's own fix.
  if (appUnread(pr) && (hold.owner === null || redFixes.includes(pr.headRefName))) throw new NextPoll('not graded: the GitHub App bot login was not read this poll');
  const { body } = repositoryOf(repo).pullRequest(repo, pr.number);
  // A pull request whose issue a kaizen proposal was filed as goes to the owner whatever its grade, at every level. A proposals.jsonl
  // that cannot be read throws: no pull request merges until it can.
  const filed = hold.owner === null ? kaizenIssues() : new Set<string>();
  const issues: ReturnType<typeof issuesOfPull> = hold.owner === null ? issuesOfPull(repo, pr, poll.jobs, flowRuns) : new Map();
  const own = hold.owner === null ? mergeGrade(repo, pr, body, issues, poll.jobs, flowRuns, labelledCritical, poll.self ?? '', repoBot) : null;
  const kaizen = [...issues.keys()].filter((ref) => filed.has(ref));
  const graded: Graded | null = kaizen.length ? { grade: 'high', reasons: [`${kaizen.join(', ')} is a filed kaizen proposal`, ...(own?.reasons ?? [])], lines: own?.lines ?? [] } : own;
  const why = graded ? `merge grade ${graded.grade}${graded.reasons.length ? ` (${graded.reasons.join('; ')})` : ''}` : '';
  const unfit = misfits(repo, pr, body, flowRuns);
  fence();
  // The rows its text says are not met or not checked hold it at every level, whoever opened it, and so do those of the watcher's own that
  // do not fit, until they are met or accepted.
  const high = graded?.grade === 'high', rows = rowsOf(body, unfit), firstRows = rows.filter((_, i) => i < ROWS_SHOWN && rows.slice(0, i + 1).join(', ').length <= ROWS_LENGTH);
  const unmet = rows.length ? `${ROWS_ASKED}${firstRows.join(', ')}${rows.length > firstRows.length ? ` and ${rows.length - firstRows.length} more` : ''}` : '';
  // An approval of the owner gate of this head covers what that gate names alone: the high grade, which it names first, and its rows,
  // so not a grade that rose or a row written since.
  const risk = own && !kaizen.length ? mergeRisk(poll, repo, pr, own, flowRuns, riskOf) : 'critical', rowAsks = own !== null && answerAt(cfg.answers, 'merge', risk) === 'ask';
  const holding = high || rows.length || rowAsks ? holder() : null, asked = holding ? gateSummary(holding.runId, pr.headRefOid) : '';
  // The rows it names stand last, after what may quote the body's own text.
  const namesRows = (text: string) => rows.every((row) => text.includes(ROWS_ASKED) && text.slice(text.lastIndexOf(ROWS_ASKED)).includes(row)), namesHigh = (text: string) => text.startsWith('merge grade high');
  const namesMerge = (text: string) => namesHigh(text) || RISKS.slice(RISKS.indexOf(risk)).some((r) => text.startsWith(mergeAsks(r)));
  const coversRows = namesRows(asked), ok = asked !== '' && approved(pr.headRefOid);
  const approvedHigh = high && ok && namesHigh(asked), accepted = unmet !== '' && ok && coversRows, owed = unmet !== '' && !accepted;
  // The merge row at the merge's risk: an approval covers it where the gate named a high grade, or this risk or a higher one.
  const approvedMerge = rowAsks && ok && namesMerge(asked);
  // The owner gate of the head, in the run that holds it, where one does and waits at no gate of its own: one decision at a time.
  const gate = holding && !holding.waits ? holding : null;
  const asksHigh = high && (asksCritical || kaizen.length > 0) && !approvedHigh;
  const asksMerge = rowAsks && !high && !approvedMerge;
  const reasons = (grade: string) => [...(high && !approvedHigh ? [grade] : []), ...(asksMerge ? [mergeAsks(risk)] : []), ...(owed ? [unmet] : [])].join('; ');
  // A long grade beside rows is cut, so that the rows an approval is to cover fit the gate's summary.
  const summary = reasons(owed ? why.slice(0, GRADE_SHOWN) : why).slice(0, MAX_SUMMARY);
  // The label waits for that gate alone where the gate, not decided yet, asks all of it.
  const asks = asked || summary, waitsAt = gate && !ok && (!high || namesHigh(asks)) && (!asksMerge || namesMerge(asks)) && namesRows(asks) ? pr.headRefOid : undefined;
  if (owed && !lastPost(all, poll.self ?? '', `${ROWS_HELD} ${pr.headRefOid}:`)) {
    const open = !asksCritical && hold.owner === null && !asksHigh;
    const say = () => comment(repo, pr.number, rowsComment(pr.headRefOid, firstRows, rows.length - firstRows.length, open ? null : names.needsHuman, gate && hold.owner === null && rows.length === firstRows.length && (asked === '' || coversRows) ? at : null));
    if (open) defaulted({ repo, n: pr.number, kind: 'left open', action: 'merge', reason: unmet }, say, cfg.answers); else say();
    fence();
  }
  let holds: Hold[] = [];
  const recorded = (action: Action, at: Risk, reason: string) => recordAsk({ repo, n: pr.number, reason, action, risk: at }, cfg.answers);
  if (hold.owner !== null) {
    line = `not merged, labelled ${names.needsHuman}: ${named}${hold.owner}${owed ? `; ${unmet}` : ''}`;
    ownerTakes(a, line, step);
    if (hold.by !== null) recorded(hold.by, 'critical', hold.owner);
  } else if (asksHigh || (owed && asksCritical)) {
    // The comment first, once per head: one that fails leaves the label off, so the next poll posts it.
    if (asksHigh && graded && !lastPost(all, poll.self ?? '', `${GRADE_HIGH} ${pr.headRefOid}:`)) comment(repo, pr.number, gradeComment(pr.headRefOid, graded, names.needsHuman));
    fence();
    line = `not merged, labelled ${names.needsHuman}: ${named}${reasons(why)}`;
    if (gate) ownerGate(gate, repo, pr.number, pr.headRefOid, summary);
    ownerTakes(a, line, step, waitsAt);
    // A kaizen proposal's goes to the owner at every answer.
    if (!kaizen.length) recorded('merge', 'critical', reasons(why));
  } else if (owed) {
    line = `not merged, left open: ${named}${unmet}`;
    if (gate) ownerGate(gate, repo, pr.number, pr.headRefOid, summary);
  } else if (graded?.grade === 'medium' && !asksMerge && cfg.mergeHours !== false && d.fix === undefined && !inHours(cfg.mergeHours, new Date())) {
    // A red default branch holds every other merge, so its fix waits for no hours.
    line = `wait: ${why}, merges within mergeHours ${cfg.mergeHours}`;
  } else if ((holds = mergeHolds(cfg.flow.points.merge.before, { repo, pr: pr.number, head: pr.headRefOid, tree: () => { fetchBranches(hookFreeGit(clone()), pr); return verifiedTree(clone(), pr.headRefOid); }, base: { ref: base, sha: tip }, files: (files as ComparedFile[]).map((f) => f.path) }, (text) => note(poll, `${at} merge.before`, text, 'warn'))).length && (asksCritical || holds.some((h) => h.step.atNever === 'hold'))) {
    // Where the merge row does not ask only the steps set to hold keep it open, with one comment per head; elsewhere the owner takes it. Its steps ran
    // since the fence above.
    fence();
    const steps = (asksCritical ? holds : holds.filter((h) => h.step.atNever === 'hold')).map(holdLine).join('; ');
    if (!asksCritical) {
      if (!lastPost(all, poll.self ?? '', `${MERGE_HELD} ${pr.headRefOid}:`)) comment(repo, pr.number, `${MERGE_HELD} ${pr.headRefOid}: ${steps}. It stays open while these steps hold, also where nobody is asked.`);
      line = `not merged: merge.before held by ${steps}`;
    } else {
      line = `not merged, labelled ${names.needsHuman}: ${named}merge.before held by ${steps}`;
      ownerTakes(a, line, step);
      recorded('merge', 'critical', `merge.before held by ${steps}`);
    }
  } else if (asksMerge) {
    // Last, so that nothing else but mergeHours holds what the owner is asked to merge. The comment first, once per pull request: one that
    // fails leaves the label off, so the next poll posts it. A gate the owner cannot approve (unsandboxed) is not offered.
    fence();
    const byHost = way.queue || way.stacked;
    if (!lastPost(all, poll.self ?? '', MERGE_WAITS)) comment(repo, pr.number, mergeComment(risk, names.needsHuman, gate && asked === '' && unsandboxed(poll.jobs, gate.since) === null ? at : null, byHost));
    fence();
    // The head and the way, which cedarloom merge reads (waitsForMerge).
    line = `not merged, labelled ${names.needsHuman}: ${named}${mergeAsks(risk)} at ${pr.headRefOid}${byHost ? ', at the host alone' : ''}`;
    if (gate) ownerGate(gate, repo, pr.number, pr.headRefOid, summary);
    ownerTakes(a, line, step, waitsAt);
    recorded('merge', risk, `a merge at ${risk} risk`);
  } else return landMerge(a, way, { hold, body, graded, why, risk, approvedHigh, approvedMerge, accepted: accepted ? unmet : null, holds, approves: d.approves === true });
  return line;
}
type Judged = { hold: ReturnType<typeof mergeHold>; body: string; graded: Graded | null; why: string; risk: Risk; approvedHigh: boolean; approvedMerge: boolean; accepted: string | null; holds: Hold[]; approves: boolean };
// Merges it, and says on it what the merge went past.
function landMerge(a: PullAct, { queue, stacked }: MergeWay, { hold, body, graded, why, risk, approvedHigh, approvedMerge, accepted, holds, approves }: Judged): string {
  const { r, pr, at, releaseFor, release, takenNow, all } = a;
  const { repo, poll, cfg, base } = r;
  // The merge.before steps take time: a comment or review that came since the poll read them may ask for changes.
  if (cfg.flow.points.merge.before.length && texts(repo, pr.number).some((t) => !byAgent(t.body) && !all.some((x) => x.url === t.url && x.body === t.body))) return 'not merged: a new text came while its merge.before steps ran, judged on the next poll';
  const enqueued = (poll.enqueued ??= new Map());
  const taken = [hold.taken, graded?.grade === 'high' && !approvedHigh ? why : null, holds.length ? `merge.before ${holds.map(holdLine).join('; ')}` : null].filter((s) => s !== null).join('; ') || null;
  // Set first: a merge can land and the read after it fail. An enqueue or an approval moves no base, so the next pull request enqueues too.
  r.merged = true;
  let line = merge(repo, pr.number, pr.headRefOid, { body, labels: pr.labels }, base, queue, takenNow, releaseFor, () => cfg.reviewBots.logins, stacked, (text) => r.learn(base, refusedRules(text)), approves, r.queueFixes.has(pr.number));
  if (line === 'skip: taken' || line.startsWith('queued ') || line.startsWith('approved ')) r.merged = false;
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
    else if (approvedMerge) line += `; the owner approved its gate at ${pr.headRefOid}`;
    if (accepted !== null) line += `; the owner accepted ${accepted}`;
    // Where nobody is asked, the sensitive paths, weakened tests and high grade it merged past, said after the merge, so a merge that fails says nothing.
    // One past sensitive paths alone is answered by the sensitivePaths row, one past new dependencies alone by the dependencies
    // row, any other by the merge row.
    if (taken !== null) {
      line += `; merged without asking past ${taken}`;
      mergedPast({ repo, n: pr.number, kind: taken === hold.taken && hold.took.every((a) => a === 'sensitivePaths') ? 'sensitive merge' : taken === hold.taken && hold.took.every(isOwnerKind) ? 'owner-path merge' : taken === hold.taken && hold.took.every((a) => a === 'dependencies') ? 'dependency merge' : 'merge', reason: taken, ...(taken === hold.taken && hold.took.some(isOwnerKind) ? { action: hold.took.find((a) => cfg.answers[a].critical === 'notify') ?? hold.took.find(isOwnerKind) ?? hold.took[0] } : {}) }, `${TOOK} the merge: ${taken}. Review it yourself.`, (e) => note(poll, `${at} merge comment`, `not posted: ${message(e)}`, 'warn'), cfg.answers);
    }
    // A release pull request is recorded by the release row, which notify lists among the choices, any other that nothing held by the merge row.
    if (release?.passes) {
      line += '; autonomy.actions.release took the merge of a release pull request';
      mergedPast({ repo, n: pr.number, kind: 'release merge', reason: 'a release pull request' }, `${TOOK} the merge of this release pull request (autonomy.actions.release). Review the release yourself.`, (e) => note(poll, `${at} release merge comment`, `not posted: ${message(e)}`, 'warn'));
    // A stack's merge that still runs is read again on the next poll, and recorded once.
    } else if (taken === null && !approvedHigh && !approvedMerge && !(line.startsWith('pending ') && poll.seen.get(at)?.startsWith(`pending ${pr.headRefOid}`))) {
      const ask = takenAt(cfg.answers, 'merge', risk);
      if (ask !== null) chose({ repo, n: pr.number, kind: 'plain merge', ask, reason: `a merge at ${risk} risk`, risk }, null, cfg.answers);
    }
  }
  return line;
}

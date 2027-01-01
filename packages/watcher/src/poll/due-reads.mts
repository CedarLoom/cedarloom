// The reads of a polled repository that are due after its pull requests: chains, issues, triggers, plans, reverts and alerts.
import { answerAt, inScope } from '@cedarloom/config/config';
import { checkStates } from '@cedarloom/config/merge';
import { inActiveHours, inMode, NOT_MINE, triggerState } from '@cedarloom/config/triggers';
import { budget } from '@cedarloom/providers/registry';
import { batchCommand } from '../batch-command.mts';
import { headChecks, log, message, note, noteHeld, owned, repositoryOf } from '../common.mts';
import { pollDequeued } from '../dequeue.mts';
import { chose } from '../ends.mts';
import { hostPause } from '../host-pause.mts';
import { pollIssues, pollLabelRuns, releaseStaleClaims } from '../issues.mts';
import { pruneDrafts } from '../merge/objection.mts';
import { pollPlans } from '../plan.mts';
import { refOf } from '../queue.mts';
import { pollAfterMerge } from '../records/closed.mts';
import { pollAlerts } from '../select/alert-runs.mts';
import { followChains } from '../select/chains.mts';
import { LABEL_RUNS } from '../select/issue-reads.mts';
import { pollWorkflows } from '../select/red.mts';
import { fireTriggers } from '../trigger-runner.mts';
import type { RepoPoll } from './repo.mts';

// The reads of the repository that are due after its pull requests: chains, issues, triggers, plans, reverts and alerts.
export function pollDue(r: RepoPoll) {
  const { repo, poll, cfg, base, defaultHead, prs, clone, writes, mode, isOff, shared, queued, alertsDue, issuesDue, configRead } = r;
  // Only the mode active takes new work: a chain's next flow, a queued issue and an accepted plan too, which no trigger starts.
  const builds = mode === 'active', held = `held: ${inMode(mode)}`;
  // The next flows of chains whose runs ended (followChains), with the ready issues' read and before every other issue read, so the issue a
  // chain's run kept goes to its next run first, whatever trigger is on.
  if (issuesDue && builds) try { followChains(repo, clone, base, cfg, writes, poll); } catch (e) { note(poll, `${repo} flow chains`, message(e), 'error'); }
  // Refine and shape issues with the ready issues' read, while the default trigger of that name is on and within its activeHours; before
  // them, so a run whose claim was not labelled still holds its issue from a ready start (takenIn).
  for (const role of LABEL_RUNS) {
    const trigger = cfg.flow.triggers[role]!;
    if (!issuesDue || !triggerState(cfg, role).on || !inActiveHours(trigger, new Date())) continue;
    try { pollLabelRuns(role, repo, clone, base, cfg, writes, poll); } catch (e) { note(poll, `${repo} ${role} issues`, message(e), 'error'); }
  }
  // Security alerts and ready issues, every 10 minutes: on the first poll at least that long after the last read; ready issues also on `poll` and after a merged or closed pull request.
  // The owner's queued issues on every poll, with the default trigger implement on or off; the labelled ones when their read is due, while
  // implement is on and within its activeHours.
  const ready = cfg.flow.triggers['implement']!;
  const { on: readyIsOn, mode: readyHeld } = triggerState(cfg, 'implement'), readyOn = readyIsOn && inActiveHours(ready, new Date());
  const labelled = readyOn && issuesDue;
  if (!builds && ((issuesDue && readyHeld) || queued.length)) {
    noteHeld(poll, `${repo} ready issues`, held);
    poll.readyWaits.delete(repo.toLowerCase());
  } else if (labelled || queued.length) {
    try { pollIssues(repo, clone, base, defaultHead?.oid, prs, cfg, writes, poll, queued, labelled); } catch (e) { note(poll, `${repo} ready issues`, message(e), 'error'); }
  } else if (configRead && !readyOn) poll.readyWaits.delete(repo.toLowerCase());
  // Work for the whole repository, which whoseWork mine leaves to another watcher: triggers, plans, failed workflow runs and alerts.
  if (issuesDue && !shared) note(poll, `${repo} plans, alerts and triggers`, `held: ${NOT_MINE}`);
  // The user triggers, with the ready issues' read, after them: an issue a ready run took is held from a trigger's run.
  if (issuesDue && shared) try { fireTriggers(repo, clone, base, cfg, writes, poll); } catch (e) { note(poll, `${repo} triggers`, message(e), 'error'); }
  // Issue claims no worker, run or heartbeat holds, with the ready issues' read.
  if (issuesDue && !isOff) try { releaseStaleClaims(repo, cfg, writes, poll); } catch (e) { note(poll, `${repo} issue claims`, message(e), 'error'); }
  // Accepted plans, with the ready issues' read; the mode's line stands for the chains, shape issues and triggers above too.
  if (issuesDue && !builds) note(poll, `${repo} plans, chains and triggers`, held);
  else if (issuesDue && shared) try { pollPlans({ repo, gh: budget, ready: readyIsOn, trustedAuthors: cfg.trustedAuthors, appBot: poll.appBot, own: answerAt(cfg.answers, 'plans', 'high') !== 'ask', inScope: (kind) => inScope(cfg.scopes.plans, kind), log, chose: (n, kind) => chose({ repo, n, issue: true, kind: 'plan accepted', reason: `a ${kind} plan` }, null, cfg.answers), group: (issues) => { batchCommand(['start', ...issues.map((n) => refOf(repo, n, false))]); } }); } catch (e) { note(poll, `${repo} plans`, message(e), 'error'); }
  // Reverts of recent merges, with the ready issues' read.
  if (issuesDue) try { pollAfterMerge(repo, clone, base); } catch (e) { note(poll, `${repo} reverts and fixes after merge`, message(e), 'warn'); }
  // Held issues that left the queue without a worker, with the ready issues' read.
  if (issuesDue) try { pollDequeued(repo, poll); } catch (e) { note(poll, `${repo} queued tasks`, message(e), 'warn'); }
  // Failed scheduled and deploy runs on the default branch, every 10 minutes, with alerts on or off and in every mode.
  if (alertsDue && shared) try { pollWorkflows(repo, base, poll); } catch (e) { note(poll, `${repo} workflow runs`, message(e), 'error'); }
  if (alertsDue && configRead) r.tellRules();
  if (cfg.alerts.enabled && alertsDue && shared) pollAlerts(repo, clone, base, prs, (n) => failing(r, n), cfg, poll);
  // Last, with the ready issues' read, so its lookups of closed pull requests take no API calls from the reads above.
  const closed = (n: number) => !prs.some((pr) => pr.number === n) && repositoryOf(repo).pullRequest(repo, n).state !== 'OPEN';
  if (issuesDue) try { pruneDrafts(repo, closed); } catch (e) { note(poll, `${repo} drafts`, `not pruned: ${message(e)}`, 'warn'); }
  if (issuesDue) try { pruneOwners(repo, poll, closed); } catch (e) { note(poll, `${repo} owner reasons`, `not pruned: ${message(e)}`, 'warn'); }
}
// Drops owner.json's entries of repo whose pull request merged or closed, each at once, as a pending stop may end the watcher between two
// (beat). One it cannot tell stays, and the first such error is thrown after the others; the rest waits while the host's calls do.
// shortcut: one lookup per entry holds the loop; read their states in one call once many close between two reads.
function pruneOwners(repo: string, poll: RepoPoll['poll'], closed: (pr: number) => boolean) {
  let ids: string[] = [];
  owned((all) => { ids = Object.keys(all).filter((id) => id.startsWith(`${repo.toLowerCase()}#`)); return false; });
  const errors: unknown[] = [];
  for (const id of ids) {
    if (hostPause(repo)) break;
    poll.beat?.();
    try { if (closed(Number(id.slice(id.lastIndexOf('#') + 1)))) owned((all) => { delete all[id]; }); } catch (e) { errors.push(e); }
  }
  if (errors.length) throw errors[0];
}
// The red checks of the newest commit of open pull request n that its base branch requires, or each red one where it requires none by
// name. A check bound to an app counts from that app, or as a commit status, which names none (branch-check.mts checkPull). All of its checks,
// as the list holds the first 100 alone. What was not read counts as none failed.
function failing({ repo, poll, prs, rulesOf }: RepoPoll, n: number): string[] {
  const pr = prs.find((p) => p.number === n);
  const unread = (why: string) => { note(poll, `${repo}#${n} required checks`, `not read, taken as not failed: ${why}`, 'warn'); return []; };
  if (!pr) return unread('it is not among the open pull requests read');
  try {
    const all = headChecks(repo, pr.headRefOid, repositoryOf(repo).commitChecks(repo, pr.headRefOid));
    const red = (checks: typeof all) => checkStates(checks).filter((c) => c.state === 'red').map((c) => c.name);
    const any = red(all);
    if (!any.length) return any;
    const { requiredChecks, bound } = rulesOf(pr.baseRefName);
    return requiredChecks.length ? red(all.filter((c) => {
      const apps = bound.filter((b) => b.check === c.name).map((b) => b.app);
      return requiredChecks.includes(c.name) && (!apps.length || (c.appId === undefined ? c.workflow === null : apps.includes(c.appId)));
    })) : any;
  } catch (e) { return unread(message(e)); }
}

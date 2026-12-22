// The reads of a polled repository that are due after its pull requests: chains, issues, triggers, plans, reverts, analysis and alerts.
import { inScope } from '@cedarloom/config/config';
import { inActiveHours } from '@cedarloom/config/triggers';
import { budget } from '@cedarloom/providers/registry';
import { log, message, note, noteHeld } from '../common.mts';
import { pollDequeued } from '../dequeue.mts';
import { chose, withBot } from '../ends.mts';
import { pollIssues, pollShape, releaseStaleClaims } from '../issues.mts';
import { PAUSED } from '../merge/comments.mts';
import { pollPlans } from '../plan.mts';
import { pollAfterMerge } from '../records/closed.mts';
import { pollAnalyze } from '../runs.mts';
import { pollAlerts } from '../select/alert-runs.mts';
import { followChains } from '../select/chains.mts';
import { pollWorkflows } from '../select/red.mts';
import { fireTriggers } from '../trigger-runner.mts';
import type { RepoPoll } from './repo.mts';

// The reads of the repository that are due after its pull requests: chains, issues, triggers, plans, reverts, analysis and alerts.
export function pollDue(r: RepoPoll) {
  const { repo, poll, cfg, base, defaultHead, prs, clone, writes, paused, queued, alertsDue, issuesDue, configRead } = r;
  // The next flows of chains whose runs ended (followChains), with the ready issues' read and before every other issue read, so the issue a
  // chain's run kept goes to its next run first, whatever trigger is on.
  if (issuesDue && !paused) try { followChains(repo, clone, base, cfg, writes, poll); } catch (e) { note(poll, `${repo} flow chains`, message(e), 'error'); }
  // Shape issues with the ready issues' read, while the default trigger shape is on and within its activeHours; before them, so a shape
  // run whose claim was not labelled still holds its issue from a ready start (takenIn).
  const shape = cfg.flow.triggers['shape']!;
  if (issuesDue && shape.enabled && inActiveHours(shape, new Date())) {
    if (paused) noteHeld(poll, `${repo} shape issues`, `held: ${PAUSED}`);
    else try { pollShape(repo, clone, base, cfg, writes, poll); } catch (e) { note(poll, `${repo} shape issues`, message(e), 'error'); }
  }
  // Security alerts and ready issues, every 10 minutes: on the first poll at least that long after the last read; ready issues also on `poll`.
  // The owner's queued issues on every poll, with the default trigger implement on or off; the labelled ones when their read is due, while
  // build is on and within its activeHours.
  const ready = cfg.flow.triggers['implement']!;
  const readyOn = ready.enabled && inActiveHours(ready, new Date());
  const labelled = readyOn && issuesDue;
  if ((labelled || queued.length) && paused) noteHeld(poll, `${repo} ready issues`, `held: ${PAUSED}`);
  else if (labelled || queued.length) {
    try { pollIssues(repo, clone, base, defaultHead?.oid, prs, cfg, writes, poll, queued, labelled); } catch (e) { note(poll, `${repo} ready issues`, message(e), 'error'); }
  } else if (configRead && !readyOn) poll.readyWaits.delete(repo.toLowerCase());
  // The user triggers, with the ready issues' read, after them: an issue a ready run took is held from a trigger's run.
  if (issuesDue && paused) noteHeld(poll, `${repo} triggers`, `held: ${PAUSED}`);
  else if (issuesDue) try { fireTriggers(repo, clone, base, cfg, writes, poll); } catch (e) { note(poll, `${repo} triggers`, message(e), 'error'); }
  // Issue claims no worker, run or heartbeat holds, with the ready issues' read.
  if (issuesDue && !paused) try { releaseStaleClaims(repo, cfg, poll); } catch (e) { note(poll, `${repo} issue claims`, message(e), 'error'); }
  // Accepted plans, with the ready issues' read.
  if (issuesDue && paused) note(poll, `${repo} plans`, `held: ${PAUSED}`);
  else if (issuesDue) try { pollPlans({ repo, gh: budget, ready: cfg.flow.triggers['implement']!.enabled, trustedAuthors: cfg.trustedAuthors, ownTrusted: withBot(cfg.trustedAuthors, cfg.providers.issues === 'github' ? poll.appBot ?? null : null), own: cfg.answers.plans.elevated !== 'ask', inScope: (kind) => inScope(cfg.scopes.plans, kind), log, chose: (n, kind) => chose({ repo, n, kind: 'plan accepted', ask: 'never', reason: `a ${kind} plan` }, null, cfg.answers) }); } catch (e) { note(poll, `${repo} plans`, message(e), 'error'); }
  // Reverts of recent merges, with the ready issues' read.
  if (issuesDue) try { pollAfterMerge(repo, clone, base); } catch (e) { note(poll, `${repo} reverts and fixes after merge`, message(e), 'warn'); }
  // Held issues that left the queue without a worker, with the ready issues' read.
  if (issuesDue) try { pollDequeued(repo, poll); } catch (e) { note(poll, `${repo} queued tasks`, message(e), 'warn'); }
  // The weekly analysis, on each poll that read the config.
  if (configRead) try { pollAnalyze(repo, clone, base, cfg, poll); } catch (e) { note(poll, `${repo} analyze run`, message(e), 'error'); }
  // Failed scheduled and deploy runs on the default branch, every 10 minutes, with alerts on or off and in a paused repository too.
  if (alertsDue) try { pollWorkflows(repo, base, poll); } catch (e) { note(poll, `${repo} workflow runs`, message(e), 'error'); }
  if (cfg.alerts.enabled && alertsDue) pollAlerts(repo, clone, base, prs, cfg, poll, paused);
}

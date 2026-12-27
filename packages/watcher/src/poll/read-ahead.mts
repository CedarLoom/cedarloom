// What the polls of the watched repositories read first, read for several of them at once before their turns, and what the decision on a
// pull request rests on, read at once within its turn, so nothing older leads to a merge. The turns stay one after the other: they
// decide, start, merge and write, and read all else themselves.
import { inScope } from '@cedarloom/config/config';
import { inActiveHours, triggerState } from '@cedarloom/config/triggers';
import { ALERT_KINDS } from '@cedarloom/contracts/tracker';
import { budget } from '@cedarloom/providers/registry';
import { modeOf } from '@cedarloom/shared/order';
import { commitDate, labelsOf, message, namesOf, note, type Poll, repoConfig, repositoryOf, trackerOf } from '../common.mts';
import { acceptedPlans, ownPlans } from '../plan.mts';
import type { Pr } from '../records/pull-request.mts';
import { LABEL_RUNS, labelledIssues } from '../select/issue-reads.mts';
import { workflowReads } from '../select/red.mts';
import { dueOf, openPulls } from './repo.mts';

// The reads the poll of repo makes whatever it decides (pollRepo, pollDue), and no other, as each costs a call.
function readsOf(repo: string, poll: Poll) {
  const read = <T,>(ask: () => T): T | undefined => { try { return ask(); } catch { return undefined; } };
  const { alertsDue, issuesDue, configRead } = dueOf(repo, poll, read(() => openPulls(repo, poll))?.length ?? 0);
  const found = configRead ? read(() => repoConfig(repo)) : null;
  if (!found) return;
  const { base, cfg } = found, names = labelsOf(repo), mode = modeOf(cfg.watch, repo);
  const on = (trigger: string) => triggerState(cfg, trigger).on && inActiveHours(cfg.flow.triggers[trigger]!, new Date());
  // Once per watcher run (createLabels).
  if (!poll.labelled.has(repo.toLowerCase())) read(() => trackerOf(repo).labelNames(repo));
  if (issuesDue) {
    for (const role of LABEL_RUNS) if (on(role)) read(() => labelledIssues(repo, names[role]));
    if (on('implement')) read(() => labelledIssues(repo, names.ready));
    if (mode !== 'watch') read(() => labelledIssues(repo, names.session));
    if (mode === 'build') {
      read(() => acceptedPlans(repo, budget));
      if (cfg.answers.plans.high !== 'ask') read(() => ownPlans(repo, budget, (kind) => inScope(cfg.scopes.plans, kind)));
    }
  }
  if (alertsDue) read(() => workflowReads(repo, base));
  if (alertsDue && cfg.alerts.enabled) for (const kind of ALERT_KINDS) read(() => repositoryOf(repo).alerts(repo, kind));
}
// shortcut: repositories on GitHub alone; the others read in their turns until their providers' calls go through one gate too.
const onGithub = (repo: string) => { try { return Object.values(namesOf(repo)).every((name) => name === 'github'); } catch { return false; } };
// Makes the reads of asks at once and gives the slow repositories; without them each read goes out where it is needed.
function atOnce(poll: Poll, asks: Parameters<typeof budget.ahead.read>[0]): Set<string> {
  try { return budget.ahead.read(asks); } catch (e) {
    budget.ahead.clear();
    note(poll, 'reads ahead', `none, each repository reads in its turn: ${message(e)}`, 'warn');
    return new Set();
  }
}
// Reads at once what the decision on pr reads in any case (decidePull): its texts, its label events and, once per head, its head's date.
export function readPull(repo: string, { number: n, headRefOid }: Pick<Pr, 'number' | 'headRefOid'>, poll: Poll) {
  if (!onGithub(repo)) return;
  const of = repositoryOf(repo);
  atOnce(poll, [() => of.pullRequestComments(repo, n, true), () => of.reviews(repo, n, true), () => of.reviewComments(repo, n, true), () => of.pullRequestLabelEvents(repo, n, true), () => commitDate(repo, headRefOid)].map((reads) => ({ repo, reads })));
}
// The repositories read ahead before their turns come: few, so an answer is still fresh in its turn.
const GROUP = 8;
// Gives repos in the order of their turns, as listed, those with slow reads last; reads ahead for each group as its first turn comes.
export function* readAhead<R extends [string, ...unknown[]]>(poll: Poll, repos: R[]): Generator<R> {
  const last: R[] = [];
  for (let i = 0; i < repos.length; i += GROUP) {
    const group = repos.slice(i, i + GROUP), asks = group.filter(([repo]) => onGithub(repo)).map(([repo]) => ({ repo, reads: () => readsOf(repo, poll) }));
    // One repository alone has nothing to read beside.
    const slow = asks.length > 1 ? atOnce(poll, asks) : new Set<string>();
    // Where most are slow, GitHub is, and no repository holds up the others.
    const some = slow.size * 2 <= asks.length;
    for (const entry of group) if (some && slow.has(entry[0])) last.push(entry); else yield entry;
  }
  yield* last;
}

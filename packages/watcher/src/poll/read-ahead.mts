// What the polls of the watched repositories read first, read for several of them at once before their turns. The turns stay one after
// the other: they decide, start, merge and write, and read all else themselves, as what a pull request's decision rests on.
import { inScope } from '@cedarloom/config/config';
import { inActiveHours, triggerState } from '@cedarloom/config/triggers';
import { ALERT_KINDS } from '@cedarloom/contracts/tracker';
import { budget } from '@cedarloom/providers/registry';
import { modeOf } from '@cedarloom/shared/order';
import { labelsOf, message, namesOf, note, type Poll, repoConfig, repositoryOf } from '../common.mts';
import { acceptedPlans, ownPlans } from '../plan.mts';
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
  if (issuesDue) {
    for (const role of LABEL_RUNS) if (on(role)) read(() => labelledIssues(repo, names[role]));
    if (on('implement')) read(() => labelledIssues(repo, names.ready));
    if (mode !== 'watch') read(() => labelledIssues(repo, names.session));
    if (mode === 'build') {
      read(() => acceptedPlans(repo, budget));
      if (cfg.answers.plans.elevated !== 'ask') read(() => ownPlans(repo, budget, (kind) => inScope(cfg.scopes.plans, kind)));
    }
  }
  if (alertsDue) read(() => workflowReads(repo, base));
  if (alertsDue && cfg.alerts.enabled) for (const kind of ALERT_KINDS) read(() => repositoryOf(repo).alerts(repo, kind));
}
// Reads ahead for repos and gives them in the order of their turns: as listed, those with a slow read last.
// shortcut: repositories on GitHub alone; the others read in their turns until their providers' calls go through one gate too.
export function readAhead<R extends [string, ...unknown[]]>(poll: Poll, repos: R[]): R[] {
  const onGithub = repos.filter(([repo]) => { try { return Object.values(namesOf(repo)).every((name) => name === 'github'); } catch { return false; } });
  // One repository alone has nothing to read beside.
  if (onGithub.length < 2) return repos;
  try {
    const slow = budget.ahead.read(onGithub.map(([repo]) => ({ repo, reads: () => readsOf(repo, poll) })));
    return [...repos.filter(([repo]) => !slow.has(repo)), ...repos.filter(([repo]) => slow.has(repo))];
  } catch (e) {
    budget.ahead.clear();
    note(poll, 'reads ahead', `none, each repository reads in its turn: ${message(e)}`, 'warn');
    return repos;
  }
}

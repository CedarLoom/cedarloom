// What the polls of the watched repositories read first, read for several of them at once beside the loop before their turns, and what the
// decision on a pull request rests on, read at once within its turn, so nothing older leads to a merge. The turns stay one after the
// other: they decide, start, merge and write, and read all else themselves.
import { inScope } from '@cedarloom/config/config';
import { inActiveHours, triggerState } from '@cedarloom/config/triggers';
import { ALERT_KINDS } from '@cedarloom/contracts/alerts';
import { budget } from '@cedarloom/providers/registry';
import { modeOf, whoseWork } from '@cedarloom/shared/order';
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
  const { base, cfg } = found, names = labelsOf(repo), mode = modeOf(cfg.watch, repo), shared = whoseWork(cfg.watch, repo) !== 'mine';
  const on = (trigger: string) => triggerState(cfg, trigger).on && inActiveHours(cfg.flow.triggers[trigger]!, new Date());
  // Once per watcher run (createLabels).
  if (!poll.labelled.has(repo.toLowerCase())) read(() => trackerOf(repo).labelNames(repo));
  if (issuesDue) {
    for (const role of LABEL_RUNS) if (on(role)) read(() => labelledIssues(repo, names[role]));
    if (on('implement')) read(() => labelledIssues(repo, names.ready));
    if (mode !== 'watch') read(() => labelledIssues(repo, names.session));
    if (mode === 'build' && shared) {
      read(() => acceptedPlans(repo, budget));
      if (cfg.answers.plans.high !== 'ask') read(() => ownPlans(repo, budget, (kind) => inScope(cfg.scopes.plans, kind)));
    }
  }
  if (alertsDue && shared) read(() => workflowReads(repo, base));
  if (alertsDue && shared && cfg.alerts.enabled) for (const kind of ALERT_KINDS) read(() => repositoryOf(repo).alerts(repo, kind));
}
// shortcut: repositories on GitHub alone; the others read in their turns until their providers' calls go through one gate too.
const onGithub = (repo: string) => { try { return Object.values(namesOf(repo)).every((name) => name === 'github'); } catch { return false; } };
// Reads at once what the decision on pr reads in any case (decidePull): its texts, its label events and, once per head, its head's date.
export function readPull(repo: string, { number: n, headRefOid }: Pick<Pr, 'number' | 'headRefOid'>, poll: Poll) {
  if (!onGithub(repo)) return;
  const of = repositoryOf(repo);
  const asks = [() => of.pullRequestComments(repo, n, true), () => of.reviews(repo, n, true), () => of.reviewComments(repo, n, true), () => of.pullRequestLabelEvents(repo, n, true), () => commitDate(repo, headRefOid)].map((reads) => ({ repo, reads }));
  try { budget.ahead.read(asks); } catch (e) {
    budget.ahead.clear(repo);
    note(poll, 'reads ahead', `none, each pull request reads in its turn: ${message(e)}`, 'warn');
  }
}
// Gives what ask reads of repo's host, asked under name beside the loop; throws where the host does not answer in time. Its read then runs on alone.
export async function readBeside<T>(repo: string, name: string, ask: () => T): Promise<T> {
  if (!onGithub(repo)) return ask();
  await new Promise<void>((done, failed) => { budget.ahead.beside({ repo: name, reads: ask }, () => failed(new Error('the host has not answered in time'))).then(() => done(), failed); });
  try { return ask(); } finally { budget.ahead.clear(name); }
}
// Reads its host took this long for have answers too old to use (packages/providers/src/tracker/github/read-ahead.mts FRESH), and a turn that
// reads them again would hold the loop as long.
const TOO_SLOW = 60_000;
// Gives repos for their turns as their reads come, which run beside the loop. A repository whose host does not answer in time gets no
// turn now (poll.late), so it holds up no other: arrived tells the loop once its reads came (poll.came), for a turn of its own.
export async function* readAhead(poll: Poll, repos: [string, string | undefined][], arrived: () => void): AsyncGenerator<[string, string | undefined]> {
  const late = (poll.late ??= new Set()), came = (poll.came ??= []), ready: [string, string | undefined][] = [];
  let left = 0, wake = () => {};
  for (const entry of repos) {
    const [repo] = entry, at = repo.toLowerCase();
    // Its reads of an earlier round still run.
    if (late.has(at)) continue;
    if (!onGithub(repo)) { ready.push(entry); continue; }
    left++;
    const settle = () => { left--; wake(); };
    void budget.ahead.beside({ repo, reads: () => readsOf(repo, poll) }, () => {
      late.add(at);
      note(poll, repo, 'its host has not answered in time, polled once it has');
      settle();
    }).catch(() => 0).then((ms) => {
      if (!late.delete(at)) { ready.push(entry); settle(); }
      else if (ms < TOO_SLOW) { came.push(entry); arrived(); }
      else {
        budget.ahead.clear(repo);
        note(poll, repo, `not polled: its reads took ${Math.round(ms / 1000)} s, tried again next poll`, 'warn');
      }
    });
  }
  for (;;) {
    const entry = ready.shift();
    if (entry) yield entry;
    else if (left) await new Promise<void>((go) => { wake = go; });
    else return;
  }
}

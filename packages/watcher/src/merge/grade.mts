// A pull request's risk class and merge grade.
import { grade, type Graded, revertRate } from '@cedarloom/config/grade';
import { RATE_LIMIT } from '@cedarloom/config/policy';
import type { RunState } from '@cedarloom/flow/journal';
import { rankOf, type Risk, RISKS } from '@cedarloom/shared/ranks';
import { sameRepo } from '@cedarloom/shared/repository';
import { homeOf, type Job, labelsOf, log, message, namesOf, type Poll, repositoryOf, TASKS, trackerOf } from '../common.mts';
import { labelRisk } from '../ready.mts';
import type { flowRunsOf } from '../records/flow-runs.mts';
import { isOwnAuthor, type Pr } from '../records/pull-request.mts';
import { issueHome, redOf } from '../runs/facts.mts';
import { ownerAdded } from '../select/issue-reads.mts';
import { fold, read as readTasks } from '../tasks.mts';
import { riskClass } from '../watch.mts';

// The revert rate of agent in tasks.jsonl (grade.mts revertRate), or unread where it cannot be read: the error goes to the log alone,
// as a grade's reasons reach a pull request comment.
const revertOf = (agent: string) => {
  try { return revertRate(fold(readTasks(TASKS)), agent); } catch (e) {
    log(`tasks.jsonl not read for a merge grade: ${message(e)}`, 'warn');
    return { agent, unread: true as const };
  }
};
// The merge grade of pull request pr of repo (grade.mts), read once it would merge: its body's merge risk lines where self, the
// watcher's login, opened it; the Risk mentions of its closing issues and of the issues of its build job and of the flow runs of it
// (flowRunsOf), high where one cannot be read (a rate limit still stops the poll); whether one of those runs ran as critical
// work (a run's class), as its body's closing line is its worker's text; and the revert rate of its agent in tasks.jsonl, high where that cannot be read. Its build job: the newest job
// of pr with an agent that is no follow-up, regenerate or schedule, as a build continued past its usage cap may run on another agent.
// shortcut: read again on every poll a medium grade waits outside mergeHours; keep it per head in memory once those reads add up.
// Whether job is a build job of pr of repo (no follow-up, regenerate or schedule), by its pull request, else its branch.
const buildOf = (repo: string, pr: Pr) => (j: Job) => sameRepo(j.repo, repo) && !j.followUp && !j.regenerate && !j.schedule && (j.pr === undefined ? j.branch === pr.headRefName : j.pr === pr.number);
// Whether run is a red fix's (runs/facts.mts redOf), false where its start cannot be read.
const redFix = (run: RunState) => { try { return redOf(run) !== null; } catch { return false; } };
const builtBy = (repo: string, pr: Pr, jobs: Job[]) => jobs.findLast((j) => buildOf(repo, pr)(j) && j.agent !== undefined);
// The issues of pr, by owner/repo#n in lower case: its closing issues and the issues of its build job and of its flow runs.
export function issuesOfPull(repo: string, pr: Pr, jobs: Job[], runs: ReturnType<typeof flowRunsOf>): Map<string, { repo: string; number: number }> {
  const built = builtBy(repo, pr, jobs);
  const refs = new Map(repositoryOf(repo).closingIssues(repo, pr.number).map((i) => [`${i.repo}#${i.number}`.toLowerCase(), i]));
  if (built?.issue !== undefined) refs.set(`${homeOf(built)}#${built.issue}`.toLowerCase(), { repo: homeOf(built), number: built.issue });
  for (const r of runs) for (const n of [r.issue, ...(r.batch?.issues ?? [])]) if (n !== null) refs.set(`${issueHome(r)}#${n}`.toLowerCase(), { repo: issueHome(r), number: n });
  return refs;
}
export function mergeGrade(repo: string, pr: Pr, issues: ReturnType<typeof issuesOfPull>, jobs: Job[], runs: ReturnType<typeof flowRunsOf>, labelledCritical: boolean, self: string, appBot?: string | null): Graded {
  const built = builtBy(repo, pr, jobs);
  return grade({
    body: isOwnAuthor(pr.author?.login, self, appBot) ? repositoryOf(repo).pullRequest(repo, pr.number).body : null,
    issues: [...issues.values()].map((i) => {
      const ref = `${i.repo}#${i.number}`;
      try { return { ref, body: trackerOf(i.repo).issue(i.repo, i.number)?.body ?? null }; } catch (e) {
        if (RATE_LIMIT.test(`${message(e)} ${String((e as { stderr?: unknown }).stderr ?? '')}`)) throw e;
        log(`${repo}#${pr.number}: ${ref} not read for its merge grade: ${message(e)}`, 'warn');
        return { ref, body: null };
      }
    }),
    // A red fix's run takes the critical flow, yet grades no higher for it: its pull request merges past the red hold without the owner
    // (cedarloom#1815). A run whose start cannot be read counts as critical.
    critical: labelledCritical || runs.some((r) => r.risk === 'critical' && !redFix(r)),
    revert: built?.agent === undefined ? null : revertOf(built.agent),
  });
}
// The risk class of pr, a pull request of the watcher: the highest of its build
// job's level and the classes of its flow runs (flowRunsOf), a run escalated after its last step job included, else the Risk line of its
// build job's issue, else critical; then over that by its own risk labels (labelRisk), a lower one counting where the watcher's login
// added it last (ownerAdded), on GitHub alone, whose pull requests share the issues' numbers and label history. Never the pull
// request's body, which its worker writes.
export function prRisk(repo: string, pr: Pr, jobs: Job[], runs: ReturnType<typeof flowRunsOf>, poll: Poll): Risk {
  const built = jobs.findLast(buildOf(repo, pr));
  const known = [built?.role?.risk, ...runs.map((r) => r.risk)].flatMap((r) => (r ? [rankOf(r, RISKS)] : []));
  const named = known.length || built?.issue === undefined ? undefined : riskClass(trackerOf(homeOf(built)).issue(homeOf(built), built.issue)?.body ?? null);
  const own = known.length ? RISKS[Math.max(...known)]! : ((named?.toLowerCase() ?? 'critical') as Risk);
  return labelRisk(own, pr.labels.map((l) => l.name), labelsOf(repo).risk, (label) => namesOf(repo).issues === 'github' && ownerAdded(repo, pr.number, label, poll));
}

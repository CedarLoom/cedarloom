// A pull request's risk class and merge grade.
import { grade, type Graded, revertRate } from '@cedarloom/config/grade';
import { labelRisk } from '@cedarloom/config/flow';
import type { RunState } from '@cedarloom/flow/journal';
import { RATE_LIMIT } from '@cedarloom/config/policy';
import { rankOf, type Risk, RISKS } from '@cedarloom/shared/ranks';
import { sameRepo } from '@cedarloom/shared/repository';
import { homeOf, type Job, labelsOf, log, message, type Poll, repositoryOf, TASKS, trackerOf } from '../common.mts';
import { type flowRunsOf, listedOf, runsBehind } from '../records/flow-runs.mts';
import { isOwnAuthor, type Pr } from '../records/pull-request.mts';
import { builtPull, issueHome } from '../runs/facts.mts';
import { fold, read as readTasks } from '../tasks.mts';

// The revert rate of agent in tasks.jsonl (grade.mts revertRate), or unread where it cannot be read: the error goes to the log alone,
// as a grade's reasons reach a pull request comment.
const revertOf = (agent: string) => {
  try { return revertRate(fold(readTasks(TASKS)), agent); } catch (e) {
    log(`tasks.jsonl not read for a merge grade: ${message(e)}`, 'warn');
    return { agent, unread: true as const };
  }
};
// The merge grade of pull request pr of repo (grade.mts), read once it would merge: its body's (body) merge risk lines where self, the
// watcher's login, opened it; the risk labels of its closing issues and of the issues of its build job and of the flow runs of it
// (flowRunsOf; issueRisk, the highest of them), high where one cannot be read (a rate limit still stops the poll); whether one of those runs ran as critical
// work (a run's class), as its body's closing line is its worker's text; and the revert rate of its agent in tasks.jsonl, high where that cannot be read. Its build job: the newest job
// of pr with an agent that is no follow-up, regenerate or schedule, as a build continued past its usage cap may run on another agent.
// shortcut: read again on every poll a medium grade waits outside mergeHours; keep it per head in memory once those reads add up.
// The class labels of an issue or a pull request of repo give it, null without one.
export const classOf = (repo: string, labels: string[]): Risk | null => labelRisk(labels, [labelsOf(repo).risk]);
// The class issue n of repo has by its risk labels (classOf), undefined where it cannot be read (deleted or moved).
function issueRisk(repo: string, n: number): Risk | null | undefined {
  const issue = trackerOf(repo).issue(repo, n);
  return issue ? classOf(repo, issue.labels) : undefined;
}
// Whether job is a flow run step's on the branch of pr of repo, its build job.
export const buildOf = (repo: string, pr: Pr) => (j: Job) => sameRepo(j.repo, repo) && j.flow !== undefined && j.branch === pr.headRefName;
const builtBy = (repo: string, pr: Pr, jobs: Job[]) => jobs.findLast((j) => buildOf(repo, pr)(j) && j.agent !== undefined);
// The issues of pr, by owner/repo#n in lower case: its closing issues and the issues of its build job and of its flow runs.
export function issuesOfPull(repo: string, pr: Pr, jobs: Job[], runs: ReturnType<typeof flowRunsOf>): Map<string, { repo: string; number: number }> {
  const built = builtBy(repo, pr, jobs);
  const refs = new Map(repositoryOf(repo).closingIssues(repo, pr.number).map((i) => [`${i.repo}#${i.number}`.toLowerCase(), i]));
  if (built?.issue !== undefined) refs.set(`${homeOf(built)}#${built.issue}`.toLowerCase(), { repo: homeOf(built), number: built.issue });
  for (const r of runs) for (const n of [r.issue, ...(r.batch?.issues ?? [])]) if (n !== null) refs.set(`${issueHome(r)}#${n}`.toLowerCase(), { repo: issueHome(r), number: n });
  return refs;
}
export function mergeGrade(repo: string, pr: Pr, body: string, issues: ReturnType<typeof issuesOfPull>, jobs: Job[], runs: ReturnType<typeof flowRunsOf>, labelledCritical: boolean, self: string, appBot?: string | null): Graded & { issueRisk: Risk | null } {
  const built = builtBy(repo, pr, jobs);
  const classed = [...issues.values()].map((i) => {
    const ref = `${i.repo}#${i.number}`;
    try { return { ref, risk: issueRisk(i.repo, i.number) }; } catch (e) {
      if (RATE_LIMIT.test(`${message(e)} ${String((e as { stderr?: unknown }).stderr ?? '')}`)) throw e;
      log(`${repo}#${pr.number}: ${ref} not read for its merge grade: ${message(e)}`, 'warn');
      return { ref, risk: undefined };
    }
  });
  return {
    ...grade({
      body: isOwnAuthor(pr.author?.login, self, appBot) ? body : null,
      issues: classed,
      critical: labelledCritical || runs.some((r) => r.risk === 'critical'),
      revert: built?.agent === undefined ? null : revertOf(built.agent),
    }),
    issueRisk: highest(classed.flatMap(({ risk }) => risk ?? [])),
  };
}
const highest = (risks: Risk[]): Risk | null => RISKS[Math.max(...risks.map((r) => rankOf(r, RISKS)))] ?? null;
// The risk a merge of pr is judged at: critical at a high grade, which an unread issue has too, and where the journal of a run that built it
// cannot be read; else the highest of the class its build gave it, its own (own, prRisk), its issues' now and that of every run behind it.
// Only what built it gives a class: its own label, a closing line and a trigger's run on its branch only raise it, as the session that
// opened it can write them, so one that nothing of the watcher built stays critical.
export function mergeRisk(poll: Poll, repo: string, pr: Pr, graded: Graded & { issueRisk: Risk | null }, runs: ReturnType<typeof flowRunsOf>, own: () => Risk): Risk {
  const behind = runsBehind(poll, repo, pr), others = new Set(behind.filter((r) => !builtPull(r)).map((r) => r.runId)), lost = new Set(listedOf(poll).unreadable.map((u) => u.runId));
  const jobs = poll.jobs.filter((j) => buildOf(repo, pr)(j) && !others.has(j.flow!.run));
  if (graded.grade === 'high' || jobs.some((j) => lost.has(j.flow!.run))) return 'critical';
  return highest([prRisk(repo, { ...pr, labels: [] }, jobs, runs.filter(builtPull)), own(), ...[graded.issueRisk, ...behind.map((r) => r.risk)].flatMap((r) => r ?? [])])!;
}
// The risk class of pr, a pull request of the watcher: the highest of its build job's level, the classes of its flow runs (flowRunsOf, a
// run escalated after its last step job included) and its own risk label; without any of them the risk label of its build job's issue,
// else critical. A label under the class its runs were built at never lowers it.
export function prRisk(repo: string, pr: Pr, jobs: Job[], runs: Pick<RunState, 'risk'>[]): Risk {
  const built = jobs.findLast(buildOf(repo, pr));
  const known = [built?.role?.risk, ...runs.map((r) => r.risk), classOf(repo, pr.labels.map((l) => l.name))].flatMap((r) => (r ? [rankOf(r, RISKS)] : []));
  if (known.length) return RISKS[Math.max(...known)]!;
  return (built?.issue === undefined ? null : issueRisk(homeOf(built), built.issue)) ?? 'critical';
}

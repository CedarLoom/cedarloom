// Whether the work of a flow run's step job that a person took is over, so its take holds no worker slot.
import { readJournal, reduceRun } from '@cedarloom/flow/journal';
import { type Job, message, note, type Poll, repositoryOf, trackerOf } from '../common.mts';
import { issueHome, runStart } from './facts.mts';

// Why the work of the taken step job closed, or null while it is open, its take is not confirmed or nothing says so: every pull request
// opened from the run's branch since the run started, by the run or by a person, merged or closed; or, with none opened, the run's issue closed, every one of
// a batch run's, but for a run that started on a closed one. Such a job names no pull request, so retireClosed never ends it. Its take, its
// run and its worktree stay for the person: the run's end would remove the worktree with whatever is unsaved there.
export function stepClosed({ takes, memory }: Pick<Poll, 'takes'> & { memory: Parameters<typeof note>[0] }, job: Job): string | null {
  if (!job.flow || !takes.runs.some((r) => r.jobId === job.job && r.claim.active && r.claim.state === 'taken')) return null;
  const at = `${job.repo} flow run ${job.flow.run} take`;
  try {
    const run = reduceRun(job.flow.run, readJournal(job.flow.run).events);
    const repo = run.repo ?? job.repo, from = Date.parse(run.startedAt ?? '') - 10 * 60_000;
    // 10 minutes allowed for this machine's clock. One that closed before the run is an earlier attempt's.
    const opened = repositoryOf(repo).pullRequests(repo, { state: 'all', head: job.branch }).filter((p) => p.headRefName === job.branch && !p.isCrossRepository && Date.parse(p.createdAt) >= from && !(p.closedAt !== null && Date.parse(p.closedAt) < from));
    const home = issueHome(run);
    const why = opened.some((p) => p.closedAt === null) ? null : opened.length ? `its pull request #${opened[0]!.number} merged or closed`
      : run.issue !== null && !runStart(run).closed && [run.issue, ...(run.batch?.issues ?? [])].every((n) => trackerOf(home).view(home, n).state !== 'OPEN') ? 'its issue closed' : null;
    note(memory, at, why === null ? 'its work is open, the take holds a worker slot' : `${why}: the take holds no worker slot any more; \`cedarloom handback\` or \`cedarloom cancel\` ends it, and cancel removes its worktree${job.worktree ? ` ${job.worktree}` : ''}`);
    return why;
  } catch (e) {
    note(memory, at, `not read whether its work closed, so it holds a worker slot: ${message(e)}`, 'warn');
    return null;
  }
}

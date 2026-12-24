// One task of the watcher's task records and the workers on it now, as task and pr show them.
import { REPO_NAME } from '@cedarloom/contracts/names';
import type { Task } from '@cedarloom/shared/task-record';
import { Usage } from './arguments.mts';
import { outputOf } from './forward.mts';
import { inProgress, type Job } from './jobs.mts';
import { host, pluginScript, watcherAsync } from './plugin.mts';
import { withCosts } from './task-costs.mts';
import { same } from './values.mts';

export type Ref = { repo: string; n: number };
export function refOf(text: string, usage: string): Ref {
  const m = /^([^#]+)#([1-9]\d{0,9})$/.exec(text);
  if (!m?.[1] || !REPO_NAME.test(m[1])) throw new Usage(usage);
  return { repo: m[1], n: Number(m[2]) };
}

// A record as packages/watcher/src/tasks.mts --json prints it: with its score, phase shares, token parts and waits.
type Scored = Task & { score: number | null; scoreParts: unknown; shares: unknown; tokens: unknown; waits: unknown };

// The newest task of ref's pull request or issue with its costs, else of an issue the pull request closes (a record names the pull
// request of an open one only once a follow-up ran on it); null without one.
export async function taskOf({ repo, n }: Ref) {
  const all = JSON.parse(outputOf(pluginScript('packages/watcher/src/tasks.mts'), ['--json', `--repo=${repo}`], 'the watcher\'s tasks failed')) as Scored[];
  let found = all.findLast((t) => t.pr === n) ?? all.findLast((t) => t.issue === n);
  if (!found && all.length) {
    // An issue closes none, and the host may refuse the read of one.
    const closed = await host<{ repo: string; number: number }[]>('repository', 'closingIssues', repo, repo, n).catch(() => []);
    found = all.findLast((t) => closed.some((c) => same(c.repo, repo) && c.number === t.issue));
  }
  return found ? withCosts([found])[0] as Omit<Scored, 'jobs'> & { jobs: (Task['jobs'][number] & { cost_usd: number | null })[]; cost_usd: number | null } : null;
}

const kindOf = (j: Job) => (j.schedule ? 'scheduled' : j.conflict ? 'conflict' : j.followUp ? 'follow-up' : j.review ? 'review' : 'build');

// A job of the watcher's list: tokens, its use of them against its cap, null where that metric is off.
export const workerOf = (j: Job) => ({
  job: j.job, kind: kindOf(j), agent: j.agent ?? null, model: j.model ?? null, effort: j.effort ?? null, sessionProvider: j.sessionProvider, status: j.status,
  started: j.started, branch: j.branch, active: j.active, waits: j.waits, tokens: j.metrics['tokens'] ?? null, metrics: j.metrics, lastProgress: j.lastProgress,
});
export type Worker = ReturnType<typeof workerOf>;

export const jobsNow = async () => inProgress(await watcherAsync<Job[]>('list'));

// The jobs on a pull request or issue: by its numbers, or by the branch of its pull request.
export const jobsOn = (jobs: Job[], repo: string, { issue, pr, branch }: { issue?: number | null | undefined; pr?: number | null | undefined; branch?: string }) =>
  jobs.filter((j) => same(j.repo, repo) && ((j.pr !== undefined && j.pr === pr) || (j.issue !== undefined && j.issue === issue) || j.branch === branch));

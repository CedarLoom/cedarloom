// The watcher's jobs, as its list command prints them.

// A job of the watcher's `list`: tracker, the outside tracker of its issue (absent: its repository); run, the flow run whose step it runs (absent: none); metrics, for each usage metric switched on, its use as the watcher's last poll that found it running
// read it (null: not read) and its cap in force (null: none); active and waits: its run's active time and its waits per cause until
// the list, in minutes; lastProgress: when a poll last saw progress (null: none); lastOutput: when its
// agent last put anything out, as of the last poll (null: its session provider named no time).
export type Metrics = Record<string, { used: number | null; cap: number | null }>;
export type Job = { repo: string; pr?: number; followUp?: true; conflict?: true; review?: true; agent?: string; model?: string; effort?: string; issue?: number; tracker?: string; run?: string; sessionProvider: string; branch: string; worktree: string | null; session?: { id: string; open: string } | null; started: string; status: string; job: string; metrics: Metrics; active: number; waits: Record<string, number>; lastProgress: string | null; lastOutput: string | null };
// Each metric as the tables name it.
export const NAMES: Record<string, string> = { tokens: 'tokens', outputTokens: 'output tokens', minutes: 'active minutes' };
// A running job's use of each metric against its cap, as tokens 152k of 2000k or active minutes 40 of 90; - for another, or one with neither.
const k = (n: number) => `${Math.round(n / 1000)}k`;
export const usage = (j: Job) => {
  const shown = Object.entries(j.metrics).filter(([, u]) => u.used !== null || u.cap !== null).map(([m, u]) => {
    const n = (v: number) => (m === 'minutes' ? String(v) : k(v));
    return `${NAMES[m] ?? m} ${u.used === null ? '?' : n(u.used)}${u.cap === null ? '' : ` of ${n(u.cap)}`}`;
  });
  return j.status !== 'running' || !shown.length ? '-' : shown.join(', ');
};
// A job's task, session provider, status and id.
export const task = (j: Job) => {
  const what = j.pr !== undefined ? `${j.repo}#${j.pr}` : j.issue !== undefined ? `${j.repo} issue #${j.issue}` : `${j.repo} ${j.branch}`;
  return [what, j.sessionProvider, j.status, j.job];
};
export const row = (j: Job) => [...task(j), usage(j)].join('\t');

// The jobs an update keeps running: a worker that runs, is paused, waits for an answer or was taken by a person.
export const inProgress = (jobs: Job[]) => jobs.filter((j) => ['running', 'needs-you', 'paused', 'taken'].includes(j.status));

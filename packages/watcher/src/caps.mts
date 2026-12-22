// The owner's usage caps per task (`cedarloom cap`, docs/watcher/start-order.md#stall-and-usage-cap), without I/O: caps.json in the
// watcher's state folder, apart from jobs.json, which each poll rewrites. Its keys are owner/repo#n in lower case, the issue or pull
// request the owner named; at: when the owner set it (ISO). A metric's number (metrics.mts): each job's cap of that metric, in place of
// the job's own; a metric it leaves out keeps the job's own cap. unlimited: no cap of any metric.
import { METRICS, type Metric, type Metrics } from '@cedarloom/shared/metrics';

export type Cap = { at: string; unlimited?: true } & Metrics;
export type Caps = Record<string, Cap>;
type Task = { repo: string; tracker?: string; issue?: number; pr?: number };

// The value of `cedarloom cap`: a tokens cap, x2 or unlimited.
export const VALUE = /^([1-9]\d{0,11}|x2|unlimited)$/;

const isCap = (v: unknown): v is Cap => {
  if (v === null || typeof v !== 'object') return false;
  const c = v as Record<string, unknown>;
  const keys = Object.keys(c).filter((k) => k !== 'at');
  const metrics = keys.length > 0 && keys.every((k) => (METRICS as readonly string[]).includes(k) && Number.isSafeInteger(c[k]) && (c[k] as number) > 0);
  return typeof c['at'] === 'string' && !Number.isNaN(Date.parse(c['at'])) && (metrics || (keys.length === 1 && c['unlimited'] === true));
};

// caps.json's text as Caps; throws on any other shape.
export function parse(text: string): Caps {
  const doc = JSON.parse(text) as unknown;
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc) || !Object.values(doc).every(isCap)) throw new Error('not the usage caps by owner/repo#n');
  return doc as Caps;
}

// The keys of job's task: its issue and pull request, and the issue of another job on that pull request (a follow-up names none). An
// issue of an outside tracker is keyed by that tracker, so it never stands for the repository's issue of its number.
export function keysOf(job: Task, jobs: Task[]): string[] {
  const repo = job.repo.toLowerCase();
  const issue = (j: Task) => (j.issue === undefined ? [] : [`${(j.tracker ?? j.repo).toLowerCase()}#${j.issue}`]);
  const others = job.pr === undefined ? [] : jobs.filter((j) => j.repo.toLowerCase() === repo && j.pr === job.pr).flatMap(issue);
  return [...new Set([...issue(job), ...(job.pr === undefined ? [] : [`${repo}#${job.pr}`]), ...others])];
}

// The owner's newest cap of job's task, or null.
export const capOf = (caps: Caps, job: Task, jobs: Task[]): Cap | null =>
  keysOf(job, jobs).flatMap((k) => (Object.hasOwn(caps, k) ? [caps[k] as Cap] : [])).sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).at(-1) ?? null;

// The caps in force, for each metric of on, of a job whose own caps are own, under the owner's cap.
export function applied(cap: Cap | null, own: Metrics, on: readonly Metric[]): Metrics {
  if (cap?.unlimited) return {};
  return Object.fromEntries(on.flatMap((m) => { const n = cap?.[m] ?? own[m]; return n === undefined ? [] : [[m, n]]; }));
}

// Whether the owner's cap changes a job's caps in force (applied): it sets a metric of on, or unlimited.
export const overrides = (cap: Cap | null, on: readonly Metric[]): boolean => cap !== null && (cap.unlimited === true || on.some((m) => cap[m] !== undefined));

// The owner's cap after value, where the task's current job has the caps now in force and owner is the owner's cap of the task (null:
// none): a number sets tokens and keeps the owner's other caps, x2 doubles each cap in force, unlimited lifts all. Throws for x2
// without a cap.
export function next(value: string, now: Metrics, at: string, owner: Cap | null = null): Cap {
  if (value === 'unlimited') return { at, unlimited: true };
  if (value !== 'x2') return { ...(owner?.unlimited ? {} : owner), at, tokens: Number(value) };
  const set = Object.entries(now);
  if (!set.length) throw new Error('x2: the task has no cap to double; give tokens or unlimited');
  return { at, ...Object.fromEntries(set.map(([m, n]) => [m, n * 2])) };
}

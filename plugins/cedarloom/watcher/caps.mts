// The owner's usage caps per task (`cedarloom cap`, docs/watcher-start-order.md#stall-and-usage-cap), without I/O: caps.json in the
// watcher's state folder, apart from jobs.json, which each poll rewrites. Its keys are owner/repo#n in lower case, the issue or pull
// request the owner named; at: when the owner set it (ISO). tokens: each job's cap; times: each job's own cap (usageCap) times it;
// unlimited: no cap.
export type Cap = { at: string } & ({ tokens: number } | { times: number } | { unlimited: true });
export type Caps = Record<string, Cap>;
type Task = { repo: string; issue?: number; pr?: number };

// The value of `cedarloom cap`: whole tokens, x2 or unlimited.
export const VALUE = /^([1-9]\d{0,11}|x2|unlimited)$/;

const isCap = (v: unknown): v is Cap => {
  if (v === null || typeof v !== 'object') return false;
  const c = v as Record<string, unknown>;
  const whole = (n: unknown) => Number.isSafeInteger(n) && (n as number) > 0;
  return typeof c['at'] === 'string' && !Number.isNaN(Date.parse(c['at'])) && [whole(c['tokens']), whole(c['times']), c['unlimited'] === true].filter(Boolean).length === 1;
};

// caps.json's text as Caps; throws on any other shape.
export function parse(text: string): Caps {
  const doc = JSON.parse(text) as unknown;
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc) || !Object.values(doc).every(isCap)) throw new Error('not the usage caps by owner/repo#n');
  return doc as Caps;
}

// The keys of job's task: its issue and pull request, and the issue of another job on that pull request (a follow-up names none).
export function keysOf(job: Task, jobs: Task[]): string[] {
  const repo = job.repo.toLowerCase();
  const issues = job.pr === undefined ? [] : jobs.filter((j) => j.repo.toLowerCase() === repo && j.pr === job.pr).map((j) => j.issue);
  return [...new Set([job.issue, job.pr, ...issues].filter((n) => n !== undefined).map((n) => `${repo}#${n}`))];
}

// The owner's newest cap of job's task, or null.
export const capOf = (caps: Caps, job: Task, jobs: Task[]): Cap | null =>
  keysOf(job, jobs).flatMap((k) => (Object.hasOwn(caps, k) ? [caps[k] as Cap] : [])).sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).at(-1) ?? null;

// The cap in force for a job whose own cap is base (null: none), under the owner's cap.
export const applied = (cap: Cap | null, base: number | null): number | null =>
  cap === null ? base : 'tokens' in cap ? cap.tokens : 'times' in cap ? (base === null ? null : base * cap.times) : null;

// The owner's cap after value on a task whose current job's cap in force is now under the owner's cap so far (current). Throws for
// x2 without a cap in force.
export function next(value: string, current: Cap | null, now: number | null, at: string): Cap {
  if (value === 'unlimited') return { at, unlimited: true };
  if (value !== 'x2') return { at, tokens: Number(value) };
  if (now === null) throw new Error('x2: the task has no cap to double; give tokens or unlimited');
  return current !== null && 'times' in current ? { at, times: current.times * 2 } : current !== null && 'tokens' in current ? { at, tokens: current.tokens * 2 } : { at, times: 2 };
}

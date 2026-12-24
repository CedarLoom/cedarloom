// The cost of the watcher's jobs and tasks: each job's tokens at what its own sessions, else the agent's other sessions, cost per token
// (packages/monitor/src/cost.mts), worked out once per ended job and kept in job-costs.json in the watcher's state folder.
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isAgent } from '@cedarloom/hosts/registry';
import { prices, sessionCosts } from '@cedarloom/monitor/cost';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';
import type { Event, Job, Task } from '@cedarloom/shared/task-record';
import { ccusage } from './ccusage.mts';
import { stateFolder } from './plugin.mts';
import { HOUR, isObject, readJson } from './values.mts';

// Per job, the dollars of each token row of its record, null where its model has no price.
type Costs = Map<string, (number | null)[]>;
// jobs: the kept costs; by: the version of the ccusage that last priced, as a newer one may know a model it had no price for; at and
// failed: when it last ran, and why some costs are missing.
type Kept = { at: number; by: string; failed: string[]; jobs: Record<string, (number | null)[]> };

// The kept costs as the ccusage of version by goes on with them: another version prices the jobs again that lack a price.
function readKept(file: string, by: string): Kept {
  const kept = readJson(file);
  if (!isObject(kept) || typeof kept['at'] !== 'number' || !Array.isArray(kept['failed']) || !isObject(kept['jobs'])) return { at: 0, by, failed: [], jobs: {} };
  const { at, failed, jobs, by: last } = kept as Kept;
  return last === by ? { at, by, failed, jobs } : { at: 0, by, failed: [], jobs: Object.fromEntries(Object.entries(jobs).filter(([, usd]) => !usd.includes(null))) };
}

// The ids of each job's own sessions, from its ended event; a job without readable ones has none.
function sessionsOf(): Map<string, string[]> {
  let text = '';
  try { text = readFileSync(join(stateFolder(), 'tasks.jsonl'), 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  return new Map(text.split('\n').flatMap((line): [string, string[]][] => {
    let event: Partial<Extract<Event, { event: 'ended' }>> | null;
    try { event = JSON.parse(line); } catch { return []; }
    return event?.event === 'ended' && typeof event.job === 'string' && Array.isArray(event.sessions) ? [[event.job, event.sessions]] : [];
  }));
}

// The costs of the jobs of tasks whose tokens are known. ccusage reads every transcript of the machine, so it runs only for a job without
// kept costs, and within an hour of a run that failed not again. A warning says once why costs are missing.
export function jobCosts(tasks: Task[]): Costs {
  const file = join(stateFolder(), 'job-costs.json'), script = ccusage();
  const by = String((readJson(join(dirname(script), '..', 'package.json')) as { version?: unknown } | undefined)?.version ?? '');
  const kept = readKept(file, by);
  const jobs = tasks.flatMap((t) => t.jobs).filter((j): j is Job & { tokens: NonNullable<Job['tokens']> } => j.tokens !== null);
  const missing = jobs.filter((j) => kept.jobs[j.job]?.length !== j.tokens.length);
  const costs: Costs = new Map(Object.entries(kept.jobs));
  let { failed } = kept;
  if (missing.length && !(script && failed.length && Date.now() - kept.at < HOUR)) {
    const agents = [...new Set(missing.flatMap((j) => j.tokens.map((r) => r.agent)))].sort();
    const spent = sessionCosts(script, agents), price = prices(spent), sessions = sessionsOf();
    ({ failed } = spent);
    const settled = new Set<string>();
    for (const j of missing) {
      costs.set(j.job, j.tokens.map((r) => {
        const found = price(r.agent, r.agent === j.agent && !r.reviewer ? sessions.get(j.job) ?? [] : [], r.model);
        return found && found.rate * (r.input_tokens + r.output_tokens + r.cache_creation_input_tokens + r.cache_read_input_tokens);
      }));
      if (j.tokens.every((r) => !isAgent(r.agent) || spent.sessions[r.agent])) settled.add(j.job);
    }
    const lasting = Object.fromEntries([...costs].filter(([job]) => sessions.has(job) && (settled.has(job) || Object.hasOwn(kept.jobs, job))));
    if (script) try {
      mkdirSync(stateFolder(), { recursive: true, mode: 0o700 });
      writeFileAtomic(file, JSON.stringify({ at: Date.now(), by, failed, jobs: lasting } satisfies Kept));
    } catch (e) { console.error(`tasks: the costs are not kept for the next read: ${(e as Error).message}`); }
  }
  if (missing.length && failed.length) console.error(`tasks: some costs are left out: ${failed.join('; ')}`);
  return costs;
}

// The tasks with cost_usd per job and per task: null where a job's tokens are not known or one of its models has no price.
export function withCosts(tasks: Task[]): (Task & { cost_usd: number | null })[] {
  const costs = jobCosts(tasks);
  const sum = (parts: (number | null)[]) => parts.reduce((n, part) => (n === null || part === null ? null : n + part), 0);
  return tasks.map((t) => {
    const jobs = t.jobs.map((j) => ({ ...j, cost_usd: j.tokens && sum(costs.get(j.job) ?? [null]) }));
    return { ...t, jobs, cost_usd: sum(jobs.map((j) => j.cost_usd)) };
  });
}

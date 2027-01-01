// The cost of the watcher's jobs and tasks: each job's tokens at what its own sessions, else the agent's other sessions, cost per token
// (packages/monitor/src/cost.mts), worked out once per ended job and kept in job-costs.json in the watcher's state folder.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { isAgent } from '@cedarloom/hosts/registry';
import { prices, sessionCosts } from '@cedarloom/monitor/cost';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';
import type { Event, Job, Task } from '@cedarloom/shared/task-record';
import { ccusage } from './ccusage.mts';
import { stateFolder } from './plugin.mts';
import { HOUR, readJson } from './values.mts';
import { isObject } from '@cedarloom/shared/is-object';

// Per job, the dollars of each token row of its record, null where its model has no price.
type Costs = Map<string, (number | null)[]>;
// jobs: the kept costs; at: when ccusage last ran; failed: per agent it gave no costs for, when and why; asked: when a read last had the
// open jobs priced in the background.
type Kept = { at: number; asked: number; failed: Record<string, { at: number; why: string }>; jobs: Record<string, (number | null)[]> };
type Priced = Job & { tokens: NonNullable<Job['tokens']> };
// How long a background run may take before a read starts another: longer than its ccusage may run (cost.mts).
const ASKED_MS = 120_000;

function readKept(file: string): Kept {
  const kept = readJson(file);
  return isObject(kept) && typeof kept['at'] === 'number' && typeof kept['asked'] === 'number' && isObject(kept['failed']) && isObject(kept['jobs']) ? kept as Kept : { at: 0, asked: 0, failed: {}, jobs: {} };
}
function keep(file: string, kept: Kept) {
  try {
    mkdirSync(stateFolder(), { recursive: true, mode: 0o700 });
    writeFileAtomic(file, JSON.stringify(kept));
  } catch (e) { console.error(`tasks: the costs are not kept for the next read: ${(e as Error).message}`); }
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

// Prices the open jobs, but not those of an agent that failed within the hour, and keeps what ccusage answered.
function priced(open: Priced[], kept: Kept, script: string, now: number): Kept {
  const agents = [...new Set(open.flatMap((j) => j.tokens.map((r) => r.agent)))].filter(isAgent).filter((a) => !recent(kept, a, now)).sort();
  const spent = sessionCosts(script, agents), price = prices(spent), sessions = sessionsOf();
  const failed = { ...kept.failed };
  // One reason per agent without sessions, in the order asked; the only one where ccusage is missing.
  for (const agent of agents) if (spent.sessions[agent]) delete failed[agent];
  for (const [i, agent] of agents.filter((a) => !spent.sessions[a]).entries()) failed[agent] = { at: now, why: spent.failed[i] ?? spent.failed[0]! };
  const jobs = Object.fromEntries(Object.entries(kept.jobs).filter(([job]) => sessions.has(job)));
  for (const j of open) {
    if (!j.tokens.every((r) => !isAgent(r.agent) || spent.sessions[r.agent])) continue;
    jobs[j.job] = j.tokens.map((r) => {
      const found = price(r.agent, r.agent === j.agent && !r.reviewer ? sessions.get(j.job) ?? [] : [], r.model);
      return found && found.rate * (r.input_tokens + r.output_tokens + r.cache_creation_input_tokens + r.cache_read_input_tokens);
    });
  }
  return { at: now, asked: kept.asked, failed, jobs };
}
const recent = (kept: Kept, agent: string, now: number) => now - (kept.failed[agent]?.at ?? 0) < HOUR;

// The costs of the jobs of tasks whose tokens are known. ccusage reads every transcript of the machine, so it runs only for a job never
// priced, and at most once an hour for one without a price. later: answers with the kept costs, once there are some, and has the open
// jobs priced in the background. A warning says once why costs are missing.
export function jobCosts(tasks: Task[], later = false): Costs {
  const file = join(stateFolder(), 'job-costs.json'), script = ccusage(), now = Date.now();
  let kept = readKept(file);
  const jobs = tasks.flatMap((t) => t.jobs).filter((j): j is Priced => j.tokens !== null);
  const isNew = (j: Priced) => kept.jobs[j.job]?.length !== j.tokens.length;
  const open = jobs.filter((j) => isNew(j) || kept.jobs[j.job]!.includes(null));
  if (open.some((j) => (isNew(j) && !j.tokens.some((r) => recent(kept, r.agent, now))) || now - kept.at >= HOUR)) {
    if (later && kept.at > 0) {
      if (now - kept.asked >= ASKED_MS) {
        keep(file, { ...kept, asked: now });
        spawn(process.execPath, [realpathSync(process.argv[1] ?? ''), 'tasks', '--json'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      }
    } else {
      kept = priced(open, kept, script, now);
      if (script) keep(file, kept);
    }
  }
  const why = new Set(open.flatMap((j) => j.tokens.flatMap((r) => kept.failed[r.agent]?.why ?? [])));
  if (why.size) console.error(`tasks: some costs are left out: ${[...why].join('; ')}`);
  return new Map(Object.entries(kept.jobs));
}

// A sum with an unknown part is unknown.
export const sum = (parts: (number | null)[]) => parts.reduce<number | null>((n, part) => (n === null || part === null ? null : n + part), 0);

type TokenRow = NonNullable<Task['jobs'][number]['tokens']>[number];
type CostedJob = Omit<Task['jobs'][number], 'tokens'> & { tokens: (TokenRow & { cost_usd: number | null })[] | null; cost_usd: number | null };

// The tasks with cost_usd per token row (each of one step), job and task: null where a job's tokens are not known or one of its models has no
// price; later: as in jobCosts.
export function withCosts<T extends Task>(tasks: T[], later = false): (Omit<T, 'jobs'> & { jobs: CostedJob[]; cost_usd: number | null })[] {
  const costs = jobCosts(tasks, later);
  return tasks.map((t) => {
    const jobs = t.jobs.map((j) => {
      // Costs kept for other rows are of no use: they would land on the wrong step.
      const kept = costs.get(j.job), row = kept?.length === j.tokens?.length ? kept : undefined;
      const tokens = j.tokens && j.tokens.map((r, i) => ({ ...r, cost_usd: row?.[i] ?? null }));
      return { ...j, tokens, cost_usd: tokens && sum(tokens.map((r) => r.cost_usd)) };
    });
    return { ...t, jobs, cost_usd: sum(jobs.map((j) => j.cost_usd)) };
  });
}

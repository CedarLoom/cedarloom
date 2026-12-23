// The cost of the watcher's jobs and tasks in cedarloom tasks --json: each job's tokens at what its own sessions, else the agent's
// other sessions, cost per token (packages/monitor/src/cost.mts).
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { prices, sessionCosts, type SessionCosts } from '@cedarloom/monitor/cost';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';
import type { Event, Task } from '@cedarloom/shared/task-record';
import { ccusage } from './ccusage.mts';
import { stateFolder } from './plugin.mts';
import { HOUR, isObject, readJson } from './values.mts';

// The app and the Orca panel read the tasks again and again, and ccusage reads every transcript of the machine: its costs, and why some
// are missing, are kept for an hour in session-costs.json in the watcher's state folder.
function costsOf(agents: string[]): SessionCosts {
  const file = join(stateFolder(), 'session-costs.json');
  const kept = readJson(file);
  if (isObject(kept) && typeof kept['at'] === 'number' && Date.now() - kept['at'] < HOUR && String(kept['agents']) === String(agents) && isObject(kept['costs']) && isObject(kept['costs']['sessions']) && Array.isArray(kept['costs']['failed'])) return kept['costs'] as SessionCosts;
  const script = ccusage();
  const costs = sessionCosts(script, agents);
  if (!script) return costs;
  try {
    mkdirSync(stateFolder(), { recursive: true, mode: 0o700 });
    writeFileAtomic(file, JSON.stringify({ at: Date.now(), agents, costs }));
  } catch (e) { console.error(`tasks: the costs are not kept for the next read: ${(e as Error).message}`); }
  return costs;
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

// The tasks with cost_usd per job and per task: null where a job's tokens are not known or one of its models has no price. A warning
// says once why costs are missing.
export function withCosts(tasks: Task[]): (Task & { cost_usd: number | null })[] {
  const agents = [...new Set(tasks.flatMap((t) => t.jobs.flatMap((j) => (j.tokens ?? []).map((r) => r.agent))))].sort();
  const costs = agents.length ? costsOf(agents) : { sessions: {}, failed: [] };
  if (costs.failed.length) console.error(`tasks: some costs are left out: ${costs.failed.join('; ')}`);
  const price = prices(costs), sessions = sessionsOf();
  const sum = (parts: (number | null)[]) => parts.reduce((n, part) => (n === null || part === null ? null : n + part), 0);
  return tasks.map((t) => {
    const jobs = t.jobs.map((j) => ({
      ...j,
      cost_usd: j.tokens && sum(j.tokens.map((r) => {
        const found = price(r.agent, r.agent === j.agent && !r.reviewer ? sessions.get(j.job) ?? [] : [], r.model);
        return found && found.rate * (r.input_tokens + r.output_tokens + r.cache_creation_input_tokens + r.cache_read_input_tokens);
      })),
    }));
    return { ...t, jobs, cost_usd: sum(jobs.map((j) => j.cost_usd)) };
  });
}

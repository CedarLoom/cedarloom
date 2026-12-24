// The watcher's leftover runs (docs/watcher/scheduled.md#leftover-runs), without I/O: a scoring batch (score.mts) on one judge agent,
// on usage room that the signed-in account's next 7-day reset of that agent would discard. A leftover run never takes room the build
// workers could use before that reset.
import { counted, type Burn, type Usage } from '@cedarloom/config/account-usage';
import { AGENTS, type Agent } from '@cedarloom/hosts/registry';
import { type Lines } from '@cedarloom/hosts/agent/contract';

// shortcut: a scoring batch counts as one worker-hour, which a judge's tool-free calls stay below; measure it from scores.jsonl
// once batches have run.
const JUDGE_HOURS = 1;
const DAY = 86_400_000;

// The room the next 7-day reset of agent's signed-in account would discard: the points left under the account's weekly line, less
// what workers build workers burning b7 points per worker-hour could use until that reset; hours: the time until the reset.
type Left = { points: number; hours: number; resetsAt: number; b7: number };
// What leftover.json keeps: used.judge, per judge agent the 7-day reset whose room its last scoring batch took.
type Kept = { used: { judge: Partial<Record<Agent, number>> } };
// The batch to start: of the jobs whose judge runs on agent; hours, the most it takes; until, that agent's 7-day reset.
type Next = { agent: Agent; hours: number; until: number };

const time = (v: unknown) => (Number.isSafeInteger(v) && (v as number) > 0 ? v as number : undefined);

// leftover.json's state; a missing or hand-edited value counts as never used.
export function keptOf(doc: Record<string, unknown>): Kept {
  const used = (doc['used'] as { judge?: unknown } | null | undefined)?.judge;
  return { used: { judge: Object.fromEntries(Object.entries(typeof used === 'object' && used !== null ? used : {}).flatMap(([a, at]) => ((AGENTS as readonly string[]).includes(a) && time(at) ? [[a, at as number]] : []))) } };
}

// The room the next 7-day reset of agent's signed-in account would discard, or null while unknown: no reading of that account read
// ok, no 7-day reset ahead, or no measured 7-day burn. workers: the most build workers that can run at once.
export function leftover(usage: Usage, agent: Agent, rate: Burn, workers: number, lines: Lines, now: number): Left | null {
  const reading = usage.state === 'on' ? usage.agents.find((h) => h.agent === agent) : undefined;
  const a = reading?.state === 'read' ? counted(reading.accounts).find((x) => x.active) : undefined;
  const seven = a?.seven;
  if (!a || !seven || seven.resetsAt === null || seven.resetsAt <= now || rate.b7 === null) return null;
  const hours = (seven.resetsAt - now) / 3_600_000;
  return { points: Math.max(0, (a.lines ?? lines).weekly - seven.pct) - workers * rate.b7 * hours, hours, resetsAt: seven.resetsAt, b7: rate.b7 };
}

// The scoring batch to start now, or null. One runs on each judge agent once per 7-day window of that agent, and only when its hour
// ends before the reset and its burn over it fits in the room left. judges: each judge agent's room; the first that fits gets the batch.
export function nextRun(kept: Kept, judges: { agent: Agent; left: Left | null }[]): Next | null {
  const fits = (left: Left | null, used: number | undefined) => left !== null && JUDGE_HOURS <= left.hours && JUDGE_HOURS * left.b7 <= left.points
    && !(used !== undefined && Math.abs(left.resetsAt - used) < DAY);
  const judge = judges.find((j) => fits(j.left, kept.used.judge[j.agent]));
  return judge?.left ? { agent: judge.agent, hours: JUDGE_HOURS, until: judge.left.resetsAt } : null;
}

// kept once a batch of agent started on the room of the 7-day reset resetsAt: its window counts as used.
export function begun(kept: Kept, agent: Agent, resetsAt: number): Kept {
  return { used: { judge: { ...kept.used.judge, [agent]: resetsAt } } };
}

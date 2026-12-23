// The watcher's leftover runs (docs/watcher/scheduled.md#leftover-runs), without I/O: a bench run (bench.mts) of the suites of
// bench.suites in turn, of a suite's configurations on one agent, or a scoring batch (score.mts) on one judge agent, on usage room that
// the signed-in account's next 7-day reset of the run's agent would discard,
// and a Claude bench run for each Claude model that models.json gains, which waits for such room too. A leftover run never takes room the build workers could use before that reset.
import { counted, type Burn, type Usage } from '@cedarloom/config/account-usage';
import { AGENTS, type Agent, HOSTS } from '@cedarloom/hosts/registry';
import { type Lines } from '@cedarloom/hosts/agent/contract';

// The hours one task run of a bench takes at most: its worker stops after 60 minutes (bench.mts), and its checks run after it.
const BENCH_RUN_HOURS = 1.5;
// shortcut: a scoring batch counts as one worker-hour, which a judge's tool-free calls stay below; measure it from scores.jsonl
// once batches have run.
const JUDGE_HOURS = 1;
const DAY = 86_400_000;

export type Kind = 'bench' | 'judge';
// The room the next 7-day reset of agent's signed-in account would discard: the points left under the account's weekly line, less
// what workers build workers burning b7 points per worker-hour could use until that reset; hours: the time until the reset.
type Left = { points: number; hours: number; resetsAt: number; b7: number };
// What leftover.json keeps: seen, the Claude models of models.json at the last read (null before the first); pending, the models whose
// bench run waits; used, per agent the 7-day reset whose room its last bench run took, and per judge agent the one its last scoring
// batch took; suites, per agent and suite name when its last bench run of that suite started.
type Kept = { seen: string[] | null; pending: string[]; used: { bench: Partial<Record<Agent, number>>; judge: Partial<Record<Agent, number>> }; suites: Partial<Record<Agent, Record<string, number>>> };
// The run to start: a bench run of suite's configurations on agent, for model or their own models (null), or a scoring batch of the
// jobs whose judge runs on agent; hours, the most it takes; until, the earliest 7-day reset across the agents it uses.
type Next = { kind: 'bench'; suite: string; agent: Agent; model: string | null; hours: number; until: number } | { kind: 'judge'; agent: Agent; hours: number; until: number };
// A runnable bench suite: its task runs per worker agent and, per worker agent, the other agents its final-diff reviewer or judge uses.
type BenchSuite = { name: string; runs: Partial<Record<Agent, number>>; extra?: Partial<Record<Agent, Agent[]>> };

const texts = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
const time = (v: unknown) => (Number.isSafeInteger(v) && (v as number) > 0 ? v as number : undefined);
const entriesOf = (v: unknown) => (typeof v === 'object' && v !== null ? Object.entries(v).flatMap(([k, at]) => (time(at) ? [[k, at as number] as const] : [])) : []);

// leftover.json's state; a missing or hand-edited value counts as never seen.
export function keptOf(doc: Record<string, unknown>): Kept {
  const used = typeof doc['used'] === 'object' && doc['used'] !== null ? doc['used'] as Record<string, unknown> : {};
  return { seen: texts(doc['seen']) ? doc['seen'] : null, pending: texts(doc['pending']) ? doc['pending'] : [], used: { bench: Object.fromEntries(entriesOf(used['bench'])), judge: Object.fromEntries(entriesOf(used['judge'])) }, suites: Object.fromEntries(Object.entries(typeof doc['suites'] === 'object' && doc['suites'] !== null ? doc['suites'] : {}).flatMap(([a, s]) => ((AGENTS as readonly string[]).includes(a) ? [[a, Object.fromEntries(entriesOf(s))]] : []))) };
}

// The Claude models of models.json's grade table, each once.
export function claudeModels(doc: unknown): string[] {
  const grades = (doc as { grades?: { claude?: Record<string, { model?: unknown }> } } | null)?.grades?.claude ?? {};
  return [...new Set(Object.values(grades).flatMap((g) => (typeof g?.model === 'string' ? [g.model] : [])))];
}

// kept after a read of models: a model not seen at the last read waits for its bench run while bench (features.bench and bench.auto) is on. The first read only
// records the models, so no model counts as new on the watcher's first start.
export function withModels(kept: Kept, models: string[], bench: boolean): Kept {
  const added = kept.seen === null || !bench ? [] : models.filter((m) => !kept.seen?.includes(m));
  return { ...kept, seen: models, pending: [...kept.pending.filter((m) => models.includes(m)), ...added.filter((m) => !kept.pending.includes(m))] };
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

// The leftover run to start now, or null. A bench run on each agent, and a scoring batch on each judge agent, runs once per 7-day
// window of its agent, and only when its hours end before the reset and its burn over those hours fits in the room left. A bench run
// also checks each other agent its final-diff reviewer or judge runs on (suite.extra, one worker-hour of burn ending before that
// agent's reset), and stops at the earliest reset across those agents. bench: each agent's room, in the order of agents, the suites
// that can run, in the order of bench.suites, each with its task runs per agent (tasks times that agent's configurations, one run
// each), and room per agent for extra reviewer and judge agents, or null while features.bench or bench.auto is off or no suite can run. The first
// agent with a run that fits goes, and of its suites whose run fits, the one whose last run on that agent started first, one never run
// there before any, the earlier in bench.suites on a tie, so a suite too large for the room holds no other. A waiting model's run
// takes Claude's turn. judges: each judge agent's room, none while features.judge or scoring.auto is off; the first that fits gets the batch.
export function nextRun(kept: Kept, bench: { agents: { agent: Agent; left: Left | null }[]; suites: BenchSuite[]; room?: Partial<Record<Agent, Left | null>> } | null, judges: { agent: Agent; left: Left | null }[]): Next | null {
  const fits = (left: Left | null, hours: number, used: number | undefined, burnHours = hours): left is Left => left !== null && hours <= left.hours && burnHours * left.b7 <= left.points
    && !(used !== undefined && Math.abs(left.resetsAt - used) < DAY);
  const roomOf = (a: Agent): Left | null => bench?.room?.[a] ?? bench?.agents.find((x) => x.agent === a)?.left ?? null;
  for (const { agent, left } of bench?.agents ?? []) {
    const last = (name: string) => kept.suites[agent]?.[name] ?? 0;
    const hours = (s: BenchSuite) => (s.runs[agent] ?? 0) * BENCH_RUN_HOURS;
    const extras = (s: BenchSuite) => (s.extra?.[agent] ?? []).filter((a) => a !== agent);
    const s = bench?.suites.toSorted((a, b) => last(a.name) - last(b.name)).find((x) => {
      const h = hours(x);
      return h > 0 && fits(left, h, kept.used.bench[agent]) && extras(x).every((a) => fits(roomOf(a), h, undefined, JUDGE_HOURS));
    });
    if (s && left) {
      const until = Math.min(left.resetsAt, ...extras(s).flatMap((a) => { const r = roomOf(a); return r ? [r.resetsAt] : []; }));
      return { kind: 'bench', suite: s.name, agent, model: HOSTS[agent].benchesNewModels ? kept.pending[0] ?? null : null, hours: hours(s), until };
    }
  }
  const judge = judges.find((j) => fits(j.left, JUDGE_HOURS, kept.used.judge[j.agent]));
  return judge?.left ? { kind: 'judge', agent: judge.agent, hours: JUDGE_HOURS, until: judge.left.resetsAt } : null;
}

// kept once next started at now on the room of the 7-day reset resetsAt: its window counts as used, and a bench run's suite as run
// at now.
export function begun(kept: Kept, next: Next, resetsAt: number, now: number): Kept {
  return next.kind === 'bench'
    ? { ...kept, used: { ...kept.used, bench: { ...kept.used.bench, [next.agent]: resetsAt } }, suites: { ...kept.suites, [next.agent]: { ...kept.suites[next.agent], [next.suite]: now } } }
    : { ...kept, used: { ...kept.used, judge: { ...kept.used.judge, [next.agent]: resetsAt } } };
}

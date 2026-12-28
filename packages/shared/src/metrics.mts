// The usage metrics a job's caps count (docs/watcher/start-order.md#stall-and-usage-cap), without I/O. tokens weighs each token by its
// price relative to its model's input price (https://platform.claude.com/docs/en/about-claude/pricing); outputTokens counts output
// tokens alone; minutes counts the run's active time (docs/watcher/start-order.md#active-time). The user config's caps switches each
// one: an off metric stops no job and shows nowhere.
import type { Event, Tokens } from './task-record.mts';

export const METRICS = ['tokens', 'outputTokens', 'minutes'] as const;
export type Metric = (typeof METRICS)[number];
export type Metrics = Partial<Record<Metric, number>>;
// The metrics a job's token rows give (measure).
type TokenMetric = Exclude<Metric, 'minutes'>;
// Each metric's switch in the user config's caps, by default.
export const CAPS: Record<Metric, boolean> = { tokens: true, outputTokens: false, minutes: true };
// The hours of owner, limit and ci waits after which the watcher sets a job aside, the user config's caps.waits by default
// (docs/watcher/start-order.md#wait-limit).
export const WAIT_HOURS = 24;
// Each metric as texts name it.
export const NAMES: Record<Metric, string> = { tokens: 'tokens', outputTokens: 'output tokens', minutes: 'active minutes' };

// A worker's use so far of each metric with a cap in force, against it, as its session shows it; null where there is none or no use was read.
export function meterLine(used: Metrics, caps: Metrics): string | null {
  const parts = METRICS.flatMap((m) => (used[m] === undefined || caps[m] === undefined ? [] : [`${used[m]} of ${caps[m]} ${NAMES[m]}`]));
  return parts.length ? `Used so far: ${parts.join(', ')}` : null;
}
const PART = `[0-9]+ of [0-9]+ (${Object.values(NAMES).join('|')})`;
// What a meterLine matches whole: a worker can write its file, and no other text of it reaches a session.
export const METER_LINE = `Used so far: ${PART}(, ${PART})*`;

// The metrics caps switches on.
export const onOf = (caps: Record<Metric, boolean>): Metric[] => METRICS.filter((m) => caps[m]);

// A cache read's price relative to its model's input price, by the vendors' price pages on 2026-12-28: 0.05 on Opus and Sonnet 5.5 and
// 5.6 and 0.025 on Fable and Mythos 5.1 and 5.2 (https://platform.claude.com/docs/en/about-claude/pricing), 0.05 on gpt-6.2-sol and
// gpt-6.1-terra (https://developers.openai.com/api/docs/pricing) and on Gemini 4 Neon and Gemini Helium
// (https://ai.google.dev/gemini-api/docs/pricing), 0.1 on any other model. An open model's share differs by route, so it counts 0.1 too.
const cacheRead = (model: string) =>
  /(opus|sonnet)-5[-.][56](?!\d)|(gpt-6\.(2-sol|1-terra)|gemini-(4-neon|helium))(?![a-z])/i.test(model) ? 0.05 : /(fable|mythos)-5[-.][12](?!\d)/i.test(model) ? 0.025 : 0.1;

// Each token metric of a job's token rows: tokens counts an input token 1, a cache write 1.25, an output token 5 and a cache read by cacheRead.
export function measure(rows: Tokens[]): Record<TokenMetric, number> {
  return {
    tokens: Math.round(rows.reduce((s, r) => s + r.input_tokens + 1.25 * r.cache_creation_input_tokens + 5 * r.output_tokens + cacheRead(r.model) * r.cache_read_input_tokens, 0)),
    outputTokens: rows.reduce((s, r) => s + r.output_tokens, 0),
  };
}

const STEPS = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8];
// A computed cap rounded up to the next of STEPS times a power of ten: 1.77M is 2M.
export function smooth(n: number): number {
  let k = 1;
  while (k * 10 <= n) k *= 10;
  return Math.round((STEPS.find((s) => s * k >= n) ?? 10) * k);
}

// The q quantile of sorted, interpolated between its two nearest values.
const quantile = (sorted: number[], q: number) => {
  const h = (sorted.length - 1) * q;
  const lo = Math.floor(h);
  return sorted[lo]! + (h - lo) * (sorted[Math.min(lo + 1, sorted.length - 1)]! - sorted[lo]!);
};

// The ends whose runs say nothing of what a whole job of their kind takes: a run that stopped at its usage limit is part of a job, and
// one the watcher stopped at a cap, stalled or out of time did not finish.
const LEFT_OUT: (string | null)[] = ['limit', 'taken', 'capped', 'stalled', 'timed out'];
type Kind = Extract<Event, { event: 'ended' }>['kind'];
// A worker kind's minutes cap: at most MAX_MINUTES, and START_MINUTES (build its own) below 10 ended jobs with active time.
const MAX_MINUTES = 120;
const START_MINUTES = 60;
const START_BUILD_MINUTES = 90;
// A worker kind's stall minutes (stallOf): at least MIN_STALL, and START_STALL below 10 ended jobs with a maxGap.
const MIN_STALL = 30;
const START_STALL = 60;
// The ended jobs of kind whose runs count toward its caps: LEFT_OUT, overridden and waitedOut ones apart (capsOf).
const endsOf = (events: Event[], kind: Kind) => events.flatMap((e) => (e.event === 'ended' && e.kind === kind && !LEFT_OUT.includes(e.outcome) && !e.overridden && !e.waitedOut ? [e] : []));
// The up to last 50 of values above 0, sorted; an event written before a value was recorded has none.
const lastOf = (values: (number | undefined)[]) => values.filter((v): v is number => typeof v === 'number' && v > 0).slice(-50).sort((a, b) => a - b);
// A time in minutes from a kind's history of it: 1.5 times the 99th percentile of values (lastOf), rounded up by smooth, from min to
// max; start below 10 of them.
const timeOf = (values: (number | undefined)[], start: number, min: number, max: number) => {
  const n = lastOf(values);
  return n.length < 10 ? start : Math.min(max, Math.max(min, smooth(1.5 * quantile(n, 0.99))));
};
// The active minutes without progress after which a worker of kind stalls, from its ended jobs' maxGap (timeOf).
export const stallOf = (events: Event[], kind: Kind) => timeOf(endsOf(events, kind).map((e) => e.maxGap), START_STALL, MIN_STALL, Infinity);
// The caps of a job of kind for each metric of on, over the last 50 ended jobs of that kind that give the metric above 0: their token
// metrics where their tokens were read, minutes their active time. A token metric's cap is 1.5 times the interpolated 99th percentile,
// at least 4 times their median, rounded up by smooth; none below 10 of them. The minutes cap is 1.5 times the 99th percentile, rounded
// up by smooth, at most MAX_MINUTES; below 10 of them its start value. A job that ended at a cap, stalled or out of time (LEFT_OUT), under the owner's cap of its task (overridden) or set aside past the wait limit
// (waitedOut), is left out.
export function capsOf(events: Event[], kind: Kind, on: readonly Metric[]): Metrics {
  const ends = endsOf(events, kind);
  const read = ends.flatMap((e) => (Array.isArray(e.tokens) ? [measure(e.tokens)] : []));
  return Object.fromEntries(on.flatMap((m): [Metric, number][] => {
    if (m === 'minutes') return [[m, timeOf(ends.map((e) => e.active), kind === 'build' ? START_BUILD_MINUTES : START_MINUTES, 0, MAX_MINUTES)]];
    const n = lastOf(read.map((r) => r[m]));
    return n.length < 10 ? [] : [[m, smooth(Math.max(1.5 * quantile(n, 0.99), 4 * quantile(n, 0.5)))]];
  }));
}

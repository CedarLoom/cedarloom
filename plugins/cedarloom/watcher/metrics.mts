// The usage metrics a job's caps count (docs/watcher-start-order.md#stall-and-usage-cap), without I/O. tokens weighs each token by its
// price relative to its model's input price (https://platform.claude.com/docs/en/about-claude/pricing); outputTokens counts output
// tokens alone. The user config's caps switches each one: an off metric stops no job and shows nowhere.
import type { Event, Tokens } from './tasks.mts';

export const METRICS = ['tokens', 'outputTokens'] as const;
export type Metric = (typeof METRICS)[number];
export type Metrics = Partial<Record<Metric, number>>;
// Each metric's switch in the user config's caps, by default.
export const CAPS: Record<Metric, boolean> = { tokens: true, outputTokens: false };
// Each metric as texts name it.
export const NAMES: Record<Metric, string> = { tokens: 'tokens', outputTokens: 'output tokens' };

// The metrics caps switches on.
export const onOf = (caps: Record<Metric, boolean>): Metric[] => METRICS.filter((m) => caps[m]);

// A cache read's price relative to its model's input price: 0.05 on Opus 5.5 and Sonnet 5.5, 0.025 on Fable and Mythos 5.1 and 5.2,
// 0.1 on any other model.
const cacheRead = (model: string) => (/(opus|sonnet)-5[-.]5(?!\d)/i.test(model) ? 0.05 : /(fable|mythos)-5[-.][12](?!\d)/i.test(model) ? 0.025 : 0.1);

// Each metric of a job's token rows: tokens counts an input token 1, a cache write 1.25, an output token 5 and a cache read by cacheRead.
export function measure(rows: Tokens[]): Record<Metric, number> {
  return {
    tokens: Math.round(rows.reduce((s, r) => s + r.input_tokens + 1.25 * r.cache_creation_input_tokens + 5 * r.output_tokens + cacheRead(r.model) * r.cache_read_input_tokens, 0)),
    outputTokens: rows.reduce((s, r) => s + r.output_tokens, 0),
  };
}

const STEPS = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8];
const MINUTES = [5, 10, 15, 30, 60, 90, 120];
// A computed cap rounded up to the next of STEPS times a power of ten: 1.77M is 2M.
export function smooth(n: number): number {
  let k = 1;
  while (k * 10 <= n) k *= 10;
  return Math.round((STEPS.find((s) => s * k >= n) ?? 10) * k);
}
// Minutes rounded up to the next of MINUTES, past them to whole hours: 78 is 90.
export const smoothMinutes = (m: number): number => MINUTES.find((s) => s >= m) ?? Math.ceil(m / 60) * 60;

// The q quantile of sorted, interpolated between its two nearest values.
const quantile = (sorted: number[], q: number) => {
  const h = (sorted.length - 1) * q;
  const lo = Math.floor(h);
  return sorted[lo]! + (h - lo) * (sorted[Math.min(lo + 1, sorted.length - 1)]! - sorted[lo]!);
};

// The ends whose runs say nothing of what a whole job of their kind takes: a run that stopped at its usage limit is part of a job, and
// one the watcher stopped at a cap, stalled or out of time did not finish.
const LEFT_OUT: (string | null)[] = ['limit', 'capped', 'stalled', 'timed out'];
type Kind = Extract<Event, { event: 'ended' }>['kind'];
// The caps of a job of kind for each metric of on: 1.5 times the interpolated 99th percentile of the metric over the last 50 ended jobs
// of that kind whose tokens were read and give it above 0, at least 4 times their median, rounded up by smooth; none below 10 of them.
// A job that ended at a cap, stalled or out of time (LEFT_OUT), or under the owner's cap of its task (overridden), is left out.
export function capsOf(events: Event[], kind: Kind, on: readonly Metric[]): Metrics {
  const runs = events.flatMap((e) => (e.event === 'ended' && e.kind === kind && !LEFT_OUT.includes(e.outcome) && !e.overridden && Array.isArray(e.tokens) ? [measure(e.tokens)] : []));
  return Object.fromEntries(on.flatMap((m) => {
    const n = runs.map((r) => r[m]).filter((v) => v > 0).slice(-50).sort((a, b) => a - b);
    return n.length < 10 ? [] : [[m, smooth(Math.max(1.5 * quantile(n, 0.99), 4 * quantile(n, 0.5)))]];
  }));
}

import type { components } from './openapi.d.ts';

/** A call row of `Report`, per repository, kind, name and agent. */
export type Call = components['schemas']['Report']['calls'][number];

/** How the Calls table ranks each kind's rows: most calls first, or most attributed tokens first. */
export type CallSort = 'calls' | 'tokens';

type CallSummary = {
  key: string;
  kind: string;
  name: string;
  agent: string;
  count: number;
  errors: number;
  errorRate: number | null;
  tokens: number | null;
  sessions: number | null;
  lastUsed: string | null;
};

const addOptional = (a: number | null, b: number | null): number | null =>
  a === null && b === null ? null : (a ?? 0) + (b ?? 0);

const latestTime = (a: string | null, b: string | null): string | null => {
  if (a === null) return b;
  if (b === null) return a;
  return b > a ? b : a;
};

const byCalls = (a: CallSummary, b: CallSummary): number => b.count - a.count || (b.tokens ?? -1) - (a.tokens ?? -1);

const byTokens = (a: CallSummary, b: CallSummary): number => {
  if (a.tokens === null && b.tokens !== null) return 1;
  if (a.tokens !== null && b.tokens === null) return -1;
  return (b.tokens ?? 0) - (a.tokens ?? 0) || b.count - a.count;
};

const mergeCall = (total: CallSummary | undefined, call: Call, key: string): CallSummary => {
  const tokens = call.tokens ?? null;
  const sessions = call.sessions ?? null;
  const lastUsed = call.lastUsed ?? null;
  if (total === undefined) {
    return {
      key,
      kind: call.kind,
      name: call.name,
      agent: call.agent,
      count: call.count,
      errors: call.errors,
      errorRate: call.count === 0 ? null : call.errors / call.count,
      tokens,
      sessions,
      lastUsed,
    };
  }
  const count = total.count + call.count;
  const errors = total.errors + call.errors;
  return {
    ...total,
    count,
    errors,
    errorRate: count === 0 ? null : errors / count,
    tokens: addOptional(total.tokens, tokens),
    sessions: addOptional(total.sessions, sessions),
    lastUsed: latestTime(total.lastUsed, lastUsed),
  };
};

/**
 * Sums call rows across repositories by kind, name and agent, computes each row's error rate, ranks each kind by `sort`
 * and keeps at most `top` rows per kind, without the reads of reference files, which the table does not show. Missing optional fields from older reports stay null.
 */
export const summarizeCalls = (calls: readonly Call[], sort: CallSort, top: number): CallSummary[] => {
  const sums = new Map<string, CallSummary>();
  for (const call of calls) {
    if (call.kind === 'reference') continue;
    const key = JSON.stringify([call.kind, call.name, call.agent]);
    sums.set(key, mergeCall(sums.get(key), call, key));
  }
  const byKind = Map.groupBy([...sums.values()].toSorted(sort === 'tokens' ? byTokens : byCalls), ({ kind }) => kind);
  return [...byKind.values()].flatMap((rows) => rows.slice(0, top));
};

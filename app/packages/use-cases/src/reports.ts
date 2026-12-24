import {
  type CostGroups,
  type CostGroupsQuery,
  type CostJobs,
  type Flow,
  flowWaits,
  JobRows,
  MeasureRows,
  Measures,
  type MeasureWindow,
  MergeCosts,
  ReportData,
  type Report,
  ReportGroups,
  TaskRecords,
} from '@cedarloom/core';
import { z } from 'zod';
import { type Exec } from './command-runner.ts';
import type { Opened } from './opened.ts';
import { type RepoScope, scopeFlags, whole } from './command-output.ts';

// Whether the scope counts an item of `repo`, as cedarloom measures does: GitHub names ignore case.
const counts = ({ repos, owners }: RepoScope, repo: string): boolean => {
  const named = repo.toLowerCase();
  return (
    (repos.length === 0 && owners.length === 0) ||
    repos.some((one) => one.toLowerCase() === named) ||
    owners.some((owner) => owner.toLowerCase() === named.split('/')[0])
  );
};

// The distinct repositories of the jobs, in the order of their first job.
const reposOf = (rows: readonly { repo: string }[]): string[] => [...new Set(rows.map(({ repo }) => repo))];

/** What a merged pull request of the scope cost per week, from `cedarloom measures --cost --json`. */
export const mergeCosts = (exec: Exec, scope: RepoScope): Promise<Opened<MergeCosts>> =>
  whole(exec, 'cedarloom', ['measures', '--cost', '--json', ...scopeFlags(scope)], MergeCosts);

/** The jobs that ended in the window, from `cedarloom measures --json --rows`. */
export const costJobs = async (exec: Exec, since: MeasureWindow): Promise<Opened<CostJobs>> => {
  const rows = await whole(exec, 'cedarloom', ['measures', '--json', '--since', since, '--rows'], JobRows);
  return rows.ok ? { ok: true, value: { rows: rows.value } } : rows;
};

// Per UTC day of the measures, the pull requests opened at their push's end, the changes merged and reverted, and the jobs
// that ended, by kind.
const flowDays = (byDay: readonly Measures[], jobs: z.infer<typeof MeasureRows>, tasks: TaskRecords): Flow['days'] =>
  byDay.map(({ merges, reverts, window: { since, until } }) => {
    const within = (time: string): boolean => time >= since && time < until;
    const ended = (kind: string): number => jobs.filter((row) => row.kind === kind && within(row.end)).length;
    return {
      day: since.slice(0, 10),
      opened: tasks.filter(({ phases: { push } }) => push?.end != null && within(push.end)).length,
      merged: merges,
      reverted: reverts,
      jobs: { build: ended('build'), fix: ended('fix'), 'follow-up': ended('follow-up'), conflict: ended('conflict') },
    };
  });

/**
 * The flow of a window for the scope from `cedarloom measures --json --since <window>`, alone, `--by day` and `--rows`, and
 * from `cedarloom tasks --json`: a pull request opened at its push's end, a job counted on the UTC day of its end, task
 * hours by cause and the five longest waits where tasks carry `waits`, and the repositories of the jobs.
 */
export const flow = async (exec: Exec, window: MeasureWindow, scope: RepoScope): Promise<Opened<Flow>> => {
  const measures = ['measures', '--json', '--since', window];
  const [total, byDay, rows, tasks] = await Promise.all([
    whole(exec, 'cedarloom', [...measures, ...scopeFlags(scope)], Measures),
    whole(exec, 'cedarloom', [...measures, '--by', 'day', ...scopeFlags(scope)], z.array(Measures)),
    whole(exec, 'cedarloom', [...measures, '--rows'], MeasureRows),
    whole(exec, 'cedarloom', ['tasks', '--json'], TaskRecords),
  ]);
  if (!total.ok) return total;
  if (!byDay.ok) return byDay;
  if (!rows.ok) return rows;
  if (!tasks.ok) return tasks;
  const jobs = rows.value.filter(({ repo }) => counts(scope, repo));
  const scoped = tasks.value.filter(({ repo }) => counts(scope, repo));
  const days = flowDays(byDay.value, jobs, scoped);
  // cedarloom prints 0 for a measure without a change it rests on; the view shows none there.
  const { merges, medianHours: hours, ownerTouchesPerMerge, fixedAfterRate, runs, heldByReason } = total.value;
  const merged = (value: number): number | null => (merges === 0 ? null : value);
  const owned = (value: number): number | null => (runs.withOwner === 0 ? null : value);
  const medianHours = {
    claimToPr: merged(hours.claimToPr),
    prToOwner: owned(hours.prToOwner),
    ownerToMerge: owned(hours.ownerToMerge),
    claimToMerge: merged(hours.claimToMerge),
  };
  const waits = flowWaits(
    scoped,
    byDay.value.map(({ window: span }) => span),
  );
  const repos = reposOf(rows.value);
  return {
    ok: true,
    value: {
      medianHours,
      ownerTouchesPerMerge: merged(ownerTouchesPerMerge),
      fixedAfterRate: merged(fixedAfterRate),
      heldByReason,
      bots: Object.entries(total.value.addressedRate).map(([bot, { threads, rate }]) => ({ bot, threads, rate })),
      roundGate: { threads: total.value.roundGate.threads, wouldSkipShare: total.value.roundGate.wouldSkipShare },
      days,
      ...(waits === undefined ? {} : { waits }),
      repos,
    },
  };
};

// Per key, the first row of the rows with that key and the sums of `add` over them.
const summed = <R>(
  rows: readonly R[],
  key: (row: R) => string,
  add: (row: R) => number[],
): { row: R; sums: number[] }[] => {
  const groups = new Map<string, { row: R; sums: number[] }>();
  for (const row of rows) {
    const values = add(row);
    const group = groups.get(key(row));
    if (group === undefined) groups.set(key(row), { row, sums: values });
    else group.sums = group.sums.map((value, index) => value + (values[index] ?? 0));
  }
  return [...groups.values()];
};

type UsageGroup = {
  row: ReportData['scan']['usage'][number];
  count: number;
  errors: number;
  repeats: number;
  sessions: Set<string>;
  days: Map<string, { count: number; errors: number }>;
};

const callTokens = (call: ReportData['scan']['calls'][number]): number =>
  call.input_tokens + call.output_tokens + call.cache_creation_input_tokens;

const usageGroups = (usage: ReportData['scan']['usage']): Map<string, UsageGroup> => {
  const groups = new Map<string, UsageGroup>();
  for (const row of usage) {
    const key = JSON.stringify([row.repo, row.kind, row.name, row.agent]);
    const group = groups.get(key) ?? {
      row,
      count: 0,
      errors: 0,
      repeats: 0,
      sessions: new Set<string>(),
      days: new Map(),
    };
    group.count += row.count;
    group.errors += row.errors;
    group.repeats += row.repeats ?? 0;
    group.sessions.add(row.session);
    const day = group.days.get(row.day) ?? { count: 0, errors: 0 };
    day.count += row.count;
    day.errors += row.errors;
    group.days.set(row.day, day);
    groups.set(key, group);
  }
  return groups;
};

// Per repository and call: totals, distinct sessions, repeats, daily counts and (when scan.calls holds the call) attributed tokens and last use.
const callSummaries = (scan: ReportData['scan']): Report['calls'] => {
  const byKey = new Map(
    scan.calls.map((call) => [JSON.stringify([call.repo, call.kind, call.name, call.agent]), call] as const),
  );
  const rows: Report['calls'] = [...usageGroups(scan.usage).entries()].map(([key, group]) => {
    const { repo, kind, name, agent } = group.row;
    const extra = byKey.get(key);
    byKey.delete(key);
    return {
      repo,
      kind,
      name,
      agent,
      count: group.count,
      errors: group.errors,
      sessions: extra?.sessions ?? group.sessions.size,
      repeats: group.repeats,
      days: [...group.days.entries()]
        .toSorted(([a], [b]) => a.localeCompare(b))
        .map(([day, { count: c, errors: e }]) => ({ day, count: c, errors: e })),
      tokens: extra === undefined ? null : callTokens(extra),
      lastUsed: extra?.last_used ?? null,
    };
  });
  for (const extra of byKey.values()) {
    rows.push({
      repo: extra.repo,
      kind: extra.kind,
      name: extra.name,
      agent: extra.agent,
      count: extra.count,
      errors: extra.errors,
      sessions: extra.sessions,
      repeats: 0,
      days: [],
      tokens: callTokens(extra),
      lastUsed: extra.last_used,
    });
  }
  return rows;
};

/**
 * The Usage report view of a window from `cedarloom report --json --since <window>`: the scan's rows summed per repository, the
 * tasks of the window itself, and the held starts and mishap causes, each cause with the times it was seen in the window.
 */
export const report = async (exec: Exec, window: MeasureWindow): Promise<Opened<Report>> => {
  const read = await whole(exec, 'cedarloom', ['report', '--json', '--since', window], ReportData);
  if (!read.ok) return read;
  const { scan, mishaps, tasks, held } = read.value;
  const sessions = new Map<string | null, Set<string>>();
  for (const { repo, session } of [...scan.usage, ...scan.tokens]) {
    sessions.set(repo, (sessions.get(repo) ?? new Set()).add(session));
  }
  // JSON keys, since a repository may be null.
  const tokens = summed(
    scan.tokens,
    ({ repo, day, model }) => JSON.stringify([repo, day, model]),
    (row) => [row.input_tokens + row.output_tokens + row.cache_creation_input_tokens],
  );
  const from = scan.since?.slice(0, 10) ?? '';
  return {
    ok: true,
    value: {
      sessions: [...sessions].map(([repo, ids]) => ({ repo, sessions: ids.size })),
      tokens: tokens.map(({ row: { repo, day, model }, sums: [sum = 0] }) => ({ repo, day, model, tokens: sum })),
      calls: callSummaries(scan),
      tasks: tasks.filter(({ before }) => !before).map(({ before: _before, ...task }) => task),
      held,
      mishaps: mishaps.causes.map(({ slug, kind, status, seen }) => ({
        cause: slug,
        kind,
        status,
        seen: seen.filter((day) => day >= from).length,
      })),
    },
  };
};

/** What each plugin, skill, subagent, MCP server, model or account took in a window, from `cedarloom report --json --since <window> --by <group>`. */
export const costGroups = async (exec: Exec, { since, by }: CostGroupsQuery): Promise<Opened<CostGroups>> => {
  const read = await whole(exec, 'cedarloom', ['report', '--json', '--since', since, '--by', by], ReportGroups);
  if (!read.ok) return read;
  const groups = read.value.scan.groups.map((group) => ({
    name: group.name,
    tokens: group.input_tokens + group.output_tokens + group.cache_creation_input_tokens,
    cacheReads: group.cache_read_input_tokens,
    wallMs: group.wall_ms,
    costUsd: group.cost_usd,
    unpricedTokens: group.unpriced_tokens,
    estimated: group.estimated,
  }));
  return { ok: true, value: { groups } };
};

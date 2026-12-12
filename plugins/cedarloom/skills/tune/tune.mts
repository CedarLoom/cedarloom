// The plan's measures of one window, as JSON, from the watcher's tasks.jsonl and watcher.log (docs/monitor.md#tune-measures). Reads
// only; every measure but the window's two times is a number or an object of numbers, 0 where the window holds nothing to measure.
// Usage: node tune.mts [--since <n>m|h|d | <date>] [--until <n>m|h|d | <date>]   (default: the last 7 days)
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { holds } from '../../watcher/log.mts';
import { fold, read, rounds, since, tasksFile, total, type Event } from '../../watcher/tasks.mts';

const HOUR = 3_600_000;
const round = (n: number, digits: number) => Math.round(n * 10 ** digits) / 10 ** digits;
const median = (n: number[]) => {
  if (!n.length) return 0;
  const s = n.toSorted((a, b) => a - b);
  return (s[(s.length - 1) >> 1]! + s[s.length >> 1]!) / 2;
};
const hours = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / HOUR;

// The measures of the tasks that ended and the jobs that ended in [from, until), and of the starts the log held then. A job counts
// whatever its outcome: a failed, stopped or conflict job's tokens are part of what a merged change costs.
function measures(events: Event[], log: string, from: string, until: string) {
  const inWindow = (t: string | null) => t !== null && t >= from && t < until;
  const tasks = fold(events);
  const ended = tasks.filter((t) => t.outcome !== null && t.outcome !== 'limit' && inWindow(t.end));
  const merged = ended.filter((t) => t.outcome === 'merged');
  const jobs = tasks.flatMap((t) => t.jobs).filter((j) => inWindow(j.end));
  const byHost: Record<string, number> = {};
  for (const r of jobs.flatMap((j) => j.tokens ?? [])) byHost[r.host] = (byHost[r.host] ?? 0) + total([r])!;
  const spent = Object.values(byHost).reduce((s, n) => s + n, 0);
  const perMerge = (n: number) => (merged.length ? Math.round(n / merged.length) : 0);
  // A merged change's first try: one build or fix worker and no follow-up or conflict round. A run that stopped at its usage limit is
  // part of the job that continues it, not a worker of its own.
  const firstTry = merged.filter((t) => rounds(t) === 0 && t.jobs.filter((j) => (j.kind === 'build' || j.kind === 'fix') && j.outcome !== 'limit').length === 1);
  const held = holds(log).filter((h) => inWindow(h.at));
  const heldByReason: Record<string, number> = {};
  for (const h of held) heldByReason[h.kind] = (heldByReason[h.kind] ?? 0) + 1;
  // Per merged change, from its claim (else its start) to its pull request, the pull request to the owner's first phase, that phase to
  // the merge (both over the changes with an owner phase) and the claim to the merge.
  const claim = (t: (typeof merged)[number]) => t.phases.claimed?.start ?? t.start;
  const owned = merged.filter((t) => t.phases.owner.length);
  return {
    tokensPerMerge: perMerge(spent),
    tokensPerMergeByHost: Object.fromEntries(Object.entries(byHost).sort(([a], [b]) => a.localeCompare(b)).map(([h, n]) => [h, perMerge(n)])),
    merges: merged.length,
    mergesPerDay: round(merged.length / (hours(from, until) / 24), 2),
    firstTryRate: ended.length ? round(firstTry.length / ended.length, 3) : 0,
    ownerStops: jobs.filter((j) => j.outcome === 'stopped').length,
    heldStarts: held.length,
    heldByReason,
    medianHours: {
      claimToPr: round(median(merged.map((t) => hours(claim(t), t.phases.push!.end!))), 2),
      prToOwner: round(median(owned.map((t) => hours(t.phases.push!.end!, t.phases.owner[0]!.start))), 2),
      ownerToMerge: round(median(owned.map((t) => hours(t.phases.owner[0]!.start, t.end!))), 2),
      claimToMerge: round(median(merged.map((t) => hours(claim(t), t.end!))), 2),
    },
    ownerTouchesPerMerge: merged.length ? round(merged.reduce((s, t) => s + t.phases.owner.length + t.counts.questions, 0) / merged.length, 2) : 0,
    runs: { tasks: ended.length, jobs: jobs.length, tokensUnread: jobs.filter((j) => !j.tokens).length, withOwner: owned.length },
    window: { since: from, until },
  };
}

function main(args: string[]) {
  const { values } = parseArgs({ args, options: { since: { type: 'string' }, until: { type: 'string' } } });
  const from = since(values.since ?? '7d');
  const until = values.until === undefined ? new Date().toISOString() : since(values.until);
  if (from >= until) throw new Error(`--since ${from} is not before --until ${until}`);
  const file = tasksFile();
  let log = '';
  try { log = readFileSync(join(dirname(file), 'watcher.log'), 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  console.log(JSON.stringify(measures(read(file), log, from, until), null, 2));
}

try { main(process.argv.slice(2)); } catch (e) {
  console.error(`tune: ${(e as Error).message}`);
  process.exitCode = 1;
}

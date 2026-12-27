// The usage report's data: runs the usage scan and the mishap list as JSON and prints them with the watcher's tasks and held starts
// as one JSON document.
// Usage: node report.mts [--since <period>] [--agent <agent>] [--project <name>] [--by <group>] [--ccusage <file>] [--hash-projects] | --help
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { aheadRunner, hosted } from '@cedarloom/providers/registry';
import type { Run } from '@cedarloom/contracts/tracker';
import { hookSettings, resolveConfig, USAGE_REPO } from '@cedarloom/config/config';
import { skillScript } from '@cedarloom/shared/skills';
import { stateFolder } from '@cedarloom/shared/state';
import { holds, readLog } from '@cedarloom/shared/log';
import { rounds } from '@cedarloom/shared/task-filters';
import { fold, hoursToMerge, medians, read, score, shares, tokensKnown, type Shares } from '@cedarloom/watcher/tasks';
import { endedInQueue, total, type Tokens } from '@cedarloom/shared/task-record';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';

const HELP = `Usage report data: the usage scan, the mishap log, the watcher's tasks and held starts as one JSON document.

node report.mts [--since <period>] [--agent <agent>] [--project <name>] [--by <group>] [--ccusage <file>] [--hash-projects]
  The options are those of scan.mts. It prints {"scan", "mishaps", "tasks", "held"}: only what scan.mts --json and
  mishap.mts list --json print, the watcher's finished tasks: per task its day, outcome, repository, score, hours to merge
  and from the ready label to the merge, rounds to merge, phase shares, model, agent, tokens per agent and model, work class,
  issue and pull request; and the watcher log's held starts per reason. The ready label's time comes from GitHub through gh, one read per merged issue, four at
  once, for at most 2 minutes; a failed read ends the reads. Each time read is kept in report-ready.json in the state folder and not read
  again. With --by nothing is read, and only the times kept are given.`;

const here = fileURLToPath(new URL('.', import.meta.url));
// A repository name in lower case with --hash-projects: the first 12 hex digits of its SHA-256, as the scan hashes one.
const hashed = (repo: string) => createHash('sha256').update(repo).digest('hex').slice(0, 12);

// One of the plugin's scripts with --json output, as a value, its warnings passed on; its refusal ends this script with its message and exit code.
function json(script: string, args: string[]): unknown {
  const r = spawnSync(process.execPath, [join(here, script), ...args], { encoding: 'utf8', maxBuffer: 1 << 30, timeout: 600_000, killSignal: 'SIGKILL', windowsHide: true });
  if (r.error) {
    console.error(`report: ${script}: ${r.error.message}`);
    process.exit(1);
  }
  process.stderr.write(r.stderr);
  if (r.status !== 0) process.exit(r.status ?? 1);
  return JSON.parse(r.stdout);
}

// A finished task of the watcher in the data: the day of its end, whether it ended in the period before, its outcome, repository (null
// when it is no repository name, hashed as the scan hashes it with --hash-projects), score, hours to merge, rounds, phase shares, the
// model and the agent with its most tokens (the agent of its first worker where no tokens are known), its tokens per agent and model
// (input, output and cache writes; null unless each worker's are known), hours from the ready label to the merge (lead), its work
// class, issue and pull request; no other field reaches the data.
type Row = { day: string; before: boolean; outcome: string; repo: string | null; score: number; hours: number | null; lead: number | null; rounds: number; shares: Shares; model: string | null; agent: string | null; tokens: Spent[] | null; work: 'issue' | 'fix' | 'follow-up'; issue: number | null; pr: number | null };
type Spent = { agent: string; model: string; tokens: number };
// The reads of the ready label: for the tasks of agent (all with undefined), until the time given by until (ms), none where it is null; known
// holds the times read before, by repository, issue and merge time, and takes each new one.
type Reads = { agent: string | undefined; until: number | null; known: Map<string, string | null> };
// A merged issue whose ready label's time is not known yet; key: its place in known.
type Unread = { key: string; repo: string; issue: number; merged: string };

// The key of rows with the most tokens, null without tokens.
function most(rows: Tokens[], key: (r: Tokens) => string): string | null {
  const sums = new Map<string, number>();
  for (const r of rows) sums.set(key(r), (sums.get(key(r)) ?? 0) + r.input_tokens + r.output_tokens + r.cache_creation_input_tokens);
  return [...sums].filter(([, n]) => n > 0).sort(([, a], [, b]) => b - a)[0]?.[0] ?? null;
}

// The rows' tokens summed per agent and model.
function spentOf(rows: Tokens[]): Spent[] {
  const sums = new Map<string, Spent>();
  for (const r of rows) {
    const k = `${r.agent}\0${r.model}`;
    sums.set(k, { agent: r.agent, model: r.model, tokens: (sums.get(k)?.tokens ?? 0) + total([r])! });
  }
  return [...sums.values()];
}

// The label and providers of a repository, resolved once.
const configs = new Map<string, { label: string; providers: ReturnType<typeof resolveConfig>['providers'] }>();
const configOf = (repo: string) => {
  let cfg = configs.get(repo);
  if (!cfg) {
    const resolved = resolveConfig({ project: null, repo, skipProject: true });
    cfg = { label: resolved.labels.ready.toLowerCase(), providers: resolved.providers };
    configs.set(repo, cfg);
  }
  return cfg;
};
// The time the issue last got its label before the merge, null without one, from its label events, read through the issue provider.
const readyAt = ({ repo, issue, merged }: Unread, run: Run): string | null => {
  const cfg = configOf(repo);
  const events = hosted(cfg.providers, run).issues.events(repo, issue, false);
  return events.filter((e) => e.event === 'labeled' && e.label?.toLowerCase() === cfg.label && Date.parse(e.at) <= Date.parse(merged)).map((e) => e.at).sort().at(-1) ?? null;
};
// The first line of gh's error output, else of the error.
const why = (e: unknown) => ((e as { stderr?: unknown }).stderr ? String((e as { stderr: unknown }).stderr).trim() : '').split('\n')[0] || (e instanceof Error ? e.message.split('\n')[0] : String(e));

// Reads the ready label's time of each of unread into known until the given time, those on GitHub four at once; the first failed read ends
// the reads. Gives why some were not read, '' where all were.
function readReady(unread: Unread[], known: Reads['known'], until: number): string {
  let stop = '';
  const run = aheadRunner(() => {
    const left = until - Date.now();
    if (stop || left <= 0) throw new Error('the reads ran out of time');
    return { timeout: Math.min(left, 30_000), maxBuffer: 1 << 20 };
  });
  const read = (u: Unread) => { known.set(u.key, readyAt(u, run)); };
  const failed = (u: Unread, e: unknown) => { stop ||= `${u.repo}#${u.issue}: ${why(e)}`; };
  const onGithub = ({ repo }: Unread) => { try { return configOf(repo).providers.issues === 'github'; } catch { return false; } };
  const asks = unread.filter(onGithub).map((u) => {
    // The first try only asks for the read; the next has its answer.
    let asked = false;
    return { repo: u.repo, reads: () => { try { read(u); } catch (e) { if (asked) failed(u, e); asked = true; } } };
  });
  try { run.ahead.read(asks); } catch { run.ahead.clear(); }
  // Those of other providers, and what a slow answer left out.
  for (const u of unread) {
    if (known.has(u.key)) continue;
    if (until <= Date.now()) stop ||= 'the reads ran out of time';
    if (stop) break;
    try { read(u); } catch (e) { failed(u, e); }
  }
  return stop;
}

// The watcher's tasks (watcher/tasks.jsonl) that ended from the start of the period before since (an ISO time; as long as since to
// now) to today, so a view can compare the two; with since null, all, none before; one that ended in the queue has no row. reads gets each merged issue's ready label
// time; the lead of one not read is null, and a warning counts those.
function tasks(file: string, since: string | null, hash: boolean, reads: Reads): Row[] {
  const now = new Date().toISOString();
  const from = since ? new Date(2 * Date.parse(since) - Date.parse(now)).toISOString() : '';
  const all = fold(read(file));
  const kinds = medians(all);
  const { scores } = hookSettings().features;
  const ended = all.flatMap((t) => {
    // A clock that ran ahead can write an end after today.
    if (!t.end || !t.outcome || endedInQueue(t) || t.end.slice(0, 10) > now.slice(0, 10) || t.end < from) return [];
    // In lower case, as the scan names a repository.
    const named = USAGE_REPO.test(t.repo) ? t.repo.toLowerCase() : '';
    const repo = named && hash ? hashed(named) : named;
    const spent = t.jobs.flatMap((j) => j.tokens ?? []);
    const agent = most(spent, (r) => r.agent) ?? t.jobs.toSorted((a, b) => a.start.localeCompare(b.start)).find((j) => j.agent)?.agent ?? null;
    // A local/ repository has no issues on GitHub; a task --agent leaves out needs no read.
    const labelled = t.outcome === 'merged' && t.issue !== null && named && !named.startsWith('local/') && (reads.agent === undefined || agent === reads.agent)
      ? { key: `${named}#${t.issue}@${t.end}`, repo: named, issue: t.issue, merged: t.end } : null;
    return [{ t, end: t.end, outcome: t.outcome, repo, spent, agent, labelled }];
  });
  if (reads.until !== null) {
    const unread = ended.flatMap(({ labelled: l }) => (l && !reads.known.has(l.key) ? [l] : []));
    const stop = readReady(unread, reads.known, reads.until);
    if (stop) console.error(`report: the ready label of ${unread.filter((u) => !reads.known.has(u.key)).length} merged issues not read, their hours from ready to merge left out: ${stop}`);
  }
  return ended.map(({ t, end, outcome, repo, spent, agent, labelled }): Row => {
    const ready = labelled && reads.known.get(labelled.key);
    return {
      day: end.slice(0, 10), before: since !== null && end < since, outcome, repo: repo || null, score: score(t, kinds, scores)!, hours: hoursToMerge(t),
      lead: ready ? (Date.parse(end) - Date.parse(ready)) / 3_600_000 : null, rounds: rounds(t), shares: shares(t, now),
      model: most(spent, (r) => r.model), agent, tokens: tokensKnown(t) ? spentOf(spent) : null,
      // A fix job's records (kind fix) can carry its owner issue: its fix decides.
      work: t.jobs.some((j) => j.kind === 'fix') ? 'fix' : t.issue !== null ? 'issue' : 'follow-up', issue: t.issue, pr: t.pr,
    };
  }).sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
}

// The starts the watcher log (watcher.log and its parts in dir) holds as held since the given time (null: all), counted per reason class. The watcher
// logs a held start again each time its text changes, so a start counts once until its class changes or another line about it ends
// the hold. A log that cannot be read leaves the counts empty with a warning.
function held(dir: string, since: string | null): { reason: string; count: number }[] {
  let text = '';
  try { text = readLog(dir, since); } catch (e) { console.error(`report: the watcher log in ${dir} not read, no held starts shown: ${why(e)}`); }
  const counts = new Map<string, number>();
  for (const { at, kind } of holds(text)) if (!since || at >= since) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  return [...counts].sort(([a], [b]) => (a < b ? -1 : 1)).map(([reason, count]) => ({ reason, count }));
}

// The ready label times read before (report-ready.json in the state folder), by repository, issue and merge time: a merged issue's
// label events before its merge stay as they are, so each is read from GitHub once. A file that cannot be read starts empty, with
// a warning unless it is missing.
function readyTimes(file: string): Map<string, string | null> {
  let saved: unknown = {};
  try { saved = JSON.parse(readFileSync(file, 'utf8')); } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') console.error(`report: ${file} not read, the ready labels are read again: ${why(e)}`);
  }
  const entries = saved !== null && typeof saved === 'object' && !Array.isArray(saved) ? Object.entries(saved) : [];
  return new Map(entries.filter((e): e is [string, string | null] => e[1] === null || typeof e[1] === 'string'));
}

function report(args: string[]) {
  // parseArgs refuses an unknown option before any scan runs; the values pass on to scan.mts as given.
  const { values } = parseArgs({ args, options: { since: { type: 'string' }, agent: { type: 'string' }, project: { type: 'string' }, by: { type: 'string' }, ccusage: { type: 'string' }, 'hash-projects': { type: 'boolean' } } });
  const scan = json('scan.mts', ['--json', ...args]) as { since: string | null };
  const dir = stateFolder();
  const readyFile = join(dir, 'report-ready.json');
  const known = readyTimes(readyFile);
  const before = known.size;
  const rows = tasks(join(dir, 'watcher', 'tasks.jsonl'), scan.since, values['hash-projects'] === true, { agent: values.agent, until: values.by === undefined ? Date.now() + 120_000 : null, known });
  if (known.size > before) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileAtomic(readyFile, JSON.stringify(Object.fromEntries(known)));
  }
  // The mishap log is the skills package's: without its script the report holds an empty log, and a warning says why.
  const noLog = skillScript('kaizen', 'mishap.mts') === null;
  if (noLog) console.error('report: no mishap.mts of the kaizen skill: install the cedarloom-skills plugin to include the mishap log');
  const mishaps = (noLog ? { schema_version: 1, causes: [] } : json('../../shared/src/skill-run.mts', ['kaizen', 'mishap.mts', 'list', '--json'])) as { causes: { places: { repo: string | null }[] }[] };
  if (values['hash-projects']) for (const place of mishaps.causes.flatMap((c) => c.places)) place.repo &&= hashed(place.repo);
  // --agent keeps the tasks with their most tokens on that agent.
  const data = JSON.stringify({ scan, mishaps, tasks: values.agent === undefined ? rows : rows.filter((r) => r.agent === values.agent), held: held(join(dir, 'watcher'), scan.since) });
  process.stdout.write(`${data}\n`);
}

const args = process.argv.slice(2);
try {
  if (args.includes('--help')) console.log(HELP);
  else report(args);
} catch (error) {
  if (!(error instanceof TypeError && 'code' in error)) throw error;
  console.error(`report: ${error.message}`);
  process.exitCode = 1;
}

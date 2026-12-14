// The usage report page: runs the usage scan and the mishap list as JSON and writes one HTML page with their charts, the chart
// libraries and the data inlined, so it opens offline from the file.
// Usage: node report.mts [--since <period>] [--host <host>] [--project <name>] [--hash-projects] [--json] | --help
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { program } from './adapter/plain.mts';
import { hookSettings, resolveConfig, USAGE_REPO } from './skills/workflow/config.mts';
import { holds } from './watcher/log.mts';
import { fold, hoursToMerge, medians, read, rounds, score, shares, tokensKnown, total, type Shares, type Tokens } from './watcher/tasks.mts';

const HELP = `Usage report page: charts of the usage scan, the mishap log and the watcher's tasks in \${XDG_STATE_HOME:-~/.local/state}/cedarloom/report.html.

node report.mts [--since <period>] [--host <host>] [--project <name>] [--hash-projects] [--json]
  The options are those of scan.mts. --json prints the page's data as one JSON document, {"scan", "mishaps", "tasks", "held"}, and
  writes no page. The page holds only what scan.mts --json and mishap.mts list --json print, the
  watcher's finished tasks: per task its day, outcome, repository, score, hours to merge and from the ready label to the merge,
  rounds to merge, phase shares, model, host, tokens per host and model, work class, issue and pull request; and the watcher
  log's held starts per reason. The ready label's time comes from GitHub through gh, one read per merged issue, for at most
  2 minutes; a failed read ends the reads. Each time read is kept in report-ready.json beside the page and not read again.`;

const here = fileURLToPath(new URL('.', import.meta.url));
// A repository name in lower case with --hash-projects: the first 12 hex digits of its SHA-256, as the scan hashes one.
const hashed = (repo: string) => createHash('sha256').update(repo).digest('hex').slice(0, 12);

// One of the plugin's scripts with --json output, as a value; its refusal ends this script with its message and exit code.
function json(script: string, args: string[]): unknown {
  const r = spawnSync(process.execPath, [join(here, script), ...args], { encoding: 'utf8', maxBuffer: 1 << 30, timeout: 600_000, killSignal: 'SIGKILL', windowsHide: true });
  if (r.error) {
    console.error(`report: ${script}: ${r.error.message}`);
    process.exit(1);
  }
  if (r.status !== 0) {
    process.stderr.write(r.stderr);
    process.exit(r.status ?? 1);
  }
  return JSON.parse(r.stdout);
}

// A finished task of the watcher on the page: the day of its end, whether it ended in the period before, its outcome, repository (null
// when it is no repository name, hashed as the scan hashes it with --hash-projects), score, hours to merge, rounds, phase shares, the
// model and the host with its most tokens (the host of its first worker where no tokens are known), its tokens per host and model
// (input, output and cache writes; null unless each worker's are known), hours from the ready label to the merge (lead), its work
// class, issue and pull request; no other field reaches the page.
type Row = { day: string; before: boolean; outcome: string; repo: string | null; score: number; hours: number | null; lead: number | null; rounds: number; shares: Shares; model: string | null; host: string | null; tokens: Spent[] | null; work: 'issue' | 'fix' | 'follow-up'; issue: number | null; pr: number | null };
type Spent = { host: string; model: string; tokens: number };
// The time the issue last got its label before the merge, null without one, read within ms; throws when GitHub cannot be read in time.
type ReadyAt = (repo: string, issue: number, merged: string, ms: number) => string | null;
// The page's reads of the ready label: ready, for the tasks of host (all with undefined), until the time given by until (ms); known
// holds the times read before, by repository, issue and merge time, and takes each new one.
type Reads = { ready: ReadyAt; host: string | undefined; until: number; known: Map<string, string | null> };

// The key of rows with the most tokens, null without tokens.
function most(rows: Tokens[], key: (r: Tokens) => string): string | null {
  const sums = new Map<string, number>();
  for (const r of rows) sums.set(key(r), (sums.get(key(r)) ?? 0) + r.input_tokens + r.output_tokens + r.cache_creation_input_tokens);
  return [...sums].filter(([, n]) => n > 0).sort(([, a], [, b]) => b - a)[0]?.[0] ?? null;
}

// The rows' tokens summed per host and model.
function spentOf(rows: Tokens[]): Spent[] {
  const sums = new Map<string, Spent>();
  for (const r of rows) {
    const k = `${r.host}\0${r.model}`;
    sums.set(k, { host: r.host, model: r.model, tokens: (sums.get(k)?.tokens ?? 0) + total([r])! });
  }
  return [...sums.values()];
}

// The ready label's time from the issue's label events, read with gh; the label is the repository's readyIssues.label of this
// machine, resolved once per repository.
const labels = new Map<string, string>();
const readyAt: ReadyAt = (repo, issue, merged, ms) => {
  const label = labels.get(repo) ?? labels.set(repo, resolveConfig({ project: null, repo, skipProject: true }).readyIssues.label.toLowerCase()).get(repo)!;
  const out = execFileSync(program('gh'), ['api', '--paginate', `repos/${repo}/issues/${issue}/events`, '--jq', '.[] | select(.event == "labeled") | [(.label.name // ""), .created_at] | @tsv'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: ms, killSignal: 'SIGKILL', windowsHide: true });
  return out.split('\n').map((l) => l.split('\t')).filter(([name, at]) => name?.toLowerCase() === label && at && Date.parse(at) <= Date.parse(merged)).map(([, at]) => at!).sort().at(-1) ?? null;
};
// The first line of gh's error output, else of the error.
const why = (e: unknown) => ((e as { stderr?: unknown }).stderr ? String((e as { stderr: unknown }).stderr).trim() : '').split('\n')[0] || (e instanceof Error ? e.message.split('\n')[0] : String(e));

// The watcher's tasks (watcher/tasks.jsonl) that ended from the start of the period before since (an ISO time; as long as since to
// now) to today, so the page compares the two; with since null, all, none before. reads gets a merged issue's ready label time, once
// per task; after the first failed read and past its time, the lead is null, and a warning names the unread.
function tasks(file: string, since: string | null, hash: boolean, reads: Reads): Row[] {
  const now = new Date().toISOString();
  const from = since ? new Date(2 * Date.parse(since) - Date.parse(now)).toISOString() : '';
  let unread = 0, stop = '';
  const all = fold(read(file));
  const kinds = medians(all);
  const { scores } = hookSettings().features;
  const rows = all.flatMap((t): Row[] => {
    // A clock that ran ahead can write an end after today.
    if (!t.end || !t.outcome || t.end.slice(0, 10) > now.slice(0, 10) || t.end < from) return [];
    // In lower case, as the scan names a repository.
    const named = USAGE_REPO.test(t.repo) ? t.repo.toLowerCase() : '';
    const repo = named && hash ? hashed(named) : named;
    const spent = t.jobs.flatMap((j) => j.tokens ?? []);
    const host = most(spent, (r) => r.host) ?? t.jobs.toSorted((a, b) => a.start.localeCompare(b.start)).find((j) => j.host)?.host ?? null;
    let labelled: string | null = null;
    // A local/ repository has no issues on GitHub; a task --host leaves out needs no read.
    if (t.outcome === 'merged' && t.issue !== null && named && !named.startsWith('local/') && (reads.host === undefined || host === reads.host)) {
      const key = `${named}#${t.issue}@${t.end}`;
      if (reads.known.has(key)) labelled = reads.known.get(key) ?? null;
      else {
        const left = reads.until - Date.now();
        if (!stop && left <= 0) stop = 'the reads ran out of time';
        if (stop) unread += 1;
        else try { labelled = reads.ready(named, t.issue, t.end, Math.min(left, 30_000)); reads.known.set(key, labelled); } catch (e) { unread += 1; stop = `${named}#${t.issue}: ${why(e)}`; }
      }
    }
    return [{
      day: t.end.slice(0, 10), before: since !== null && t.end < since, outcome: t.outcome, repo: repo || null, score: score(t, kinds, scores)!, hours: hoursToMerge(t),
      lead: labelled === null ? null : (Date.parse(t.end) - Date.parse(labelled)) / 3_600_000, rounds: rounds(t), shares: shares(t, now),
      model: most(spent, (r) => r.model), host, tokens: tokensKnown(t) ? spentOf(spent) : null,
      // A red branch's or an alert's fix worker can carry its owner issue: its fix decides.
      work: t.jobs.some((j) => j.kind === 'fix') ? 'fix' : t.issue !== null ? 'issue' : 'follow-up', issue: t.issue, pr: t.pr,
    }];
  }).sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  if (unread) console.error(`report: the ready label of ${unread} merged issues not read, their hours from ready to merge left out: ${stop}`);
  return rows;
}

// The starts the watcher log (watcher/watcher.log) holds as held since the given time (null: all), counted per reason class. The watcher
// logs a held start again each time its text changes, so a start counts once until its class changes or another line about it ends
// the hold. A log that cannot be read leaves the counts empty with a warning.
function held(file: string, since: string | null): { reason: string; count: number }[] {
  let text = '';
  try { text = readFileSync(file, 'utf8'); } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') console.error(`report: ${file} not read, no held starts shown: ${why(e)}`);
  }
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
  const { values } = parseArgs({ args, options: { since: { type: 'string' }, host: { type: 'string' }, project: { type: 'string' }, 'hash-projects': { type: 'boolean' }, json: { type: 'boolean' } } });
  const scan = json('scan.mts', ['--json', ...args.filter((a) => a !== '--json')]) as { since: string | null };
  const state = process.env['XDG_STATE_HOME'];
  const dir = join(state && isAbsolute(state) ? state : join(homedir(), '.local/state'), 'cedarloom');
  const readyFile = join(dir, 'report-ready.json');
  const known = readyTimes(readyFile);
  const before = known.size;
  const rows = tasks(join(dir, 'watcher', 'tasks.jsonl'), scan.since, values['hash-projects'] === true, { ready: readyAt, host: values.host, until: Date.now() + 120_000, known });
  if (known.size > before) {
    // A new name and a rename, so a report run beside this one never reads half a file.
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(`${readyFile}.${process.pid}`, JSON.stringify(Object.fromEntries(known)));
    renameSync(`${readyFile}.${process.pid}`, readyFile);
  }
  const mishaps = json('mishap.mts', ['list', '--json']) as { causes: { places: { repo: string | null }[] }[] };
  if (values['hash-projects']) for (const place of mishaps.causes.flatMap((c) => c.places)) place.repo &&= hashed(place.repo);
  // --host keeps the tasks with their most tokens on that host, as the page's host pick does.
  const data = JSON.stringify({ scan, mishaps, tasks: values.host === undefined ? rows : rows.filter((r) => r.host === values.host), held: held(join(dir, 'watcher', 'watcher.log'), scan.since) });
  if (values.json) {
    process.stdout.write(`${data}\n`);
    return;
  }
  const file = join(dir, 'report.html');
  const parts: Record<string, string> = {
    '/*CHART*/': readFileSync(join(here, 'vendor/chart.umd.min.js'), 'utf8'),
    '/*MATRIX*/': readFileSync(join(here, 'vendor/chartjs-chart-matrix.min.js'), 'utf8'),
    // `<` escaped, so no value can end the script element it sits in.
    '/*DATA*/': data.replaceAll('<', '\\u003c'),
  };
  const page = readFileSync(join(here, 'report.html'), 'utf8').replace(/\/\*(CHART|MATRIX|DATA)\*\//g, (marker) => parts[marker]!);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(file, page);
  console.log(file);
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

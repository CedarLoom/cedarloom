// The usage report page: runs the usage scan and the mishap list as JSON and writes one HTML page with their charts, the chart
// libraries and the data inlined, so it opens offline from the file; with --summary, the shareable summary Markdown instead.
// Usage: node report.mts [--since <period>] [--host <host>] [--project <name>] [--hash-projects] [--summary] | --help
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Refused, summary } from './summary.mts';
import { program } from './adapter/plain.mts';
import { hookSettings, resolveConfig, USAGE_REPO } from './skills/workflow/config.mts';
import { fold, hoursToMerge, medians, read, rounds, score, shares, tokensKnown, total, type Shares, type Tokens } from './watcher/tasks.mts';

const HELP = `Usage report page: charts of the usage scan, the mishap log and the watcher's tasks in \${XDG_STATE_HOME:-~/.local/state}/cedarloom/report.html.

node report.mts [--since <period>] [--host <host>] [--project <name>] [--hash-projects] [--summary]
  The options are those of scan.mts. The page holds only what scan.mts --json and mishap.mts list --json print, the
  watcher's finished tasks: per task its day, outcome, repository, score, hours to merge and from the ready label to the merge,
  rounds to merge, phase shares, model, host, tokens per host and model, work class, issue and pull request; and the watcher
  log's held starts per reason. The ready label's time comes from GitHub through gh, one read per merged issue, for at most
  2 minutes; a failed read ends the reads.
  --summary  writes summary-<date>.md in the same folder instead of the page: rates per tool, skill, subagent, model, task
             outcome and mishap kind, with no project, session, path, user name or text; read it before you share it.
             It takes no --project.`;

const here = fileURLToPath(new URL('.', import.meta.url));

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
// The page's reads of the ready label: ready, for the tasks of host (all with undefined), until the time given by until (ms).
type Reads = { ready: ReadyAt; host: string | undefined; until: number };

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
  const label = labels.get(repo) ?? labels.set(repo, resolveConfig({ project: null, repo, skipCommitted: true }).readyIssues.label.toLowerCase()).get(repo)!;
  const out = execFileSync(program('gh'), ['api', '--paginate', `repos/${repo}/issues/${issue}/events`, '--jq', '.[] | select(.event == "labeled") | [(.label.name // ""), .created_at] | @tsv'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: ms, killSignal: 'SIGKILL', windowsHide: true });
  return out.split('\n').map((l) => l.split('\t')).filter(([name, at]) => name?.toLowerCase() === label && at && Date.parse(at) <= Date.parse(merged)).map(([, at]) => at!).sort().at(-1) ?? null;
};
// The first line of gh's error output, else of the error.
const why = (e: unknown) => ((e as { stderr?: unknown }).stderr ? String((e as { stderr: unknown }).stderr).trim() : '').split('\n')[0] || (e instanceof Error ? e.message.split('\n')[0] : String(e));

// The watcher's tasks (watcher/tasks.jsonl) that ended from the start of the period before since (an ISO time; as long as since to
// now) to today, so the page compares the two; with since null, all, none before. reads gets a merged issue's ready label time, once
// per task; without it, after the first failed read and past its time, the lead is null, and a warning names the unread.
function tasks(file: string, since: string | null, hashed: boolean, reads?: Reads): Row[] {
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
    const repo = named && hashed ? createHash('sha256').update(named).digest('hex').slice(0, 12) : named;
    const spent = t.jobs.flatMap((j) => j.tokens ?? []);
    const host = most(spent, (r) => r.host) ?? t.jobs.toSorted((a, b) => a.start.localeCompare(b.start)).find((j) => j.host)?.host ?? null;
    let labelled: string | null = null;
    // A local/ repository has no issues on GitHub; a task --host leaves out needs no read.
    if (reads && t.outcome === 'merged' && t.issue !== null && named && !named.startsWith('local/') && (reads.host === undefined || host === reads.host)) {
      const left = reads.until - Date.now();
      if (!stop && left <= 0) stop = 'the reads ran out of time';
      if (stop) unread += 1;
      else try { labelled = reads.ready(named, t.issue, t.end, Math.min(left, 30_000)); } catch (e) { unread += 1; stop = `${named}#${t.issue}: ${why(e)}`; }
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

// The reason classes of a held start, matched in order on the reason the watcher logs; any other is other. A room line names its
// binding term after the host's limit and an optional usage lead: limit 4, full; memory: ... The match starts at the last candidate's
// limit, whose decision holds the start, and leaves out the start the held one waits behind.
const REASONS: [string, RegExp][] = [
  ['blocked', /^blocked by /], ['hot file', /changes hot file /], ['red branch', /^waits for the fix of /], ['rate limit', /rate limit/],
  ['paused', /paused/], ['conflict follow-up', /a conflict follow-up runs/], ['machine', /; (?:memory|load|disk): |machine incident/],
  ['usage', /; (?:usage-[\w-]+|model-window|account): |usage room/], ['worker cap', /worker cap|; ceiling: /], ['limit', /max\w+|limit/],
];
// A watcher log line: its time, the key of what it is about, its text.
const LINE = /^(\d{4}-\d\d-\d\dT\S+) ([^:]+): (.*)$/;
// A held start's text and its reason; a red default branch's fix that waits for an earlier one has no colon.
const HELD = /^(?:(?:(?:coordinator |follow-up |fix |due, )?held|not picked|red at \w+, merges held, the fix waits): |red at \w+, merges held, the fix (?=waits for the fix of ))(.+?)(?:, behind [^,]+)?$/;
// A coordinator's start, which claims the issues it names and so ends their holds.
const CLAIMED = /^coordinator \S+ started for ((?:#\d+(?:, )?)+)/;
// The starts the watcher log (watcher/watcher.log) holds as held since the given time (null: all), counted per reason class. The watcher
// logs a held start again each time its text changes, so a start counts once until its class changes or another line about it, or the
// start of the coordinator that claims it, ends the hold. A log that cannot be read leaves the counts empty with a warning.
function held(file: string, since: string | null): { reason: string; count: number }[] {
  let text = '';
  try { text = readFileSync(file, 'utf8'); } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') console.error(`report: ${file} not read, no held starts shown: ${why(e)}`);
  }
  const last = new Map<string, string>();
  const counts = new Map<string, number>();
  for (const line of text.split('\n')) {
    const [, at = '', key = '', said = ''] = LINE.exec(line) ?? [];
    if (Number.isNaN(Date.parse(at))) continue;
    const [, reason] = HELD.exec(said) ?? [];
    if (reason === undefined) {
      last.delete(key);
      const repo = key.replace(/ ready issues$/, '');
      for (const n of CLAIMED.exec(said)?.[1]?.match(/\d+/g) ?? []) last.delete(`${repo}#${n}`);
      continue;
    }
    const decided = reason.replace(/^.*: limit \d+/, '');
    const kind = REASONS.find(([, re]) => re.test(decided))?.[0] ?? 'other';
    if (last.get(key) === kind) continue;
    last.set(key, kind);
    if (!since || at >= since) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  return [...counts].sort(([a], [b]) => (a < b ? -1 : 1)).map(([reason, count]) => ({ reason, count }));
}

// The tasks of the period counted per day of their end and outcome, for the summary.
function outcomes(rows: Row[]): { day: string; outcome: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const r of rows.filter((r) => !r.before)) counts.set(`${r.day}\0${r.outcome}`, (counts.get(`${r.day}\0${r.outcome}`) ?? 0) + 1);
  return [...counts].sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, count]) => { const [day = '', outcome = ''] = key.split('\0'); return { day, outcome, count }; });
}

function report(args: string[]) {
  // parseArgs refuses an unknown option before any scan runs; the values but --summary pass on to scan.mts as given.
  const { values } = parseArgs({ args, options: { since: { type: 'string' }, host: { type: 'string' }, project: { type: 'string' }, 'hash-projects': { type: 'boolean' }, summary: { type: 'boolean' } } });
  // A summary covers all projects, so the summaries of many users compare.
  if (values.summary && values.project !== undefined) throw new Refused('--summary takes no --project');
  const scan = json('scan.mts', ['--json', ...args.filter((arg) => arg !== '--summary')]) as Parameters<typeof summary>[0]['scan'];
  const state = process.env['XDG_STATE_HOME'];
  const dir = join(state && isAbsolute(state) ? state : join(homedir(), '.local/state'), 'cedarloom');
  // The summary needs no lead time, so it reads nothing from GitHub.
  const rows = tasks(join(dir, 'watcher', 'tasks.jsonl'), scan.since, values['hash-projects'] === true, values.summary ? undefined : { ready: readyAt, host: values.host, until: Date.now() + 120_000 });
  const mishaps = json('mishap.mts', ['list', '--json']) as Parameters<typeof summary>[0]['mishaps'];
  if (values.summary) {
    const data = { scan, mishaps, outcomes: outcomes(rows) };
    const { version } = JSON.parse(readFileSync(join(here, '.claude-plugin', 'plugin.json'), 'utf8')) as { version: string };
    const period = values.since ?? '7d';
    const text = summary(data, { plugin_version: version, host: values.host ?? 'all', period: /^\d{4}-\d\d-\d\d/.test(period) ? period.slice(0, 10) : period });
    const file = join(dir, `summary-${new Date().toISOString().slice(0, 10)}.md`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, text);
    console.log(file);
    return;
  }
  const file = join(dir, 'report.html');
  // `<` escaped, so no value can end the script element it sits in.
  const parts: Record<string, string> = {
    '/*CHART*/': readFileSync(join(here, 'vendor/chart.umd.min.js'), 'utf8'),
    '/*MATRIX*/': readFileSync(join(here, 'vendor/chartjs-chart-matrix.min.js'), 'utf8'),
    // --host keeps the tasks with their most tokens on that host, as the page's host pick does.
    '/*DATA*/': JSON.stringify({ scan, mishaps, tasks: values.host === undefined ? rows : rows.filter((r) => r.host === values.host), held: held(join(dir, 'watcher', 'watcher.log'), scan.since) }).replaceAll('<', '\\u003c'),
  };
  const page = readFileSync(join(here, 'report.html'), 'utf8').replace(/\/\*(CHART|MATRIX|DATA)\*\//g, (marker) => parts[marker]!);
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, page);
  console.log(file);
}

const args = process.argv.slice(2);
try {
  if (args.includes('--help')) console.log(HELP);
  else report(args);
} catch (error) {
  if (!(error instanceof Refused) && !(error instanceof TypeError && 'code' in error)) throw error;
  console.error(`report: ${error.message}`);
  process.exitCode = 1;
}

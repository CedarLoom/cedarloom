// The usage report page: runs the usage scan and the mishap list as JSON and writes one HTML page with their charts, the chart
// libraries and the data inlined, so it opens offline from the file; with --summary, the shareable summary Markdown instead.
// Usage: node report.mts [--since <period>] [--host <host>] [--project <name>] [--hash-projects] [--summary] | --help
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Refused, summary } from './summary.mts';
import { USAGE_REPO } from './skills/workflow/config.mts';
import { fold, read } from './watcher/tasks.mts';

const HELP = `Usage report page: charts of the usage scan, the mishap log and the watcher's task outcomes in \${XDG_STATE_HOME:-~/.local/state}/cedarloom/report.html.

node report.mts [--since <period>] [--host <host>] [--project <name>] [--hash-projects] [--summary]
  The options are those of scan.mts. The page holds only what scan.mts --json and mishap.mts list --json print, and the
  watcher's task outcomes counted per day and repository.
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

// The watcher's tasks (watcher/tasks.jsonl) that ended, counted per day of their end, outcome and repository (null when it is no
// repository name, hashed as the scan hashes it with --hash-projects) from since (an ISO date) to today; no other field reaches the page.
function outcomes(file: string, since: string | null, hashed: boolean): { day: string; outcome: string; repo: string | null; count: number }[] {
  const counts = new Map<string, number>();
  const today = new Date().toISOString().slice(0, 10);
  for (const t of fold(read(file))) {
    const day = t.end?.slice(0, 10);
    // A clock that ran ahead can write an end after today.
    if (!day || !t.outcome || day > today || (since && day < since.slice(0, 10))) continue;
    // In lower case, as the scan names a repository.
    const named = USAGE_REPO.test(t.repo) ? t.repo.toLowerCase() : '';
    const repo = named && hashed ? createHash('sha256').update(named).digest('hex').slice(0, 12) : named;
    const key = `${day}\0${t.outcome}\0${repo}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts].sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, count]) => { const [day = '', outcome = '', repo = ''] = key.split('\0'); return { day, outcome, repo: repo || null, count }; });
}

function report(args: string[]) {
  // parseArgs refuses an unknown option before any scan runs; the values but --summary pass on to scan.mts as given.
  const { values } = parseArgs({ args, options: { since: { type: 'string' }, host: { type: 'string' }, project: { type: 'string' }, 'hash-projects': { type: 'boolean' }, summary: { type: 'boolean' } } });
  // A summary covers all projects, so the summaries of many users compare.
  if (values.summary && values.project !== undefined) throw new Refused('--summary takes no --project');
  const scan = json('scan.mts', ['--json', ...args.filter((arg) => arg !== '--summary')]) as Parameters<typeof summary>[0]['scan'];
  const state = process.env['XDG_STATE_HOME'];
  const dir = join(state && isAbsolute(state) ? state : join(homedir(), '.local/state'), 'cedarloom');
  const data = { scan, mishaps: json('mishap.mts', ['list', '--json']) as Parameters<typeof summary>[0]['mishaps'], outcomes: outcomes(join(dir, 'watcher', 'tasks.jsonl'), scan.since, values['hash-projects'] === true) };
  if (values.summary) {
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
    '/*DATA*/': JSON.stringify(data).replaceAll('<', '\\u003c'),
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

// The mishap detectors: three causes the watcher's own files show, recorded in the mishap log through the add command of the skills
// package's kaizen script, which is the log's one writer (docs/plugins/rules.md#mishap-log).
// Usage: node mishap.mts detect | --help
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Refused } from '../core/config.mts';
import { skillScript } from '../core/skills.mts';
import { stateFolder } from '../core/state.mts';
import { holds, parsed, readLog } from '../shared/log.mts';
import { read, type Event } from '../watcher/tasks.mts';

const DAY = 86_400_000;

const HELP = `node mishap.mts detect
  Records three causes from the watcher's tasks.jsonl and watcher.log, each under the date it happened, with no model call:
  three failed ends in a row of one agent and model, one CI job red on three pull requests of a repository within 7 days,
  and the held starts no reason class covers, per day once it is over. Each run reads what happened since the last one.
  The watcher runs it daily. It records through the kaizen skill's mishap.mts add, with --date and --once.`;

// A cause to record: a new slug needs kind and text; the Seen line is machine-wide.
type Entry = { slug: string; kind: string; cost: string; who: string; text: string };

// A cause a detector found: when it happened, and the entry it records.
type Found = Entry & { at: string };
// A value cut to max bytes in UTF-8, so a detected cause stays under the Seen-line and file limits of the kaizen script's add.
function cut(raw: string, max: number) {
  const value = raw.replace(/\s+/g, ' ').trim();
  if (Buffer.byteLength(value) <= max) return value;
  const chars = Array.from(new Intl.Segmenter().segment(value), (s) => s.segment);
  while (Buffer.byteLength(chars.join('')) > max - 3) chars.pop();
  return `${chars.join('')}...`;
}
const found = (at: string, cause: Omit<Found, 'at' | 'who' | 'cost'>, who: string, cost: string): Found => ({ at, ...cause, who: cut(who, 60), cost: cut(cost, 100) });

const FAILED_ENDS = { slug: 'worker-ends-failed', kind: 'failure', text: 'Three ends in a row of the watcher\'s workers on one agent and model failed, with no done end between them, so that agent and model produced nothing.' };
const RED_JOB = { slug: 'ci-job-red-on-three-pull-requests', kind: 'failure', text: 'One CI job was red on three pull requests of a repository within 7 days, so the job itself may be broken rather than the changes.' };
const HELD_OTHER = { slug: 'start-held-for-reason-other', kind: 'rule blocked work', text: 'The watcher held a start for a reason that none of the report\'s reason classes covers, so the report counts it as other.' };

// Three failed ends in a row of one agent and model, by the ended events of tasks.jsonl: a done end (outcome null) breaks the row, an
// end of another outcome neither counts nor breaks it. Each third failed end records, and the row starts over.
function failedEnds(events: Event[]): Found[] {
  const rows = new Map<string, number>();
  const out: Found[] = [];
  for (const e of events.toSorted((x, y) => x.at.localeCompare(y.at))) {
    if (e.event !== 'ended' || !e.agent) continue;
    const key = `${e.agent} ${e.model ?? 'default model'}`;
    if (e.outcome === null) rows.delete(key);
    if (e.outcome !== 'failed') continue;
    const n = (rows.get(key) ?? 0) + 1;
    rows.set(key, n % 3);
    const number = e.pr ?? e.issue;
    if (n === 3) out.push(found(e.at, FAILED_ENDS, key, `3 failed ends in a row, the last ${e.repo}${number === null ? '' : `#${number}`} at ${e.at.slice(11, 16)}Z`));
  }
  return out;
}

// One CI job red on three pull requests of a repository within 7 days, by the watcher log's lines that name a pull request's failed
// checks (`CI red: <job>, <job>`; a matrix job's name holds `, ` within parentheses): each pull request counts once per job, at its first such line. Each third one records, and the count starts over.
function redJobs(log: string): Found[] {
  const first = new Map<string, { repo: string; job: string; prs: Map<number, string> }>();
  for (const line of log.split('\n')) {
    const { at = '', key = '', said = '' } = parsed(line) ?? {};
    const pr = /^(\S+\/\S+)#(\d+)$/.exec(key);
    const red = /CI red: ([^;]+)/.exec(said);
    if (!pr || !red) continue;
    const [, repo = '', n = ''] = pr;
    for (const job of red[1]!.split(/, (?![^(]*\))/)) {
      const k = `${repo.toLowerCase()}\0${job}`;
      const prs = (first.get(k) ?? first.set(k, { repo, job, prs: new Map() }).get(k)!).prs;
      if (!prs.has(Number(n))) prs.set(Number(n), at);
    }
  }
  const out: Found[] = [];
  for (const { repo, job, prs } of first.values()) {
    let row: [number, string][] = [];
    for (const [n, at] of [...prs].sort(([, a], [, b]) => a.localeCompare(b))) {
      row = [...row.filter(([, t]) => Date.parse(at) - Date.parse(t) <= 7 * DAY), [n, at]];
      if (row.length < 3) continue;
      out.push(found(at, RED_JOB, repo, `${job} red on ${row.map(([p]) => `#${p}`).join(', ')}`));
      row = [];
    }
  }
  return out;
}

// The held starts of the watcher log that no reason class covers (log.mts), one record per UTC day once the day is over: the days from
// the mark's, which the run at mark had not finished, to the one before now's.
function heldOther(log: string, mark: string, now: string): Found[] {
  const day = (at: string) => at.slice(0, 10);
  const days = Map.groupBy(holds(log).filter((h) => h.kind === 'other' && day(h.at) >= day(mark) && day(h.at) < day(now)), (h) => day(h.at));
  return [...days.values()].map((held) => found(held.at(-1)!.at, HELD_OTHER, 'watcher', `starts held for reason other: ${held.length}, the first: ${held[0]!.reason}`));
}


// Records f through the skills script as seen on the day it happened; --once skips a line a run that failed before it moved its mark
// recorded already. It runs in the watcher's state folder, outside any clone, so the Seen line is machine-wide. Returns what it did.
function record(f: Found, cwd: string) {
  const script = skillScript('kaizen', 'mishap.mts');
  if (script === null) throw new Refused('no mishap.mts of the kaizen skill: install the cedarloom-skills plugin');
  // --name=value, so a value that starts with a hyphen is no option; GIT_CEILING_DIRECTORIES stops the script's origin lookup at the
  // state folder's parent, so a state folder below a clone (a dotfiles repository at home) gives the line no repository.
  const args = ['add', `--slug=${f.slug}`, `--kind=${f.kind}`, `--cost=${f.cost}`, `--who=${f.who}`, `--text=${f.text}`, `--date=${f.at.slice(0, 10)}`, '--once'];
  const r = spawnSync(process.execPath, [script, ...args], { cwd, env: { ...process.env, GIT_CEILING_DIRECTORIES: dirname(cwd) }, encoding: 'utf8', timeout: 60_000, killSignal: 'SIGKILL', windowsHide: true });
  if (r.status !== 0) throw new Refused(r.stderr.trim() || r.error?.message || `mishap.mts add ended with ${r.status}`);
  return r.stdout.trim();
}

// The detectors over the watcher's tasks.jsonl and watcher.log: what they found since the last run is recorded under its own date, and
// the time this run started becomes the mark the next run starts from, written whole through a rename.
function detect(args: string[]) {
  parseArgs({ args, options: {} });
  const now = new Date().toISOString();
  const dir = join(stateFolder(), 'watcher');
  const markFile = join(dir, 'mishaps-detected');
  let mark = '';
  try { mark = readFileSync(markFile, 'utf8').trim(); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  if (mark && Number.isNaN(Date.parse(mark))) throw new Refused(`${markFile}: holds no time`);
  const log = readLog(dir);
  const since = (f: Found) => f.at > mark && f.at <= now;
  const all = [...failedEnds(read(join(dir, 'tasks.jsonl'))).filter(since), ...redJobs(log).filter(since), ...heldOther(log, mark, now)];
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const f of all.sort((a, b) => a.at.localeCompare(b.at))) console.log(`${record(f, dir)}: ${f.who}: ${f.cost}`);
  const temp = `${markFile}.${process.pid}.tmp`;
  writeFileSync(temp, `${now}\n`);
  renameSync(temp, markFile);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const [command, ...rest] = process.argv.slice(2);
  try {
    if (command === 'detect') detect(rest);
    else if (command === undefined || command === '--help' || command === 'help') console.log(HELP);
    else throw new Refused(`unknown command ${command}: use detect or --help`);
  } catch (error) {
    if (!(error instanceof Refused) && !(error instanceof TypeError && 'code' in error)) throw error;
    console.error(`mishap: ${error.message}`);
    process.exitCode = 1;
  }
}

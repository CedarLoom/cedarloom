// The mishap detectors: causes the watcher's own files show, each recorded in the mishap log through the add command of the skills
// package's kaizen script, which is the log's one writer (docs/plugins/rules.md#mishap-log).
// Usage: node mishap.mts detect | --help
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Refused } from '@cedarloom/config/config';
import { stateFolder } from '@cedarloom/shared/state';
import { skillScript } from '@cedarloom/shared/skills';
import { holds, parsed, readLog } from '@cedarloom/shared/log';
import { type Check, healthSlug } from '@cedarloom/shared/health-check';
import { health } from './health.mts';
import { read } from '@cedarloom/watcher/tasks';
import { type Event } from '@cedarloom/shared/task-record';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';

const DAY = 86_400_000;

const HELP = `node mishap.mts detect
  Records causes from the watcher's tasks.jsonl and watcher.log, each under the date it happened, with no model call:
  three failed ends in a row of one agent and model, one CI job red on three pull requests of a repository within 7 days
  (picture changes apart, the summary job check not beside others), the held starts no reason class covers, per day once
  it is over, and one per day for each warned or failed check of cedarloom health that names no repository. Each run reads
  what happened since the last one.
  The watcher runs it daily. It records through the kaizen skill's mishap.mts add, with --date and --once.`;

// A cause a detector found: when it happened, and what the log records of it.
type Found = { at: string; slug: string; kind: string; cost: string; who: string; text: string };
// A value on one line, cut to max bytes in UTF-8, as add takes no line break and bounds a Seen line and a cause file.
function cut(raw: string, max: number) {
  const value = raw.replace(/\s+/g, ' ').trim();
  if (Buffer.byteLength(value) <= max) return value;
  const chars = Array.from(new Intl.Segmenter().segment(value), (s) => s.segment);
  while (Buffer.byteLength(chars.join('')) > max - 3) chars.pop();
  return `${chars.join('')}...`;
}
const found = (at: string, cause: Omit<Found, 'at' | 'who' | 'cost'>, who: string, cost: string): Found => ({ at, ...cause, who: cut(who, 60), cost: cut(cost, 100) });

type Ended = Extract<Event, { event: 'ended' }>;
export const FAILED_ENDS = { slug: 'worker-ends-failed', kind: 'failure', text: 'Three ends in a row of the watcher\'s workers on one agent and model failed, with no done end between them, so that agent and model produced nothing.' };
const RED_JOB = { slug: 'ci-job-red-on-three-pull-requests', kind: 'failure', text: 'One CI job was red on three pull requests of a repository within 7 days, so the job itself may be broken rather than the changes.' };
const RED_PICTURES = { slug: 'ci-pictures-changed-on-three-pull-requests', kind: 'failure', text: 'One CI job was red on picture comparisons alone on three pull requests of a repository within 7 days: expected changes of a view, counted apart from a broken job.' };
// The job that only sums up the others: red beside them, it is no cause of its own.
const SUMMARY_JOB = 'check';
const HELD_OTHER = { slug: 'start-held-for-reason-other', kind: 'rule blocked work', text: 'The watcher held a start for a reason that none of the report\'s reason classes covers, so the report counts it as other.' };

const agentModel = (e: Ended) => `${e.agent} ${e.model ?? 'default model'}`;
// Three failed ends in a row of one agent and model, by the ended events of tasks.jsonl: a done end (outcome null) breaks the row, an
// end of another outcome neither counts nor breaks it. After each third failed end the row starts over.
export function failedRows(events: Event[]): Ended[][] {
  const rows = new Map<string, Ended[]>();
  const out: Ended[][] = [];
  for (const e of events.toSorted((x, y) => x.at.localeCompare(y.at))) {
    if (e.event !== 'ended' || !e.agent) continue;
    const key = agentModel(e);
    if (e.outcome === null) rows.delete(key);
    if (e.outcome !== 'failed') continue;
    const row = [...(rows.get(key) ?? []), e];
    rows.set(key, row.length === 3 ? [] : row);
    if (row.length === 3) out.push(row);
  }
  return out;
}
// Each such row recorded at its last end.
const failedEnds = (events: Event[]) => failedRows(events).map((row) => {
  const e = row.at(-1)!;
  const number = e.pr ?? e.issue;
  // The class first, and for other its raw reason, so the next unknown one is easy to sort.
  const why = !e.reason ? '' : `, ${e.reason.class === 'other' ? `other: ${e.reason.text}` : e.reason.class}`;
  return found(e.at, FAILED_ENDS, agentModel(e), `3 failed ends, last ${e.repo}${number === null ? '' : `#${number}`} ${e.at.slice(11, 16)}Z${why}`);
});

// One CI job red on three pull requests of a repository within 7 days, by the watcher log's lines that name a pull request's failed
// checks (`CI red: <job>, <job>`; a matrix job's name holds `, ` within parentheses): each pull request counts once per job, at its
// first such line. Each third one records, and the count starts over. A job a follow-up's line names under `pictures only:`, and no
// other follow-up of that pull request found red otherwise, counts apart.
const JOBS = /, (?![^(]*\))/;
function redJobs(log: string): Found[] {
  // pictures: when a follow-up's line first named the job so, which may be days after a hold's line named it red.
  type Red = { at: string; pictures?: string; broken: boolean };
  const first = new Map<string, { repo: string; job: string; prs: Map<number, Red> }>();
  for (const line of log.split('\n')) {
    const { at = '', key = '', said = '' } = parsed(line) ?? {};
    const pr = /^(\S+\/\S+)#(\d+)$/.exec(key);
    const red = /CI red: ([^;]+)/.exec(said);
    if (!pr || !red) continue;
    const [, repo = '', n = ''] = pr;
    const jobs = red[1]!.split(JOBS);
    const pictures = /; pictures only: ([^;]+)/.exec(said)?.[1]!.split(JOBS) ?? [];
    for (const job of jobs.length > 1 ? jobs.filter((j) => j !== SUMMARY_JOB) : jobs) {
      const k = `${repo.toLowerCase()}\0${job}`;
      const { prs } = first.get(k) ?? first.set(k, { repo, job, prs: new Map() }).get(k)!;
      const seen = prs.get(Number(n)) ?? prs.set(Number(n), { at, broken: false }).get(Number(n))!;
      if (pictures.includes(job)) seen.pictures ??= at;
      else if (said.includes(' started: ')) seen.broken = true;
    }
  }
  const out: Found[] = [];
  for (const { repo, job, prs } of first.values()) {
    for (const [cause, apart] of [[RED_JOB, false], [RED_PICTURES, true]] as const) {
      let row: [number, string][] = [];
      const own = [...prs].flatMap(([n, r]): [number, string][] => {
        const pictures = r.broken ? undefined : r.pictures;
        return (pictures !== undefined) === apart ? [[n, pictures ?? r.at]] : [];
      }).sort(([, a], [, b]) => a.localeCompare(b));
      for (const [n, at] of own) {
        row = [...row.filter(([, t]) => Date.parse(at) - Date.parse(t) <= 7 * DAY), [n, at]];
        if (row.length < 3) continue;
        out.push(found(at, cause, repo, `${job} red on ${row.map(([p]) => `#${p}`).join(', ')}`));
        row = [];
      }
    }
  }
  return out;
}

const measured = (value: Check['value']) => {
  const n = /(?:^|: )(-?\d+(?:\.\d+)?)$/.exec(String(value))?.[1];
  return n === undefined ? '' : ` at ${n}`;
};

// A cause per warned or failed health check that names no repository, as health.mts finds them: its Seen line is the same all day, so a run again that day
// records nothing more (--once), and one a day while the check stays warned or failed. Its text holds the number the check measured, without
// the task or line the value names before it.
function unhealthy(checks: Check[], at: string): Found[] {
  // A check named after a repository stays out: a cause's slug is public text in a report that hashes only the repositories.
  return checks.filter((c) => (c.status === 'warn' || c.status === 'fail') && !c.id.includes(':')).map((c) => found(at, {
    slug: healthSlug(c.id),
    kind: 'failure',
    text: `The health check ${c.id} of the ${c.area} area was ${c.status}${measured(c.value)} against ${c.threshold ?? 'its threshold'}. \`${c.command}\` looks further.`,
  }, 'cedarloom health', 'a health check found a problem'));
}

// The held starts of the watcher log that no reason class covers (log.mts), one record per UTC day once the day is over: the days from
// the mark's, which the run at mark had not finished, to the one before now's.
function heldOther(log: string, mark: string, now: string): Found[] {
  const day = (at: string) => at.slice(0, 10);
  const days = Map.groupBy(holds(log).filter((h) => h.kind === 'other' && day(h.at) >= day(mark) && day(h.at) < day(now)), (h) => day(h.at));
  return [...days.values()].map((held) => found(held.at(-1)!.at, HELD_OTHER, 'watcher', `starts held for reason other: ${held.length}, the first: ${held[0]!.reason}`));
}

// Records f through the skills script as seen on the day it happened; --once skips a line that a run which failed before it moved its
// mark recorded already. It runs in the watcher's state folder, whose parent the script's origin lookup stops at, so the line is
// machine-wide also where the state folder lies in a clone. Returns what it did.
function record(f: Found, script: string, cwd: string) {
  // --name=value, so a value that starts with a hyphen is no option.
  const args = ['add', `--slug=${f.slug}`, `--kind=${f.kind}`, `--cost=${f.cost}`, `--who=${f.who}`, `--text=${f.text}`, `--date=${f.at.slice(0, 10)}`, '--once'];
  const r = spawnSync(process.execPath, [script, ...args], { cwd, env: { ...process.env, GIT_CEILING_DIRECTORIES: dirname(cwd) }, encoding: 'utf8', timeout: 60_000, killSignal: 'SIGKILL', windowsHide: true });
  if (r.status !== 0) throw new Refused(r.stderr.trim() || r.error?.message || `the kaizen skill's mishap.mts add ended with ${r.status ?? r.signal}`);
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
  const all = [...failedEnds(read(join(dir, 'tasks.jsonl'))).filter(since), ...redJobs(log).filter(since), ...heldOther(log, mark, now), ...unhealthy(health().checks, now)];
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (all.length) {
    const script = skillScript('kaizen', 'mishap.mts');
    if (script === null) throw new Refused('no mishap.mts of the kaizen skill: install the cedarloom-skills plugin');
    for (const f of all.sort((a, b) => a.at.localeCompare(b.at))) console.log(`${record(f, script, dir)}: ${f.who}: ${f.cost}`);
  }
  writeFileAtomic(markFile, `${now}\n`);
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

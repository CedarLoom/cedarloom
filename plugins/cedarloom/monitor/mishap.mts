// The mishap log: one Markdown file per cause in the monitor folder; a cause seen again gets one more line under `## Seen`.
// Usage: node mishap.mts add --slug <cause> --kind <kind> --cost <cost> --who <who> --text <text> [--idea <idea>] [--repo <owner/repo>] | detect
//        | list [--json] | top <n> [--status <list>] | status <slug> <status> | --help
import { closeSync, constants, linkSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { originRepo, Refused } from '../core/config.mts';
import { withLock } from '../core/lock.mts';
import { REPO_NAME } from '../core/registry.mts';
import { stateFolder } from '../core/state.mts';
import { holds, parsed, readLog } from '../shared/log.mts';
import { type Check, healthSlug } from '../core/health-check.mts';
import { health } from './health.mts';
import { read, type Event } from '../watcher/tasks.mts';

const KINDS = ['failure', 'correction', 'rule blocked work', 'waste'];
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const MAX_FILE = 800;
const MAX_SEEN = 200;
const SEEN = /^## Seen$/m;
const STATUSES = ['new', 'proposed', 'accepted', 'declined', 'done'];
// The statuses the owner's decision sets.
const DECISIONS = STATUSES.slice(1);
// A Seen line: its date, then its repository in brackets, none for a machine-wide one: `- 2026-12-06 [acme/widget] builder: 3 retries`.
const SEEN_LINE = /^- (\d{4}-\d\d-\d\d)(?: \[([^\]\s]+)\])?(?!\w)/;
// A status with or without the date the review set it: `- Status: accepted 2026-12-06`.
const STATUS = /^- Status: *(.+?)(?: +(\d{4}-\d\d-\d\d))? *$/m;
const DAY = 86_400_000;
// The lock of a cause file: how long a run waits for it.
const LOCK_WAIT = 5_000;
const SCHEMA_VERSION = 1;
// Every key the JSON may hold; the output is checked against it before it is printed.
const ALLOWED = new Set(['schema_version', 'causes', 'slug', 'kind', 'status', 'status_date', 'seen', 'places', 'date', 'repo', 'seen_per_week_before', 'seen_per_week_after']);

const HELP = `Mishap log: one file per cause, so the count of Seen lines ranks the causes.

Record:
- a failure: something broke, or a wrong result went out;
- a correction from the user ("why did you...", "stop doing...");
- a rule or guard that blocked legitimate work, or let harm through;
- waste over a threshold: about 10 extra tool calls, 15 minutes or 50k tokens, or a review or fix round over a nit.
Do not record small deviations, one-off slowdowns, refusals that cost one retry, or the expected red step of a test-first change.

node mishap.mts list [--json]
  Prints the folder, then each known cause: its Seen count, slug and status. Run it first to reuse a slug.
  --json  prints per cause its slug, kind, status, status date, Seen dates and places, and for an accepted or done cause
          its Seen lines per 7 days in the 28 days before and after the status date; never its text or cost
node mishap.mts top <n> [--status <list>]
  Prints the folder, then the n causes seen most, as list does; --status keeps those of the statuses it names, such as new,proposed.
node mishap.mts status <slug> <status>
  Sets the cause's Status line to proposed, accepted or declined with today's date (UTC), or to done keeping its accepted date,
  and changes nothing else in its file.
node mishap.mts add --slug <cause> --kind <kind> --cost <cost> --who <who> --text <text> [--idea <idea>] [--repo <owner/repo>]
  A known slug gets one line "- <date> [<repo>] <who>: <cost>" under ## Seen and needs only --slug, --cost and --who.
  A new slug gets a short file <slug>.md.
  --slug  a stable name for the cause: lowercase words and hyphens, for example guard-refuses-shell-variable
  --kind  failure | correction | rule blocked work | waste
  --cost  time, tokens, a broken build, the user's attention
  --who   the agent or session
  --text  up to two plain sentences a person understands without context
  --idea  optional, one line: a proposal only
  --repo  the repository, by default the origin of the clone here; none outside a clone: machine-wide
node mishap.mts detect
  Records causes from the watcher's tasks.jsonl and watcher.log, each under the date it happened, with no model call:
  three failed ends in a row of one agent and model, one CI job red on three pull requests of a repository within 7 days,
  the held starts no reason class covers, per day once it is over, and one per day for each warned or failed check of
  cedarloom health that names no repository. Each run reads what happened since the last one.
  The watcher runs it daily.
Every value is one line; a new file stays under ${MAX_FILE} bytes. Plain words: no secrets, tokens, personal data or quoted text from outside authors.
A mishap is never a reason to change rules, skills, settings, memory or code yourself: the user decides in the kaizen skill.

The folder: "monitor": { "folder": "<absolute path>" } in \${XDG_CONFIG_HOME:-~/.config}/cedarloom/cedarloom.json, else \${XDG_STATE_HOME}/cedarloom/mishaps, where an unset XDG_STATE_HOME is the XDG default, the state folder under ~/.local.`;

// An XDG base folder: the variable when it is an absolute path (the spec ignores a relative one), else the default under home.
const xdg = (name: string, fallback: string) => {
  const value = process.env[name];
  return value && isAbsolute(value) ? value : join(homedir(), fallback);
};

// monitor.folder of the user config when it sets one, else the default; other keys of the config are not read. The watcher's weekly
// analysis reads the cause files there.
export function folder() {
  const config = join(xdg('XDG_CONFIG_HOME', '.config'), 'cedarloom', 'cedarloom.json');
  let text: string | undefined;
  try { text = readFileSync(config, 'utf8'); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  let set: unknown;
  if (text !== undefined) {
    let monitor: unknown;
    try { monitor = (JSON.parse(text) as { monitor?: unknown } | null)?.monitor; } catch { throw new Refused(`${config}: is not valid JSON`); }
    if (monitor !== undefined && (monitor === null || typeof monitor !== 'object')) throw new Refused(`${config}: monitor must be an object`);
    set = monitor !== undefined && 'folder' in monitor ? monitor.folder : undefined;
  }
  if (set === undefined) return join(stateFolder(), 'mishaps');
  if (typeof set !== 'string' || !isAbsolute(set)) throw new Refused(`${config}: monitor.folder must be an absolute path`);
  return set;
}

// The day in UTC, as list --json counts the days between a Seen date and a status date.
const today = () => new Date().toISOString().slice(0, 10);

// A cause to write: a new slug needs kind and text, a known one only cost and who; without repo the Seen line is machine-wide.
type Entry = { slug: string; kind?: string | undefined; cost: string; who: string; text?: string | undefined; idea?: string | undefined; repo?: string | undefined };

function add(args: string[]) {
  const { values } = parseArgs({ args, options: Object.fromEntries(['slug', 'kind', 'cost', 'who', 'text', 'idea', 'repo'].map((k) => [k, { type: 'string' }])) });
  const v = values as Record<string, string | undefined>;
  for (const key of ['slug', 'cost', 'who']) if (!v[key]?.trim()) throw new Refused(`add needs --${key}`);
  for (const [key, value] of Object.entries(v)) if (/[\r\n]/.test(value ?? '')) throw new Refused(`--${key} must be one line`);
  const { slug, kind } = v as { slug: string; kind?: string };
  // readme.md is the folder's README.md on a case-insensitive file system.
  if (!SLUG.test(slug) || slug === 'readme') throw new Refused('--slug takes lowercase words and hyphens other than readme, for example guard-refuses-shell-variable');
  if (kind !== undefined && !KINDS.includes(kind)) throw new Refused(`--kind takes one of: ${KINDS.join(', ')}`);
  if (v['repo'] !== undefined && !REPO_NAME.test(v['repo'])) throw new Refused('--repo takes a repository as owner/repo');
  // A bracket there would read as the Seen line's repository.
  if (v['who']!.startsWith('[')) throw new Refused('--who must not start with [: the repository goes in --repo');
  console.log(write({ ...v, repo: v['repo'] ?? originRepo(process.cwd()) } as Entry, today()));
}

// Runs fn holding <file>.lock, which add, detect and status take, so none loses another's write to the cause file. A run waits up
// to LOCK_WAIT for a live holder, then refuses; a lock whose holder no longer runs is taken over (core/lock.mts).
function locked<T>(file: string, fn: () => T): T {
  const lock = `${file}.lock`;
  let held = false;
  try {
    return withLock(lock, () => { held = true; return fn(); }, LOCK_WAIT);
  } catch (error) {
    if (held || !(error instanceof Error)) throw error;
    throw new Refused(/held by PID|before timeout/.test(error.message) ? `${error.message}: another mishap.mts run holds this cause; run it again` : error.message);
  }
}

// Writes entry as seen on date: a new file for a new slug, else one more Seen line; returns what it did with the file's path. once
// skips a Seen line the file already holds, so a detect run that failed before it moved its mark records nothing twice on the next.
function write({ slug, kind, cost, who, text, idea, repo }: Entry, date: string, once = false) {
  const dir = folder();
  const file = join(dir, `${slug}.md`);
  const seen = `- ${date}${repo ? ` [${repo}]` : ''} ${who}: ${cost}\n`;
  if (Buffer.byteLength(seen) > MAX_SEEN) throw new Refused(`the Seen line would be over ${MAX_SEEN} bytes: shorten --cost or --who`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return locked(file, () => {
    // A known slug needs only --cost and --who; a new one also --kind and --text.
    if (kind && text?.trim()) {
      const title = slug.replaceAll('-', ' ').replace(/^./, (c) => c.toUpperCase());
      const body = `# ${title}\n\n- When: ${date}\n- Who: ${who}\n- Kind: ${kind}\n- Cost: ${cost}\n- Status: new\n\n${text}\n${idea ? `\nIdea: ${idea}\n` : ''}\n## Seen\n${seen}`;
      if (Buffer.byteLength(body) > MAX_FILE) throw new Refused(`the file would be ${Buffer.byteLength(body)} bytes, over ${MAX_FILE}: shorten --text, --idea, --cost or --who`);
      // The whole file appears at once through a link, so a session that records the same cause meanwhile never reads it half written.
      const temp = join(dir, `.${slug}.${process.pid}.tmp`);
      writeFileSync(temp, body);
      try {
        linkSync(temp, file);
        return `new cause: ${file}`;
      } catch (error) {
        // A known cause, or another session wrote it first: append to its file.
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      } finally {
        unlinkSync(temp);
      }
    }
    // One descriptor for the read and the append, which never creates the file.
    let fd: number;
    try { fd = openSync(file, constants.O_RDWR | constants.O_APPEND); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Refused(`${slug} is a new cause: add needs --kind and --text`);
      throw error;
    }
    try {
      const existing = readFileSync(fd, 'utf8');
      if (once && existing.split('\n').includes(seen.trimEnd())) return `already seen: ${file}`;
      writeSync(fd, `${existing.endsWith('\n') ? '' : '\n'}${SEEN.test(existing) ? '' : '\n## Seen\n'}${seen}`);
    } finally {
      closeSync(fd);
    }
    return `seen again: ${file}`;
  });
}

// A cause a detector found: when it happened, and the entry it records.
type Found = Entry & { at: string; kind: string; text: string };
// A value cut to max bytes in UTF-8, so a detected cause stays under MAX_SEEN and MAX_FILE bytes.
function cut(value: string, max: number) {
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

// A cause per warned or failed health check that names no repository, as health.mts finds them: its Seen line is the same all day, so a run again that day
// records nothing more (write once), and one a day while the check stays warned or failed.
function unhealthy(checks: Check[], at: string): Found[] {
  // A check named after a repository stays out: a cause's slug is public text in a report that hashes only the repositories.
  return checks.filter((c) => (c.status === 'warn' || c.status === 'fail') && !c.id.includes(':')).map((c) => found(at, {
    slug: healthSlug(c.id),
    kind: 'failure',
    text: `The health check ${c.id} of the ${c.area} area was ${c.status} against ${c.threshold ?? 'its threshold'}. \`${c.command}\` looks further.`,
  }, 'cedarloom health', 'a health check found a problem'));
}

// The held starts of the watcher log that no reason class covers (log.mts), one record per UTC day once the day is over: the days from
// the mark's, which the run at mark had not finished, to the one before now's.
function heldOther(log: string, mark: string, now: string): Found[] {
  const day = (at: string) => at.slice(0, 10);
  const days = Map.groupBy(holds(log).filter((h) => h.kind === 'other' && day(h.at) >= day(mark) && day(h.at) < day(now)), (h) => day(h.at));
  return [...days.values()].map((held) => found(held.at(-1)!.at, HELD_OTHER, 'watcher', `starts held for reason other: ${held.length}, the first: ${held[0]!.reason}`));
}

// The detectors over the watcher's tasks.jsonl and watcher.log: what they found since the last run records under its own date, and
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
  for (const f of all.sort((a, b) => a.at.localeCompare(b.at))) console.log(`${write(f, f.at.slice(0, 10), true)}: ${f.who}: ${f.cost}`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temp = `${markFile}.${process.pid}.tmp`;
  writeFileSync(temp, `${now}\n`);
  renameSync(temp, markFile);
}

// The cause files of dir, most seen first, each with its Seen lines, its status and the status's date.
function causesIn(dir: string) {
  let names: string[] = [];
  try { names = readdirSync(dir); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  const causes = names.filter((n) => n.endsWith('.md') && n !== 'README.md').map((name) => {
    const text = readFileSync(join(dir, name), 'utf8');
    const seen = SEEN.exec(text);
    const lines = seen ? text.slice(seen.index).split('\n').filter((line) => line.startsWith('- ')) : [];
    const status = STATUS.exec(text);
    return { slug: name.slice(0, -3), count: lines.length, lines, status: status?.[1]?.trim() ?? 'none', date: status?.[2], text };
  });
  return causes.sort((a, b) => b.count - a.count || a.slug.localeCompare(b.slug));
}

// The folder, then one line per cause: its Seen count, slug and status.
function print(dir: string, causes: ReturnType<typeof causesIn>) {
  console.log(`folder: ${dir}`);
  for (const c of causes) console.log(`${c.count} ${c.slug} (${c.status}${c.date ? ` ${c.date}` : ''})`);
}

function top(args: string[]) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { status: { type: 'string' } } });
  const [n = ''] = positionals;
  if (positionals.length !== 1 || !/^[1-9]\d*$/.test(n)) throw new Refused('top takes the number of causes, for example top 5 --status new,proposed');
  const wanted = values.status?.split(',');
  if (wanted?.some((s) => !STATUSES.includes(s))) throw new Refused(`--status takes statuses joined by commas, of: ${STATUSES.join(', ')}`);
  const dir = folder();
  print(dir, causesIn(dir).filter((c) => !wanted || wanted.includes(c.status)).slice(0, Number(n)));
}

// Sets the Status line of a cause file to the owner's decision with today's date; done keeps the accepted date, as list --json
// counts the Seen lines around the day the change was decided. The file is replaced whole through a rename, so a reader never sees
// it half written, under the lock add takes, so an add meanwhile waits and keeps its Seen line.
function status(args: string[]) {
  const { positionals } = parseArgs({ args, allowPositionals: true, options: {} });
  const [slug = '', to = ''] = positionals;
  if (positionals.length !== 2) throw new Refused('status takes a slug and a status, for example status flaky-test accepted');
  if (!SLUG.test(slug) || slug === 'readme') throw new Refused(`no cause ${slug}: a slug is lowercase words and hyphens`);
  if (!DECISIONS.includes(to)) throw new Refused(`the status is one of: ${DECISIONS.join(', ')}`);
  const dir = folder();
  const file = join(dir, `${slug}.md`);
  try { statSync(file); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Refused(`no cause ${slug} in ${dir}`);
    throw error;
  }
  locked(file, () => {
    const text = readFileSync(file, 'utf8');
    const now = STATUS.exec(text);
    if (!now) throw new Refused(`${file}: has no Status line`);
    const [line, was = '', date] = now;
    if (to === 'done' && !(['accepted', 'done'].includes(was.trim()) && date)) throw new Refused(`${slug} is ${was.trim()}: done takes an accepted cause, and keeps its accepted date`);
    const temp = join(dir, `.${slug}.${process.pid}.tmp`);
    writeFileSync(temp, `${text.slice(0, now.index)}- Status: ${to} ${to === 'done' ? date : today()}${text.slice(now.index + line.length)}`);
    try {
      renameSync(temp, file);
    } finally {
      rmSync(temp, { force: true });
    }
  });
  console.log(`${slug}: ${to}`);
}

function list(args: string[]) {
  const { values } = parseArgs({ args, options: { json: { type: 'boolean' } } });
  const dir = folder();
  const causes = causesIn(dir);
  if (!values.json) return print(dir, causes);
  // Days count in UTC from a YYYY-MM-DD date; a date that is no real day, such as 2026-02-30, counts as none.
  const day = (date: string | undefined) => { const at = date ? Date.parse(date) : NaN; return Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== date ? undefined : at / DAY; };
  const now = Math.floor(Date.now() / DAY);
  const report = {
    schema_version: SCHEMA_VERSION,
    // A file add did not write, or a kind or status outside the known lists, never carries its text into the output.
    causes: causes.filter((c) => SLUG.test(c.slug)).map((c) => {
      const kind = /^- Kind: *(.+?) *$/m.exec(c.text)?.[1];
      const status = STATUSES.includes(c.status) ? c.status : 'other';
      const at = day(c.date);
      // A bracketed name that is no repository counts as none; a repository in lower case, as the usage scan names one.
      const places = c.lines.flatMap((line) => {
        const [, date, repo] = SEEN_LINE.exec(line) ?? [];
        return day(date) === undefined ? [] : [{ date: date!, repo: repo && REPO_NAME.test(repo) ? repo.toLowerCase() : null }];
      });
      const seen = places.map((p) => p.date);
      const rate = (from: number, to: number) => seen.filter((d) => day(d)! >= from && day(d)! <= to).length / 4;
      return {
        slug: c.slug,
        kind: kind && KINDS.includes(kind) ? kind : 'other',
        status,
        status_date: at === undefined ? null : c.date,
        seen,
        places,
        // A done cause keeps its accepted date (status), so both windows sit around the accepted day.
        // The status day itself counts before: the change is decided that day, not yet in effect.
        // Before is the 28 days ending with the status day, after the 28 days following it, once all of them are over.
        ...(status === 'accepted' || status === 'done' ? {
          seen_per_week_before: at === undefined ? null : rate(at - 27, at),
          seen_per_week_after: at === undefined || now - at <= 28 ? null : rate(at + 1, at + 28),
        } : {}),
      };
    }),
  };
  check(report);
  console.log(JSON.stringify(report, null, 2));
}

// The privacy contract in code: a key outside the allowlist stops the output.
function check(value: unknown): void {
  if (Array.isArray(value)) value.forEach(check);
  else if (value && typeof value === 'object') for (const [key, inner] of Object.entries(value)) {
    if (!ALLOWED.has(key)) throw new Error(`mishap: the output key ${key} is not on the allowlist`);
    check(inner);
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const [command, ...rest] = process.argv.slice(2);
  try {
    if (command === 'add') add(rest);
    else if (command === 'detect') detect(rest);
    else if (command === 'list') list(rest);
    else if (command === 'top') top(rest);
    else if (command === 'status') status(rest);
    else if (command === undefined || command === '--help' || command === 'help') console.log(HELP);
    else throw new Refused(`unknown command ${command}: use add, detect, list, top, status or --help`);
  } catch (error) {
    if (!(error instanceof Refused) && !(error instanceof TypeError && 'code' in error)) throw error;
    console.error(`mishap: ${error.message}`);
    process.exitCode = 1;
  }
}

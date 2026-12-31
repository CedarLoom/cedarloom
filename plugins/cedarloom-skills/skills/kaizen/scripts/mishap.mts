// Standalone mishap log, local session-history summary and CedarLoom mode check.
// Usage: node mishap.mts add --slug <cause> --kind <kind> --cost <cost> --who <who> --text <text> [--idea <idea>] [--repo <owner/repo>] [--date <YYYY-MM-DD>] [--once]
//        | list [--json] | top <n> [--status <list>] | status <slug> <status>
//        | history [--since <n>h|<n>d|all|<date>] [--until <n>h|<n>d|<date>] [--agent claude|codex|antigravity] [--json]
//        | mode [--json] | --help
import { execFileSync } from 'node:child_process';
import {
  closeSync,
  constants,
  createReadStream,
  fstatSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import type { Dirent } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { detectCedarLoom, hasFeature } from '../../../lib/detect.mts';
import { GIT, gitOptions, NO_FSMONITOR, openNoFollow } from '../../../lib/git.mts';
import { help } from '@cedarloom/shared/help';
import { stateFolder, userFolder } from '@cedarloom/shared/state';
import { isMain } from '../../../lib/main.mts';

const KINDS = ['failure', 'correction', 'rule blocked work', 'waste'] as const;
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const REPO_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]*(?:\/(?!\.\.?(?:\/|$))[A-Za-z0-9._-]+){1,20}$/;
const NAME = /^[\w.:@-]{1,100}$/;
const MAX_FILE = 800;
const MAX_SEEN = 200;
const SEEN = /^## Seen$/m;
const STATUSES = ['new', 'proposed', 'accepted', 'declined', 'done'] as const;
const DECISIONS = STATUSES.slice(1);
// A Seen line: its date, then optional repository in brackets, then the version of the plugin that wrote it:
// `- 2026-12-06 [acme/widget] (0.76.0) builder: 3 retries`.
const SEEN_LINE = /^- (\d{4}-\d\d-\d\d)(?: \[([^\]\s]+)\])?(?: \((\d+\.\d+\.\d+)\))?(?!\w)/;
// A status with or without the date a review set it, and for done the version that holds the repair: `- Status: done 2026-12-06 0.77.0`.
const STATUS = /^- Status: *(.+?)(?: +(\d{4}-\d\d-\d\d)(?: +(\d+\.\d+\.\d+))?)? *$/m;
const VERSION = /^\d+\.\d+\.\d+$/;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const LOCK_WAIT = 5_000;
const LOCK_STALE = 30_000;
const pause = new Int32Array(new SharedArrayBuffer(4));
const SCHEMA_VERSION = 1;
const AGENTS = ['claude', 'codex', 'antigravity'] as const;
type Agent = (typeof AGENTS)[number];

// Every key `list --json` may emit; output is verified before printing.
const LIST_ALLOWED = new Set([
  'schema_version', 'causes', 'slug', 'kind', 'status', 'status_date',
  'returned', 'seen', 'places', 'date', 'repo', 'seen_per_week_before', 'seen_per_week_after',
]);

// Every key `history --json` may emit; output is verified before printing.
const HISTORY_ALLOWED = new Set([
  'schema_version', 'window', 'since', 'until', 'sessions', 'files', 'skipped_lines',
  'tokens', 'input', 'output', 'cache_creation', 'cache_read', 'total',
  'tool_calls', 'by_agent', 'claude', 'codex', 'antigravity',
  'top_tools', 'name', 'count',
]);

const HELP = `
Mishap log: one file per cause, so the count of Seen lines ranks the causes.

Record:
- a failure: something broke, or a wrong result went out;
- a correction from the user ("why did you...", "stop doing...");
- a rule or guard that blocked legitimate work, or let harm through;
- waste over a threshold: about 10 extra tool calls, 15 minutes or 50k tokens, or a review or fix round over a nit.
Do not record small deviations, one-off slowdowns, refusals that cost one retry, or the expected red step of a test-first change.

Commands:
node mishap.mts list [--json]
  Prints the folder, then each known cause: its Seen count, slug and status. Run it first to reuse a slug.
  Returned causes come first: done, and seen again on the version that holds the repair or a later one.
  --json  prints per cause its slug, kind, status, status date, whether it returned, Seen dates and places, and for an accepted or done cause
          its Seen lines per 7 days in the 28 days before and after the status date; never its text or cost.
node mishap.mts top <n> [--status <list>]
  Prints the folder, then the returned causes and those seen most, n in all; --status keeps comma-separated statuses such as
  new,proposed, where returned keeps the returned causes.
node mishap.mts status <slug> <status>
node mishap.mts status <slug> done <version>
  Sets the cause's Status line to proposed, accepted or declined with today's date (UTC), or to done keeping its accepted date
  with the version that holds the repair, such as 0.77.0, and changes nothing else in its file.
node mishap.mts add --slug <cause> --kind <kind> --cost <cost> --who <who> --text <text> [--idea <idea>] [--repo <owner/repo>] [--date <YYYY-MM-DD>] [--once]
  A known slug gets one line "- <date> [<repo>] (<version of this plugin>) <who>: <cost>" under ## Seen and needs only
  --slug, --cost and --who.
  A new slug gets a short file <slug>.md (under ${MAX_FILE} bytes).
  --slug  lowercase words and hyphens other than readme, for example guard-refuses-shell-variable
  --kind  failure | correction | rule blocked work | waste
  --cost  time, tokens, a broken build, the user's attention
  --who   the agent or session
  --text  up to two plain sentences a person understands without context
  --idea  optional, one line: a proposal only
  --repo  owner/repo, by default the clone's origin; none outside a clone (machine-wide)
  --date  the day the cause happened (UTC, not in the future), by default today
  --once  skips the Seen line when the file already holds the identical line, whatever its version
node mishap.mts history [--since <period>] [--until <period>] [--agent claude|codex|antigravity] [--json]
  Summarizes local Claude Code, Codex and Antigravity session transcripts (default: last 7d).
  Emits aggregate counts only: never prompts, paths or command text.
node mishap.mts mode [--json]
  Checks for CedarLoom via \`cedarloom capabilities --json\`; reports cedarloom or standalone mode.

The mishap folder: "monitor": { "folder": "<absolute path>" } in \${XDG_CONFIG_HOME:-~/.config}/cedarloom/cedarloom.json,
else mishaps/ in the state folder: $CEDARLOOM_STATE_DIR, else
\${XDG_STATE_HOME:-~/.local/state}/cedarloom.`;

class Refused extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function homeDir(env: NodeJS.ProcessEnv = process.env): string {
  return env['HOME'] || homedir();
}

// monitor.folder of the user config when set, else mishaps/ in CedarLoom's state folder.
function folder(env: NodeJS.ProcessEnv = process.env): string {
  const config = join(userFolder(env), 'cedarloom.json');
  let text: string | undefined;
  try {
    text = readFileSync(config, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  let set: unknown;
  if (text !== undefined) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Refused(`${config}: is not valid JSON`);
    }
    const monitor = isRecord(parsed) ? parsed['monitor'] : undefined;
    if (monitor !== undefined && !isRecord(monitor)) {
      throw new Refused(`${config}: monitor must be an object`);
    }
    set = monitor !== undefined ? monitor['folder'] : undefined;
  }
  if (set === undefined) return join(stateFolder(env), 'mishaps');
  if (typeof set !== 'string' || !isAbsolute(set)) {
    throw new Refused(`${config}: monitor.folder must be an absolute path`);
  }
  return set;
}

// The repository a remote git URL names (HTTPS, SSH URL, or SCP-like git@host:owner/repo): its path, without Azure DevOps' _git.
// shortcut: a GitLab below a subpath gets that path as its first group, read GITLAB_HOST where that misleads.
function parseOriginRepo(url: string): string | undefined {
  const trimmed = url.trim();
  if (!trimmed) return undefined;
  let pathPart: string | undefined;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    if (/^file:\/\//i.test(trimmed)) return undefined;
    try {
      pathPart = new URL(trimmed).pathname;
    } catch {
      return undefined;
    }
  } else {
    const scp = /^(?:[^/@\s]+@)?[A-Za-z0-9._-]+:([^/\\].*)$/.exec(trimmed);
    if (scp && scp[1] && !/^[A-Za-z]:\\/.test(trimmed)) pathPart = scp[1];
  }
  if (!pathPart) return undefined;
  const cleaned = pathPart.replace(/\/+$/, '').replace(/\.git$/i, '');
  const parts = cleaned.split('/').filter((part) => part && part !== '_git');
  const candidate = parts.join('/');
  return REPO_NAME.test(candidate) ? candidate : undefined;
}

function originRepo(project: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (!GIT) return undefined;
  try {
    const url = execFileSync(GIT, [...NO_FSMONITOR, '-C', project, 'remote', 'get-url', 'origin'], {
      ...gitOptions(env, 10_000),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
    return parseOriginRepo(url);
  } catch (error) {
    const status = (error as { status?: number }).status;
    // Exit 2: no remote named origin; 128: not a git repository.
    if (status === 2 || status === 128) return undefined;
    const firstLine = (error as Error).message.split('\n')[0] ?? 'unknown error';
    throw new Refused(`${project}: git could not read origin's URL: ${firstLine}`);
  }
}

// The version of the plugin this script runs from.
const pluginVersion = (): string => (JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')) as { version: string }).version;

const today = (): string => new Date().toISOString().slice(0, 10);

type Entry = {
  slug: string;
  kind?: string | undefined;
  cost: string;
  who: string;
  text?: string | undefined;
  idea?: string | undefined;
  repo?: string | undefined;
};

// Runs fn holding <file>.lock so concurrent add/status calls do not lose updates.
function locked<T>(file: string, fn: () => T): T {
  const lock = `${file}.lock`;
  const until = Date.now() + LOCK_WAIT;
  // Windows answers EPERM for a lock another run is just removing; one that stays is an error.
  const leaving = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === 'EPERM' && Date.now() <= until;
  const take = (): number => {
    for (;;) {
      try {
        return openSync(lock, 'wx', 0o600);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST' && !leaving(error)) throw error;
      }
      try {
        if (Date.now() - statSync(lock).mtimeMs > LOCK_STALE) {
          unlinkSync(lock);
          continue;
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT' && !leaving(error)) throw error;
      }
      if (Date.now() > until) {
        throw new Refused(`${lock}: another mishap.mts run holds this cause; run it again`);
      }
      Atomics.wait(pause, 0, 0, 25);
    }
  };
  const fd = take();
  try {
    return fn();
  } finally {
    closeSync(fd);
    rmSync(lock, { force: true });
  }
}

function writeCause(entry: Entry, date: string, once = false, env: NodeJS.ProcessEnv = process.env): string {
  const { slug, kind, cost, who, text, idea, repo } = entry;
  const dir = folder(env);
  const file = join(dir, `${slug}.md`);
  const seen = `- ${date}${repo ? ` [${repo}]` : ''} (${pluginVersion()}) ${who}: ${cost}\n`;
  if (Buffer.byteLength(seen) > MAX_SEEN) {
    throw new Refused(`the Seen line would be over ${MAX_SEEN} bytes: shorten --cost or --who`);
  }
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return locked(file, () => {
    if (kind && text?.trim()) {
      const title = slug.replaceAll('-', ' ').replace(/^./, (c) => c.toUpperCase());
      const body = `# ${title}\n\n- When: ${date}\n- Who: ${who}\n- Kind: ${kind}\n- Cost: ${cost}\n- Status: new\n\n${text}\n${idea ? `\nIdea: ${idea}\n` : ''}\n## Seen\n${seen}`;
      if (Buffer.byteLength(body) > MAX_FILE) {
        throw new Refused(`the file would be ${Buffer.byteLength(body)} bytes, over ${MAX_FILE}: shorten --text, --idea, --cost or --who`);
      }
      const temp = join(dir, `.${slug}.${process.pid}.tmp`);
      writeFileSync(temp, body);
      try {
        linkSync(temp, file);
        return `new cause: ${file}`;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      } finally {
        rmSync(temp, { force: true });
      }
    }
    let fd: number;
    try {
      fd = openSync(file, constants.O_RDWR | constants.O_APPEND);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new Refused(`${slug} is a new cause: add needs --kind and --text`);
      }
      throw error;
    }
    try {
      const existing = readFileSync(fd, 'utf8');
      const unversioned = (line: string) => line.replace(SEEN_LINE, (_, day: string, at?: string) => `- ${day}${at ? ` [${at}]` : ''}`);
      if (once && existing.split(/\r?\n/).map(unversioned).includes(unversioned(seen.slice(0, -1)))) return `already seen: ${file}`;
      writeSync(fd, `${existing.endsWith('\n') ? '' : '\n'}${SEEN.test(existing) ? '' : '\n## Seen\n'}${seen}`);
    } finally {
      closeSync(fd);
    }
    return `seen again: ${file}`;
  });
}

function add(args: string[]): void {
  const { values } = parseArgs({
    args,
    options: {
      slug: { type: 'string' },
      kind: { type: 'string' },
      cost: { type: 'string' },
      who: { type: 'string' },
      text: { type: 'string' },
      idea: { type: 'string' },
      repo: { type: 'string' },
      date: { type: 'string' },
      once: { type: 'boolean' },
    },
  });
  for (const [key, value] of Object.entries(values)) {
    if (typeof value === 'string' && /[\r\n]/.test(value)) {
      throw new Refused(`--${key} must be one line`);
    }
  }
  const slug = values.slug ?? '';
  const cost = values.cost ?? '';
  const who = values.who ?? '';
  if (!slug.trim()) throw new Refused('add needs --slug');
  if (!cost.trim()) throw new Refused('add needs --cost');
  if (!who.trim()) throw new Refused('add needs --who');
  if (!SLUG.test(slug) || slug === 'readme') {
    throw new Refused('--slug takes lowercase words and hyphens other than readme, for example guard-refuses-shell-variable');
  }
  if (values.kind !== undefined && !(KINDS as readonly string[]).includes(values.kind)) {
    throw new Refused(`--kind takes one of: ${KINDS.join(', ')}`);
  }
  if (values.repo !== undefined && !REPO_NAME.test(values.repo)) {
    throw new Refused('--repo takes a repository as owner/repo or group/team/project');
  }
  if (who.trimStart().startsWith('[')) {
    throw new Refused('--who must not start with [: the repository goes in --repo');
  }
  const date = values.date ?? today();
  const day = new Date(`${date}T00:00:00Z`);
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== date) {
    throw new Refused('--date takes a day as YYYY-MM-DD');
  }
  if (date > today()) throw new Refused('--date must not be in the future (UTC)');
  const entry: Entry = {
    slug,
    cost,
    who,
    kind: values.kind,
    text: values.text,
    idea: values.idea,
    repo: values.repo ?? originRepo(process.cwd()),
  };
  console.log(writeCause(entry, date, values.once));
}

type CauseSummary = {
  slug: string;
  count: number;
  lines: string[];
  status: string;
  date: string | undefined;
  version: string | undefined;
  returned: boolean;
  text: string;
};

function causesIn(dir: string): CauseSummary[] {
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const causes: CauseSummary[] = [];
  for (const name of names) {
    if (!name.endsWith('.md') || name === 'README.md') continue;
    let text: string;
    try {
      text = readFileSync(join(dir, name), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw error;
    }
    const seen = SEEN.exec(text);
    const lines = seen ? text.slice(seen.index).split('\n').filter((line) => line.startsWith('- ')) : [];
    const status = STATUS.exec(text);
    const state = status?.[1]?.trim() ?? 'none';
    const repaired = state === 'done' ? status?.[3] : undefined;
    causes.push({
      slug: name.slice(0, -3),
      count: lines.length,
      lines,
      status: state,
      date: status?.[2],
      version: status?.[3],
      // A line from an earlier version does not count: a long chat keeps an old plugin.
      returned: repaired !== undefined && lines.some((line) => (SEEN_LINE.exec(line)?.[3]?.localeCompare(repaired, 'en', { numeric: true }) ?? -1) >= 0),
      text,
    });
  }
  return causes.sort((a, b) => Number(b.returned) - Number(a.returned) || b.count - a.count || a.slug.localeCompare(b.slug));
}

function printCauses(dir: string, causes: readonly CauseSummary[]): void {
  console.log(`folder: ${dir}`);
  for (const c of causes) {
    console.log(`${c.count} ${c.slug} (${c.status}${c.date ? ` ${c.date}` : ''}${c.version ? ` ${c.version}` : ''}${c.returned ? ', returned' : ''})`);
  }
}

function top(args: string[]): void {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { status: { type: 'string' } },
  });
  const n = positionals[0] ?? '';
  if (positionals.length !== 1 || !/^[1-9]\d*$/.test(n)) {
    throw new Refused('top takes the number of causes, for example top 5 --status new,proposed');
  }
  const wanted = values.status?.split(',');
  if (wanted?.some((s) => s !== 'returned' && !(STATUSES as readonly string[]).includes(s))) {
    throw new Refused(`--status takes statuses joined by commas, of: ${STATUSES.join(', ')}, returned`);
  }
  const dir = folder();
  const filtered = causesIn(dir).filter((c) => !wanted || wanted.includes(c.status) || (c.returned && wanted.includes('returned')));
  printCauses(dir, filtered.slice(0, Number(n)));
}

function status(args: string[]): void {
  const { positionals } = parseArgs({ args, allowPositionals: true, options: {} });
  const slug = positionals[0] ?? '';
  const to = positionals[1] ?? '';
  const version = positionals[2];
  if (positionals.length !== (to === 'done' ? 3 : 2)) {
    throw new Refused('status takes a slug and a status, and done the version that holds the repair, for example status flaky-test done 0.77.0');
  }
  if (!SLUG.test(slug) || slug === 'readme') {
    throw new Refused(`no cause ${slug}: a slug is lowercase words and hyphens`);
  }
  if (!(DECISIONS as readonly string[]).includes(to)) {
    throw new Refused(`the status is one of: ${DECISIONS.join(', ')}`);
  }
  if (version !== undefined && !VERSION.test(version)) {
    throw new Refused(`done takes a version such as 0.77.0, not ${version}`);
  }
  const dir = folder();
  const file = join(dir, `${slug}.md`);
  try {
    statSync(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Refused(`no cause ${slug} in ${dir}`);
    }
    throw error;
  }
  locked(file, () => {
    let text: string;
    try {
      text = readFileSync(file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new Refused(`no cause ${slug} in ${dir}`);
      }
      throw error;
    }
    const now = STATUS.exec(text);
    if (!now) throw new Refused(`${file}: has no Status line`);
    const [line, was = '', date] = now;
    if (to === 'done' && !(['accepted', 'done'].includes(was.trim()) && date)) {
      throw new Refused(`${slug} is ${was.trim()}: done takes an accepted cause, and keeps its accepted date`);
    }
    const temp = join(dir, `.${slug}.${process.pid}.tmp`);
    writeFileSync(temp, `${text.slice(0, now.index)}- Status: ${to} ${to === 'done' ? `${date} ${version}` : today()}${text.slice(now.index + line.length)}`);
    try {
      renameSync(temp, file);
    } finally {
      rmSync(temp, { force: true });
    }
  });
  console.log(`${slug}: ${to}${version ? ` ${version}` : ''}`);
}

function checkAllowlist(value: unknown, allowed: ReadonlySet<string>): void {
  if (Array.isArray(value)) {
    for (const item of value) checkAllowlist(item, allowed);
    return;
  }
  if (isRecord(value)) {
    for (const [key, inner] of Object.entries(value)) {
      if (!allowed.has(key)) throw new Error(`mishap: the output key ${key} is not on the allowlist`);
      checkAllowlist(inner, allowed);
    }
  }
}

function utcDay(date: string | undefined): number | undefined {
  const at = date ? Date.parse(date) : NaN;
  if (Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== date) return undefined;
  return at / DAY;
}

function list(args: string[]): void {
  const { values } = parseArgs({ args, options: { json: { type: 'boolean' } } });
  const dir = folder();
  const causes = causesIn(dir);
  if (!values.json) {
    printCauses(dir, causes);
    return;
  }
  const now = Math.floor(Date.now() / DAY);
  const report = {
    schema_version: SCHEMA_VERSION,
    causes: causes.filter((c) => SLUG.test(c.slug)).map((c) => {
      const kind = /^- Kind: *(.+?) *$/m.exec(c.text)?.[1];
      const causeStatus = (STATUSES as readonly string[]).includes(c.status) ? c.status : 'other';
      const at = utcDay(c.date);
      const places = c.lines.flatMap((line) => {
        const match = SEEN_LINE.exec(line);
        const date = match?.[1];
        const repo = match?.[2];
        if (!date || utcDay(date) === undefined) return [];
        return [{ date, repo: repo && REPO_NAME.test(repo) ? repo.toLowerCase() : null }];
      });
      const seen = places.map((p) => p.date);
      const rate = (from: number, to: number): number =>
        seen.filter((d) => {
          const dayNum = utcDay(d);
          return dayNum !== undefined && dayNum >= from && dayNum <= to;
        }).length / 4;
      return {
        slug: c.slug,
        kind: kind && (KINDS as readonly string[]).includes(kind) ? kind : 'other',
        status: causeStatus,
        status_date: at === undefined ? null : (c.date ?? null),
        returned: c.returned,
        seen,
        places,
        ...(causeStatus === 'accepted' || causeStatus === 'done'
          ? {
              seen_per_week_before: at === undefined ? null : rate(at - 27, at),
              seen_per_week_after: at === undefined || now - at <= 28 ? null : rate(at + 1, at + 28),
            }
          : {}),
      };
    }),
  };
  checkAllowlist(report, LIST_ALLOWED);
  console.log(JSON.stringify(report, null, 2));
}

// Local session-history summary across Claude Code, Codex and Antigravity transcripts.
function safeName(value: unknown): string {
  return typeof value === 'string' && NAME.test(value) ? value : 'other';
}

function parseBound(value: string, nowMs: number, allowAll: boolean): number {
  if (allowAll && value === 'all') return 0;
  const span = /^(\d+)([hd])$/.exec(value);
  if (span && span[1] && span[2]) {
    const ts = nowMs - Number(span[1]) * (span[2] === 'h' ? HOUR : DAY);
    if (Number.isFinite(ts) && ts >= 0 && !Number.isNaN(new Date(ts).getTime())) return ts;
  }
  if (/^\d{4}-\d\d-\d\d$/.test(value)) {
    const day = utcDay(value);
    if (day !== undefined) return day * DAY;
  }
  if (/^\d{4}-\d\d-\d\dT/.test(value)) {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed) && parsed >= 0) return parsed;
  }
  const kind = allowAll ? '--since' : '--until';
  throw new Refused(`${kind} takes <n>h, <n>d${allowAll ? ', all' : ''} or a date such as 2026-11-01, not ${value}`);
}

function walkRegularFiles(dir: string, rel = ''): string[] {
  let entries: Dirent[];
  try {
    entries = readdirSync(join(dir, rel), { withFileTypes: true });
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const next = rel ? join(rel, entry.name) : entry.name;
    if (entry.isDirectory()) out.push(...walkRegularFiles(dir, next));
    else if (entry.isFile()) out.push(next);
  }
  return out;
}

async function* readRegularLines(file: string): AsyncGenerator<string> {
  let fd: number;
  try {
    fd = openNoFollow(file, constants.O_RDONLY);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code) return;
    throw error;
  }
  try {
    if (!fstatSync(fd).isFile()) {
      closeSync(fd);
      return;
    }
  } catch {
    closeSync(fd);
    return;
  }
  let rest = '';
  try {
    for await (const chunk of createReadStream('', { fd, encoding: 'utf8' })) {
      const parts = (chunk as string).split('\n');
      parts[0] = rest + (parts[0] ?? '');
      rest = parts.pop() ?? '';
      for (const line of parts) yield line;
    }
    if (rest.trim()) yield rest;
  } catch (error) {
    if (!(error as NodeJS.ErrnoException).code) throw error;
  }
}

interface HistorySummary {
  readonly schema_version: number;
  readonly window: { readonly since: string; readonly until: string };
  readonly sessions: number;
  readonly files: number;
  readonly skipped_lines: number;
  readonly tokens: {
    readonly input: number;
    readonly output: number;
    readonly cache_creation: number;
    readonly cache_read: number;
    readonly total: number;
  };
  readonly tool_calls: number;
  readonly by_agent: Record<string, { readonly sessions: number; readonly tokens: number; readonly tool_calls: number }>;
  readonly top_tools: readonly { readonly name: string; readonly count: number }[];
}

interface HistoryOptions {
  readonly since?: string | undefined;
  readonly until?: string | undefined;
  readonly agent?: Agent | undefined;
  readonly env?: NodeJS.ProcessEnv | undefined;
  readonly nowMs?: number | undefined;
}

async function scanLocalHistory(options: HistoryOptions = {}): Promise<HistorySummary> {
  const env = options.env ?? process.env;
  const nowMs = options.nowMs ?? Date.now();
  const fromMs = parseBound(options.since ?? '7d', nowMs, true);
  const untilMs = options.until !== undefined ? parseBound(options.until, nowMs, false) : nowMs;
  if (fromMs > untilMs) {
    throw new Refused('--since must not be after --until');
  }
  const wanted = (agent: Agent): boolean => options.agent === undefined || options.agent === agent;
  const inWindow = (stamp: unknown): boolean => {
    if (typeof stamp !== 'string') return false;
    const at = Date.parse(stamp);
    return !Number.isNaN(at) && at >= fromMs && (options.until !== undefined ? at < untilMs : at <= untilMs);
  };
  const recent = (file: string): boolean => {
    try {
      const st = lstatSync(file);
      return st.isFile() && st.mtimeMs >= fromMs;
    } catch {
      return false;
    }
  };

  let filesRead = 0;
  let skippedLines = 0;
  const tokenTotals = { input: 0, output: 0, cache_creation: 0, cache_read: 0 };
  const agentStats = new Map<Agent, { sessions: Set<string>; tokens: number; tool_calls: number }>();
  const toolCounts = new Map<string, number>();
  const seenMessages = new Set<string>();
  const claudeMessageUsage = new Map<string, { input: number; output: number; cacheCreation: number; cacheRead: number }>();
  const seenCalls = new Set<string>();

  const ensureAgent = (agent: Agent) => {
    let row = agentStats.get(agent);
    if (!row) {
      row = { sessions: new Set<string>(), tokens: 0, tool_calls: 0 };
      agentStats.set(agent, row);
    }
    return row;
  };

  const recordTokens = (agent: Agent, session: string, input: number, output: number, cacheCreation: number, cacheRead: number): void => {
    const a = ensureAgent(agent);
    a.sessions.add(session);
    const sum = input + output + cacheCreation + cacheRead;
    a.tokens += sum;
    tokenTotals.input += input;
    tokenTotals.output += output;
    tokenTotals.cache_creation += cacheCreation;
    tokenTotals.cache_read += cacheRead;
  };

  const recordToolCall = (agent: Agent, session: string, toolName: string): void => {
    const a = ensureAgent(agent);
    a.sessions.add(session);
    a.tool_calls += 1;
    toolCounts.set(toolName, (toolCounts.get(toolName) ?? 0) + 1);
  };

  async function* jsonRecords(file: string): AsyncGenerator<Record<string, unknown>> {
    for await (const raw of readRegularLines(file)) {
      if (!raw.trim()) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        skippedLines += 1;
        continue;
      }
      if (isRecord(parsed)) yield parsed;
    }
  }

  // 1. Claude Code transcripts under ${CLAUDE_CONFIG_DIR:-~/.claude}/projects/<project>/**/*.jsonl
  if (wanted('claude')) {
    const projectsRoot = join(env['CLAUDE_CONFIG_DIR'] || join(homeDir(env), '.claude'), 'projects');
    let projects: Dirent[] = [];
    try {
      projects = readdirSync(projectsRoot, { withFileTypes: true });
    } catch {
      projects = [];
    }
    for (const proj of projects.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!proj.isDirectory()) continue;
      const projDir = join(projectsRoot, proj.name);
      for (const rel of walkRegularFiles(projDir)) {
        if (!rel.endsWith('.jsonl')) continue;
        const full = join(projDir, rel);
        if (!recent(full)) continue;
        filesRead += 1;
        const stem = (rel.split(sep)[0] ?? rel).replace(/\.jsonl$/, '');
        const session = `claude:${proj.name}:${safeName(stem)}`;
        for await (const rec of jsonRecords(full)) {
          if (!inWindow(rec['timestamp'])) continue;
          const type = rec['type'];
          const msg = isRecord(rec['message']) ? rec['message'] : undefined;
          const content = msg ? msg['content'] : undefined;
          const blocks = Array.isArray(content) ? content.filter(isRecord) : [];
          if (type === 'assistant' && msg) {
            const msgId = typeof msg['id'] === 'string' ? `claude:${msg['id']}` : undefined;
            const model = typeof msg['model'] === 'string' && NAME.test(msg['model']) ? msg['model'] : undefined;
            const usage = isRecord(msg['usage']) ? msg['usage'] : undefined;
            if (usage && model) {
              const nextInput = Number(usage['input_tokens']) || 0;
              const nextOutput = Number(usage['output_tokens']) || 0;
              const nextCacheCreation = Number(usage['cache_creation_input_tokens']) || 0;
              const nextCacheRead = Number(usage['cache_read_input_tokens']) || 0;
              if (msgId) {
                // Streaming chunks for the same message.id carry monotonically growing usage; apply only positive deltas.
                const prev = claudeMessageUsage.get(msgId);
                if (!prev) {
                  claudeMessageUsage.set(msgId, {
                    input: nextInput,
                    output: nextOutput,
                    cacheCreation: nextCacheCreation,
                    cacheRead: nextCacheRead,
                  });
                  recordTokens('claude', session, nextInput, nextOutput, nextCacheCreation, nextCacheRead);
                } else {
                  const dInput = Math.max(0, nextInput - prev.input);
                  const dOutput = Math.max(0, nextOutput - prev.output);
                  const dCacheCreation = Math.max(0, nextCacheCreation - prev.cacheCreation);
                  const dCacheRead = Math.max(0, nextCacheRead - prev.cacheRead);
                  if (dInput || dOutput || dCacheCreation || dCacheRead) {
                    prev.input += dInput;
                    prev.output += dOutput;
                    prev.cacheCreation += dCacheCreation;
                    prev.cacheRead += dCacheRead;
                    recordTokens('claude', session, dInput, dOutput, dCacheCreation, dCacheRead);
                  }
                }
              } else {
                recordTokens('claude', session, nextInput, nextOutput, nextCacheCreation, nextCacheRead);
              }
            }
            for (const block of blocks) {
              if (block['type'] !== 'tool_use') continue;
              const callId = typeof block['id'] === 'string' ? `claude:${block['id']}` : undefined;
              if (callId && seenCalls.has(callId)) continue;
              const tool = safeName(block['name']);
              recordToolCall('claude', session, tool);
              if (callId) seenCalls.add(callId);
            }
          }
        }
      }
    }
  }

  // 2. Codex transcripts under ${CODEX_HOME:-~/.codex}/sessions/**/*.jsonl
  if (wanted('codex')) {
    const codexRoot = join(env['CODEX_HOME'] || join(homeDir(env), '.codex'), 'sessions');
    for (const rel of walkRegularFiles(codexRoot)) {
      if (!rel.endsWith('.jsonl')) continue;
      const full = join(codexRoot, rel);
      if (!recent(full)) continue;
      filesRead += 1;
      let session = `codex:${safeName(rel.replace(/\.jsonl$/, '').replaceAll(sep, '_'))}`;
      for await (const rec of jsonRecords(full)) {
        const type = rec['type'];
        const payload = isRecord(rec['payload']) ? rec['payload'] : undefined;
        if (type === 'session_meta' && payload) {
          const source = isRecord(payload['source']) ? payload['source'] : undefined;
          const subagent = source && isRecord(source['subagent']) ? source['subagent'] : undefined;
          const spawn = subagent && isRecord(subagent['thread_spawn']) ? subagent['thread_spawn'] : undefined;
          const parentId = spawn?.['parent_thread_id'];
          session = `codex:${safeName(parentId ?? payload['id'])}`;
          continue;
        }
        if (!payload || !inWindow(rec['timestamp'])) continue;
        if (type === 'token_usage_record') {
          const model = typeof payload['model'] === 'string' && NAME.test(payload['model']) ? payload['model'] : undefined;
          const respId = typeof payload['response_id'] === 'string' ? `codex:${payload['response_id']}` : undefined;
          const usage = isRecord(payload['usage']) ? payload['usage'] : undefined;
          if (!usage || !model || (respId && seenMessages.has(respId))) continue;
          if (respId) seenMessages.add(respId);
          const cached = Number(usage['cached_input_tokens']) || 0;
          const write = Number(usage['cache_write_input_tokens']) || 0;
          const input = Math.max(0, (Number(usage['input_tokens']) || 0) - cached - write);
          const output = Number(usage['output_tokens']) || 0;
          recordTokens('codex', session, input, output, write, cached);
        } else if (type === 'response_item' && (payload['type'] === 'function_call' || payload['type'] === 'custom_tool_call')) {
          const callId = typeof payload['call_id'] === 'string' && payload['call_id'] ? `codex:${payload['call_id']}` : undefined;
          if (callId && seenCalls.has(callId)) continue;
          const tool = safeName(payload['name']);
          recordToolCall('codex', session, tool);
          if (callId) seenCalls.add(callId);
        }
      }
    }
  }

  // 3. Antigravity transcripts under ${ANTIGRAVITY_HOME:-~/.gemini/antigravity-cli}/brain/<id>/.system_generated/logs/
  if (wanted('antigravity')) {
    const agyRoot = join(env['ANTIGRAVITY_HOME'] || join(homeDir(env), '.gemini', 'antigravity-cli'), 'brain');
    let conversations: Dirent[] = [];
    try {
      conversations = readdirSync(agyRoot, { withFileTypes: true });
    } catch {
      conversations = [];
    }
    for (const conv of conversations.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!conv.isDirectory()) continue;
      const logsDir = join(agyRoot, conv.name, '.system_generated', 'logs');
      const fullPath = join(logsDir, 'transcript_full.jsonl');
      const compactPath = join(logsDir, 'transcript.jsonl');
      const file = recent(fullPath) ? fullPath : recent(compactPath) ? compactPath : undefined;
      if (!file) continue;
      filesRead += 1;
      const session = `antigravity:${safeName(conv.name)}`;
      for await (const rec of jsonRecords(file)) {
        const type = rec['type'];
        const active = inWindow(rec['created_at']);
        if (active && (type === 'PLANNER_RESPONSE' || type === 'CHECKPOINT')) {
          if (rec['input_tokens'] !== undefined || rec['output_tokens'] !== undefined) {
            recordTokens(
              'antigravity',
              session,
              Number(rec['input_tokens']) || 0,
              Number(rec['output_tokens']) || 0,
              0,
              Number(rec['cache_read_tokens']) || 0,
            );
          }
        }
        if (active && type === 'PLANNER_RESPONSE' && Array.isArray(rec['tool_calls'])) {
          for (const call of rec['tool_calls']) recordToolCall('antigravity', session, safeName(isRecord(call) ? call['name'] : undefined));
        }
      }
    }
  }

  let totalSessions = 0;
  let totalCalls = 0;
  const byAgent: Record<string, { sessions: number; tokens: number; tool_calls: number }> = {};
  for (const agent of AGENTS) {
    const stat = agentStats.get(agent);
    if (!stat) continue;
    totalSessions += stat.sessions.size;
    totalCalls += stat.tool_calls;
    byAgent[agent] = {
      sessions: stat.sessions.size,
      tokens: stat.tokens,
      tool_calls: stat.tool_calls,
    };
  }

  const topTools = [...toolCounts]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, 10);

  const totalTokens = tokenTotals.input + tokenTotals.output + tokenTotals.cache_creation + tokenTotals.cache_read;

  const summary: HistorySummary = {
    schema_version: SCHEMA_VERSION,
    window: {
      since: new Date(fromMs).toISOString(),
      until: new Date(untilMs).toISOString(),
    },
    sessions: totalSessions,
    files: filesRead,
    skipped_lines: skippedLines,
    tokens: { ...tokenTotals, total: totalTokens },
    tool_calls: totalCalls,
    by_agent: byAgent,
    top_tools: topTools,
  };
  checkAllowlist(summary, HISTORY_ALLOWED);
  return summary;
}

async function historyCommand(args: string[]): Promise<void> {
  const { values } = parseArgs({
    args,
    options: {
      since: { type: 'string', default: '7d' },
      until: { type: 'string' },
      agent: { type: 'string' },
      json: { type: 'boolean' },
    },
  });
  if (values.agent !== undefined && !(AGENTS as readonly string[]).includes(values.agent)) {
    throw new Refused(`--agent takes ${AGENTS.join(', ')}, not ${values.agent}`);
  }
  const summary = await scanLocalHistory({
    since: values.since,
    until: values.until,
    agent: values.agent as Agent | undefined,
  });
  if (values.json) {
    console.log(JSON.stringify(summary, null, 2));
    return;
  }
  console.log(`window: ${summary.window.since} .. ${summary.window.until}`);
  console.log(`sessions: ${summary.sessions} (files: ${summary.files}, skipped lines: ${summary.skipped_lines})`);
  console.log(`tokens: ${summary.tokens.total} (input ${summary.tokens.input}, output ${summary.tokens.output}, cache create ${summary.tokens.cache_creation}, cache read ${summary.tokens.cache_read})`);
  console.log(`tools: ${summary.tool_calls} calls`);
  for (const [agent, stats] of Object.entries(summary.by_agent)) {
    console.log(`  ${agent}: ${stats.sessions} sessions, ${stats.tokens} tokens, ${stats.tool_calls} calls`);
  }
  if (summary.top_tools.length > 0) {
    console.log('top tools:');
    for (const tool of summary.top_tools) {
      console.log(`  ${tool.name}: ${tool.count} calls`);
    }
  }
}

interface KaizenMode {
  readonly mode: 'cedarloom' | 'standalone';
  readonly improve: boolean;
}

function detectMode(env: NodeJS.ProcessEnv = process.env): KaizenMode {
  const caps = detectCedarLoom({ env, reads: ['kaizen'] });
  return { mode: caps ? 'cedarloom' : 'standalone', improve: hasFeature(caps, 'kaizen') };
}

function modeCommand(args: string[]): void {
  const { values } = parseArgs({ args, options: { json: { type: 'boolean' } } });
  const result = detectMode();
  if (values.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  console.log(`mode: ${result.mode} (improve: ${result.improve ? 'on' : 'off'})`);
}

if (isMain(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (help(import.meta.url, argv, HELP)) {
    process.exit(0);
  }
  const [command, ...rest] = argv;
  try {
    if (command === undefined || command === 'help') {
      help(import.meta.url, ['--help'], HELP);
    } else if (command === 'add') {
      add(rest);
    } else if (command === 'list') {
      list(rest);
    } else if (command === 'top') {
      top(rest);
    } else if (command === 'status') {
      status(rest);
    } else if (command === 'history') {
      await historyCommand(rest);
    } else if (command === 'mode') {
      modeCommand(rest);
    } else {
      throw new Refused(`unknown command ${command}: use add, list, top, status, history, mode or --help`);
    }
  } catch (error) {
    if (!(error instanceof Refused) && !(error instanceof TypeError && 'code' in error)) throw error;
    console.error(`mishap: ${error.message}`);
    process.exitCode = 1;
  }
}

// The mechanical parts of the backlog skill (ledger.md): `fetch` stores every issue in scope, all pages, in the local ledger; `apply` runs the approved actions of a plan, a dry run unless --apply.
// Usage, from a clone of the repository: node backlog.mts fetch <owner/repo> [--state open|closed|all]
//        node backlog.mts apply --plan <file> [--apply]
// Exit 0 ok, 1 something was not done (a refused ledger, a failed or skipped action, a run stopped by the rate limit), 2 bad input, 3 any other failure (git, the file system).
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export type Gh = (args: string[], input?: string) => string;
export type Sleep = (ms: number) => void;
export type Kind = 'comment' | 'edit' | 'labels' | 'milestone' | 'close' | 'reopen';
export type Reason = 'completed' | 'not planned' | 'duplicate';
export type Action = {
  id: string; issue: number; kind: Kind; updatedAt: string; approved?: boolean;
  body?: string; title?: string; add?: string[]; remove?: string[]; milestone?: string | null;
  reason?: Reason; duplicateOf?: number; comment?: string;
};
export type Plan = { id: string; repo: string; actions: Action[] };
export type LogEntry = { plan: string; action: string; issue: number; result: 'done' | 'skipped' | 'failed'; why?: string; updatedAt?: string; at: string };
type Failure = { at: string; error: string };
type View = { state: string; stateReason: string | null; updatedAt: string; title: string; body: string; labels: { name: string }[]; milestone: { title: string } | null; comments: { body: string }[] };

export const BASE = '.cedarloom/backlog';
const REPO = /^[\w.-]+\/[\w.-]+$/;
const ID = /^[\w.-]+$/;
const KINDS: Kind[] = ['comment', 'edit', 'labels', 'milestone', 'close', 'reopen'];
const REASONS: Reason[] = ['completed', 'not planned', 'duplicate'];
const STATE_REASON: Record<Reason, string> = { completed: 'COMPLETED', 'not planned': 'NOT_PLANNED', duplicate: 'DUPLICATE' };
const PAGE = 50;
export const RETRIES = 3;
const WAIT_MS = 60_000;
const RATE = /rate limit|too quickly|HTTP 429/i;

export class Refused extends Error {}
export class BadInput extends Error {}
class RateLimited extends Error {}

const fail = (why: string): never => { throw new Error(why); };
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const firstLine = (e: unknown) => {
  const x = e as { stderr?: unknown; message?: unknown };
  return String(x.stderr || x.message || e).trim().split('\n')[0] ?? '';
};

// One gh call; while GitHub answers with a rate limit it waits and retries, RETRIES times at most. A refused call changed nothing, so a retried write cannot run twice.
function call(gh: Gh, sleep: Sleep, args: string[], input?: string): string {
  for (let attempt = 0; ; attempt++) {
    try {
      return gh(args, input);
    } catch (e) {
      if (!RATE.test(firstLine(e))) throw e;
      if (attempt === RETRIES) throw new RateLimited(`rate limit, ${RETRIES} retries spent: ${firstLine(e)}`);
      sleep(WAIT_MS * (attempt + 1));
    }
  }
}

const FIELDS = `number title body state stateReason url createdAt updatedAt closedAt author { login }
  labels(first: 100) { nodes { name } } milestone { title number } assignees(first: 20) { nodes { login } }
  comments(first: 100) { totalCount nodes { author { login } body createdAt url } }
  closedByPullRequestsReferences(first: 20, includeClosedPrs: true) { nodes { number url state mergedAt } }`;
const QUERY = `query($owner: String!, $name: String!, $first: Int!, $after: String, $states: [IssueState!]) {
  repository(owner: $owner, name: $name) { issues(first: $first, after: $after, states: $states, orderBy: { field: CREATED_AT, direction: ASC }) {
    pageInfo { hasNextPage endCursor } nodes { ${FIELDS} } } } }`;

// Every issue of the repository in the state, page by page until GitHub reports no next page. A page that fails ends the fetch with complete false; errors GitHub returns beside data become failures.
export function fetchIssues(repo: string, state: 'open' | 'closed' | 'all', gh: Gh, sleep: Sleep, now: () => Date) {
  const [owner = '', name = ''] = repo.split('/');
  const issues: Record<string, unknown>[] = [];
  const failures: Failure[] = [];
  let after: string | null = null;
  let complete = false;
  for (;;) {
    const args = ['api', 'graphql', '-f', `query=${QUERY}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `first=${PAGE}`];
    if (after) args.push('-f', `after=${after}`);
    if (state !== 'all') args.push('-f', `states[]=${state.toUpperCase()}`);
    let text: string;
    try {
      text = call(gh, sleep, args);
    } catch (e) {
      // gh exits 1 on a GraphQL error and still prints the response, which may hold the page.
      const out = String((e as { stdout?: unknown }).stdout ?? '');
      if (e instanceof RateLimited || !out.includes('"data"')) { failures.push({ at: `page after ${after ?? 'start'}`, error: firstLine(e) }); break; }
      text = out;
    }
    let page: unknown;
    try { page = JSON.parse(text); } catch { failures.push({ at: `page after ${after ?? 'start'}`, error: 'gh printed no JSON' }); break; }
    const doc = isObject(page) ? page : {};
    for (const err of Array.isArray(doc['errors']) ? doc['errors'] : []) failures.push({ at: `page after ${after ?? 'start'}`, error: isObject(err) ? String(err['message']) : String(err) });
    const data = isObject(doc['data']) && isObject(doc['data']['repository']) ? doc['data']['repository']['issues'] : null;
    if (!isObject(data) || !Array.isArray(data['nodes']) || !isObject(data['pageInfo'])) { failures.push({ at: `page after ${after ?? 'start'}`, error: 'no issues in the response' }); break; }
    for (const node of data['nodes']) {
      if (!isObject(node)) continue;
      issues.push(node);
      const comments = node['comments'];
      // shortcut: the first 100 comments of an issue, the rest reported missing; page through them once an issue that long needs judging.
      if (isObject(comments) && Array.isArray(comments['nodes']) && Number(comments['totalCount']) > comments['nodes'].length) failures.push({ at: `issue ${String(node['number'])}`, error: `${comments['nodes'].length} of ${String(comments['totalCount'])} comments fetched` });
    }
    const info = data['pageInfo'];
    if (info['hasNextPage'] !== true) { complete = true; break; }
    if (typeof info['endCursor'] !== 'string' || info['endCursor'] === after) { failures.push({ at: `page after ${after ?? 'start'}`, error: 'a next page without a new cursor' }); break; }
    after = info['endCursor'];
  }
  return { repo, state, fetchedAt: now().toISOString(), complete, issues, failures };
}

// A plan as the skill writes it (ledger.md, Plan); anything else is bad input, so a malformed plan changes nothing.
export function parsePlan(value: unknown): Plan {
  if (!isObject(value) || typeof value['id'] !== 'string' || !ID.test(value['id'])) throw new BadInput('the plan needs an id of letters, digits, dot, dash or underscore');
  if (typeof value['repo'] !== 'string' || !REPO.test(value['repo'])) throw new BadInput('the plan needs repo as owner/name');
  if (!Array.isArray(value['actions'])) throw new BadInput('the plan needs an actions list');
  const ids = new Set<string>();
  const actions = value['actions'].map((a: unknown): Action => {
    const where = isObject(a) && typeof a['id'] === 'string' ? `action ${a['id']}` : 'an action';
    const bad = (why: string) => new BadInput(`${where}: ${why}`);
    if (!isObject(a) || typeof a['id'] !== 'string' || !ID.test(a['id'])) throw bad('needs an id of letters, digits, dot, dash or underscore');
    if (ids.has(a['id'])) throw bad('the id is used twice');
    ids.add(a['id']);
    const issue = a['issue'];
    if (!Number.isSafeInteger(issue) || (issue as number) < 1) throw bad('needs the issue number');
    if (!KINDS.includes(a['kind'] as Kind)) throw bad(`kind must be one of ${KINDS.join(', ')}`);
    if (typeof a['updatedAt'] !== 'string' || Number.isNaN(Date.parse(a['updatedAt']))) throw bad('needs the updatedAt the issue had when planned');
    if (a['approved'] !== undefined && typeof a['approved'] !== 'boolean') throw bad('approved must be true or false');
    const text = (key: string) => a[key] === undefined || (typeof a[key] === 'string' && a[key] !== '');
    const names = (key: string) => a[key] === undefined || (Array.isArray(a[key]) && a[key].every((n: unknown) => typeof n === 'string' && n !== ''));
    if (!['body', 'title', 'comment'].every(text) || !['add', 'remove'].every(names)) throw bad('body, title and comment must be text, add and remove lists of label names');
    const kind = a['kind'] as Kind;
    if (kind === 'comment' && a['body'] === undefined) throw bad('a comment needs body');
    if (kind === 'edit' && a['body'] === undefined && a['title'] === undefined) throw bad('an edit needs title or body');
    if (kind === 'labels' && !((a['add'] as string[] | undefined)?.length || (a['remove'] as string[] | undefined)?.length)) throw bad('labels needs add or remove');
    if (kind === 'milestone' && !(a['milestone'] === null || (typeof a['milestone'] === 'string' && a['milestone'] !== ''))) throw bad('milestone needs a title or null');
    if (kind === 'close' && !REASONS.includes(a['reason'] as Reason)) throw bad(`a close needs reason ${REASONS.join(', ')}`);
    if (kind === 'close' && a['reason'] === 'duplicate' && (!Number.isSafeInteger(a['duplicateOf']) || a['duplicateOf'] === issue || (a['duplicateOf'] as number) < 1)) throw bad('a duplicate close needs duplicateOf, another issue number');
    if (kind === 'reopen' && a['comment'] === undefined) throw bad('a reopen needs comment, its reason');
    return a as Action;
  });
  return { id: value['id'], repo: value['repo'], actions };
}

// The marker every comment of an action carries, so a rerun finds the comment it already posted.
const markerOf = (plan: Plan, a: Action) => `<!-- backlog:${plan.id}/${a.id} -->`;
const withMarker = (text: string, marker: string) => `${text}\n\n${marker}`;

// The gh command of an action and its stdin.
export function commandOf(plan: Plan, a: Action): { args: string[]; input?: string } {
  const head = (verb: string) => ['issue', verb, String(a.issue), '-R', plan.repo];
  const marker = markerOf(plan, a);
  switch (a.kind) {
    case 'comment': return { args: [...head('comment'), '--body-file', '-'], input: withMarker(a.body ?? '', marker) };
    case 'edit': {
      const args = [...head('edit'), ...(a.title !== undefined ? ['--title', a.title] : [])];
      return a.body !== undefined ? { args: [...args, '--body-file', '-'], input: a.body } : { args };
    }
    case 'labels': return { args: [...head('edit'), ...(a.add ?? []).flatMap((l) => ['--add-label', l]), ...(a.remove ?? []).flatMap((l) => ['--remove-label', l])] };
    case 'milestone': return { args: [...head('edit'), ...(a.milestone === null || a.milestone === undefined ? ['--remove-milestone'] : ['--milestone', a.milestone])] };
    case 'close': return { args: [...head('close'), ...(a.reason === 'duplicate' ? ['--duplicate-of', String(a.duplicateOf)] : ['--reason', a.reason ?? '']), ...(a.comment !== undefined ? ['--comment', withMarker(a.comment, marker)] : [])] };
    case 'reopen': return { args: [...head('reopen'), '--comment', withMarker(a.comment ?? '', marker)] };
  }
}

const same = (x: string, y: string) => x.toLowerCase() === y.toLowerCase();
const trimmed = (s: string) => s.replace(/\r\n/g, '\n').trimEnd();

// Whether a fresh read shows the action's result.
function shows(view: View, plan: Plan, a: Action): boolean {
  const labels = view.labels.map((l) => l.name);
  switch (a.kind) {
    case 'comment': return view.comments.some((c) => c.body.includes(markerOf(plan, a)));
    case 'edit': return (a.title === undefined || view.title === a.title) && (a.body === undefined || trimmed(view.body) === trimmed(a.body));
    case 'labels': return (a.add ?? []).every((l) => labels.some((n) => same(n, l))) && !(a.remove ?? []).some((l) => labels.some((n) => same(n, l)));
    case 'milestone': return a.milestone === null || a.milestone === undefined ? view.milestone === null : view.milestone?.title === a.milestone;
    case 'close': return view.state === 'CLOSED' && view.stateReason === STATE_REASON[a.reason ?? 'completed'];
    case 'reopen': return view.state === 'OPEN';
  }
}

// Closes go last, so canonical edits and links land before a duplicate closes.
const runOrder = (actions: Action[]) => [...actions.filter((a) => a.kind !== 'close'), ...actions.filter((a) => a.kind === 'close')];
const shell = (args: string[]) => `gh ${args.map((x) => (/^[\w:./=-]+$/.test(x) ? x : `'${x.replace(/'/g, `'\\''`)}'`)).join(' ')}`;

// The dry run: each action in run order with its exact command, or why it would not run.
export function preview(plan: Plan, log: LogEntry[]) {
  return runOrder(plan.actions).map((a) => {
    const { args, input } = commandOf(plan, a);
    const status = a.approved !== true ? 'not approved' : log.some((e) => e.plan === plan.id && e.action === a.id && e.result === 'done') ? 'done before' : 'would run';
    return { id: a.id, issue: a.issue, status, command: shell(args), ...(input !== undefined ? { stdin: input } : {}) };
  });
}

// Runs the approved actions not done before: re-reads each issue, skips it when it changed since the plan (or since this skill's own last write to it), mutates, reads again to verify. `record` stores each entry as it happens, so an interrupted run resumes where it stopped.
export function applyPlan(plan: Plan, log: LogEntry[], { gh, sleep, now, record }: { gh: Gh; sleep: Sleep; now: () => Date; record: (e: LogEntry) => void }) {
  const entries = [...log];
  const doneIds = () => new Set(entries.filter((e) => e.plan === plan.id && e.result === 'done').map((e) => e.action));
  const note = (a: Action, result: LogEntry['result'], extra: { why?: string; updatedAt?: string } = {}) => {
    const entry: LogEntry = { plan: plan.id, action: a.id, issue: a.issue, result, ...extra, at: now().toISOString() };
    entries.push(entry);
    record(entry);
  };
  const view = (issue: number): View => JSON.parse(call(gh, sleep, ['issue', 'view', String(issue), '-R', plan.repo, '--json', 'state,stateReason,updatedAt,title,body,labels,milestone,comments'])) as View;
  const notApproved = plan.actions.filter((a) => a.approved !== true).map((a) => a.id);
  let stopped: string | null = null;
  for (const a of runOrder(plan.actions)) {
    if (a.approved !== true || doneIds().has(a.id)) continue;
    if (stopped) break;
    try {
      if (a.kind === 'close' && a.reason === 'duplicate') {
        const canonical = plan.actions.filter((c) => c.issue === a.duplicateOf && c.approved === true);
        if (canonical.some((c) => !doneIds().has(c.id))) { note(a, 'skipped', { why: `the actions on #${a.duplicateOf} are not all done` }); continue; }
      }
      const before = view(a.issue);
      // Already in place (a run stopped before it logged, or someone else did it): nothing to write, so nothing to overwrite. Its updatedAt is not recorded: it may hold someone else's change.
      if (shows(before, plan, a)) { note(a, 'done', { why: 'found in place' }); continue; }
      if (a.kind === 'close' && before.state === 'CLOSED') { note(a, 'skipped', { why: `already closed as ${String(before.stateReason)}` }); continue; }
      // This plan's own last write to the issue moved updatedAt; any later change is someone else's.
      const expected = [...entries].reverse().find((e) => e.plan === plan.id && e.issue === a.issue && e.updatedAt)?.updatedAt ?? a.updatedAt;
      // Fail closed: an unreadable time compares false and skips the action.
      if (!(Date.parse(before.updatedAt) <= Date.parse(expected))) { note(a, 'skipped', { why: `changed since the plan (updatedAt ${before.updatedAt})` }); continue; }
      const { args, input } = commandOf(plan, a);
      call(gh, sleep, args, input);
      const after = view(a.issue);
      if (shows(after, plan, a)) note(a, 'done', { updatedAt: after.updatedAt });
      else note(a, 'failed', { why: 'a fresh read does not show the change' });
    } catch (e) {
      note(a, 'failed', { why: firstLine(e) });
      if (e instanceof RateLimited) stopped = firstLine(e);
    }
  }
  const done = doneIds();
  const remaining = runOrder(plan.actions).filter((a) => a.approved === true && !done.has(a.id)).map((a) => a.id);
  const ran = entries.slice(log.length);
  return { done: ran.filter((e) => e.result === 'done').map((e) => e.action), skipped: ran.filter((e) => e.result === 'skipped').map((e) => ({ id: e.action, why: e.why })), failed: ran.filter((e) => e.result === 'failed').map((e) => ({ id: e.action, why: e.why })), notApproved, remaining, stopped };
}

// A program from an absolute folder of PATH, never by its bare name: Windows looks in the working folder, a project, first.
const programOf = (name: string) => (process.env['PATH'] ?? '').split(delimiter).filter((f) => isAbsolute(f)).map((f) => join(f, process.platform === 'win32' ? `${name}.exe` : name)).find((p) => {
  try { return statSync(p).isFile(); } catch { return false; }
});
// Without the caller's repository variables, which a git hook sets.
const gitEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|PREFIX)$/i.test(k)));
// No fsmonitor, which the repository's configuration could start; a git that hangs is killed after a minute.
const gitOptions = () => ({ env: gitEnv(), windowsHide: true, timeout: 60_000, killSignal: 'SIGKILL' as const });
const gitArgs = (root: string, args: string[]) => {
  return [programOf('git') ?? fail('git is not in an absolute folder of PATH'),['-c', 'core.fsmonitor=false', '-C', root, ...args]] as const;
};
const git = (root: string, ...args: string[]) => execFileSync(...gitArgs(root, args), { ...gitOptions(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const ignored = (root: string, path: string) => {
  const r = spawnSync(...gitArgs(root, ['check-ignore', '-q', '--', path]), gitOptions());
  if (r.status !== 0 && r.status !== 1) throw new Error(`git check-ignore failed: ${r.error?.message ?? String(r.stderr).trim()}`);
  return r.status === 0;
};
const isLink = (path: string) => {
  try { return lstatSync(path).isSymbolicLink(); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false; throw e; }
};

// The ledger folder, local only: a link in its path, tracked files in it or a .gitignore rule that keeps it are refused; else its line goes into info/exclude.
export function ledgerDir(root: string): string {
  for (const rel of ['.cedarloom', BASE, `${BASE}/inventory.json`, `${BASE}/applied.json`]) if (isLink(join(root, rel))) throw new Refused(`${rel} is a link`);
  if (git(root, 'ls-files', '--', BASE)) throw new Refused(`${BASE} holds tracked files`);
  const probe = `${BASE}/inventory.json`;
  if (!ignored(root, probe)) {
    // --git-path answers relative to the repository root, or absolute in a linked worktree.
    const exclude = resolve(root, git(root, 'rev-parse', '--git-path', 'info/exclude'));
    mkdirSync(dirname(exclude), { recursive: true });
    let text = '';
    try { text = readFileSync(exclude, 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
    appendFileSync(exclude, `${text && !text.endsWith('\n') ? '\n' : ''}${BASE}/\n`);
    if (!ignored(root, probe)) throw new Refused(`git does not ignore ${BASE}/ even with the line in info/exclude: a .gitignore rule keeps it`);
  }
  const dir = join(root, BASE);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

// A new file renamed over the old one, so a crash never leaves half a file.
const writeJson = (dir: string, name: string, value: unknown) => {
  const temp = join(dir, `${name}.${process.pid}.tmp`);
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameSync(temp, join(dir, name));
};

function readLog(dir: string): LogEntry[] {
  let text: string;
  try { text = readFileSync(join(dir, 'applied.json'), 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []; throw e; }
  const doc: unknown = JSON.parse(text);
  if (!isObject(doc) || !Array.isArray(doc['entries'])) throw new BadInput(`${BASE}/applied.json has no entries list`);
  return doc['entries'] as LogEntry[];
}

const realGh: Gh = (args, input) => execFileSync(programOf('gh') ?? fail('gh is not in an absolute folder of PATH'), args, { input: input ?? '', encoding: 'utf8', windowsHide: true, timeout: 120_000, killSignal: 'SIGKILL', maxBuffer: 1 << 28 });
const realSleep: Sleep = (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

function run(argv: string[], cwd: string, print: (s: string) => void): number {
  const usage = 'usage: node backlog.mts fetch <owner/repo> [--state open|closed|all] | apply --plan <file> [--apply]';
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, strict: true, options: { state: { type: 'string' }, plan: { type: 'string' }, apply: { type: 'boolean' } } });
  const [command, ...rest] = positionals;
  const root = git(cwd, 'rev-parse', '--show-toplevel');
  const now = () => new Date();
  if (command === 'fetch' && rest.length === 1 && REPO.test(rest[0] ?? '') && !values.plan && !values.apply) {
    const state = values.state ?? 'open';
    if (state !== 'open' && state !== 'closed' && state !== 'all') throw new BadInput(usage);
    const dir = ledgerDir(root);
    const inventory = { ...fetchIssues(rest[0] ?? '', state, realGh, realSleep, now), baseline: { commit: git(root, 'rev-parse', 'HEAD'), branch: git(root, 'rev-parse', '--abbrev-ref', 'HEAD') } };
    writeJson(dir, 'inventory.json', inventory);
    print(JSON.stringify({ file: `${BASE}/inventory.json`, issues: inventory.issues.length, complete: inventory.complete, failures: inventory.failures }, null, 2));
    return inventory.complete ? 0 : 1;
  }
  if (command === 'apply' && rest.length === 0 && values.plan && !values.state) {
    let raw: unknown;
    try { raw = JSON.parse(readFileSync(values.plan, 'utf8')); } catch (e) { throw new BadInput(`the plan file: ${firstLine(e)}`); }
    const plan = parsePlan(raw);
    const dir = ledgerDir(root);
    const log = readLog(dir);
    if (!values.apply) { print(JSON.stringify({ dryRun: true, actions: preview(plan, log) }, null, 2)); return 0; }
    const all = [...log];
    const result = applyPlan(plan, log, { gh: realGh, sleep: realSleep, now, record: (e) => { all.push(e); writeJson(dir, 'applied.json', { entries: all }); } });
    print(JSON.stringify(result, null, 2));
    return result.failed.length || result.skipped.length || result.remaining.length ? 1 : 0;
  }
  throw new BadInput(usage);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    process.exitCode = run(process.argv.slice(2), process.cwd(), console.log);
  } catch (e) {
    console.error(firstLine(e));
    process.exitCode = e instanceof Refused ? 1 : e instanceof BadInput || (e as { code?: unknown }).code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION' ? 2 : 3;
  }
}

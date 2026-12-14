// The mechanical parts of the backlog skill (ledger.md): `fetch` stores every issue in scope, all pages, in the local ledger; `apply` runs the approved actions of a plan, a dry run unless --apply;
// `propose` files proposals as issues for the owner and applies nothing, a dry run unless --apply; `panel` merges several models' verdict files; `spec` reads a model's spec check reply (refine.md).
// Usage, from a clone of the repository: node backlog.mts fetch <owner/repo> [--state open|closed|all] [--trusted-only]
//        node backlog.mts apply --plan <file> [--apply]
//        node backlog.mts propose <file> [--apply]
//        node backlog.mts panel <verdict file> <verdict file>...
//        node backlog.mts spec <reply file>
// Exit 0 ok, 1 something was not done (a refused ledger, a failed or skipped action, a run stopped by the rate limit, a spec that needs a rewrite), 2 bad input, 3 any other failure (git, gh, the file system).
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { RATE_LIMIT } from '../../watcher/policy.mjs';
import { FROM_BACKLOG, NEEDS_OWNER } from '../../watcher/watch.mts';
import { agentPost } from '../../pipeline/thread.mjs';
import { GIT, NO_FSMONITOR, gitOptions, trackedAt } from '../audit/token-budget.mts';

type Gh = (args: string[], input?: string) => string;
type Kind = 'comment' | 'edit' | 'labels' | 'defer' | 'milestone' | 'close' | 'reopen' | 'blocked-by';
type Reason = 'completed' | 'not planned' | 'duplicate';
type Action = {
  id: string; issue: number; kind: Kind; updatedAt: string; approved?: boolean;
  body?: string; title?: string; add?: string[]; remove?: string[]; milestone?: string | null;
  reason?: Reason; duplicateOf?: number; note?: string; blocker?: number | string; unblock?: boolean;
};
type Plan = { id: string; repo: string; actions: Action[] };
type LogEntry = { plan: string; repo: string; action: string; kind: Kind; issue: number; result: 'done' | 'skipped' | 'failed'; why?: string; updatedAt?: string; at: string };
type Failure = { at: string; error: string };
type View = { state: string; stateReason: string | null; updatedAt: string; title: string; body: string; labels: { name: string }[]; milestone: { title: string } | null; comments: { body: string; createdAt: string; author: { login: string } | null }[]; blockedBy?: string[] };

const BASE = '.cedarloom/backlog';
// No . or .. as the name: the plan's repository and a blocker's go into gh api paths.
const REPO = /^[\w-]+\/(?!\.\.?$)[\w.-]+$/;
const ID = /^[\w.-]+$/;
const KINDS: Kind[] = ['comment', 'edit', 'labels', 'defer', 'milestone', 'close', 'reopen', 'blocked-by'];
// The label the setup skill creates for an issue the owner parked; the question queue skips it.
const DEFERRED = 'cl:deferred';
// The verdict statuses of verify.md, the only votes a panel counts.
const STATUSES = ['not implemented', 'partial', 'on default branch', 'released', 'implemented differently', 'obsolete', 'cannot reproduce', 'unknown'];
// The spec check's criteria, each scored 1 to 5 (refine.md, Ready); a score under 4 or a confidence under 70 asks for a rewrite.
const CRITERIA = ['goal', 'checks', 'scope', 'context'];
// A blocker in another repository: owner/repo#n.
const REF = /^([\w-]+\/(?!\.\.?#)[\w.-]+)#([1-9]\d*)$/;
// Each blocker as owner/repo#n, open or closed, the list the watcher reads (docs/watcher-start-order.md#ready-issues, Blocked).
const BLOCKERS = '.[] | "\\(.repository_url | sub("^.*/repos/"; ""))#\\(.number)"';
const REASONS: Reason[] = ['completed', 'not planned', 'duplicate'];
const STATE_REASON: Record<Reason, string> = { completed: 'COMPLETED', 'not planned': 'NOT_PLANNED', duplicate: 'DUPLICATE' };
const PAGE = 50;
// Closing, reopening, labels and milestones need triage access or higher; anyone signed in can comment on a public issue.
const WRITERS = ['TRIAGE', 'WRITE', 'MAINTAIN', 'ADMIN'];
// One run files at most this many proposals: one per decision card or cluster, never one per action.
const MAX_PROPOSALS = 10;
// The only execution that applies a plan (SKILL.md, Controls): autonomous and recurring runs propose.
const APPLIES = 'plan-and-apply';

class Refused extends Error {}
class BadInput extends Error {}
class RateLimited extends Error {}

const fail = (why: string): never => { throw new Error(why); };
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const firstLine = (e: unknown) => {
  const x = e as { stderr?: unknown; message?: unknown };
  return String(x.stderr || x.message || e).trim().split('\n')[0] ?? '';
};

// One gh call. A rate limit stops the run without a retry: gh does not show the wait GitHub names (Retry-After), and a retry loop adds to the limit.
function call(gh: Gh, args: string[], input?: string): string {
  try {
    return gh(args, input);
  } catch (e) {
    if (RATE_LIMIT.test(firstLine(e))) throw new RateLimited(`rate limit, stopped without a retry: ${firstLine(e)}`);
    throw e;
  }
}

const FIELDS = `number title body state stateReason url createdAt updatedAt closedAt author { login }
  labels(first: 100) { nodes { name } } milestone { title number } assignees(first: 20) { nodes { login } }
  comments(first: 100) { totalCount nodes { author { login } body createdAt url } }
  closedByPullRequestsReferences(first: 20, includeClosedPrs: true) { nodes { number url state mergedAt } }`;
const QUERY = `query($owner: String!, $name: String!, $first: Int!, $after: String, $states: [IssueState!]) {
  repository(owner: $owner, name: $name) { viewerPermission issues(first: $first, after: $after, states: $states, orderBy: { field: CREATED_AT, direction: ASC }) {
    pageInfo { hasNextPage endCursor } nodes { ${FIELDS} } } } }`;

// Every issue of the repository in the state, page by page until GitHub reports no next page. A page that fails ends the fetch with complete false; errors GitHub returns beside data become failures.
export function fetchIssues(repo: string, state: 'open' | 'closed' | 'all', gh: Gh, now: () => Date) {
  const [owner = '', name = ''] = repo.split('/');
  const issues: Record<string, unknown>[] = [];
  const failures: Failure[] = [];
  let after: string | null = null;
  let complete = false;
  let viewerPermission: string | null = null;
  for (;;) {
    const args = ['api', 'graphql', '-f', `query=${QUERY}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `first=${PAGE}`];
    if (after) args.push('-f', `after=${after}`);
    if (state !== 'all') args.push('-f', `states[]=${state.toUpperCase()}`);
    const at = `page after ${after ?? 'start'}`;
    let text: string;
    try {
      text = call(gh, args);
    } catch (e) {
      // gh exits 1 on a GraphQL error and still prints the response, which may hold the page.
      const out = String((e as { stdout?: unknown }).stdout ?? '');
      if (e instanceof RateLimited || !out.includes('"data"')) { failures.push({ at, error: firstLine(e) }); break; }
      text = out;
    }
    let page: unknown;
    try { page = JSON.parse(text); } catch { failures.push({ at, error: 'gh printed no JSON' }); break; }
    const doc = isObject(page) ? page : {};
    for (const err of Array.isArray(doc['errors']) ? doc['errors'] : []) failures.push({ at, error: isObject(err) ? String(err['message']) : String(err) });
    const repository = isObject(doc['data']) && isObject(doc['data']['repository']) ? doc['data']['repository'] : null;
    if (typeof repository?.['viewerPermission'] === 'string') viewerPermission = repository['viewerPermission'];
    const data = repository ? repository['issues'] : null;
    if (!isObject(data) || !Array.isArray(data['nodes']) || !isObject(data['pageInfo'])) { failures.push({ at, error: 'no issues in the response' }); break; }
    for (const node of data['nodes']) {
      if (!isObject(node)) continue;
      issues.push(node);
      const comments = node['comments'];
      // shortcut: the first 100 comments of an issue, the rest reported missing; page through them once an issue that long needs judging.
      if (isObject(comments) && Array.isArray(comments['nodes']) && Number(comments['totalCount']) > comments['nodes'].length) failures.push({ at: `issue ${String(node['number'])}`, error: `${comments['nodes'].length} of ${String(comments['totalCount'])} comments fetched` });
    }
    const info = data['pageInfo'];
    if (info['hasNextPage'] !== true) { complete = true; break; }
    if (typeof info['endCursor'] !== 'string' || info['endCursor'] === after) { failures.push({ at, error: 'a next page without a new cursor' }); break; }
    after = info['endCursor'];
  }
  return { repo, state, fetchedAt: now().toISOString(), viewerPermission, complete, issues, failures };
}

// The issues with only trusted text, for a run nobody watches (--trusted-only): an issue whose author has no write access keeps its
// number and fields but loses its title, body and comments; a comment whose author has none loses its body. writes(login): write
// access to the repository, the rule the watcher's ready issues apply to whoever marks an issue ready.
export function trustedOnly(issues: Record<string, unknown>[], writes: (login: string) => boolean): Record<string, unknown>[] {
  const trusted = (node: unknown) => {
    const login = isObject(node) && isObject(node['author']) ? node['author']['login'] : null;
    return typeof login === 'string' && writes(login);
  };
  return issues.map((issue) => {
    const comments = isObject(issue['comments']) && Array.isArray(issue['comments']['nodes']) ? issue['comments'] : { nodes: [] };
    const nodes = trusted(issue) ? (comments['nodes'] as unknown[]).map((c) => (trusted(c) ? c : { ...(isObject(c) ? c : {}), body: null })) : [];
    return { ...issue, ...(trusted(issue) ? {} : { title: null, body: null }), comments: { ...comments, nodes } };
  });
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
    // gh splits a label argument at commas.
    const names = (key: string) => a[key] === undefined || (Array.isArray(a[key]) && a[key].every((n: unknown) => typeof n === 'string' && n !== '' && !n.includes(',')));
    if (!['body', 'title', 'note'].every(text) || !['add', 'remove'].every(names)) throw bad('body, title and note must be text, add and remove lists of label names without commas');
    const kind = a['kind'] as Kind;
    if (a['note'] !== undefined && kind !== 'close' && kind !== 'reopen') throw bad('only a close or reopen carries a note');
    if (kind === 'reopen' && a['note'] === undefined) throw bad('a reopen needs note, its justification');
    if (kind === 'comment' && a['body'] === undefined) throw bad('a comment needs body');
    if (kind === 'edit' && a['body'] === undefined && a['title'] === undefined) throw bad('an edit needs title or body');
    if (kind === 'labels' && !((a['add'] as string[] | undefined)?.length || (a['remove'] as string[] | undefined)?.length)) throw bad('labels needs add or remove');
    if (kind === 'milestone' && !(a['milestone'] === null || (typeof a['milestone'] === 'string' && a['milestone'] !== ''))) throw bad('milestone needs a title or null');
    if (kind === 'close' && !REASONS.includes(a['reason'] as Reason)) throw bad(`a close needs reason ${REASONS.join(', ')}`);
    if (kind === 'close' && a['reason'] === 'duplicate' && (!Number.isSafeInteger(a['duplicateOf']) || a['duplicateOf'] === issue || (a['duplicateOf'] as number) < 1)) throw bad('a duplicate close needs duplicateOf, another issue number');
    const blocker = kind === 'blocked-by' ? blockerOf(value['repo'] as string, a['blocker']) : null;
    if (kind === 'blocked-by' && (!blocker || (same(blocker.repo, value['repo'] as string) && blocker.number === issue))) throw bad('blocked-by needs blocker, another issue number or owner/repo#n');
    if (a['unblock'] !== undefined && (kind !== 'blocked-by' || typeof a['unblock'] !== 'boolean')) throw bad('only a blocked-by carries unblock, true or false');
    return a as Action;
  });
  return { id: value['id'], repo: value['repo'], actions };
}

// The blocker of a blocked-by action: a number in the plan's repository, or owner/repo#n in any.
function blockerOf(repo: string, blocker: unknown): { repo: string; number: number } | null {
  if (Number.isSafeInteger(blocker)) return (blocker as number) >= 1 ? { repo, number: blocker as number } : null;
  const m = typeof blocker === 'string' ? REF.exec(blocker) : null;
  return m && Number.isSafeInteger(Number(m[2])) ? { repo: m[1] ?? '', number: Number(m[2]) } : null;
}
const refOf = (plan: Plan, a: Action) => {
  const b = blockerOf(plan.repo, a.blocker) ?? fail(`action ${a.id}: no blocker`);
  return `${b.repo}#${b.number}`;
};
// The blocker's issue id, which the dependencies API takes in place of its number.
const idLookup = (plan: Plan, a: Action) => {
  const b = blockerOf(plan.repo, a.blocker) ?? fail(`action ${a.id}: no blocker`);
  return ['api', `repos/${b.repo}/issues/${b.number}`, '--jq', '.id'];
};

// A plan id used again for other actions would find their IDs done in the log and skip them: refused before anything runs.
function checkLog(plan: Plan, log: LogEntry[]) {
  for (const e of log.filter((x) => x.plan === plan.id)) {
    const a = plan.actions.find((x) => x.id === e.action);
    if (e.repo !== plan.repo || (a && (a.issue !== e.issue || a.kind !== e.kind))) throw new BadInput(`the log holds action ${e.action} of plan ${plan.id} for ${e.repo} #${e.issue} (${e.kind}); give a changed action a new id, or the plan a new id`);
  }
}

// The marker every comment of an action carries, so a rerun finds the comment it already posted.
const markerOf = (plan: Plan, a: Action) => `<!-- backlog:${plan.id}/${a.id} -->`;
const marked = (view: View, plan: Plan, a: Action, me: string) => view.comments.find((c) => c.author?.login === me && c.body.includes(markerOf(plan, a)));
const posted = (view: View, plan: Plan, a: Action, me: string) => marked(view, plan, a, me) !== undefined;
const commentOf = (plan: Plan, a: Action, text: string) => ({ args: ['issue', 'comment', String(a.issue), '-R', plan.repo, '--body-file', '-'], input: `${text}\n\n${markerOf(plan, a)}` });

// The gh command of an action and its stdin. A close's or reopen's note is a comment of its own, posted only once the action's checks pass: gh's --comment would post it before the close, and a failed close would leave it standing.
// A blocked-by command takes the blocker's issue id, read only when the action runs: the dry run shows a placeholder.
function commandOf(plan: Plan, a: Action, id = `<id of ${a.kind === 'blocked-by' ? refOf(plan, a) : ''}>`): { args: string[]; input?: string } {
  const head = (verb: string) => ['issue', verb, String(a.issue), '-R', plan.repo];
  switch (a.kind) {
    case 'comment': return commentOf(plan, a, a.body ?? '');
    case 'edit': {
      const args = [...head('edit'), ...(a.title !== undefined ? ['--title', a.title] : [])];
      return a.body !== undefined ? { args: [...args, '--body-file', '-'], input: a.body } : { args };
    }
    case 'labels': return { args: [...head('edit'), ...(a.add ?? []).flatMap((l) => ['--add-label', l]), ...(a.remove ?? []).flatMap((l) => ['--remove-label', l])] };
    case 'defer': return { args: [...head('edit'), '--add-label', DEFERRED] };
    case 'milestone': return { args: [...head('edit'), ...(a.milestone === null || a.milestone === undefined ? ['--remove-milestone'] : ['--milestone', a.milestone])] };
    case 'close': return { args: [...head('close'), ...(a.reason === 'duplicate' ? ['--duplicate-of', String(a.duplicateOf)] : ['--reason', a.reason ?? ''])] };
    case 'reopen': return { args: head('reopen') };
    case 'blocked-by': {
      const path = `repos/${plan.repo}/issues/${a.issue}/dependencies/blocked_by`;
      return { args: a.unblock === true ? ['api', '-X', 'DELETE', `${path}/${id}`] : ['api', '-X', 'POST', path, '-F', `issue_id=${id}`] };
    }
  }
}

const same = (x: string, y: string) => x.toLowerCase() === y.toLowerCase();
const trimmed = (s: string) => s.replace(/\r\n/g, '\n').trimEnd();

// Whether a fresh read shows the action's result; a comment counts only when the gh user `me` wrote it, so nobody else can mark it done.
function shows(view: View, plan: Plan, a: Action, me: string): boolean {
  const labels = view.labels.map((l) => l.name);
  switch (a.kind) {
    case 'comment': return posted(view, plan, a, me);
    case 'edit': return (a.title === undefined || view.title === a.title) && (a.body === undefined || trimmed(view.body) === trimmed(a.body));
    case 'labels': return (a.add ?? []).every((l) => labels.some((n) => same(n, l))) && !(a.remove ?? []).some((l) => labels.some((n) => same(n, l)));
    case 'defer': return labels.some((n) => same(n, DEFERRED));
    case 'milestone': return a.milestone === null || a.milestone === undefined ? view.milestone === null : view.milestone?.title === a.milestone;
    case 'close': return view.state === 'CLOSED' && view.stateReason === STATE_REASON[a.reason ?? 'completed'];
    case 'reopen': return view.state === 'OPEN';
    case 'blocked-by': return (view.blockedBy ?? []).some((r) => same(r, refOf(plan, a))) !== (a.unblock === true);
  }
}

// Closes go last, so canonical edits and links land before an issue closes.
const runOrder = (actions: Action[]) => [...actions.filter((a) => a.kind !== 'close'), ...actions.filter((a) => a.kind === 'close')];
const shell = (args: string[]) => `gh ${args.map((x) => (/^[\w:./=-]+$/.test(x) ? x : `'${x.replace(/'/g, `'\\''`)}'`)).join(' ')}`;

// The dry run: each action in run order with its exact command, or why it would not run.
export function preview(plan: Plan, log: LogEntry[]) {
  checkLog(plan, log);
  return runOrder(plan.actions).map((a) => {
    const { args, input } = commandOf(plan, a);
    const status = a.approved !== true ? 'not approved' : log.some((e) => e.plan === plan.id && e.action === a.id && e.result === 'done') ? 'done before' : 'would run';
    const note = a.note !== undefined ? commentOf(plan, a, a.note) : null;
    return { id: a.id, issue: a.issue, status, ...(note ? { note: { command: shell(note.args), stdin: note.input } } : {}), ...(a.kind === 'blocked-by' ? { lookup: shell(idLookup(plan, a)) } : {}), command: shell(args), ...(input !== undefined ? { stdin: input } : {}) };
  });
}

// Runs the approved actions not done before: re-reads each issue, skips it when it changed since the plan (or since this plan's own last write to it), mutates, reads again to verify. `record` stores each entry as it happens, so an interrupted run resumes where it stopped.
export function applyPlan(plan: Plan, log: LogEntry[], { gh, now, record }: { gh: Gh; now: () => Date; record: (e: LogEntry) => void }) {
  checkLog(plan, log);
  const entries = [...log];
  const doneIds = () => new Set(entries.filter((e) => e.plan === plan.id && e.result === 'done').map((e) => e.action));
  const note = (a: Action, result: LogEntry['result'], extra: { why?: string; updatedAt?: string } = {}) => {
    const entry: LogEntry = { plan: plan.id, repo: plan.repo, action: a.id, kind: a.kind, issue: a.issue, result, ...extra, at: now().toISOString() };
    entries.push(entry);
    record(entry);
  };
  const view = (a: Action): View => {
    const v = JSON.parse(call(gh, ['issue', 'view', String(a.issue), '-R', plan.repo, '--json', 'state,stateReason,updatedAt,title,body,labels,milestone,comments'])) as View;
    if (a.kind === 'blocked-by') v.blockedBy = call(gh, ['api', `repos/${plan.repo}/issues/${a.issue}/dependencies/blocked_by`, '--paginate', '--jq', BLOCKERS]).split('\n').filter(Boolean);
    return v;
  };
  const notApproved = plan.actions.filter((a) => a.approved !== true).map((a) => a.id);
  const pending = runOrder(plan.actions).filter((a) => a.approved === true && !doneIds().has(a.id));
  const me = pending.length ? call(gh, ['api', 'user', '--jq', '.login']).trim() : '';
  // Refused before the first write: without triage access a close fails after its note, which stays public.
  const access = pending.length ? call(gh, ['repo', 'view', plan.repo, '--json', 'viewerPermission', '--jq', '.viewerPermission']).trim() : '';
  if (pending.length && !WRITERS.includes(access)) throw new Error(`the gh user has ${access || 'no'} access to ${plan.repo}; applying needs triage or higher`);
  // An older gh lacks --duplicate-of: refused before the first write, so no canonical edit lands without its close.
  if (pending.some((a) => a.reason === 'duplicate') && !call(gh, ['issue', 'close', '--help']).includes('--duplicate-of')) throw new Error('this gh cannot close as duplicate (no --duplicate-of); update gh and rerun');
  let stopped: string | null = null;
  for (const a of pending) {
    if (stopped) break;
    try {
      if (a.kind === 'close' && a.reason === 'duplicate') {
        // Every action on the canonical issue, approved or not, lands first: an unapproved merge of requirements holds the close back.
        const open = plan.actions.filter((c) => c.issue === a.duplicateOf && !doneIds().has(c.id));
        if (open.length) { note(a, 'skipped', { why: `actions on #${a.duplicateOf} not done: ${open.map((c) => c.id).join(', ')}` }); continue; }
      }
      const before = view(a);
      // Already in place (a run stopped before it logged, or someone else did it): nothing to write, so nothing to overwrite. Its updatedAt is not recorded: it may hold someone else's change.
      if (shows(before, plan, a, me)) { note(a, 'done', { why: 'found in place' }); continue; }
      if (a.kind === 'close' && before.state === 'CLOSED') { note(a, 'skipped', { why: `already closed as ${String(before.stateReason)}` }); continue; }
      // This plan's own last write to the issue moved updatedAt; any later change is someone else's.
      const expected = entries.toReversed().find((e) => e.plan === plan.id && e.issue === a.issue && e.updatedAt)?.updatedAt ?? a.updatedAt;
      // This action's own note, posted by a run that failed before it logged the time, moved updatedAt too. No slack past the note's time: a later updatedAt may be someone else's edit, so it skips for a refreshed approval.
      const own = a.note !== undefined ? marked(before, plan, a, me)?.createdAt : undefined;
      const limit = own === undefined ? Date.parse(expected) : Math.max(Date.parse(expected), Date.parse(own));
      // Fail closed: an unreadable time compares false and skips the action.
      if (!(Date.parse(before.updatedAt) <= limit)) { note(a, 'skipped', { why: `changed since the plan (updatedAt ${before.updatedAt})` }); continue; }
      if (a.note !== undefined && !posted(before, plan, a, me)) {
        const c = commentOf(plan, a, a.note);
        call(gh, c.args, c.input);
      }
      const id = a.kind === 'blocked-by' ? call(gh, idLookup(plan, a)).trim() : undefined;
      if (id !== undefined && !/^\d+$/.test(id)) throw new Error(`no issue id for ${refOf(plan, a)}`);
      const { args, input } = commandOf(plan, a, id);
      call(gh, args, input);
      const after = view(a);
      if (shows(after, plan, a, me)) note(a, 'done', { updatedAt: after.updatedAt });
      else note(a, 'failed', { why: 'a fresh read does not show the change' });
    } catch (e) {
      note(a, 'failed', { why: firstLine(e) });
      if (e instanceof RateLimited) stopped = firstLine(e);
    }
  }
  const done = doneIds();
  const remaining = pending.filter((a) => !done.has(a.id)).map((a) => a.id);
  const ran = entries.slice(log.length);
  return { done: ran.filter((e) => e.result === 'done').map((e) => e.action), skipped: ran.filter((e) => e.result === 'skipped').map((e) => ({ id: e.action, why: e.why })), failed: ran.filter((e) => e.result === 'failed').map((e) => ({ id: e.action, why: e.why })), notApproved, remaining, stopped };
}

type Proposal = { title: string; issues: number[]; body: string };
// A proposals file: { repo, proposals: [{ title, issues, body }] }, one per decision card or cluster (apply.md, Propose).
export function parseProposals(value: unknown): { repo: string; proposals: Proposal[] } {
  if (!isObject(value) || typeof value['repo'] !== 'string' || !REPO.test(value['repo'])) throw new BadInput('the proposals file needs repo as owner/name');
  const list = value['proposals'];
  if (!Array.isArray(list) || list.length === 0 || list.length > MAX_PROPOSALS) throw new BadInput(`the proposals file needs a proposals list of 1 to ${MAX_PROPOSALS}: one per decision card or cluster`);
  const proposals = list.map((p: unknown, i): Proposal => {
    const bad = (why: string) => new BadInput(`proposal ${i + 1}: ${why}`);
    if (!isObject(p) || typeof p['title'] !== 'string' || !/^\S[^\n]{0,199}$/.test(p['title'])) throw bad('needs title, one line of 1 to 200 characters');
    if (typeof p['body'] !== 'string' || p['body'].trim() === '') throw bad('needs body');
    const issues = p['issues'];
    if (!Array.isArray(issues) || issues.length === 0 || !issues.every((n) => Number.isSafeInteger(n) && n >= 1) || new Set(issues).size !== issues.length) throw bad('needs issues, a list of distinct issue numbers');
    return { title: p['title'], body: p['body'], issues: [...issues].sort((a, b) => a - b) };
  });
  return { repo: value['repo'], proposals };
}

// The hidden line naming a proposal's issues: a proposal with the same line, open or closed, gets no second one, so a closed one stays rejected.
const proposalMarker = (p: Proposal) => `<!-- backlog-proposal: ${p.issues.join(',')} -->`;
const proposalCommand = (repo: string, p: Proposal) => ({
  args: ['issue', 'create', '-R', repo, '--title', p.title, '--label', FROM_BACKLOG, '--label', NEEDS_OWNER, '--body-file', '-'],
  // The agent line marks the body as a model's, never the owner's, where the watcher quotes it to a worker.
  input: agentPost(`${p.body.trimEnd()}\n\nIssues: ${p.issues.map((n) => `#${n}`).join(', ')}\n\nNothing changed yet: a backlog run proposes and applies nothing. To act on it, run the CedarLoom backlog skill on these issues with plan-and-apply and approve its actions, then close this issue; or close it.\n\n${proposalMarker(p)}`),
});

// Files each proposal as an issue for the owner, skipping one an earlier proposal already covers, open or closed; with apply false, a dry run that calls no gh.
export function propose(repo: string, proposals: Proposal[], gh: Gh, apply: boolean) {
  if (!apply) return { dryRun: true, proposals: proposals.map((p) => { const c = proposalCommand(repo, p); return { issues: p.issues, command: shell(c.args), stdin: c.input }; }) };
  const known = JSON.parse(call(gh, ['issue', 'list', '-R', repo, '--label', FROM_BACKLOG, '--state', 'all', '--limit', '1000', '--json', 'number,state,body'])) as { number: number; state: string; body: string }[];
  const filed: { issues: number[]; url: string }[] = [];
  const skipped: { issues: number[]; why: string }[] = [];
  const failed: { issues: number[]; why: string }[] = [];
  let stopped: string | null = null;
  for (const p of proposals) {
    if (stopped) { failed.push({ issues: p.issues, why: 'not run: the rate limit stopped the run' }); continue; }
    const same = known.find((o) => o.body.includes(proposalMarker(p)));
    if (same) { skipped.push({ issues: p.issues, why: `proposal #${same.number} (${same.state.toLowerCase()})` }); continue; }
    try {
      const c = proposalCommand(repo, p);
      const url = call(gh, c.args, c.input).trim();
      filed.push({ issues: p.issues, url });
      known.push({ number: Number(url.split('/').at(-1)), state: 'OPEN', body: c.input });
    } catch (e) {
      failed.push({ issues: p.issues, why: firstLine(e) });
      if (e instanceof RateLimited) stopped = firstLine(e);
    }
  }
  return { filed, skipped, failed, stopped };
}

// The ledger's execution control: only plan-and-apply applies a plan. A missing or unreadable ledger refuses too.
function checkExecution(dir: string) {
  let execution: unknown;
  try { execution = (JSON.parse(readFileSync(join(dir, 'ledger.json'), 'utf8')) as { settings?: { execution?: unknown } }).settings?.execution; } catch { execution = undefined; }
  if (execution !== APPLIES) throw new Refused(`the ledger's settings.execution is ${typeof execution === 'string' ? execution : 'not set'}: only ${APPLIES} applies a plan; an autonomous or recurring run files its proposals with \`propose\` (apply.md)`);
}

// Several models' verdict files merged: per issue each model's vote, the majority (the status more than half the files vote for, else
// null, so a missing vote never counts as agreement) and the top status's agreement count. A file is { model, verdicts: { "<issue>": { status, ... } } }.
export function panel(files: unknown[]) {
  if (files.length < 2) throw new BadInput('a panel needs two verdict files or more');
  const votes = new Map<number, Record<string, string>>();
  const models = new Set<string>();
  for (const [i, file] of files.entries()) {
    if (!isObject(file) || typeof file['model'] !== 'string' || !ID.test(file['model']) || !isObject(file['verdicts'])) throw new BadInput(`verdict file ${i + 1}: needs model, letters, digits, dot, dash or underscore, and verdicts per issue number`);
    const model = file['model'];
    if (models.has(model)) throw new BadInput(`verdict file ${i + 1}: model ${model} is in another file too`);
    models.add(model);
    for (const [key, verdict] of Object.entries(file['verdicts'])) {
      const issue = Number(key);
      if (!/^[1-9]\d*$/.test(key) || !Number.isSafeInteger(issue) || !isObject(verdict) || typeof verdict['status'] !== 'string' || !STATUSES.includes(verdict['status'])) throw new BadInput(`verdict file ${i + 1}: issue ${key} needs an issue number and a status of ${STATUSES.join(', ')}`);
      votes.set(issue, { ...votes.get(issue), [model]: verdict['status'] });
    }
  }
  return [...votes.entries()].sort(([x], [y]) => x - y).map(([issue, byModel]) => {
    const counts = new Map<string, number>();
    for (const status of Object.values(byModel)) counts.set(status, (counts.get(status) ?? 0) + 1);
    const ranked = [...counts.entries()].sort(([, x], [, y]) => y - x);
    const [top] = ranked;
    return { issue, votes: byModel, majority: top && top[1] * 2 > files.length ? top[0] : null, agreement: top?.[1] ?? 0 };
  });
}

// A model's spec check reply, { scores: { <criterion>: 1 to 5 }, confidence: 0 to 100 }: a rewrite when a criterion scores under 4 or the confidence is under 70.
export function specCheck(reply: unknown) {
  const scores = isObject(reply) && isObject(reply['scores']) ? reply['scores'] : null;
  const confidence = isObject(reply) ? reply['confidence'] : undefined;
  const score = (v: unknown) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 5;
  if (!scores || !CRITERIA.every((c) => score(scores[c])) || !Number.isFinite(confidence) || (confidence as number) < 0 || (confidence as number) > 100) {
    throw new BadInput(`the reply needs scores of ${CRITERIA.join(', ')}, each 1 to 5, and confidence from 0 to 100`);
  }
  const low = CRITERIA.filter((c) => (scores[c] as number) < 4);
  return { rewrite: low.length > 0 || (confidence as number) < 70, low, confidence: confidence as number };
}

const gitArgs = (root: string, args: string[]) => [GIT ?? fail('git is not in the macOS developer tools, /usr/bin, /usr/local/bin, /opt/homebrew/bin or Program Files'), [...NO_FSMONITOR, '-C', root, ...args]] as const;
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
function ledgerDir(root: string): string {
  for (const rel of ['.cedarloom', BASE, `${BASE}/inventory.json`, `${BASE}/inventory.partial.json`, `${BASE}/applied.json`]) if (isLink(join(root, rel))) throw new Refused(`${rel} is a link`);
  const hit = trackedAt(root, BASE);
  if (hit) throw new Refused(`${hit} is tracked`);
  // Every file of the ledger and the temporary files writeJson leaves after a failed rename: a rule that ignores only some would leave the rest to `git add .`.
  const allIgnored = () => ['inventory.json', 'inventory.partial.json', 'ledger.json', 'plan.json', 'proposals.json', 'applied.json', `inventory.json.${process.pid}.tmp`, `inventory.partial.json.${process.pid}.tmp`, `applied.json.${process.pid}.tmp`].every((name) => ignored(root, `${BASE}/${name}`));
  if (!allIgnored()) {
    // --git-path answers relative to the repository root, or absolute in a linked worktree.
    const exclude = resolve(root, git(root, 'rev-parse', '--git-path', 'info/exclude'));
    mkdirSync(dirname(exclude), { recursive: true });
    let text = '';
    try { text = readFileSync(exclude, 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
    if (!text.split(/\r?\n/).includes(`${BASE}/`)) appendFileSync(exclude, `${text && !text.endsWith('\n') ? '\n' : ''}${BASE}/\n`);
    if (!allIgnored()) throw new Refused(`git does not ignore ${BASE}/ even with the line in info/exclude: a .gitignore rule keeps it`);
  }
  const dir = join(root, BASE);
  mkdirSync(dir, { recursive: true });
  chmodSync(dir, 0o700);
  return dir;
}

// A new file renamed over the old one, so a crash never leaves half a file and a link at the name is replaced, not written through.
// A temporary file left by a killed run of the same process ID goes first; rmSync removes a link there without following it.
const writeJson = (dir: string, name: string, value: unknown) => {
  const temp = join(dir, `${name}.${process.pid}.tmp`);
  rmSync(temp, { force: true });
  try {
    writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    renameSync(temp, join(dir, name));
  } catch (e) {
    rmSync(temp, { force: true });
    throw e;
  }
};

function readLog(dir: string): LogEntry[] {
  let text: string;
  try { text = readFileSync(join(dir, 'applied.json'), 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []; throw e; }
  const doc: unknown = JSON.parse(text);
  if (!isObject(doc) || !Array.isArray(doc['entries'])) throw new BadInput(`${BASE}/applied.json has no entries list`);
  return doc['entries'] as LogEntry[];
}

// A program from an absolute folder of PATH, never by its bare name: Windows looks in the working folder, a project, first.
export const programOf = (name: string) => (process.env['PATH'] ?? '').split(delimiter).filter((f) => isAbsolute(f)).map((f) => join(f, process.platform === 'win32' ? `${name}.exe` : name)).find((p) => {
  try { return statSync(p).isFile(); } catch { return false; }
});
const realGh: Gh = (args, input) => execFileSync(programOf('gh') ?? fail('gh is not in an absolute folder of PATH'), args, { input: input ?? '', encoding: 'utf8', windowsHide: true, timeout: 120_000, killSignal: 'SIGKILL', maxBuffer: 1 << 28 });
// Whether login has write access to repo: admin or write (maintain reads as write) from the permission API, asked once per login. A
// bot login, which the API does not name so, and a failed lookup count as none, so no text passes on a guess. A rate limit stops the fetch.
const writers = (repo: string) => {
  const known = new Map<string, boolean>();
  return (login: string) => {
    if (!known.has(login)) {
      let write = false;
      if (/^[A-Za-z0-9-]+$/.test(login)) try { write = ['admin', 'write'].includes(JSON.parse(call(realGh, ['api', `repos/${repo}/collaborators/${login}/permission`])).permission); } catch (e) { if (e instanceof RateLimited) throw e; }
      known.set(login, write);
    }
    return known.get(login) === true;
  };
};
// Issue text reaches the terminal: JSON escapes the C0 controls, this DEL, the C1 controls and the bidirectional marks that could reorder a line.
const printable = (value: unknown) => JSON.stringify(value, null, 2).replace(/[\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

function run(argv: string[], cwd: string, print: (s: string) => void): number {
  const usage = 'usage: node backlog.mts fetch <owner/repo> [--state open|closed|all] [--trusted-only] | apply --plan <file> [--apply] | propose <file> [--apply] | panel <verdict file> <verdict file>... | spec <reply file>';
  let parsed;
  try { parsed = parseArgs({ args: argv, allowPositionals: true, strict: true, options: { state: { type: 'string' }, plan: { type: 'string' }, apply: { type: 'boolean' }, 'trusted-only': { type: 'boolean' } } }); } catch (e) { throw new BadInput(`${firstLine(e)}; ${usage}`); }
  const { values, positionals } = parsed;
  const [command, ...rest] = positionals;
  const now = () => new Date();
  const state = values.state ?? 'open';
  if (command === 'fetch' && rest.length === 1 && REPO.test(rest[0] ?? '') && !values.plan && !values.apply && (state === 'open' || state === 'closed' || state === 'all')) {
    const root = git(cwd, 'rev-parse', '--show-toplevel');
    const dir = ledgerDir(root);
    const fetched = fetchIssues(rest[0] ?? '', state, realGh, now);
    const only = values['trusted-only'] === true;
    const inventory = { ...fetched, trustedOnly: only, issues: only ? trustedOnly(fetched.issues, writers(rest[0] ?? '')) : fetched.issues, baseline: { commit: git(root, 'rev-parse', 'HEAD'), branch: git(root, 'rev-parse', '--abbrev-ref', 'HEAD') } };
    // A fetch that stopped early never replaces a complete inventory; the next complete one removes it.
    const name = inventory.complete ? 'inventory.json' : 'inventory.partial.json';
    writeJson(dir, name, inventory);
    if (inventory.complete) rmSync(join(dir, 'inventory.partial.json'), { force: true });
    print(printable({ file: `${BASE}/${name}`, issues: inventory.issues.length, viewerPermission: inventory.viewerPermission, trustedOnly: only, complete: inventory.complete, failures: inventory.failures }));
    return inventory.complete ? 0 : 1;
  }
  if (command === 'apply' && rest.length === 0 && values.plan && !values.state && !values['trusted-only']) {
    let raw: unknown;
    try { raw = JSON.parse(readFileSync(values.plan, 'utf8')); } catch (e) { throw new BadInput(`the plan file: ${firstLine(e)}`); }
    const plan = parsePlan(raw);
    const dir = ledgerDir(git(cwd, 'rev-parse', '--show-toplevel'));
    const log = readLog(dir);
    if (!values.apply) { print(printable({ dryRun: true, actions: preview(plan, log) })); return 0; }
    checkExecution(dir);
    const all = [...log];
    const result = applyPlan(plan, log, { gh: realGh, now, record: (e) => { all.push(e); writeJson(dir, 'applied.json', { entries: all }); } });
    print(printable(result));
    return result.failed.length || result.skipped.length || result.remaining.length ? 1 : 0;
  }
  const json = (file: string): unknown => {
    try { return JSON.parse(readFileSync(file, 'utf8')); } catch (e) { throw new BadInput(`${file}: ${firstLine(e)}`); }
  };
  if (command === 'propose' && rest.length === 1 && !values.state && !values.plan && !values['trusted-only']) {
    const { repo, proposals } = parseProposals(json(rest[0] ?? ''));
    const result = propose(repo, proposals, realGh, values.apply === true);
    print(printable(result));
    return 'failed' in result && result.failed.length ? 1 : 0;
  }
  const bare = !values.state && !values.plan && !values.apply && !values['trusted-only'];
  if (command === 'panel' && bare) { print(printable(panel(rest.map(json)))); return 0; }
  if (command === 'spec' && bare && rest.length === 1) {
    const result = specCheck(json(rest[0] ?? ''));
    print(printable(result));
    return result.rewrite ? 1 : 0;
  }
  throw new BadInput(usage);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    process.exitCode = run(process.argv.slice(2), process.cwd(), console.log);
  } catch (e) {
    console.error(printable(firstLine(e)));
    process.exitCode = e instanceof Refused || e instanceof RateLimited ? 1 : e instanceof BadInput ? 2 : 3;
  }
}

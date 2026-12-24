// CedarLoom backlog bridge: `fetch` stores every issue in scope through the repository's configured issue provider into
// .cedarloom/backlog/; `apply` previews or applies approved actions of a plan (dry-run unless --apply); `propose` records
// local backlog proposals in $XDG_STATE_HOME/cedarloom/watcher/proposals.jsonl, skipping suppressed fingerprints and creating
// zero tracker issues.
// Usage: node backlog.mts fetch <owner/repo> [--state open|closed|all] [--trusted-only]
//        node backlog.mts apply --plan <file> [--apply]
//        node backlog.mts propose <file> [--dry-run]
// Exit 0 ok, 1 something was not done (refused ledger, failed or skipped action, rate limit), 2 bad input, 3 other failure.
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { resolveConfig } from '@cedarloom/config/config';
import { gitProgram } from '@cedarloom/shared/git';
import { help } from '@cedarloom/shared/help';
import { hosted, runner } from '@cedarloom/providers/registry';
import { REPO_NAME } from '@cedarloom/contracts/names';
import { UNKNOWN_EDITOR, type Issue, type IssueProvider, type Post } from '@cedarloom/contracts/tracker';
import type { Run } from '@cedarloom/contracts/tracker';
import { childEnv } from '@cedarloom/shared/child';
import { RATE_LIMIT } from '@cedarloom/config/policy';
import { writers } from '@cedarloom/shared/precheck';
import { appBotOf, type IssueTrust, issueTrust } from './issue-trust.mts';
import { checkProposal, ProposalBadInput, recordProposals, type ProposalInput } from './proposals.mts';
import { ownImages } from '@cedarloom/shared/images';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';

type Gh = Run;
type Kind = 'comment' | 'edit' | 'labels' | 'defer' | 'milestone' | 'close' | 'reopen' | 'blocked-by';
type Reason = 'completed' | 'not planned' | 'duplicate';
type Action = {
  id: string; issue: number; kind: Kind; updatedAt: string; approved?: boolean;
  body?: string; title?: string; add?: string[]; remove?: string[]; milestone?: string | null;
  reason?: Reason; duplicateOf?: number; note?: string; blocker?: number | string; unblock?: boolean;
};
type Plan = { id: string; repo: string; actions: Action[] };
type LogEntry = { plan: string; repo: string; action: string; kind: Kind; issue: number; result: 'done' | 'skipped' | 'failed'; why?: string; updatedAt?: string; at: string };
type View = Issue & { comments: Post[]; blockedBy?: string[] };

const BASE = '.cedarloom/backlog';
const ID = /^[\w.-]+$/;
const KINDS: Kind[] = ['comment', 'edit', 'labels', 'defer', 'milestone', 'close', 'reopen', 'blocked-by'];
// The label of an issue the owner parked (labels.deferred); the question queue skips it.
const deferredOf = (repo: string) => resolveConfig({ project: null, repo }).labels.deferred;
const REF = /^((?!\.\.?\/)[A-Za-z0-9_][A-Za-z0-9._-]*\/(?!\.\.?#)[A-Za-z0-9._-]+)#([1-9]\d*)$/;
const REASONS: Reason[] = ['completed', 'not planned', 'duplicate'];
const STATE_REASON: Record<Reason, string> = { completed: 'COMPLETED', 'not planned': 'NOT_PLANNED', duplicate: 'DUPLICATE' };
const WRITERS = ['TRIAGE', 'WRITE', 'MAINTAIN', 'ADMIN'];
const MAX_PROPOSALS = 10;
const APPLIES = 'plan-and-apply';
const NO_FSMONITOR = ['-c', 'core.fsmonitor=false'];

class Refused extends Error {}
class BadInput extends Error {}
class RateLimited extends Error {}

const fail = (why: string): never => { throw new Error(why); };
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const firstLine = (e: unknown) => {
  const x = e as { stderr?: unknown; message?: unknown };
  return String(x.stderr || x.message || e).trim().split('\n')[0] ?? '';
};
const same = (x: string, y: string) => x.toLowerCase() === y.toLowerCase();
const trimmed = (s: string) => s.replace(/\r\n/g, '\n').trimEnd();

// One provider CLI call. A rate limit stops the run without a retry.
function call(gh: Gh, args: string[], input?: string): string {
  try {
    return gh(args, input);
  } catch (e) {
    if (RATE_LIMIT.test(firstLine(e))) throw new RateLimited(`rate limit, stopped without a retry: ${firstLine(e)}`);
    throw e;
  }
}

const wrapGh = (gh: Gh): Gh => Object.assign((args: string[], input?: string) => call(gh, args, input), gh.of ? { of: (tool: string) => wrapGh(gh.of!(tool)) } : {});
const hostsOf = (repo: string, gh: Gh) => {
  const providers = resolveConfig({ project: null, repo }).providers;
  const wrapped = wrapGh(gh);
  return hosted(providers, { repository: wrapped, ...(providers.issues === 'github' ? { issues: wrapped } : {}) });
};

// Every issue of repo in state through its configured IssueProvider.
export function fetchIssues(repo: string, state: 'open' | 'closed' | 'all', gh: Gh, now: () => Date) {
  return { repo, state, fetchedAt: now().toISOString(), ...hostsOf(repo, gh).issues.inventory(repo, state) };
}

// Keeps text only of posts that count (issue-trust.mts), their editors' too (--trusted-only). An issue whose provider reads no editors along is
// read again by itself, which gives its author, text and comments anew.
export function trustedOnly(issues: Record<string, unknown>[], trust: Pick<IssueTrust, 'counts'>, host: Pick<IssueProvider, 'read' | 'comments'>, repo: string): Record<string, unknown>[] {
  const nodesOf = (issue: Record<string, unknown>) => (isObject(issue['comments']) && Array.isArray(issue['comments']['nodes']) ? (issue['comments']['nodes'] as unknown[]).filter(isObject) : []);
  const listed = (p: Post) => ({ author: { login: p.author }, body: p.body, createdAt: p.at, url: p.url, editors: p.editors, association: p.association });
  const whole = (issue: Record<string, unknown>): Record<string, unknown> => {
    if (Array.isArray(issue['editors'])) return issue;
    const n = Number(issue['number']), item = host.read(repo, n, true);
    return { ...issue, ...listed(item), title: item.title, url: issue['url'], comments: { ...(isObject(issue['comments']) ? issue['comments'] : {}), nodes: nodesOf(issue).length ? host.comments(repo, n, false).slice(0, nodesOf(issue).length).map(listed) : [] } };
  };
  // A list names no tie of an author to the repository, so its host is asked for their access.
  const counts = (node: Record<string, unknown>) => trust.counts({
    author: isObject(node['author']) && typeof node['author']['login'] === 'string' ? node['author']['login'] : null,
    association: typeof node['association'] === 'string' && node['association'] !== 'NONE' ? node['association'] : 'COLLABORATOR',
    editors: Array.isArray(node['editors']) ? node['editors'] as Post['editors'] : [UNKNOWN_EDITOR], body: '', at: '', url: '',
  });
  const plain = ({ editors: _editors, association: _association, ...node }: Record<string, unknown>) => node;
  return issues.map((found) => {
    const issue = whole(found), trusted = counts(issue);
    return { ...plain(issue), ...(trusted ? {} : { title: null, body: null }), comments: { ...(isObject(issue['comments']) ? issue['comments'] : {}), nodes: trusted ? nodesOf(issue).map((c) => ({ ...plain(c), ...(counts(c) ? {} : { body: null }) })) : [] } };
  });
}

function blockerOf(repo: string, blocker: unknown): { repo: string; number: number } | null {
  if (Number.isSafeInteger(blocker)) return (blocker as number) >= 1 ? { repo, number: blocker as number } : null;
  const m = typeof blocker === 'string' ? REF.exec(blocker) : null;
  return m && Number.isSafeInteger(Number(m[2])) ? { repo: m[1] ?? '', number: Number(m[2]) } : null;
}

const refOf = (plan: Plan, a: Action) => {
  const b = blockerOf(plan.repo, a.blocker) ?? fail(`action ${a.id}: no blocker`);
  return `${b.repo}#${b.number}`;
};

const blockerId = (issues: IssueProvider, plan: Plan, a: Action) => {
  const b = blockerOf(plan.repo, a.blocker) ?? fail(`action ${a.id}: no blocker`);
  return issues.id(b.repo, b.number);
};

export function parsePlan(value: unknown): Plan {
  if (!isObject(value) || typeof value['id'] !== 'string' || !ID.test(value['id'])) throw new BadInput('the plan needs an id of letters, digits, dot, dash or underscore');
  if (typeof value['repo'] !== 'string' || !REPO_NAME.test(value['repo'])) throw new BadInput('the plan needs repo as owner/name');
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

function checkLog(plan: Plan, log: LogEntry[]) {
  for (const e of log.filter((x) => x.plan === plan.id)) {
    const a = plan.actions.find((x) => x.id === e.action);
    if (e.repo !== plan.repo || (a && (a.issue !== e.issue || a.kind !== e.kind))) {
      throw new BadInput(`the log holds action ${e.action} of plan ${plan.id} for ${e.repo} #${e.issue} (${e.kind}); give a changed action a new id, or the plan a new id`);
    }
  }
}

const markerOf = (plan: Plan, a: Action) => `<!-- backlog:${plan.id}/${a.id} -->`;
const marked = (view: View, plan: Plan, a: Action, me: string) => view.comments.find((c) => c.author === me && c.body.includes(markerOf(plan, a)));
const posted = (view: View, plan: Plan, a: Action, me: string) => marked(view, plan, a, me) !== undefined;
const markedText = (plan: Plan, a: Action, text: string) => `${ownImages(text).text}\n\n${markerOf(plan, a)}`;

function act(issues: IssueProvider, plan: Plan, a: Action, id: string) {
  const { repo } = plan, n = a.issue;
  switch (a.kind) {
    case 'comment': return void issues.comment(repo, n, markedText(plan, a, a.body ?? ''));
    case 'edit': return issues.edit(repo, n, { ...(a.title !== undefined ? { title: a.title } : {}), ...(a.body !== undefined ? { body: ownImages(a.body).text } : {}) });
    case 'labels': return issues.edit(repo, n, { addLabels: a.add ?? [], removeLabels: a.remove ?? [] });
    case 'defer': return issues.edit(repo, n, { addLabels: [deferredOf(repo)] });
    case 'milestone': return issues.edit(repo, n, { milestone: a.milestone ?? null });
    case 'close': return issues.close(repo, n, a.reason === 'duplicate' ? { duplicateOf: a.duplicateOf as number } : { reason: a.reason ?? '' });
    case 'reopen': return issues.reopen(repo, n);
    case 'blocked-by': return a.unblock === true ? issues.removeBlocker(repo, n, id) : issues.addBlocker(repo, n, id);
  }
}

function shows(view: View, plan: Plan, a: Action, me: string, issueProvider: string): boolean {
  const labels = view.labels.map((l) => l.name);
  switch (a.kind) {
    case 'comment': return posted(view, plan, a, me);
    case 'edit': return (a.title === undefined || view.title === a.title) && (a.body === undefined || trimmed(view.body) === trimmed(ownImages(a.body).text));
    case 'labels': return (a.add ?? []).every((l) => labels.some((n) => same(n, l))) && !(a.remove ?? []).some((l) => labels.some((n) => same(n, l)));
    case 'defer': return labels.some((n) => same(n, deferredOf(plan.repo)));
    case 'milestone': return a.milestone === null || a.milestone === undefined ? view.milestone === null : view.milestone === a.milestone;
    case 'close': return view.state === 'CLOSED' && (issueProvider !== 'github' || view.stateReason === STATE_REASON[a.reason ?? 'completed']);
    case 'reopen': return view.state === 'OPEN';
    case 'blocked-by': return (view.blockedBy ?? []).some((r) => same(r, refOf(plan, a))) !== (a.unblock === true);
  }
}

const runOrder = (actions: Action[]) => [...actions.filter((a) => a.kind !== 'close'), ...actions.filter((a) => a.kind === 'close')];
const shell = (args: string[]) => `gh ${args.map((x) => (/^[\w:./=-]+$/.test(x) ? x : `'${x.replace(/'/g, `'\\''`)}'`)).join(' ')}`;

function recorded(repo: string, fn: (issues: IssueProvider) => unknown, answer = '') {
  const providers = resolveConfig({ project: null, repo }).providers;
  const calls: { args: string[]; input: string | undefined }[] = [];
  fn(hosted(providers, { issues: (args, input) => { calls.push({ args, input }); return answer; } }).issues);
  return calls;
}

// Dry-run preview of each action in run order without performing writes.
export function preview(plan: Plan, log: LogEntry[]) {
  checkLog(plan, log);
  const providers = resolveConfig({ project: null, repo: plan.repo }).providers;
  return runOrder(plan.actions).map((a) => {
    const status = a.approved !== true ? 'not approved' : log.some((e) => e.plan === plan.id && e.action === a.id && e.result === 'done') ? 'done before' : 'would run';
    if (providers.issues !== 'github') return { id: a.id, issue: a.issue, kind: a.kind, provider: providers.issues, status };
    const id = a.kind === 'blocked-by' ? `<id of ${refOf(plan, a)}>` : '';
    const { args, input } = recorded(plan.repo, (issues) => act(issues, plan, a, id))[0]!;
    const text = a.note;
    const note = text !== undefined ? recorded(plan.repo, (issues) => issues.comment(plan.repo, a.issue, markedText(plan, a, text)))[0] : undefined;
    const lookup = a.kind === 'blocked-by' ? recorded(plan.repo, (issues) => blockerId(issues, plan, a), id)[0] : undefined;
    return {
      id: a.id,
      issue: a.issue,
      status,
      ...(note ? { note: { command: shell(note.args), stdin: note.input } } : {}),
      ...(lookup ? { lookup: shell(lookup.args) } : {}),
      command: shell(args),
      ...(input !== undefined ? { stdin: input } : {}),
    };
  });
}

// Runs approved actions not done before through the configured IssueProvider.
export function applyPlan(plan: Plan, log: LogEntry[], { gh, now, record }: { gh: Gh; now: () => Date; record: (e: LogEntry) => void }) {
  checkLog(plan, log);
  const entries = [...log];
  const doneIds = () => new Set(entries.filter((e) => e.plan === plan.id && e.result === 'done').map((e) => e.action));
  const note = (a: Action, result: LogEntry['result'], extra: { why?: string; updatedAt?: string } = {}) => {
    const entry: LogEntry = { plan: plan.id, repo: plan.repo, action: a.id, kind: a.kind, issue: a.issue, result, ...extra, at: now().toISOString() };
    entries.push(entry);
    record(entry);
  };
  const issueProvider = resolveConfig({ project: null, repo: plan.repo }).providers.issues;
  const { repository: host, issues } = hostsOf(plan.repo, gh);
  const view = (a: Action): View => {
    const v: View = { ...issues.view(plan.repo, a.issue), comments: issues.comments(plan.repo, a.issue, false) };
    if (a.kind === 'blocked-by') v.blockedBy = issues.blockers(plan.repo, a.issue, false).map((b) => `${b.repo}#${b.number}`);
    return v;
  };
  const notApproved = plan.actions.filter((a) => a.approved !== true).map((a) => a.id);
  const pending = runOrder(plan.actions).filter((a) => a.approved === true && !doneIds().has(a.id));
  const me = pending.length ? host.login() : '';
  const access = pending.length ? host.viewerPermission(plan.repo) : '';
  if (pending.length && !WRITERS.includes(access)) throw new Error(`the gh user has ${access || 'no'} access to ${plan.repo}; applying needs triage or higher`);
  if (pending.some((a) => a.reason === 'duplicate') && !issues.canCloseAsDuplicate()) throw new Error('this gh cannot close as duplicate (no --duplicate-of); update gh and rerun');
  let stopped: string | null = null;
  for (const a of pending) {
    if (stopped) break;
    try {
      if (a.kind === 'close' && a.reason === 'duplicate') {
        const open = plan.actions.filter((c) => c.issue === a.duplicateOf && !doneIds().has(c.id));
        if (open.length) { note(a, 'skipped', { why: `actions on #${a.duplicateOf} not done: ${open.map((c) => c.id).join(', ')}` }); continue; }
      }
      const before = view(a);
      if (shows(before, plan, a, me, issueProvider)) { note(a, 'done', { why: 'found in place' }); continue; }
      if (a.kind === 'close' && before.state === 'CLOSED') { note(a, 'skipped', { why: `already closed as ${String(before.stateReason)}` }); continue; }
      const expected = entries.toReversed().find((e) => e.plan === plan.id && e.issue === a.issue && e.updatedAt)?.updatedAt ?? a.updatedAt;
      const own = a.note !== undefined ? marked(before, plan, a, me)?.at : undefined;
      const limit = own === undefined ? Date.parse(expected) : Math.max(Date.parse(expected), Date.parse(own));
      if (!(Date.parse(before.updatedAt) <= limit)) { note(a, 'skipped', { why: `changed since the plan (updatedAt ${before.updatedAt})` }); continue; }
      if (a.note !== undefined && !posted(before, plan, a, me)) issues.comment(plan.repo, a.issue, markedText(plan, a, a.note));
      const id = a.kind === 'blocked-by' ? blockerId(issues, plan, a) : '';
      if (a.kind === 'blocked-by' && !id.trim()) throw new Error(`no issue id for ${refOf(plan, a)}`);
      act(issues, plan, a, id);
      const after = view(a);
      if (shows(after, plan, a, me, issueProvider)) note(a, 'done', { updatedAt: after.updatedAt });
      else note(a, 'failed', { why: 'a fresh read does not show the change' });
    } catch (e) {
      note(a, 'failed', { why: firstLine(e) });
      if (e instanceof RateLimited || RATE_LIMIT.test(firstLine(e))) stopped = firstLine(e);
    }
  }
  const done = doneIds();
  const remaining = pending.filter((a) => !done.has(a.id)).map((a) => a.id);
  const ran = entries.slice(log.length);
  return {
    done: ran.filter((e) => e.result === 'done').map((e) => e.action),
    skipped: ran.filter((e) => e.result === 'skipped').map((e) => ({ id: e.action, why: e.why })),
    failed: ran.filter((e) => e.result === 'failed').map((e) => ({ id: e.action, why: e.why })),
    notApproved,
    remaining,
    stopped,
  };
}

// Parses a backlog proposals JSON file into normalized ProposalInput items keyed by sorted issue numbers.
export function parseProposals(value: unknown): { repo: string; proposals: ProposalInput[] } {
  if (!isObject(value) || typeof value['repo'] !== 'string' || !REPO_NAME.test(value['repo'])) throw new BadInput('the proposals file needs repo as owner/name');
  const list = value['proposals'];
  if (!Array.isArray(list) || list.length === 0 || list.length > MAX_PROPOSALS) {
    throw new BadInput(`the proposals file needs a proposals list of 1 to ${MAX_PROPOSALS}: one per decision card or cluster`);
  }
  const proposals = list.map((p: unknown, i): ProposalInput => {
    const at = `proposal ${i + 1}`;
    const issues = isObject(p) ? p['issues'] : undefined;
    if (!Array.isArray(issues) || issues.length === 0 || !issues.every((n) => Number.isSafeInteger(n) && n >= 1) || new Set(issues).size !== issues.length) {
      throw new BadInput(`${at}: needs issues, a list of distinct issue numbers`);
    }
    const sorted = [...issues].sort((a, b) => a - b);
    try {
      return checkProposal({ ...(p as Omit<ProposalInput, 'key' | 'issues'>), key: `issues ${sorted.join(',')}`, issues: sorted }, at);
    } catch (e) {
      throw new BadInput(firstLine(e));
    }
  });
  return { repo: value['repo'], proposals };
}

function checkExecution(dir: string) {
  let execution: unknown;
  try { execution = (JSON.parse(readFileSync(join(dir, 'ledger.json'), 'utf8')) as { settings?: { execution?: unknown } }).settings?.execution; } catch { execution = undefined; }
  if (execution !== APPLIES) {
    throw new Refused(`the ledger's settings.execution is ${typeof execution === 'string' ? execution : 'not set'}: only ${APPLIES} applies a plan; an autonomous or recurring run records proposals with \`propose\``);
  }
}

const gitOpts = () => ({ env: childEnv(), windowsHide: true, timeout: 60_000, killSignal: 'SIGKILL' as const });
const gitCmd = () => gitProgram() ?? fail('git is in no absolute folder of PATH');
const git = (root: string, ...args: string[]) => execFileSync(gitCmd(), [...NO_FSMONITOR, '-C', root, ...args], { ...gitOpts(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function ignored(root: string, path: string): boolean {
  const r = spawnSync(gitCmd(), [...NO_FSMONITOR, '-C', root, 'check-ignore', '-q', '--', path], gitOpts());
  if (r.status !== 0 && r.status !== 1) throw new Error(`git check-ignore failed: ${r.error?.message ?? String(r.stderr).trim()}`);
  return r.status === 0;
}

function trackedAt(root: string, base: string): string | undefined {
  const real = realpathSync.native(root);
  const names = (rel: string) => {
    try { return [rel, relative(real, realpathSync.native(join(root, rel))).split(sep).join('/')]; } catch (e) {
      const { code } = e as NodeJS.ErrnoException;
      if (code === 'ENOENT' || code === 'ENOTDIR') return [rel];
      throw e;
    }
  };
  const parts = base.split('/');
  const above = parts.slice(0, -1).flatMap((_, i) => names(parts.slice(0, i + 1).join('/'))).map((p) => p.toLowerCase());
  const bases = names(base).map((p) => p.toLowerCase());
  const tracked = execFileSync(gitCmd(), [...NO_FSMONITOR, '-C', root, '--no-literal-pathspecs', '--icase-pathspecs', 'ls-files', '-z', '--', ...new Set([...above, ...bases])], { ...gitOpts(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 }).split('\0');
  return tracked.find((p) => p && (above.includes(p.toLowerCase()) || bases.some((b) => p.toLowerCase() === b || p.toLowerCase().startsWith(`${b}/`))));
}

const isLink = (path: string) => {
  try { return lstatSync(path).isSymbolicLink(); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false; throw e; }
};

function ledgerDir(root: string): string {
  for (const rel of ['.cedarloom', BASE, `${BASE}/inventory.json`, `${BASE}/inventory.partial.json`, `${BASE}/ledger.json`, `${BASE}/applied.json`]) {
    if (isLink(join(root, rel))) throw new Refused(`${rel} is a link`);
  }
  const hit = trackedAt(root, BASE);
  if (hit) throw new Refused(`${hit} is tracked`);
  const allIgnored = () => ['inventory.json', 'inventory.partial.json', 'ledger.json', 'plan.json', 'proposals.json', 'applied.json'].every((name) => ignored(root, `${BASE}/${name}`));
  if (!allIgnored()) {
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

const writeJson = (dir: string, name: string, value: unknown) => {
  writeFileAtomic(join(dir, name), `${JSON.stringify(value, null, 2)}\n`);
};

function readLog(dir: string): LogEntry[] {
  let text: string;
  try { text = readFileSync(join(dir, 'applied.json'), 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []; throw e; }
  const doc: unknown = JSON.parse(text);
  if (!isObject(doc) || !Array.isArray(doc['entries'])) throw new BadInput(`${BASE}/applied.json has no entries list`);
  return doc['entries'] as LogEntry[];
}

const realGh: Gh = runner({ stderr: 'echo', maxBuffer: 1 << 28 });

// Whose text of repo's issues counts. An access the host does not tell counts as none, but for a rate limit, which ends the fetch.
const trustOf = (repo: string) => {
  const { trustedAuthors, providers } = resolveConfig({ project: null, repo });
  const writes = writers((login) => { try { return hostsOf(repo, realGh).repository.permission(repo, login); } catch (e) { if (e instanceof RateLimited) throw e; return 'none'; } });
  return issueTrust({ repo, home: repo, cfg: { trustedAuthors, providers }, appBot: appBotOf({ providers }), writes });
};

// Issue text reaches the terminal: JSON escapes C0 controls, this DEL, C1 controls and bidirectional marks.
const printable = (value: unknown) => JSON.stringify(value, null, 2).replace(/[\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

function run(argv: string[], cwd: string, print: (s: string) => void): number {
  const usage = 'usage: node backlog.mts fetch <owner/repo> [--state open|closed|all] [--trusted-only] | apply --plan <file> [--apply] | propose <file> [--dry-run]';
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        state: { type: 'string' },
        plan: { type: 'string' },
        apply: { type: 'boolean' },
        'trusted-only': { type: 'boolean' },
        'dry-run': { type: 'boolean' },
      },
    });
  } catch (e) {
    throw new BadInput(`${firstLine(e)}; ${usage}`);
  }
  const { values, positionals } = parsed;
  const [command, ...rest] = positionals;
  const now = () => new Date();
  const state = values.state ?? 'open';

  if (command === 'fetch' && rest.length === 1 && REPO_NAME.test(rest[0] ?? '') && !values.plan && !values.apply && !values['dry-run'] && (state === 'open' || state === 'closed' || state === 'all')) {
    const repo = rest[0] ?? '';
    const root = git(cwd, 'rev-parse', '--show-toplevel');
    const dir = ledgerDir(root);
    const fetched = fetchIssues(repo, state, realGh, now);
    const only = values['trusted-only'] === true;
    const inventory = {
      ...fetched,
      trustedOnly: only,
      issues: only ? trustedOnly(fetched.issues, trustOf(repo), hostsOf(repo, realGh).issues, repo) : fetched.issues,
      baseline: { commit: git(root, 'rev-parse', 'HEAD'), branch: git(root, 'rev-parse', '--abbrev-ref', 'HEAD') },
    };
    const name = inventory.complete ? 'inventory.json' : 'inventory.partial.json';
    writeJson(dir, name, inventory);
    if (inventory.complete) rmSync(join(dir, 'inventory.partial.json'), { force: true });
    print(printable({ file: `${BASE}/${name}`, issues: inventory.issues.length, viewerPermission: inventory.viewerPermission, trustedOnly: only, complete: inventory.complete, failures: inventory.failures }));
    return inventory.complete ? 0 : 1;
  }

  if (command === 'apply' && rest.length === 0 && values.plan && !values.state && !values['trusted-only'] && !values['dry-run']) {
    let raw: unknown;
    try { raw = JSON.parse(readFileSync(values.plan, 'utf8')); } catch (e) { throw new BadInput(`the plan file: ${firstLine(e)}`); }
    const plan = parsePlan(raw);
    const dir = ledgerDir(git(cwd, 'rev-parse', '--show-toplevel'));
    const log = readLog(dir);
    if (!values.apply) {
      print(printable({ dryRun: true, actions: preview(plan, log) }));
      return 0;
    }
    checkExecution(dir);
    const all = [...log];
    const result = applyPlan(plan, log, { gh: realGh, now, record: (e) => { all.push(e); writeJson(dir, 'applied.json', { entries: all }); } });
    print(printable(result));
    return result.failed.length || result.skipped.length || result.remaining.length ? 1 : 0;
  }

  if (command === 'propose' && rest.length === 1 && !values.state && !values.plan && !values.apply && !values['trusted-only']) {
    const file = rest[0] ?? '';
    let raw: unknown;
    try { raw = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { throw new BadInput(`${file}: ${firstLine(e)}`); }
    const { repo, proposals } = parseProposals(raw);
    const result = recordProposals({ origin: 'backlog', repo, items: proposals, now: now(), dryRun: values['dry-run'] === true });
    print(printable(result));
    return 0;
  }

  throw new BadInput(usage);
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  try {
    process.exitCode = run(process.argv.slice(2), process.cwd(), console.log);
  } catch (e) {
    console.error(printable(firstLine(e)));
    process.exitCode = e instanceof Refused || e instanceof RateLimited ? 1 : e instanceof BadInput || e instanceof ProposalBadInput ? 2 : 3;
  }
}

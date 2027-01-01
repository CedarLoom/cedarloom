// The backlog plan both apply commands run, the watcher's through its issue provider and the skill's through a tracker CLI: how a
// plan is checked, previewed, logged and applied. Each brings its tracker's reads and writes.
import { join } from 'node:path';
import { isObject } from './is-object.mts';

export const BASE = '.cedarloom/backlog';
export const APPLIES = 'plan-and-apply';
export const ID = /^[\w.-]+$/;
export const KINDS = ['comment', 'edit', 'labels', 'defer', 'milestone', 'close', 'reopen', 'blocked-by'] as const;
export const REASONS = ['completed', 'not planned', 'duplicate'] as const;
export const STATE_REASON: Record<CloseReason, string> = { completed: 'COMPLETED', 'not planned': 'NOT_PLANNED', duplicate: 'DUPLICATE' };
export const WRITERS = ['TRIAGE', 'WRITE', 'MAINTAIN', 'ADMIN'];

export type ActionKind = (typeof KINDS)[number];
export type CloseReason = (typeof REASONS)[number];

export interface Action {
  readonly id: string;
  readonly issue: number;
  readonly kind: ActionKind;
  readonly updatedAt: string;
  readonly approved?: boolean | undefined;
  readonly body?: string | undefined;
  readonly title?: string | undefined;
  readonly add?: readonly string[] | undefined;
  readonly remove?: readonly string[] | undefined;
  readonly label?: string | undefined;
  readonly milestone?: string | null | undefined;
  readonly reason?: CloseReason | undefined;
  readonly duplicateOf?: number | undefined;
  readonly note?: string | undefined;
  readonly blocker?: number | string | undefined;
  readonly unblock?: boolean | undefined;
}

export interface Plan {
  readonly id: string;
  readonly repo: string;
  readonly actions: readonly Action[];
}

export interface LogEntry {
  readonly plan: string;
  readonly repo: string;
  readonly action: string;
  readonly kind: ActionKind;
  readonly issue: number;
  readonly result: 'done' | 'skipped' | 'failed';
  readonly why?: string | undefined;
  readonly updatedAt?: string | undefined;
  readonly at: string;
}

export type ActionStatus = 'would run' | 'not approved' | 'done before';

export interface ApplyResult {
  readonly done: string[];
  readonly skipped: { readonly id: string; readonly why?: string | undefined }[];
  readonly failed: { readonly id: string; readonly why?: string | undefined }[];
  readonly notApproved: string[];
  readonly remaining: string[];
  readonly stopped: string | null;
}

interface View {
  readonly state: string;
  readonly stateReason?: string | null | undefined;
  readonly updatedAt: string;
  readonly comments: readonly { readonly author: string | null; readonly body: string; readonly at: string }[];
}

/** What applying needs of one tracker. */
export interface Tracker<V extends View> {
  /** Why the tracker has no command for the action. */
  readonly unsupported?: (a: Action) => string | undefined;
  /** Checks, before the first write, that the account may apply the pending actions; its login, '' where unknown. */
  readonly login: (pending: readonly Action[]) => string;
  readonly view: (a: Action) => V;
  /** Whether view holds what the action writes; markers counts its comments read before the write. */
  readonly shows: (view: V, a: Action, me: string, markers?: number) => boolean;
  /** Why the action must not be written over what view holds. */
  readonly refusal?: (a: Action, view: V) => string | undefined;
  readonly comment: (a: Action, text: string) => void;
  readonly write: (a: Action, before: V) => void;
  readonly rateLimited: (e: unknown) => boolean;
}

/** A plan or a log that is not what apply reads. */
export class BadPlan extends Error {}

export const firstLine = (e: unknown): string => {
  const x = e as { stderr?: unknown; message?: unknown };
  return String(x.stderr || x.message || e).trim().split('\n')[0] ?? '';
};
export const same = (x: string, y: string): boolean => x.toLowerCase() === y.toLowerCase();
export const trimmed = (s: string): string => s.replace(/\r\n/g, '\n').trimEnd();

// Checks a plan object as the skill writes it (ledger.md). target checks and gives the repository, blockerOf reads a blocker in it,
// and check adds the tracker's own rules of an action.
export function parsePlan(
  value: unknown,
  { target, blockerOf, check }: {
    readonly target: (repo: string) => string;
    readonly blockerOf: (repo: string, blocker: unknown) => { readonly repo: string; readonly number: number } | null;
    readonly check?: (action: Record<string, unknown>, bad: (why: string) => Error) => void;
  },
): Plan {
  if (!isObject(value) || typeof value['id'] !== 'string' || !ID.test(value['id'])) throw new BadPlan('the plan needs an id of letters, digits, dot, dash or underscore');
  if (typeof value['repo'] !== 'string') throw new BadPlan('the plan needs repo');
  const repo = target(value['repo']);
  if (!Array.isArray(value['actions'])) throw new BadPlan('the plan needs an actions list');

  const ids = new Set<string>();
  const actions = value['actions'].map((a: unknown): Action => {
    const where = isObject(a) && typeof a['id'] === 'string' ? `action ${a['id']}` : 'an action';
    const bad = (why: string) => new BadPlan(`${where}: ${why}`);
    if (!isObject(a) || typeof a['id'] !== 'string' || !ID.test(a['id'])) throw bad('needs an id of letters, digits, dot, dash or underscore');
    if (ids.has(a['id'])) throw bad('the id is used twice');
    ids.add(a['id']);
    const issue = a['issue'];
    if (typeof issue !== 'number' || !Number.isSafeInteger(issue) || issue < 1) throw bad('needs the issue number');
    if (typeof a['kind'] !== 'string' || !(KINDS as readonly string[]).includes(a['kind'])) throw bad(`kind must be one of ${KINDS.join(', ')}`);
    if (typeof a['updatedAt'] !== 'string' || Number.isNaN(Date.parse(a['updatedAt']))) throw bad('needs the updatedAt the issue had when planned');
    if (a['approved'] !== undefined && typeof a['approved'] !== 'boolean') throw bad('approved must be true or false');
    const text = (key: string) => a[key] === undefined || (typeof a[key] === 'string' && a[key] !== '');
    const names = (key: string) => a[key] === undefined || (Array.isArray(a[key]) && a[key].every((n: unknown) => typeof n === 'string' && n !== '' && !n.includes(',')));
    if (!['body', 'title', 'note'].every(text) || !['add', 'remove'].every(names)) throw bad('body, title and note must be text, add and remove lists of label names without commas');
    const kind = a['kind'] as ActionKind;
    check?.(a, bad);
    if (a['note'] !== undefined && kind !== 'close' && kind !== 'reopen') throw bad('only a close or reopen carries a note');
    if (kind === 'reopen' && a['note'] === undefined) throw bad('a reopen needs note, its justification');
    if (kind === 'comment' && a['body'] === undefined) throw bad('a comment needs body');
    if (kind === 'edit' && a['body'] === undefined && a['title'] === undefined) throw bad('an edit needs title or body');
    if (kind === 'labels' && !((a['add'] as string[] | undefined)?.length || (a['remove'] as string[] | undefined)?.length)) throw bad('labels needs add or remove');
    if (kind === 'milestone' && !(a['milestone'] === null || (typeof a['milestone'] === 'string' && a['milestone'] !== ''))) throw bad('milestone needs a title or null');
    if (kind === 'close' && (typeof a['reason'] !== 'string' || !(REASONS as readonly string[]).includes(a['reason']))) throw bad(`a close needs reason ${REASONS.join(', ')}`);
    if (kind === 'close' && a['reason'] === 'duplicate' && (typeof a['duplicateOf'] !== 'number' || !Number.isSafeInteger(a['duplicateOf']) || a['duplicateOf'] === issue || a['duplicateOf'] < 1)) {
      throw bad('a duplicate close needs duplicateOf, another issue number');
    }
    const blocker = kind === 'blocked-by' ? blockerOf(repo, a['blocker']) : null;
    if (kind === 'blocked-by' && (!blocker || (same(blocker.repo, repo) && blocker.number === issue))) throw bad('blocked-by needs blocker, another issue number or owner/repo#n');
    if (a['unblock'] !== undefined && (kind !== 'blocked-by' || typeof a['unblock'] !== 'boolean')) throw bad('only a blocked-by carries unblock, true or false');
    return a as unknown as Action;
  });
  return { id: value['id'], repo, actions };
}

function checkLog(plan: Plan, log: readonly LogEntry[]): void {
  for (const e of log.filter((x) => x.plan === plan.id)) {
    const a = plan.actions.find((x) => x.id === e.action);
    if (e.repo !== plan.repo || (a && (a.issue !== e.issue || a.kind !== e.kind))) {
      throw new BadPlan(`the log holds action ${e.action} of plan ${plan.id} for ${e.repo} #${e.issue} (${e.kind}); give a changed action a new id, or the plan a new id`);
    }
  }
}

// The entries of applied.json in the ledger folder dir; read gives a file's text, null where there is none.
export function readLog(dir: string, read: (path: string) => string | null): LogEntry[] {
  const text = read(join(dir, 'applied.json'));
  if (text === null) return [];
  const doc: unknown = JSON.parse(text);
  if (!isObject(doc) || !Array.isArray(doc['entries'])) throw new BadPlan(`${BASE}/applied.json has no entries list`);
  return doc['entries'] as LogEntry[];
}

const markerOf = (plan: Plan, a: Action): string => `<!-- backlog:${plan.id}/${a.id} -->`;
// An existing marker comment counts only when the applying account (me) is known.
export const marked = <C extends { readonly author: string | null; readonly body: string }>(view: { readonly comments: readonly C[] }, plan: Plan, a: Action, me: string): C | undefined =>
  me === '' ? undefined : view.comments.find((c) => c.author === me && c.body.includes(markerOf(plan, a)));
export const markerCount = (view: Pick<View, 'comments'>, plan: Plan, a: Action): number => view.comments.filter((c) => c.body.includes(markerOf(plan, a))).length;
export const markedText = (plan: Plan, a: Action, text: string): string => `${text}\n\n${markerOf(plan, a)}`;
const runOrder = (actions: readonly Action[]): Action[] => [...actions.filter((a) => a.kind !== 'close'), ...actions.filter((a) => a.kind === 'close')];

// Each action in run order with its status, as show words it; writes nothing.
export function preview<T>(plan: Plan, log: readonly LogEntry[], show: (a: Action, status: ActionStatus) => T): T[] {
  checkLog(plan, log);
  return runOrder(plan.actions).map((a) =>
    show(a, a.approved !== true ? 'not approved' : log.some((e) => e.plan === plan.id && e.action === a.id && e.result === 'done') ? 'done before' : 'would run'));
}

// Runs the approved actions the log does not hold as done, each only on an issue unchanged since the plan, and reads it again after.
export function applyPlan<V extends View>(
  plan: Plan,
  log: readonly LogEntry[],
  tracker: Tracker<V>,
  { now, record }: { readonly now: () => Date; readonly record: (e: LogEntry) => void },
): ApplyResult {
  checkLog(plan, log);
  const entries: LogEntry[] = [...log];
  const doneIds = () => new Set(entries.filter((e) => e.plan === plan.id && e.result === 'done').map((e) => e.action));
  const note = (a: Action, result: LogEntry['result'], extra: { why?: string; updatedAt?: string } = {}) => {
    const entry: LogEntry = { plan: plan.id, repo: plan.repo, action: a.id, kind: a.kind, issue: a.issue, result, ...extra, at: now().toISOString() };
    record(entry);
    entries.push(entry);
  };

  const notApproved = plan.actions.filter((a) => a.approved !== true).map((a) => a.id);
  const pending = runOrder(plan.actions).filter((a) => a.approved === true && !doneIds().has(a.id));
  const me = pending.length ? tracker.login(pending) : '';

  let stopped: string | null = null;
  for (const a of pending) {
    if (stopped) break;
    try {
      if (a.kind === 'close' && a.reason === 'duplicate') {
        const open = plan.actions.filter((c) => c.issue === a.duplicateOf && !doneIds().has(c.id));
        if (open.length) { note(a, 'skipped', { why: `actions on #${a.duplicateOf} not done: ${open.map((c) => c.id).join(', ')}` }); continue; }
      }
      const unsupported = tracker.unsupported?.(a);
      if (unsupported) { note(a, 'skipped', { why: unsupported }); continue; }
      const before = tracker.view(a);
      if (tracker.shows(before, a, me)) { note(a, 'done', { why: 'found in place' }); continue; }
      if (a.kind === 'close' && before.state === 'CLOSED') { note(a, 'skipped', { why: `already closed as ${String(before.stateReason ?? 'CLOSED')}` }); continue; }

      // What this run or an earlier one wrote to the issue, its own note included, is no change since the plan.
      const logged = Date.parse(entries.toReversed().find((e) => e.plan === plan.id && e.issue === a.issue && e.updatedAt)?.updatedAt ?? '');
      const planned = Date.parse(a.updatedAt);
      const own = Date.parse((a.note !== undefined ? marked(before, plan, a, me)?.at : undefined) ?? '');
      const limit = Math.max(...[planned, logged, own].filter((ms) => !Number.isNaN(ms)));
      if (!(Date.parse(before.updatedAt) <= limit)) { note(a, 'skipped', { why: `changed since the plan (updatedAt ${before.updatedAt})` }); continue; }
      const refused = tracker.refusal?.(a, before);
      if (refused) { note(a, 'skipped', { why: refused }); continue; }

      if (a.note !== undefined && !marked(before, plan, a, me)) tracker.comment(a, a.note);
      const markers = a.kind === 'comment' ? markerCount(before, plan, a) : undefined;
      tracker.write(a, before);
      const after = tracker.view(a);
      if (tracker.shows(after, a, me, markers)) note(a, 'done', { updatedAt: after.updatedAt });
      else note(a, 'failed', { why: 'a fresh read does not show the change' });
    } catch (e) {
      note(a, 'failed', { why: firstLine(e) });
      if (tracker.rateLimited(e)) stopped = firstLine(e);
    }
  }

  const done = doneIds();
  const remaining = pending.filter((a) => !done.has(a.id)).map((a) => a.id);
  const ran = entries.slice(log.length);
  const why = (e: LogEntry) => ({ id: e.action, ...(e.why !== undefined ? { why: e.why } : {}) });
  return {
    done: ran.filter((e) => e.result === 'done').map((e) => e.action),
    skipped: ran.filter((e) => e.result === 'skipped').map(why),
    failed: ran.filter((e) => e.result === 'failed').map(why),
    notApproved,
    remaining,
    stopped,
  };
}

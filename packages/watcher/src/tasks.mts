// The task records (docs/monitor.md#task-records): the watcher appends one event per line to tasks.jsonl in its state folder, keyed by
// repository and issue or pull request, before a job leaves jobs.json; fold() reads them back as one record per task, from its queue
// or claim to the merge or close of its pull request. An event holds times, counts, outcomes, agents, model names, CedarLoom versions,
// review bot logins and hashed account ids only: no prompt, reply, code, path or command, apart from what a worker or its provider
// wrote in a reason's text.
// Usage: node tasks.mts [--json] [--since <n>m|h|d | <date>] [--repo <owner/repo>]... [--search <text>] [--<filter> <value>]...
// (the filters of packages/shared/src/task-filters.mts: --created-by, --status, --model, ...)
import { readFileSync } from 'node:fs';
import type { CiRun, ComparedFile, ReviewComment } from '@cedarloom/contracts/tracker';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { printableJson } from '@cedarloom/shared/child';
import { hookSettings } from '@cedarloom/config/config';
import { scope } from '@cedarloom/config/scope';
import { HOSTS, isAgent, runsOpenModels } from '@cedarloom/hosts/registry';
import { QUESTION } from '@cedarloom/shared/question';
import { stateFolder } from '@cedarloom/shared/state';
import { continued, endedInQueue, KINDS, median, total, type BotThread, type Ci, type Event, type Findings, type Job, type Kind, type PullTimes, type Review, type Span, type StepTokens, type Task, type TaskOrigin, type Tokens } from '@cedarloom/shared/task-record';
import { countsOf, type Filter, FILTER_NAMES, pickedBy, type Picks, rounds } from '@cedarloom/shared/task-filters';
import { RISKS } from '@cedarloom/shared/ranks';
import { NOT_PASSED } from './starts/failed-runs.mts';
import { type Text } from './records/pull-request.mts';

const iso = (t: string) => new Date(t).toISOString();
const first = (times: (string | null | undefined)[]) => times.filter((t): t is string => typeof t === 'string').sort()[0] ?? null;

// Whether the token rows of a job's own sessions (no subagent's, no external reviewer's) name a model other than pinned, the model the
// watcher started it with: an alias such as opus matches a model name that holds it, and a pin's bracketed variant is no part of the name.
// OpenCode's pin is provider/model and its rows name the model alone, by its full name.
// The rows of a host that leaves its subagents' sessions unmarked (marksSubagents) do not count: those run on their own models.
export function modelMismatch(pinned: string | undefined, tokens: Tokens[] | 'unreadable'): boolean {
  if (pinned === undefined || tokens === 'unreadable') return false;
  const variant = pinned.endsWith(']') ? pinned.indexOf('[', pinned.lastIndexOf(']', pinned.length - 2) + 1) : -1;
  const pin = (variant < 0 ? pinned : pinned.slice(0, variant)).toLowerCase();
  const other = (r: Tokens) => (runsOpenModels(r.agent) ? r.model.toLowerCase() !== pin.slice(pin.indexOf('/') + 1) : !r.model.toLowerCase().includes(pin));
  return tokens.some((r) => !r.subagent && !r.reviewer && !(isAgent(r.agent) && !HOSTS[r.agent].marksSubagents) && other(r));
}

// The scan's token rows (scan.mts --json) summed per model, account, subagent mark and type and reviewer mark.
export function tokensOf(rows: Tokens[]): Tokens[] {
  const sums = new Map<string, Tokens>();
  for (const r of rows) {
    const k = `${r.agent}\0${r.model}\0${r.account}\0${r.subagent}\0${r.subagent_type}\0${r.reviewer}`;
    const sum = sums.get(k) ?? { agent: r.agent, model: r.model, account: r.account, subagent: r.subagent, ...(r.subagent_type === undefined ? {} : { subagent_type: r.subagent_type }), reviewer: r.reviewer, input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
    for (const n of ['input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens'] as const) sum[n] += r[n];
    sums.set(k, sum);
  }
  return [...sums.values()];
}

// The findings of a review text, as the review kind of the workflow's text.mts renders them: `1. **Blocking: ...`.
export function findings(body: string): Findings {
  const count = (label: string) => body.match(new RegExp(`^\\s*\\d+\\. \\*\\*${label}:`, 'gm'))?.length ?? 0;
  return { blocking: count('Blocking'), important: count('Important'), minor: count('Minor') };
}

type Run = Pick<CiRun, 'headSha' | 'createdAt' | 'updatedAt' | 'status' | 'conclusion'>;
type LabelEvent = { event: string; label: string; at: string };
type PullReads = { opened: string; runs: Run[]; texts: Text[]; labels: LabelEvent[]; needsHuman: string };
// What GitHub's data says of a pull request: its CI rounds (the Actions runs of each of its heads, from the first created
// to the last updated, once all completed: red when one did not pass), its reviews (a submitted GitHub review with a body or a verdict,
// or a comment with findings, each from the last push before it), the watcher's questions on it and each span it carried needsHuman, its needsHuman label's name.
function reviewed(c: PullReads): PullTimes {
  const heads = Map.groupBy(c.runs, (r) => r.headSha);
  const ci = [...heads.values()].filter((rs) => rs.every((r) => r.status === 'completed')).map((rs): Ci => ({
    start: iso(first(rs.map((r) => r.createdAt)) ?? ''),
    end: iso(rs.map((r) => r.updatedAt).sort().at(-1) ?? ''),
    result: rs.some((r) => NOT_PASSED.includes(r.conclusion ?? '')) ? 'red' : 'green',
  })).sort((a, b) => a.start.localeCompare(b.start));
  const opened = iso(c.opened);
  const reviews = c.texts.filter((t) => !Number.isNaN(Date.parse(t.at))).filter((t) => (t.kind === 'review' && (t.body.trim() || ['APPROVED', 'CHANGES_REQUESTED'].includes(t.state ?? ''))) || (t.kind === 'comment' && Object.values(findings(t.body)).some(Boolean)))
    .map((t): Review => ({ start: ci.findLast((r) => r.start <= iso(t.at))?.start ?? opened, end: iso(t.at), findings: findings(t.body) }))
    .sort((a, b) => a.end.localeCompare(b.end));
  const owner: Span[] = [];
  for (const e of c.labels.filter((e) => e.label.toLowerCase() === c.needsHuman.toLowerCase()).sort((a, b) => a.at.localeCompare(b.at))) {
    const open = owner.at(-1)?.end === null ? owner.at(-1) : undefined;
    if (e.event === 'labeled' && !open) owner.push({ start: iso(e.at), end: null });
    else if (e.event === 'unlabeled' && open) open.end = iso(e.at);
  }
  return { pushed: first([...ci.map((r) => r.start), opened]) ?? opened, opened, ci, reviews, questions: c.texts.filter((t) => t.kind === 'comment' && t.body.startsWith(QUESTION)).length, owner };
}
type PullRef = { repo: string; issue: number | null; pr: number; at: string };
// The closed event of pull request pr; a needsHuman span still open ends with it.
export function closing({ repo, issue, pr, state, mergeCommit, bots, ...c }: PullRef & PullReads & { state: 'merged' | 'closed'; mergeCommit: string | null; bots?: BotThread[] }): Event {
  const at = iso(c.at), times = reviewed(c);
  return { event: 'closed', at, repo, issue, pr, state, ...times, owner: times.owner.map((s) => ({ ...s, end: s.end ?? at })), mergeCommit, ...(bots ? { bots } : {}) };
}
// The open event of pull request pr: what GitHub holds of it so far.
export const stillOpen = ({ repo, issue, pr, at, ...c }: PullRef & PullReads): Extract<Event, { event: 'open' }> => ({ event: 'open', at: iso(at), repo, issue, pr, ...reviewed(c) });

// The lines within which a later change to a review bot thread's line addresses it.
const ADDRESS_LINES = 3;
// The lines of one side a unified diff patch changes: on the old side each line it removes, and for lines it adds, the old line they
// come before; on the new side each line it adds, and for lines it removes, the new line they come before.
function changedLines(patch: string, side: 'old' | 'new'): number[] {
  const [own, other] = side === 'old' ? ['-', '+'] : ['+', '-'];
  const out: number[] = [];
  let line = 0;
  for (const l of patch.split('\n')) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
    if (hunk) line = Number(hunk[side === 'old' ? 1 : 2]);
    else if (l.startsWith(own)) out.push(line++);
    else if (l.startsWith(other)) out.push(line);
    else if (!l.startsWith('\\')) line++;
  }
  return out;
}
// The review bot threads of a merged pull request whose last head is head, each by its opening comment: addressed when a later commit
// of it changed a line within ADDRESS_LINES of the comment's line in the file the comment was written on (compared: the files from a
// commit to head, as the repository provider compares them, null where it gives none). A thread the forge names no file, line or
// commit for, or a comparison or patch it does not give (null: also where head did not grow from the commit, as after a rebase), counts
// for none.
// shortcut: the line is read on the side the comment was written on at its commit; a comment on a removed line reads as one on the new
// file, and a base merged in near the line after the comment reads as its fix. Read the side and leave the base's changes out once a
// forge's threads show how often either happens.
export function botThreads(comments: ReviewComment[], head: string, compared: (commit: string) => ComparedFile[] | null): BotThread[] {
  const opening = [...Map.groupBy(comments, (c) => c.thread).values()].map((cs) => cs.toSorted((a, b) => a.at.localeCompare(b.at))[0]!);
  return opening.flatMap((c) => {
    if (!c.bot || c.author === null || c.path === null || c.line === null || c.commit === null) return [];
    if (c.commit === head) return [{ bot: c.author, addressed: false }];
    const files = compared(c.commit);
    if (files === null) return [];
    const file = files.find((f) => f.path === c.path || f.previousPath === c.path);
    if (file && file.patch === null) return [];
    return [{ bot: c.author, addressed: file !== undefined && changedLines(file.patch!, 'old').some((l) => Math.abs(l - c.line!) <= ADDRESS_LINES) }];
  });
}

// The round gate's shadow of a second or later follow-up (docs/watcher/follow-ups.md#round-gate-shadow): each review bot thread it
// counts would start it where its line lies within ADDRESS_LINES of a line the last follow-up's push changed in the thread's file
// (pushed: that push's files, new side), else it would skip. A thread with no line or on the base's side of the diff (left), a file
// without a patch, or a push not compared (null) would start: the rule skips only what it can judge.
export function roundGate<T extends { path: string; line: number | null; left?: true }>(threads: T[], pushed: ComparedFile[] | null): { thread: T; start: boolean }[] {
  return threads.map((thread) => {
    const file = pushed?.find((f) => f.path === thread.path);
    const start = pushed === null || thread.line === null || thread.left === true || (file !== undefined && (file.patch === null || changedLines(file.patch, 'new').some((l) => Math.abs(l - thread.line!) <= ADDRESS_LINES)));
    return { thread, start };
  });
}

// The days after a merge within which a commit that reverts it counts.
export const REVERT_DAYS = 14;
const DAY = 86_400_000;
type Closed = Extract<Event, { event: 'closed' }>;
// The reverted events of merged (each a merged task's closed event with its merge commit, and that commit's subject) that commits (the
// default branch's, with their time, subject and body) revert: a commit whose message holds `This reverts commit <merge commit>`, or
// whose subject is `Revert "<subject>"` (a known subject only), as git revert and a pull request's revert button write them, the
// latter squash-merged with ` (#<n>)` after it. Only a commit at or after the merge counts, and a merge counts once, its first revert.
export function reverts(merged: { closed: Closed & { mergeCommit: string }; subject: string }[], commits: { oid: string; at: string; subject: string; body: string }[]): Extract<Event, { event: 'reverted' }>[] {
  const oldest = commits.toSorted((a, b) => a.at.localeCompare(b.at));
  return merged.flatMap(({ closed, subject }) => {
    const by = oldest.find((c) => c.oid !== closed.mergeCommit && Date.parse(c.at) >= Date.parse(closed.at) && (`${c.subject}\n${c.body}`.includes(`This reverts commit ${closed.mergeCommit}`) || (subject !== '' && c.subject.replace(/ \(#\d+\)$/, '') === `Revert "${subject}"`)));
    return by ? [{ event: 'reverted' as const, at: iso(by.at), repo: closed.repo, issue: closed.issue, pr: closed.pr, merge: closed.mergeCommit, commit: by.oid, title: by.subject }] : [];
  });
}

// The days after a merge within which a later fix of its lines counts, and the share of the code lines a fix replaces that the merge wrote
// from which on the fix counts.
export const FIX_DAYS = 3;
const FIX_SHARE = 0.5;
// A commit's title: its subject, or the title of the pull request it merged, which the forge writes into the subject (Gitea and Forgejo
// quoted, Azure DevOps after the number) or as the first line of the body (GitHub, GitLab).
export function titleOf(subject: string, body: string): string {
  const named = /^Merge pull request '(.+)' \(\S+\) from |^Merged PR \d+: (.+)$/.exec(subject);
  if (named) return named[1] ?? named[2]!;
  return /^Merge (?:pull request|branch) /.test(subject) ? body.trim().split('\n')[0] || subject : subject;
}
// A conventional commit's title: a type, an optional scope and mark, and a colon.
const TYPED = /^[a-z]+(?:\([^()]*\))?!?: /;
// Whether a commit's title says it fixes or reverts something, as the project writes titles: where most of recent, the default branch's
// latest titles, are conventional, by its type, a revert button's `Revert "..."` too; else by its words.
export function fixTitle(recent: string[]): (title: string) => boolean {
  const typed = recent.filter((t) => TYPED.test(t)).length * 2 > recent.length;
  const says = typed ? /^(?:fix|revert)(?:\([^()]*\))?!?: |^Revert "/ : /\b(?:fix(?:es|ed)?|hotfix|bugfix|revert(?:s|ed)?)\b/i;
  return (title) => says.test(title);
}
// The fixed-after events of merged (merged tasks' closed events with their merge commits) that commits (the default branch's first-parent
// commits, newest first as git log lists them, each with its time, title and the code lines it replaced, changed or removed against its
// first parent, per code file it changed) fix: the first commit listed after the merge, within FIX_DAYS of it, whose title says so (fixes)
// and that has at least FIX_SHARE of the lines it replaced from the merge commit. replaced: how many of the lines a commit replaced in a
// file each commit wrote, asked only where both changed it. The log's order, not the committer clock, says what came after: a merge queue
// commits before GitHub's merge time. A merge commit missing from commits, and a fix that only adds lines: none.
export function fixesAfter(merged: (Closed & { mergeCommit: string })[], commits: { oid: string; at: string; title: string; files: ReadonlyMap<string, number> }[], replaced: (oid: string, file: string) => ReadonlyMap<string, number>, fixes: (title: string) => boolean): Extract<Event, { event: 'fixed-after' }>[] {
  return merged.flatMap((closed) => {
    const index = commits.findIndex((c) => c.oid === closed.mergeCommit);
    if (index < 0) return [];
    const { files } = commits[index]!;
    const at = Date.parse(closed.at);
    for (const c of commits.slice(0, index).toReversed()) {
      if (Date.parse(c.at) - at > FIX_DAYS * DAY || !fixes(c.title)) continue;
      let all = 0, own = 0;
      for (const [file, lines] of c.files) {
        all += lines;
        if (lines && files.has(file)) own += replaced(c.oid, file).get(closed.mergeCommit) ?? 0;
      }
      if (own && own / all >= FIX_SHARE) return [{ event: 'fixed-after' as const, at: iso(c.at), repo: closed.repo, issue: closed.issue, pr: closed.pr, merge: closed.mergeCommit, commit: c.oid, title: c.title, share: own / all }];
    }
    return [];
  });
}

type Step = Exclude<Event, { event: 'ended' }> | (Extract<Event, { event: 'ended' }> & { kind: Kind });
// The events of each task, in the order of sorted (by time): the events of a pull request join those of the issue that an event names
// beside it, and the runs of one job (first) the task any of them names; a job with neither is a task of its own. An outside tracker's
// issue, which only an ended event names, is no issue of the repository with its number.
export function grouped<E extends Event>(sorted: E[]): E[][] {
  const issueKey = (e: Event) => `${((e.event === 'ended' ? e.tracker : undefined) ?? e.repo).toLowerCase()} issue ${e.issue}`;
  const issueOf = new Map<string, string>();
  for (const e of sorted) if (e.issue !== null && e.pr !== null) issueOf.set(`${e.repo.toLowerCase()}#${e.pr}`, issueKey(e));
  const run = (e: Event) => (e.event === 'ended' ? `${e.repo.toLowerCase()} ${e.first ?? e.job}` : '');
  const named = new Map<string, Event>();
  for (const e of sorted) if (run(e) && (e.issue !== null || e.pr !== null) && !named.has(run(e))) named.set(run(e), e);
  const groups = new Map<string, E[]>();
  for (const e of sorted) {
    const repo = e.repo.toLowerCase();
    const at = e.issue === null && e.pr === null ? named.get(run(e)) ?? e : e;
    const issue = at.issue !== null ? issueKey(at) : (at.pr === null ? undefined : issueOf.get(`${repo}#${at.pr}`));
    const k = issue !== undefined ? issue : at.pr !== null ? `${repo} pr ${at.pr}` : `${repo} job ${'job' in e ? e.first ?? e.job : e.at}`;
    groups.set(k, [...(groups.get(k) ?? []), e]);
  }
  return [...groups.values()];
}

// The step a token row of a job of kind on step was spent in, and by whom (StepTokens): a review or verify subagent of the workflow and an
// external reviewer spend on their own step, except in a job that is a review itself.
function spentIn(kind: Kind, step: string, r: Tokens): Pick<StepTokens, 'step' | 'role'> {
  const own = (other: string) => (kind === 'review' ? step : other);
  if (r.reviewer || r.subagent_type === 'cedarloom:review' || r.subagent_type === 'cedarloom:recheck') return { step: own('review'), role: 'reviewer' };
  if (r.subagent_type === 'cedarloom:verify') return { step: own('verify'), role: r.subagent_type };
  return { step, role: r.subagent ? r.subagent_type ?? 'subagent' : 'main' };
}
// The jobs of one task with the step whose output made each start (causedBy), by its first cause: a review's is the step of the newest job
// before it with findings taken, whose reviewers a cause without names takes; red checks' the step of the newest job before it that is no
// review; any other kind comes from outside the flow and stands for itself. A job outside a flow run takes the flow of the run before it.
function attributed(jobs: Job[]): Job[] {
  return jobs.map((j) => {
    const before = jobs.filter((o) => o.start < j.start).toSorted((a, b) => a.start.localeCompare(b.start));
    const flow = j.flow ?? before.findLast((o) => o.flow !== null)?.flow ?? null;
    const [cause, ...rest] = j.causes;
    if (!cause) return { ...j, flow };
    const found = cause.kind === 'review' ? before.findLast((o) => o.reviews.some((r) => r.taken > 0)) : undefined;
    const names = cause.names.length || !found ? cause.names : [...new Set(found.reviews.filter((r) => r.taken > 0).map((r) => r.reviewer))].sort();
    const causedBy = cause.kind === 'review' ? found?.step ?? 'review' : cause.kind === 'checks' ? before.findLast((o) => o.kind !== 'review')?.step ?? 'build' : cause.kind;
    return { ...j, flow, causes: [{ ...cause, names }, ...rest], causedBy };
  });
}

export type EndedStep = Extract<Event, { event: 'ended' }>;
// Whether the scan of a later run of e's job, which keeps its start, read e's sessions again: where both ran on one agent in one worktree.
// Their tokens count in that run alone.
export function readAgain(e: EndedStep, all: Pick<EndedStep, 'at' | 'job' | 'first' | 'sessions'>[]): boolean {
  const { sessions } = e;
  if (!continued(e.outcome) || !Array.isArray(sessions) || !sessions.length) return false;
  return all.some((o) => o.at > e.at && (o.first ?? o.job) === (e.first ?? e.job) && sessions.every((s) => Array.isArray(o.sessions) && o.sessions.includes(s)));
}

// The key of the issue or pull request a task's origin is read from: its issue in the tracker that holds it, else its pull request; null
// for a task with neither. A forge may number the two apart, so their marks differ.
export const originKey = (t: Pick<Task, 'repo' | 'tracker' | 'issue' | 'pr'>) => (t.issue !== null ? `${t.tracker ?? t.repo}#${t.issue}` : t.pr !== null ? `${t.repo}!${t.pr}` : null)?.toLowerCase() ?? null;

// One record per task (grouped), with what origins (origin.mts) says of its issue or pull request. A job's ended event counts once, its last; a field an older event does not hold is null, so --json prints
// every key (JSON drops an undefined one).
export function fold(events: Event[], origins: Record<string, TaskOrigin> = {}): Task[] {
  const sorted = events.filter((e): e is Step => e.event !== 'ended' || (KINDS as readonly string[]).includes(e.kind)).toSorted((a, b) => a.at.localeCompare(b.at));
  return grouped(sorted).map((all) => {
    // An issue that left the queue and came back waits from its return on: its holds before that are over.
    const back = all.findLastIndex((e, i) => e.event === 'dequeued' && all.slice(i + 1).some((later) => later.event !== 'dequeued'));
    const es = all.filter((e, i) => i > back || (e.event !== 'queued' && e.event !== 'dequeued'));
    const left = es.every((e) => e.event === 'queued' || e.event === 'dequeued') ? es.findLast((e) => e.event === 'dequeued') : undefined;
    const ended = [...new Map(es.flatMap((e) => (e.event === 'ended' ? [[e.job, e] as const] : []))).values()];
    const jobs = attributed(ended.map((e): Job => ({ job: e.job, kind: e.kind, start: iso(e.start), end: e.exitAt ?? e.at, outcome: e.outcome, sessionProvider: e.sessionProvider ?? null, agent: e.agent ?? null, model: e.model ?? null, effort: e.effort ?? null, version: e.version ?? null, inventory: e.inventory ?? null, flow: e.flow ?? null, step: e.step ?? e.kind, risk: RISKS.find((r) => r === e.risk) ?? null, causes: e.causes ?? (e.kind === 'conflict' ? [{ kind: 'conflict', names: [] }] : []), causedBy: null, reviews: e.reviews ?? [], tokens: readAgain(e, ended) ? [] : Array.isArray(e.tokens) ? e.tokens.map((r) => ({ ...r, ...spentIn(e.kind, e.step ?? e.kind, r) })) : null, calls: e.calls === 'unreadable' ? null : e.calls ?? null, reason: e.reason ?? null, waits: e.waits ?? null, ownerWaits: e.ownerWaits ?? [], roundGate: e.roundGate ?? null })));
    const closed = es.findLast((e) => e.event === 'closed');
    const queuedAt = es.find((e) => e.event === 'queued')?.at;
    const claimedAt = es.find((e) => e.event === 'claimed')?.at;
    const builds = jobs.filter((j) => j.kind === 'build' || j.kind === 'fix');
    // A job's end is its exit, which need not follow the order of the ended events.
    const build = builds.length ? { start: builds[0]!.start, end: builds.map((j) => j.end).sort().at(-1)! } : null;
    // A claim or a worker after the close is the issue's next attempt, whose jobs decide; a claim's workers start when it does.
    const claim = es.findLast((e) => e.event === 'claimed')?.at;
    const after = jobs.filter((j) => (!closed || j.start > closed.at) && (!claim || j.start >= claim));
    const retried = closed !== undefined && (after.length > 0 || es.some((e) => e.event === 'claimed' && e.at > closed.at));
    const outcome = left ? left.state : closed && !retried ? closed.state : after.at(-1)?.outcome ?? null;
    // Its pull request as GitHub last held it: closed, or open, also the one of an attempt after the close.
    const pull = (!closed || retried ? es.findLast((e): e is Extract<Step, { event: 'open' }> => e.event === 'open' && (!closed || e.at > closed.at)) : undefined) ?? closed;
    const ci = pull?.ci ?? [];
    const fix = jobs.flatMap((j) => (j.kind === 'follow-up' || j.kind === 'conflict' ? [{ start: j.start, end: j.end, kind: j.kind }] : []));
    const review = pull?.reviews ?? [];
    const last = es.at(-1)!;
    const merge = outcome === 'merged' ? closed?.mergeCommit : undefined;
    const within = (event: 'reverted' | 'fixed-after', days: number) => typeof merge === 'string' ? es.find((e) => e.event === event && e.merge === merge && Date.parse(e.at) - Date.parse(closed!.at) <= days * DAY)?.at ?? null : null;
    const reverted = within('reverted', REVERT_DAYS);
    const ref = {
      repo: last.repo,
      issue: es.find((e) => e.issue !== null)?.issue ?? null,
      pr: es.findLast((e) => e.pr !== null)?.pr ?? left?.closedBy ?? null,
      tracker: ended.findLast((e) => e.tracker !== undefined)?.tracker ?? null,
    };
    const origin = origins[originKey(ref) ?? ''];
    return {
      ...ref,
      title: origin?.title ?? null,
      author: origin?.author ?? null,
      authorGroup: origin?.authorGroup ?? null,
      priority: origin?.priority ?? null,
      size: origin?.size ?? null,
      flow: jobs.findLast((j) => j.flow !== null)?.flow ?? null,
      risk: RISKS.findLast((r) => jobs.some((j) => j.risk === r)) ?? RISKS.find((r) => r === origin?.risk) ?? null,
      outcome,
      start: first([...es.map((e) => e.at), ...jobs.map((j) => j.start), closed?.pushed, pull?.pushed])!,
      end: outcome === null ? null : left ? left.at : closed && !retried ? closed.at : after.map((j) => j.end).sort().at(-1) ?? null,
      reverted,
      fixedAfter: within('fixed-after', FIX_DAYS),
      // Each merged pull request's, the last closed event that recorded bots: a reopened issue's task can hold several, and an unread retry keeps the earlier sample.
      bots: [...new Map(es.flatMap((e) => (e.event === 'closed' && e.state === 'merged' && e.bots !== undefined ? [[e.pr, e.bots] as const] : []))).values()].flat(),
      phases: {
        queued: queuedAt ? { start: queuedAt, end: first([claimedAt, build?.start, es.find((e) => e.event === 'dequeued')?.at]) } : null,
        claimed: claimedAt ? { start: claimedAt, end: pull?.pushed ?? build?.end ?? null } : null,
        build,
        push: pull ? { start: pull.pushed, end: pull.opened } : null,
        ci, review, fix,
        owner: pull?.owner ?? [],
        merge: closed?.state === 'merged' ? { start: closed.ci.findLast((r) => r.result === 'green')?.end ?? closed.opened, end: closed.at } : null,
      },
      counts: {
        ciRed: ci.filter((r) => r.result === 'red').length,
        ciGreen: ci.filter((r) => r.result === 'green').length,
        findings: review.reduce((s, r) => ({ blocking: s.blocking + r.findings.blocking, important: s.important + r.findings.important, minor: s.minor + r.findings.minor }), { blocking: 0, important: 0, minor: 0 }),
        followUps: jobs.filter((j) => j.kind === 'follow-up' && !continued(j.outcome)).length,
        conflicts: jobs.filter((j) => j.kind === 'conflict' && !continued(j.outcome)).length,
        questions: pull?.questions ?? 0,
      },
      jobs,
    };
  });
}

// The values of a file of one JSON value per line (tasks.jsonl, choices.jsonl), none for a missing file; a line a crash cut off is skipped.
export function rows<T>(file: string): Partial<T>[] {
  let text = '';
  try { text = readFileSync(file, 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  return text.split('\n').flatMap((line) => {
    let e: Partial<T> | null;
    try { e = JSON.parse(line) as Partial<T> | null; } catch { return []; }
    return e && typeof e === 'object' ? [e] : [];
  });
}

// The events of file; a line that is no event (a write a crash cut off) is skipped.
export const read = (file: string): Event[] =>
  rows<Event>(file).filter((e): e is Event => typeof e.at === 'string' && !Number.isNaN(Date.parse(e.at)) && typeof e.repo === 'string' && ['queued', 'claimed', 'ended', 'open', 'closed', 'reverted', 'fixed-after', 'dequeued'].includes(String(e.event)));

// The watcher's tasks.jsonl, as the watcher finds its state folder.
export function tasksFile() {
  return join(stateFolder(), 'watcher', 'tasks.jsonl');
}

// origins.json beside it: what the tracker says of each task's issue or pull request, by originKey.
export const originsFile = () => join(dirname(tasksFile()), 'origins.json');
export function readOrigins(): Record<string, TaskOrigin> {
  try {
    return JSON.parse(readFileSync(originsFile(), 'utf8')) as Record<string, TaskOrigin>;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw e;
  }
}
// The records as they stand now, each with its origin.
export const tasksNow = () => fold(read(tasksFile()), readOrigins());

// --since: <n>m, <n>h, <n>d before now, or a date or time. A day its month does not have, such as 2026-02-30, is no date: Date.parse
// would roll it into the next month.
export function since(value: string): string {
  const span = /^([1-9]\d{0,5})([mhd])$/.exec(value);
  const date = /^(\d{4})-(\d\d)-(\d\d)/.exec(value);
  const real = date !== null && Number(date[3]) <= new Date(Date.UTC(Number(date[1]), Number(date[2]), 0)).getUTCDate();
  const at = span ? Date.now() - Number(span[1]) * { m: 60_000, h: 3_600_000, d: 86_400_000 }[span[2] as 'm' | 'h' | 'd'] : real ? Date.parse(value) : NaN;
  if (Number.isNaN(at)) throw new Error(`--since takes <n>m, <n>h, <n>d or a date such as 2026-12-01, not ${value}`);
  return new Date(at).toISOString();
}

// Whether each of a task's workers' tokens are known.
export const tokensKnown = (t: Task) => t.jobs.length > 0 && t.jobs.every((j) => j.tokens);
// A task's tokens (input, output and cache writes), null unless each of its workers' are known.
const spentBy = (t: Task) => (tokensKnown(t) ? t.jobs.reduce((s, j) => s + total(j.tokens)!, 0) : null);
// A task's tokens apart: those of its main sessions and of their subagents (input, output and cache writes), and the cache reads of
// both; null unless each of its workers' are known.
export function tokenParts(t: Task) {
  if (!tokensKnown(t)) return null;
  const rows = t.jobs.flatMap((j) => j.tokens!);
  return { main: total(rows.filter((r) => !r.subagent))!, subagents: total(rows.filter((r) => r.subagent))!, cacheReads: rows.reduce((s, r) => s + r.cache_read_input_tokens, 0) };
}
const clamp = (x: number) => Math.min(1, Math.max(0, x));
// A merged change's first try: one build or fix worker, no follow-up or conflict round, and no revert. A run that stopped at its usage
// limit is part of the job that continues it, not a worker of its own.
export const firstTry = (t: Task) => t.outcome === 'merged' && t.reverted === null && rounds(t) === 0 && t.jobs.filter((j) => (j.kind === 'build' || j.kind === 'fix') && !continued(j.outcome)).length === 1;
const HOUR = 3_600_000;
// Hours from a merged task's start to its merge, else null.
export const hoursToMerge = (t: Task) => (t.outcome === 'merged' && t.end ? (Date.parse(t.end) - Date.parse(t.start)) / HOUR : null);
// The time of waits within start to end, overlaps counted once; a wait that lasts runs to end.
export function within(waits: { from: string; to?: string }[], start: number, end: number): number {
  let sum = 0;
  let reach = start;
  for (const [a, b] of waits.map((w) => [Date.parse(w.from), w.to === undefined ? end : Date.parse(w.to)] as const).toSorted((x, y) => x[0] - y[0])) {
    const from = Math.max(a, reach);
    const to = Math.min(b, end);
    if (to > from) { sum += to - from; reach = to; }
  }
  return sum;
}
// A task's phase spans as waits; one without its end lasts.
const asWaits = (spans: (Span | null)[]) => spans.flatMap((s) => (s === null ? [] : [{ from: s.start, ...(s.end === null ? {} : { to: s.end }) }]));
// A task's waits on the owner: its needsHuman label spans and its jobs' owner waits. A worker's question sets the label while the worker
// waits: within() counts that time once.
const ownerWaits = (t: Task) => [...asWaits(t.phases.owner), ...t.jobs.flatMap((j) => j.ownerWaits)];
// A task's waits by cause in hours, to its end or now while it runs: queue, from its first queued event to its claim; owner, its
// needsHuman label spans and its jobs' owner waits; ci, its CI rounds; limit, its jobs' limit waits.
export function waits(t: Task, now: string): Record<'queue' | 'owner' | 'ci' | 'limit', number> {
  const end = Date.parse(t.end ?? now);
  const hours = (ms: number) => Math.round((ms / HOUR) * 100) / 100;
  const of = (ws: { from: string; to?: string }[]) => within(ws, Date.parse(t.start), end);
  return { queue: hours(of(asWaits([t.phases.queued]))), owner: hours(of(ownerWaits(t))), ci: hours(of(asWaits(t.phases.ci))), limit: hours(t.jobs.reduce((s, j) => s + (j.waits?.limit ?? 0) * 60_000, 0)) };
}
// Hours from a merged task's claim, else its first worker's start, to its merge, less its owner waits and CI rounds (waits), overlaps
// counted once, else null.
function workHours(t: Task) {
  if (t.outcome !== 'merged' || !t.end) return null;
  const from = Date.parse(t.phases.claimed?.start ?? first(t.jobs.map((j) => j.start)) ?? t.start);
  const to = Date.parse(t.end);
  return Math.max(0, to - from - within([...ownerWaits(t), ...asWaits(t.phases.ci)], from, to)) / HOUR;
}

// The median tokens of each job kind, over the jobs whose tokens are known. A run that continued is part of a job, not one: it is left
// out here and in a task's usual tokens, and its tokens count in the task's.
const whole = (j: Job) => !continued(j.outcome);
export function medians(tasks: Task[]): Map<Kind, number> {
  const byKind = Map.groupBy(tasks.flatMap((t) => t.jobs).filter((j) => j.tokens && whole(j)), (j) => j.kind);
  return new Map([...byKind].map(([kind, jobs]) => [kind, median(jobs.map((j) => total(j.tokens)!))]));
}

// One weighted part of a finished task's score (docs/monitor.md#task-scores): raw weight, scaled points and maxPoints out of 100
// (points null and maxPoints 0 when left out for missing data), structured raw values and the reason for any deduction or omission.
export type ScorePart = {
  name: 'merged' | 'firstCi' | 'rounds' | 'ownerTouches' | 'time' | 'tokens' | 'efficiency';
  weight: number;
  points: number | null;
  maxPoints: number;
  values: Record<string, number | string | null>;
  reason: string | null;
};

type RawPart = { name: ScorePart['name']; weight: number; ratio: number | null; values: ScorePart['values']; reason: string | null };

const round2 = (n: number) => Math.round(n * 100) / 100;

function rawScoreParts(t: Task, kinds: Map<Kind, number>, scores: boolean): RawPart[] {
  const hours = workHours(t);
  const tokens = spentBy(t);
  // The tokens its jobs' kinds take at their median.
  const usual = t.jobs.filter(whole).reduce((s, j) => s + (kinds.get(j.kind) ?? NaN), 0);
  const hasCalls = scores && t.jobs.length > 0 && t.jobs.every((j) => j.calls);
  const failed = hasCalls ? t.jobs.reduce((s, j) => s + j.calls!.failed, 0) : null;
  const repeated = hasCalls ? t.jobs.reduce((s, j) => s + j.calls!.repeated, 0) : null;
  const calls = failed !== null && repeated !== null ? failed + repeated : null;
  const firstCi = t.phases.ci[0]?.result ?? null;
  const firstCiRatio = t.phases.ci.length ? Number(firstCi === 'green') : null;
  const nRounds = rounds(t);
  const touches = t.phases.owner.length + t.counts.questions;
  const timeRatio = hours === null ? 0 : clamp((25 - hours) / 24);
  const tokensRatio = tokens === null || !(usual + tokens) ? null : usual / (usual + tokens);
  const callsRatio = calls === null ? null : clamp(1 - calls / 10);
  const median = Number.isFinite(usual) ? Math.round(usual) : null;
  return [
    { name: 'merged', weight: 40, ratio: t.outcome === 'merged' ? 1 : 0, values: { outcome: t.outcome }, reason: t.outcome === 'merged' ? null : `outcome was ${t.outcome}` },
    { name: 'firstCi', weight: 10, ratio: firstCiRatio, values: { result: firstCi, rounds: t.phases.ci.length }, reason: firstCiRatio === null ? 'no CI rounds' : firstCiRatio === 1 ? null : `first CI round was ${firstCi}` },
    { name: 'rounds', weight: 10, ratio: clamp(1 - nRounds / 3), values: { rounds: nRounds, followUps: t.counts.followUps, conflicts: t.counts.conflicts }, reason: nRounds === 0 ? null : `${nRounds} follow-up or conflict ${nRounds === 1 ? 'round' : 'rounds'}` },
    { name: 'ownerTouches', weight: 10, ratio: clamp(1 - touches / 2), values: { touches, ownerPhases: t.phases.owner.length, questions: t.counts.questions }, reason: touches === 0 ? null : `${touches} owner ${touches === 1 ? 'touch' : 'touches'}` },
    { name: 'time', weight: 10, ratio: timeRatio, values: { hours: hours === null ? null : round2(hours) }, reason: hours === null ? 'task did not merge' : timeRatio >= 1 ? null : `${Math.round(hours * 10) / 10} active hours to merge` },
    { name: 'tokens', weight: 10, ratio: tokensRatio, values: { tokens, median }, reason: tokensRatio === null ? 'worker tokens unread or no kind median' : tokensRatio >= 1 ? null : `${tokens} tokens vs ${median} kind median` },
    { name: 'efficiency', weight: 10, ratio: callsRatio, values: { failed, repeated }, reason: callsRatio === null ? (scores ? 'worker tool calls unread' : 'features.scores is off') : calls === 0 ? null : `${failed} failed and ${repeated} repeated tool calls` },
  ];
}

// The score breakdown of a finished task, null for a running one and one that ended in the queue (endedInQueue): each part of docs/monitor.md#task-scores with its scaled points
// and maxPoints out of 100 (omitted parts get points null and maxPoints 0), structured values and deduction or omission reason.
export function scoreParts(t: Task, kinds: Map<Kind, number>, scores: boolean): ScorePart[] | null {
  if (t.outcome === null || endedInQueue(t)) return null;
  const parts = rawScoreParts(t, kinds, scores);
  const activeWeight = parts.reduce((s, p) => s + (p.ratio === null ? 0 : p.weight), 0);
  return parts.map(({ name, weight, ratio, values, reason }) => ({
    name,
    weight,
    points: ratio === null || !activeWeight ? null : round2((100 * weight * ratio) / activeWeight),
    maxPoints: ratio === null || !activeWeight ? 0 : round2((100 * weight) / activeWeight),
    values,
    reason,
  }));
}

// The score of a finished task from 0 to 100, null for a running one and one that ended in the queue (endedInQueue), by the weights of docs/monitor.md#task-scores: each component
// earns its weight times a part from 0 to 1, and one the record holds no data for is left out, the rest scaled to 100. kinds: the
// median tokens per job kind (medians()); scores: features.scores, without which the efficiency part is left out.
export function score(t: Task, kinds: Map<Kind, number>, scores: boolean): number | null {
  if (t.outcome === null || endedInQueue(t)) return null;
  const known = rawScoreParts(t, kinds, scores).filter((p): p is RawPart & { ratio: number } => p.ratio !== null);
  return Math.round((100 * known.reduce((s, p) => s + p.weight * p.ratio, 0)) / known.reduce((s, p) => s + p.weight, 0));
}

// The phases in the order that takes an instant two of them share: the owner's wait first, then CI, so a slow CI shows as CI while a
// worker waits on it. An instant in none is wait.
const ORDER = ['owner', 'ci', 'review', 'fix', 'build', 'push', 'merge', 'claimed', 'queued'] as const;
export type Shares = { time: Partial<Record<(typeof ORDER)[number] | 'wait', number>>; tokens: Partial<Record<'build' | 'fix' | 'review', number>> | null };
const share = (parts: Record<string, number>, whole: number) => Object.fromEntries(Object.entries(parts).filter(([, n]) => n > 0).map(([k, n]) => [k, Math.round((n / whole) * 1000) / 1000]));
// Each phase's share of a task's time from its start to its end, or to now while it runs, and of its tokens: a build or fix worker's
// count for build, a review worker's for review, a follow-up or conflict worker's for fix; tokens null unless each worker's are known.
export function shares(t: Task, now: string): Shares {
  const end = t.end ?? now;
  const spans = ORDER.map((p) => [p, ([] as (Span | null)[]).concat(t.phases[p]).filter((s): s is Span => s !== null)] as const);
  const cuts = [...new Set([t.start, end, ...spans.flatMap(([, ss]) => ss.flatMap((s) => [s.start, s.end ?? end]))])].filter((c) => c >= t.start && c <= end).sort();
  const ms: Record<string, number> = {};
  for (const [i, a] of cuts.slice(0, -1).entries()) {
    const b = cuts[i + 1]!;
    const p = spans.find(([, ss]) => ss.some((s) => s.start <= a && (s.end ?? end) >= b))?.[0] ?? 'wait';
    ms[p] = (ms[p] ?? 0) + Date.parse(b) - Date.parse(a);
  }
  const tokens = spentBy(t);
  const byPhase: Record<string, number> = {};
  for (const j of t.jobs) {
    const p = j.kind === 'build' || j.kind === 'fix' ? 'build' : j.kind === 'review' ? 'review' : 'fix';
    byPhase[p] = (byPhase[p] ?? 0) + (total(j.tokens) ?? 0);
  }
  return { time: share(ms, Date.parse(end) - Date.parse(t.start)), tokens: tokens === null ? null : share(byPhase, tokens) };
}

// The options that pick tasks, and the tasks of all they pick: those of --repo and of each filter that ended at or after --since, or have
// not ended, oldest first. A filter takes a value it always offers or one a task holds, case aside; --created-by a login with or without @.
export const PICKS = { json: { type: 'boolean' }, since: { type: 'string' }, repo: { type: 'string', multiple: true }, search: { type: 'string' }, ...(Object.fromEntries(FILTER_NAMES.map((f) => [f, { type: 'string' }])) as Record<Filter, { type: 'string' }>) } as const;
export function picked(all: Task[], values: Picks & { since?: string | undefined; repo?: string[] | undefined }): Task[] {
  const picks: Picks = { search: values.search };
  for (const f of FILTER_NAMES) {
    const value = values[f];
    if (value === undefined) continue;
    const known = [...countsOf(all, f).keys()];
    const is = (named: string) => known.find((v) => v.toLowerCase() === named.toLowerCase());
    picks[f] = is(value) ?? (f === 'created-by' ? is(`@${value}`) : undefined);
    if (picks[f] === undefined) throw new Error(`--${f} takes ${known.join(', ') || 'no value yet'}, not ${value}`);
  }
  const from = values.since === undefined ? '' : since(values.since), inScope = scope(values.repo ?? [], []);
  return pickedBy(all, picks).filter((t) => (t.end === null || t.end >= from) && inScope(t.repo)).sort((a, b) => a.start.localeCompare(b.start));
}

// The picked tasks, each with its score, phase shares, token parts and waits.
function main(args: string[]) {
  const { values } = parseArgs({ args, options: PICKS });
  const now = new Date().toISOString();
  const all = tasksNow();
  const kinds = medians(all);
  const { scores } = hookSettings().features;
  const tasks = picked(all, values).map((t) => ({ ...t, score: score(t, kinds, scores), scoreParts: scoreParts(t, kinds, scores), shares: shares(t, now), tokens: tokenParts(t), waits: waits(t, now) }));
  if (values.json) return console.log(printableJson(tasks, 2));
  if (!tasks.length) return console.log('no tasks');
  const rows = [['TASK', 'OUTCOME', 'SCORE', 'START', 'END', 'CI RED/GREEN', 'FINDINGS B/I/M', 'FOLLOW-UPS', 'QUESTIONS', 'TOKENS'], ...tasks.map((t) => {
    const tokens = t.jobs.map((j) => total(j.tokens));
    return [
      `${t.repo}${t.issue === null ? '' : `#${t.issue}`}${t.pr === null ? '' : ` pr #${t.pr}`}`, t.outcome ?? 'open', t.score === null ? '' : String(t.score), t.start.slice(0, 16), t.end?.slice(0, 16) ?? '',
      `${t.counts.ciRed}/${t.counts.ciGreen}`, `${t.counts.findings.blocking}/${t.counts.findings.important}/${t.counts.findings.minor}`,
      String(rounds(t)), String(t.counts.questions), tokens.some((n) => n === undefined) ? 'not read' : String(tokens.reduce((s, n) => s! + n!, 0)),
    ];
  })];
  const widths = rows[0]!.map((_, i) => Math.max(...rows.map((r) => r[i]!.length)));
  for (const r of rows) console.log(r.map((c, i) => c.padEnd(widths[i]!)).join('  ').trimEnd());
}

if (import.meta.main) {
  try { main(process.argv.slice(2)); } catch (e) {
    console.error(`tasks: ${(e as Error).message}`);
    process.exitCode = 1;
  }
}

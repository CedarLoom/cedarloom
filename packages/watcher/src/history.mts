// The history of what happened (docs/monitor.md#history): the cedarloom command and a chat message (chat-acts.mts) append one line per write to actions.jsonl in
// the watcher's state folder (record), and history lists those lines merged with the task events of tasks.jsonl, the defaults of
// choices.jsonl, the guard's refusals of its action log and the decisions in the run journals, newest first.
// Usage: node history.mts record <json>
//        node history.mts [--json] [--since <n>m|h|d | <date>] [--repo <owner/repo>] [--actor cli|app|telegram|discord|slack|agent|watcher|owner] [--task <owner/repo#n>]
import { type Dirent, mkdirSync, readdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { type Byline, isAccount, isComputer, readJournal, reduceRun, runsRoot, type JournalEvent } from '@cedarloom/flow/journal';
import { refusedCalls } from '@cedarloom/guard/action-log';
import { escaped } from '@cedarloom/shared/child';
import { redact } from '@cedarloom/shared/redact';
import { ACTIONS, append } from './common.mts';
import { byline, bylineOf } from './byline.mts';
import { choicesFile, readChoices } from './choices.mts';
import { ENTRY } from './queue.mts';
import { isTakeRun } from './run-journal.mts';
import { read, rows, since, tasksFile } from './tasks.mts';
import { scope } from '@cedarloom/config/scope';

// scope, key: where a config write went, key as `config set` takes it; before and after: the values, null where redacted (a secret
// key, or a value holding a URL with a path) or unset. note: what the command gave a worker (tell, retry --note, handback --summary).
type Config = { scope: string; key: string; before: unknown; after: unknown; redacted: boolean };
// Who wrote an action: the terminal, the app, the chat service of a message or an agent's session.
const WRITERS = ['cli', 'app', 'telegram', 'discord', 'slack', 'agent'] as const;
const ACTORS = [...WRITERS, 'watcher', 'owner'] as const;
type Actor = (typeof ACTORS)[number];
// agent, session: of an agent's action, where known.
type Recorded = { at: string; actor: (typeof WRITERS)[number]; agent?: string | null; session?: string | null; command: string; target: string; repo: string | null; outcome: 'ok' | 'refused'; reason: string | null; note?: string; config: Config | null } & Byline;
// By: who did it, by the account at the code host, with a null host and id where an entry holds the login alone, and the computer's id; each null where the entry holds none.
type By = { account: { host: string | null; id: string | null; login: string } | null; computer: string | null };
const NOBODY: By = { account: null, computer: null };
const byOf = (e: Byline, login?: string): By => ({
  account: isAccount(e.account) ? e.account : login !== undefined && login !== 'owner' ? { host: null, id: null, login } : null,
  computer: isComputer(e.computer) ? e.computer : null,
});
// task: the owner/repo#n of the entry's task, by its issue where one is known, null where the log names none.
type Entry = { at: string; kind: 'action' | 'task' | 'choice' | 'refusal' | 'decision'; task: string | null; actor: Actor; agent: string | null; session: string | null; repo: string | null; command: string; target: string; outcome: string | null; reason: string | null; note?: string; config: Config | null } & By;

const text = (v: unknown) => (typeof v === 'string' && v ? v : null);
const safe = (v: unknown) => { const t = text(v); return t === null ? null : redact(t); };

// The line of a recorded action: only its own fields, so no other text reaches the file.
function recorded(r: Record<string, unknown>, at = new Date().toISOString()): Recorded {
  const c = r['config'] as Record<string, unknown> | null | undefined, note = safe(r['note']);
  if (!WRITERS.some((w) => w === r['actor']) || !['ok', 'refused'].includes(String(r['outcome'])) || !text(r['command']) || !text(r['target'])) throw new Error('not an action: actor, command, target and outcome are required');
  return {
    at, actor: r['actor'] as Recorded['actor'], ...(r['actor'] === 'agent' ? { agent: safe(r['agent']), session: safe(r['session']) } : {}), command: text(r['command'])!, target: safe(r['target'])!, repo: text(r['repo']), outcome: r['outcome'] as Recorded['outcome'], reason: safe(r['reason']), ...(note === null ? {} : { note }),
    config: c ? { scope: String(c['scope']), key: String(c['key']), before: c['before'] ?? null, after: c['after'] ?? null, redacted: c['redacted'] === true } : null,
  };
}

// An event of a run journal as a decision: an answer at a gate, a question or its answer, a take or a hand back; null for any other.
function decided(runId: string, e: JournalEvent): Pick<Entry, 'actor' | 'command' | 'reason' | keyof By> | null {
  switch (e.event) {
    case 'gate.resolved': return { actor: 'owner', command: e.decision, reason: safe(e.reason), ...byOf(e, e.actor) };
    case 'question.asked': return { actor: 'watcher', command: 'question', reason: safe(e.prompt), ...NOBODY };
    case 'question.answered': return { actor: 'owner', command: 'answer', reason: safe(e.text ?? e.answer), ...byOf(e, e.actor) };
    case 'claim.acquired': return isTakeRun(runId) ? { actor: 'owner', command: 'take', reason: null, ...byOf(e) } : null;
    case 'claim.released': return isTakeRun(runId) && e.reason === 'handback' ? { actor: 'owner', command: 'hand back', reason: safe(e.summary), ...byOf(e) } : null;
    default: return null;
  }
}

// A task by its issue and pull request in its repository, null for one it has none of.
type Named = { repo: string; issue: number | null; pr: number | null };
// The runs, each with its task and all its decisions, as an old journal can name the task of a new entry. An issue of an outside tracker is no issue of the
// repository; a take's run names no tracker, only the keys of its task.
function runs(): (Named & { id: string; decisions: Pick<Entry, 'at' | 'actor' | 'command' | 'reason' | keyof By>[] })[] {
  let found: Dirent[] = [];
  try { found = readdirSync(runsRoot(), { withFileTypes: true }); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') console.error(`history: runs left out: ${escaped((e as Error).message)}`); }
  return found.filter((f) => f.isDirectory()).flatMap(({ name: id }) => {
    try {
      const { events } = readJournal(id);
      const { repo, issue, pr, tracker, taskKeys } = reduceRun(id, events);
      if (repo === null) return [];
      const outside = tracker !== null || (isTakeRun(id) && !taskKeys.includes(`${repo}#${issue}`.toLowerCase()));
      return [{ id, repo, issue: outside ? null : issue, pr, decisions: events.flatMap((e) => { const d = decided(id, e); return d ? [{ at: e.at, ...d }] : []; }) }];
    } catch (e) { console.error(`history: run ${escaped(id)} left out, its journal is unreadable: ${escaped((e as Error).message)}`); return []; }
  });
}

// The entries since from (an ISO time) of the repository, actor and task named, newest first; a line that is no action is skipped.
function history(from: string, repo?: string, actor?: string, task?: string): Entry[] {
  const keep = scope(repo === undefined ? [] : [repo], []);
  const events = read(tasksFile()).map((e) => ({ ...e, own: e.event === 'ended' && e.tracker !== undefined ? null : e.issue }));
  const found = runs();
  // A pull request's entries belong to the task of its issue. A provider that numbers the two apart can hold an issue of the same number.
  const issues = new Set<string>(), issueOf = new Map<string, string>();
  for (const { repo: name, issue, pr } of [...events.map((e): Named => ({ repo: e.repo, issue: e.own, pr: e.pr })), ...found]) {
    if (issue === null) continue;
    issues.add(`${name}#${issue}`.toLowerCase());
    if (pr !== null) issueOf.set(`${name}#${pr}`.toLowerCase(), `${name}#${issue}`);
  }
  // Null for a pull request whose number an issue has too, as its owner/repo#n names that issue.
  const taskOf = ({ repo: name, issue, pr }: Named) => {
    if (issue !== null) return `${name}#${issue}`;
    const ref = `${name}#${pr}`, at = ref.toLowerCase();
    return pr === null ? null : issueOf.get(at) ?? (issues.has(at) ? null : ref);
  };
  // The task a text names as owner/repo#n, by its issue or pull request.
  const named = (ref: string) => (!ENTRY.test(ref) ? null : issues.has(ref.toLowerCase()) ? ref : issueOf.get(ref.toLowerCase()) ?? ref);
  const actions = rows<Recorded>(ACTIONS).filter((a): a is Recorded => typeof a.at === 'string' && !Number.isNaN(Date.parse(a.at)) && typeof a.command === 'string' && typeof a.target === 'string')
    .map((a): Entry => ({ at: a.at, kind: 'action', task: named(a.target), actor: WRITERS.includes(a.actor) ? a.actor : 'cli', agent: a.agent ?? null, session: a.session ?? null, repo: a.repo ?? null, command: a.command, target: a.target, outcome: a.outcome ?? null, reason: a.reason ?? null, ...(typeof a.note === 'string' ? { note: a.note } : {}), config: a.config ?? null, ...byOf(a) }));
  // An open event tells no more than that its pull request changed.
  const tasks = events.filter((e) => e.event !== 'open').map((e): Entry => ({
    at: e.at, kind: 'task', task: taskOf({ repo: e.repo, issue: e.own, pr: e.pr }), actor: 'watcher', agent: null, session: null, repo: e.repo, command: e.event, target: `${e.repo}#${e.pr ?? e.issue ?? ''}`,
    outcome: e.event === 'ended' ? e.outcome ?? 'done' : e.event === 'closed' || e.event === 'dequeued' ? e.state : null, reason: e.event === 'ended' ? e.reason?.text ?? null : null, config: null, ...NOBODY,
  }));
  const choices = readChoices(choicesFile()).map((c): Entry => ({ at: c.at, kind: 'choice', task: named(c.task), actor: 'watcher', agent: null, session: null, repo: c.task.split('#')[0] ?? null, command: 'default taken', target: c.task, outcome: null, reason: c.reason, config: null, ...NOBODY }));
  // A refusal's task outside its repository is an outside tracker's issue, which is not named.
  const refusals = refusedCalls(from, (e) => console.error(`history: refusals of a day left out: ${escaped(e.message)}`)).map((r): Entry => {
    const own = text(r.repo), ref = text(r.task);
    return { at: r.at, kind: 'refusal', task: ref?.startsWith(`${own}#`) ? named(ref) : null, actor: 'agent', agent: text(r.agent), session: text(r.session), repo: own, command: r.rule ?? 'other', target: r.commands.join('; '), outcome: 'refused', reason: null, config: null, ...NOBODY };
  });
  const decisions = found.flatMap((r) => { const at = taskOf(r); return r.decisions.map((d): Entry => ({ ...d, kind: 'decision', task: at, agent: null, session: null, repo: r.repo, target: at ?? r.id, outcome: null, config: null })); });
  const wanted = task === undefined ? null : named(task)?.toLowerCase();
  return [...actions, ...tasks, ...choices, ...refusals, ...decisions]
    .filter((e) => new Date(e.at).toISOString() >= from && keep(e.repo) && (actor === undefined || e.actor === actor) && (wanted === null || e.task?.toLowerCase() === wanted))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

export function recordAction(action: Record<string, unknown>) {
  const row = recorded(action);
  mkdirSync(dirname(ACTIONS), { recursive: true, mode: 0o700 });
  // A refused setup may not know its clone's host yet: the user config's provider would be asked in its place.
  append(ACTIONS, { ...row, ...(row.command === 'setup' && row.outcome === 'refused' ? bylineOf() : byline(row.repo)) });
}

function main(args: string[]) {
  if (args[0] === 'record') return recordAction(JSON.parse(args[1] ?? '') as Record<string, unknown>);
  const { values } = parseArgs({ args, options: { json: { type: 'boolean' }, since: { type: 'string' }, repo: { type: 'string' }, actor: { type: 'string' }, task: { type: 'string' } } });
  if (values.actor !== undefined && !ACTORS.some((a) => a === values.actor)) throw new Error(`--actor: one of ${ACTORS.join(', ')}`);
  if (values.task !== undefined && !ENTRY.test(values.task)) throw new Error('--task: owner/repo#n');
  const list = history(values.since === undefined ? '' : since(values.since), values.repo, values.actor, values.task);
  if (values.json) return console.log(JSON.stringify(list, null, 2));
  if (!list.length) return console.log('no history');
  for (const e of list) console.log(`${e.at.slice(0, 16).replace('T', ' ')}  ${e.actor.padEnd(7)}  ${e.command}  ${escaped(e.target)}${e.outcome ? `  ${e.outcome}` : ''}${e.agent ? `  by ${e.agent}` : ''}${e.account ? `  as ${escaped(e.account.login)}${e.account.host === null ? '' : ` at ${escaped(e.account.host)}`}` : ''}${e.computer ? `  on ${e.computer.slice(0, 8)}` : ''}${e.note === undefined ? '' : `  ${escaped(e.note.replace(/\s+/g, ' '))}`}`);
}

if (import.meta.main) {
  try { main(process.argv.slice(2)); } catch (e) {
    console.error(`history: ${(e as Error).message}`);
    process.exitCode = 1;
  }
}

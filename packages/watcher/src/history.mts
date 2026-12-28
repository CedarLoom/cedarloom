// The history of what happened (docs/monitor.md#history): the cedarloom command appends one line per write command to actions.jsonl in
// the watcher's state folder (record), and history lists those lines merged with the task events of tasks.jsonl, the defaults of
// choices.jsonl, the guard's refusals of its action log and the decisions in the run journals, newest first.
// Usage: node history.mts record <json>
//        node history.mts [--json] [--since <n>m|h|d | <date>] [--repo <owner/repo>] [--actor cli|app|agent|watcher|owner] [--task <owner/repo#n>]
import { mkdirSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isTakeRun } from './run-journal.mts';
import { journalPath, readJournal, reduceRun, runsRoot, type JournalEvent } from '@cedarloom/flow/journal';
import { refusedCalls } from '@cedarloom/guard/action-log';
import { escaped } from '@cedarloom/shared/child';
import { redact } from '@cedarloom/shared/redact';
import { ACTIONS, append } from './common.mts';
import { choicesFile, readChoices } from './choices.mts';
import { read, rows, since, tasksFile } from './tasks.mts';
import { scope } from '@cedarloom/config/scope';

// scope, key: where a config write went, key as `config set` takes it; before and after: the values, null where redacted (a secret
// key, or a value holding a URL with a path) or unset.
type Config = { scope: string; key: string; before: unknown; after: unknown; redacted: boolean };
const ACTORS = ['cli', 'app', 'agent', 'watcher', 'owner'] as const;
type Actor = (typeof ACTORS)[number];
// agent, session: of an agent's action, where known.
type Recorded = { at: string; actor: Exclude<Actor, 'watcher' | 'owner'>; agent?: string | null; session?: string | null; command: string; target: string; repo: string | null; outcome: 'ok' | 'refused'; reason: string | null; config: Config | null };
// task: the owner/repo#n of the entry's task, by its issue where one is known, null where the log names none.
type Entry = { at: string; kind: 'action' | 'task' | 'choice' | 'refusal' | 'decision'; task: string | null; actor: Actor; agent: string | null; session: string | null; repo: string | null; command: string; target: string; outcome: string | null; reason: string | null; config: Config | null };

const text = (v: unknown) => (typeof v === 'string' && v ? v : null);
const safe = (v: unknown) => { const t = text(v); return t === null ? null : redact(t); };

// The line of a recorded action, from the command's JSON: only its own fields, so no other text reaches the file.
function recorded(json: string, at = new Date().toISOString()): Recorded {
  const r = JSON.parse(json) as Record<string, unknown>;
  const c = r['config'] as Record<string, unknown> | null | undefined;
  if (!['cli', 'app', 'agent'].includes(String(r['actor'])) || !['ok', 'refused'].includes(String(r['outcome'])) || !text(r['command']) || !text(r['target'])) throw new Error('not an action: actor, command, target and outcome are required');
  return {
    at, actor: r['actor'] as Recorded['actor'], ...(r['actor'] === 'agent' ? { agent: safe(r['agent']), session: safe(r['session']) } : {}), command: text(r['command'])!, target: safe(r['target'])!, repo: text(r['repo']), outcome: r['outcome'] as Recorded['outcome'], reason: safe(r['reason']),
    config: c ? { scope: String(c['scope']), key: String(c['key']), before: c['before'] ?? null, after: c['after'] ?? null, redacted: c['redacted'] === true } : null,
  };
}

const REF = /^[\w.-]+\/[\w.-]+#\d+$/;
const refOf = (repo: string | null, n: number | null | undefined) => (repo === null || n === null || n === undefined ? null : `${repo}#${n}`);

// An event of a run journal as a decision: an answer at a gate, a question or its answer, a take or a hand back; null for any other.
function decided(runId: string, e: JournalEvent): Pick<Entry, 'actor' | 'command' | 'reason'> | null {
  switch (e.event) {
    case 'gate.resolved': return { actor: 'owner', command: e.decision, reason: safe(e.reason) };
    case 'question.asked': return { actor: 'watcher', command: 'question', reason: safe(e.prompt) };
    case 'question.answered': return { actor: 'owner', command: 'answer', reason: safe(e.text ?? e.answer) };
    case 'claim.acquired': return isTakeRun(runId) ? { actor: 'owner', command: 'take', reason: null } : null;
    case 'claim.released': return isTakeRun(runId) && e.reason === 'handback' ? { actor: 'owner', command: 'hand back', reason: safe(e.summary) } : null;
    default: return null;
  }
}

// The decisions of the runs whose journal changed since from, and each issue with a pull request those runs name.
function runs(from: string): { entries: Entry[]; pairs: { repo: string; issue: number | null; pr: number | null }[] } {
  let ids: string[] = [];
  try { ids = readdirSync(runsRoot()); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  const entries: Entry[] = [], pairs: { repo: string; issue: number | null; pr: number | null }[] = [];
  for (const id of ids) {
    try {
      if (from && statSync(journalPath(id)).mtime.toISOString() < from) continue;
      const { events } = readJournal(id);
      const { repo, issue: own, pr, tracker } = reduceRun(id, events);
      if (repo === null) continue;
      // An issue of an outside tracker is no number of the repository.
      const issue = tracker === null ? own : null;
      pairs.push({ repo, issue, pr });
      const task = refOf(repo, issue ?? pr);
      for (const e of events) {
        const d = decided(id, e);
        if (d) entries.push({ at: e.at, kind: 'decision', task, agent: null, session: null, repo, target: task ?? id, outcome: null, config: null, ...d });
      }
    } catch (e) { console.error(`history: run ${escaped(id)} left out, its journal is unreadable: ${escaped((e as Error).message)}`); }
  }
  return { entries, pairs };
}

// The entries since from (an ISO time) of the repository, actor and task named, newest first; a line that is no action is skipped.
function history(from: string, repo?: string, actor?: string, task?: string): Entry[] {
  const keep = scope(repo === undefined ? [] : [repo], []);
  const actions = rows<Recorded>(ACTIONS).filter((a): a is Recorded => typeof a.at === 'string' && !Number.isNaN(Date.parse(a.at)) && typeof a.command === 'string' && typeof a.target === 'string')
    .map((a): Entry => ({ at: a.at, kind: 'action', task: REF.test(a.target) ? a.target : null, actor: a.actor === 'app' || a.actor === 'agent' ? a.actor : 'cli', agent: a.agent ?? null, session: a.session ?? null, repo: a.repo ?? null, command: a.command, target: a.target, outcome: a.outcome ?? null, reason: a.reason ?? null, config: a.config ?? null }));
  const events = read(tasksFile());
  const tasks = events.map((e): Entry => ({
    at: e.at, kind: 'task', task: refOf(e.repo, e.issue ?? e.pr), actor: 'watcher', agent: null, session: null, repo: e.repo, command: e.event, target: `${e.repo}#${e.pr ?? e.issue ?? ''}`,
    outcome: e.event === 'ended' ? e.outcome ?? 'done' : e.event === 'closed' || e.event === 'dequeued' ? e.state : null, reason: e.event === 'ended' ? e.reason?.text ?? null : null, config: null,
  }));
  const choices = readChoices(choicesFile()).map((c): Entry => ({ at: c.at, kind: 'choice', task: REF.test(c.task) ? c.task : null, actor: 'watcher', agent: null, session: null, repo: c.task.split('#')[0] ?? null, command: 'default taken', target: c.task, outcome: null, reason: c.reason, config: null }));
  // The guard's log names no repository and no task.
  const refusals = refusedCalls(from).map((r): Entry => ({ at: r.at, kind: 'refusal', task: null, actor: 'agent', agent: null, session: null, repo: null, command: r.rule ?? 'other', target: r.commands.join('; '), outcome: 'refused', reason: null, config: null }));
  const decisions = runs(from);
  // A pull request's entries belong to the task of its issue.
  const issueOf = new Map<string, string>();
  for (const e of [...events, ...decisions.pairs]) if (e.issue !== null && e.pr !== null) issueOf.set(`${e.repo}#${e.pr}`.toLowerCase(), `${e.repo}#${e.issue}`);
  const canon = (ref: string) => issueOf.get(ref.toLowerCase()) ?? ref;
  const wanted = task === undefined ? null : canon(task).toLowerCase();
  return [...actions, ...tasks, ...choices, ...refusals, ...decisions.entries]
    .map((e): Entry => ({ ...e, task: e.task === null ? null : canon(e.task) }))
    .filter((e) => new Date(e.at).toISOString() >= from && keep(e.repo) && (actor === undefined || e.actor === actor) && (wanted === null || e.task?.toLowerCase() === wanted))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

function main(args: string[]) {
  if (args[0] === 'record') {
    const row = recorded(args[1] ?? '');
    mkdirSync(dirname(ACTIONS), { recursive: true, mode: 0o700 });
    return append(ACTIONS, row);
  }
  const { values } = parseArgs({ args, options: { json: { type: 'boolean' }, since: { type: 'string' }, repo: { type: 'string' }, actor: { type: 'string' }, task: { type: 'string' } } });
  if (values.actor !== undefined && !ACTORS.some((a) => a === values.actor)) throw new Error(`--actor: one of ${ACTORS.join(', ')}`);
  if (values.task !== undefined && !REF.test(values.task)) throw new Error('--task: owner/repo#n');
  const list = history(values.since === undefined ? '' : since(values.since), values.repo, values.actor, values.task);
  if (values.json) return console.log(JSON.stringify(list, null, 2));
  if (!list.length) return console.log('no history');
  for (const e of list) console.log(`${e.at.slice(0, 16).replace('T', ' ')}  ${e.actor.padEnd(7)}  ${e.command}  ${escaped(e.target)}${e.outcome ? `  ${e.outcome}` : ''}${e.agent ? `  by ${e.agent}` : ''}`);
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  try { main(process.argv.slice(2)); } catch (e) {
    console.error(`history: ${(e as Error).message}`);
    process.exitCode = 1;
  }
}

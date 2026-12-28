// The history of what happened (docs/monitor.md#history): the cedarloom command appends one line per write command to actions.jsonl in
// the watcher's state folder (record), and history lists those lines merged with the task events of tasks.jsonl and the defaults of
// choices.jsonl, newest first.
// Usage: node history.mts record <json>
//        node history.mts [--json] [--since <n>m|h|d | <date>] [--repo <owner/repo>] [--actor cli|app|agent|watcher]
import { mkdirSync, realpathSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { escaped } from '@cedarloom/shared/child';
import { redact } from '@cedarloom/shared/redact';
import { ACTIONS, append } from './common.mts';
import { choicesFile, readChoices } from './choices.mts';
import { read, rows, since, tasksFile } from './tasks.mts';
import { scope } from '@cedarloom/config/scope';

// scope, key: where a config write went, key as `config set` takes it; before and after: the values, null where redacted (a secret
// key, or a value holding a URL with a path) or unset. note: what the command gave a worker (tell, retry --note, handback --summary).
type Config = { scope: string; key: string; before: unknown; after: unknown; redacted: boolean };
const ACTORS = ['cli', 'app', 'agent', 'watcher'] as const;
type Actor = (typeof ACTORS)[number];
// agent, session: of an agent's action, where known.
type Recorded = { at: string; actor: Exclude<Actor, 'watcher'>; agent?: string | null; session?: string | null; command: string; target: string; repo: string | null; outcome: 'ok' | 'refused'; reason: string | null; note?: string; config: Config | null };
type Entry = { at: string; kind: 'action' | 'task' | 'choice'; actor: Actor; agent: string | null; session: string | null; repo: string | null; command: string; target: string; outcome: string | null; reason: string | null; note?: string; config: Config | null };

const text = (v: unknown) => (typeof v === 'string' && v ? v : null);
const safe = (v: unknown) => { const t = text(v); return t === null ? null : redact(t); };

// The line of a recorded action, from the command's JSON: only its own fields, so no other text reaches the file.
function recorded(json: string, at = new Date().toISOString()): Recorded {
  const r = JSON.parse(json) as Record<string, unknown>;
  const c = r['config'] as Record<string, unknown> | null | undefined, note = safe(r['note']);
  if (!['cli', 'app', 'agent'].includes(String(r['actor'])) || !['ok', 'refused'].includes(String(r['outcome'])) || !text(r['command']) || !text(r['target'])) throw new Error('not an action: actor, command, target and outcome are required');
  return {
    at, actor: r['actor'] as Recorded['actor'], ...(r['actor'] === 'agent' ? { agent: safe(r['agent']), session: safe(r['session']) } : {}), command: text(r['command'])!, target: safe(r['target'])!, repo: text(r['repo']), outcome: r['outcome'] as Recorded['outcome'], reason: safe(r['reason']), ...(note === null ? {} : { note }),
    config: c ? { scope: String(c['scope']), key: String(c['key']), before: c['before'] ?? null, after: c['after'] ?? null, redacted: c['redacted'] === true } : null,
  };
}

// The entries since from (an ISO time) of the repository named, newest first; a line that is no action is skipped.
function history(from: string, repo?: string, actor?: string): Entry[] {
  const keep = scope(repo === undefined ? [] : [repo], []);
  const actions = rows<Recorded>(ACTIONS).filter((a): a is Recorded => typeof a.at === 'string' && !Number.isNaN(Date.parse(a.at)) && typeof a.command === 'string' && typeof a.target === 'string')
    .map((a): Entry => ({ at: a.at, kind: 'action', actor: a.actor === 'app' || a.actor === 'agent' ? a.actor : 'cli', agent: a.agent ?? null, session: a.session ?? null, repo: a.repo ?? null, command: a.command, target: a.target, outcome: a.outcome ?? null, reason: a.reason ?? null, ...(typeof a.note === 'string' ? { note: a.note } : {}), config: a.config ?? null }));
  // An open event tells no more than that its pull request changed.
  const tasks = read(tasksFile()).filter((e) => e.event !== 'open').map((e): Entry => ({
    at: e.at, kind: 'task', actor: 'watcher', agent: null, session: null, repo: e.repo, command: e.event, target: `${e.repo}#${e.pr ?? e.issue ?? ''}`,
    outcome: e.event === 'ended' ? e.outcome ?? 'done' : e.event === 'closed' || e.event === 'dequeued' ? e.state : null, reason: e.event === 'ended' ? e.reason?.text ?? null : null, config: null,
  }));
  const choices = readChoices(choicesFile()).map((c): Entry => ({ at: c.at, kind: 'choice', actor: 'watcher', agent: null, session: null, repo: c.task.split('#')[0] ?? null, command: 'default taken', target: c.task, outcome: null, reason: c.reason, config: null }));
  return [...actions, ...tasks, ...choices].filter((e) => new Date(e.at).toISOString() >= from && keep(e.repo) && (actor === undefined || e.actor === actor)).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

function main(args: string[]) {
  if (args[0] === 'record') {
    const row = recorded(args[1] ?? '');
    mkdirSync(dirname(ACTIONS), { recursive: true, mode: 0o700 });
    return append(ACTIONS, row);
  }
  const { values } = parseArgs({ args, options: { json: { type: 'boolean' }, since: { type: 'string' }, repo: { type: 'string' }, actor: { type: 'string' } } });
  if (values.actor !== undefined && !ACTORS.some((a) => a === values.actor)) throw new Error(`--actor: one of ${ACTORS.join(', ')}`);
  const list = history(values.since === undefined ? '' : since(values.since), values.repo, values.actor);
  if (values.json) return console.log(JSON.stringify(list, null, 2));
  if (!list.length) return console.log('no history');
  for (const e of list) console.log(`${e.at.slice(0, 16).replace('T', ' ')}  ${e.actor.padEnd(7)}  ${e.command}  ${e.target}${e.outcome ? `  ${e.outcome}` : ''}${e.agent ? `  by ${e.agent}` : ''}${e.note === undefined ? '' : `  ${escaped(e.note.replace(/\s+/g, ' '))}`}`);
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  try { main(process.argv.slice(2)); } catch (e) {
    console.error(`history: ${(e as Error).message}`);
    process.exitCode = 1;
  }
}

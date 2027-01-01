// The cedarloom command's host calls, through the installed plugin's packages/providers/src/call.mts: each is one repository or issue provider
// operation, JSON in and out, on the providers the repository's config names.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { OPERATIONS } from '@cedarloom/providers/call';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';
import { withLock } from '@cedarloom/shared/lock';
import { stateFolder } from '@cedarloom/shared/state';
import { gate, started } from './process.mts';
import { warn } from './values.mts';
import { isObject } from '@cedarloom/shared/is-object';

export type Capability = 'repository' | 'issues';
// An operation call.mts knows, of either capability: it refuses any other, and one of the other capability.
export type Operation = (typeof OPERATIONS)[Capability]['reads' | 'writes'][number];
type Call = { repo: string | null; args: unknown[] };
// Calls per process at most, and processes at once: each is a Node process whose calls run one after another, so a list is spread over
// all of them.
const BATCH = 10, PROCESSES = 4;
const callGate = gate(PROCESSES);

// The reads this run keeps, once keepReads was called. Only a command that reads alone calls it: one that writes or waits reads again.
let kept: Map<string, Promise<unknown>> | undefined;
export const keepReads = () => { kept ??= new Map(); };
// The answer of each of list, in order, as ask gives them; with keepReads, one whose key was asked before is that answer, and the others
// are asked together.
export async function keptEach<I, A>(list: I[], keyOf: (item: I) => unknown[], ask: (unread: I[]) => Promise<A[]>): Promise<A[]> {
  if (!kept) return ask(list);
  const keys = list.map((item) => JSON.stringify(keyOf(item)));
  const unread = new Map(keys.flatMap((key, i) => (kept!.has(key) ? [] : [[key, list[i]!] as const])));
  if (unread.size) {
    const asked = ask([...unread.values()]);
    [...unread.keys()].forEach((key, i) => kept!.set(key, asked.then((all) => all[i])));
  }
  return Promise.all(keys.map((key) => kept!.get(key) as Promise<A>));
}

// The answers of calls of operation, in order: each call's result, or an Error with its first error line. A process that fails fails
// each of its calls, with the first line of its stderr that names an error (Node puts the failed file's location first), else its first.
export function calls<T>(script: string, capability: Capability, operation: Operation, list: Call[]): Promise<(T | Error)[]> {
  const ask = (unread: Call[]) => callEach<T>(script, capability, operation, unread);
  return WRITES.has(operation) ? ask(list) : keptEach(list, (c) => [script, capability, operation, c.repo, c.args], ask);
}
async function callEach<T>(script: string, capability: Capability, operation: Operation, list: Call[]): Promise<(T | Error)[]> {
  const size = Math.min(BATCH, Math.ceil(list.length / PROCESSES));
  const parts = Array.from({ length: Math.ceil(list.length / size) || 0 }, (_, i) => list.slice(i * size, i * size + size));
  const answered = await Promise.all(parts.map(async (part) => {
    const out = await callGate(() => started(process.execPath, [script, capability, operation], { timeout: 120_000 * part.length, killSignal: 'SIGKILL', input: JSON.stringify(part) }));
    let answers: unknown;
    try { answers = JSON.parse(out.stdout); } catch { /* the failure below */ }
    if (out.status !== 0 || !Array.isArray(answers) || answers.length !== part.length) {
      const lines = out.stderr.split('\n');
      const failed = new Error(`${capability} ${operation}: ${lines.find((l) => /^\w*Error\b/.test(l)) || lines[0] || `exit status ${out.status}`}`);
      return part.map(() => failed);
    }
    return (answers as ({ value: T } | { error: string })[]).map((a) => ('error' in a ? new Error(`${capability} ${operation}: ${a.error}`) : a.value));
  }));
  return answered.flat();
}

const WRITES = new Set<string>(['mergePullRequest', 'disableAutoMerge', 'commentPullRequest', 'applyRuleChange', 'addLabel', 'removeLabel', 'create', 'comment'] satisfies (typeof OPERATIONS)[Capability]['writes'][number][]);
// changes.json in the watcher's state folder: when this command last wrote to each repository, by its name in lower case. What a poll read
// before that may show the state from before the write, so the lists do not take it.
const inState = (file: string) => join(stateFolder(), 'watcher', file);
function changes(): Record<string, unknown> {
  try { const doc: unknown = JSON.parse(readFileSync(inState('changes.json'), 'utf8')); return isObject(doc) ? doc : {}; } catch { return {}; }
}
export const changedAt = (repo: string): string => { const at = changes()[repo.toLowerCase()]; return typeof at === 'string' ? at : ''; };
function noteChange(repo: string) {
  if (!existsSync(inState(''))) return;
  try {
    withLock(inState('changes.json.lock'), () => writeFileAtomic(inState('changes.json'), JSON.stringify({ ...changes(), [repo.toLowerCase()]: new Date().toISOString() })), 10_000);
  } catch (e) { warn(`${repo}: until the watcher's next poll the lists may show it as before: ${(e as Error).message}`); }
}

// The result of one call; its error thrown. A write is noted also where it failed, as it may have reached the host all the same.
export async function call<T>(script: string, capability: Capability, operation: Operation, repo: string | null, ...args: unknown[]): Promise<T> {
  const [answer] = await calls<T>(script, capability, operation, [{ repo, args }]);
  if (repo && WRITES.has(operation)) noteChange(repo);
  if (answer instanceof Error) throw answer;
  return answer as T;
}

// What every host's reader of the usage scan shares: the rows it counts into, the sessions it keeps and the counts that hold across
// hosts. A reader (claude.mts, codex.mts, antigravity.mts) reads one host's transcripts into them.
import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import type { Agent } from '@cedarloom/hosts/registry';
import { ContextScan } from '../context.mts';
import { lines } from './files.mts';

const TOKENS = ['input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens'] as const;

// A stored name is one word: never a path, a command or a sentence. Anything else is stored as `other`.
export const NAME = /^[\w.:@-]{1,100}$/;
export const name = (value: unknown) => (typeof value === 'string' && NAME.test(value) ? value : 'other');
// Claude Code's project folder name for a path, so that a project has the same label on every agent.
export const folderOf = (path: string) => path.replace(/[^a-zA-Z0-9]/g, '-');

// The reference files of skills that a path or a command names, each as <skill>/<file>.md: no other part of the text is stored.
// skills needs no word start: in a JSON text the n of an escaped newline comes right before it.
export const references = (text: string) => new Set([...text.matchAll(/skills\/([\w.:@-]{1,100})\/references\/([\w.@-]{1,96}\.md)\b/g)].map((m) => `${m[1]}/${m[2]}`));

export type Kind = 'tool' | 'skill' | 'subagent' | 'reference';
export type Spent = Record<(typeof TOKENS)[number], number>;
export type Usage = { agent: Agent; project: string; session: string; day: string; kind: Kind; name: string; count: number; errors: number; last_used: string; repeats?: number; ci_waits?: [string, string][] } & Spent;
export type CallRow = { agent: Agent; repo: string | null; kind: Kind; name: string; count: number; errors: number; sessions: number; last_used: string } & Spent;
// subagent_type: the type a subagent's transcript names (Claude Code's agentType, Codex's agent_role), where it names one.
export type Tokens = { agent: Agent; project: string; session: string; day: string; model: string; account: string | null; subagent: boolean; subagent_type?: string } & Spent;
// The counts of one session: a tool call's rows (call: the tool's, with its input), and the tokens of a model response.
export type Counter = { bump: (time: string, kind: Kind, n: string) => Usage; call: (time: string, tool: string, input: string) => Usage; spend: (day: string, model: string, used: Spent, account?: string | null) => void };
export type Window = ReturnType<ContextScan['transcript']>;

// One host's transcripts: read counts them into scan.
export type Reader = { agent: Agent; read: (scan: Scan) => Promise<void> };

export const zero = (): Spent => ({ input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 });
export const addSpent = (target: Spent, used: Spent) => { for (const k of TOKENS) target[k] += used[k]; };
// Splits an assistant turn's integer tokens across its tool calls; the remainder goes one token each to the first calls, so the sum matches.
export const splitSpent = (rows: (Spent | null)[], used: Spent) => {
  const n = rows.length;
  if (n === 0) return;
  for (const k of TOKENS) {
    const base = Math.floor(used[k] / n);
    const rem = used[k] % n;
    for (let i = 0; i < n; i++) {
      const row = rows[i];
      if (row) row[k] += base + (i < rem ? 1 : 0);
    }
  }
};
export const hasTokens = (used: Spent) => TOKENS.some((k) => used[k] > 0);

export type Scan = ReturnType<typeof scanOf>;

// The state of one scan. agent, worktree and temp: the scan's options; from: the first time it counts, in ms; scores: count each tool's
// repeated calls (features.scores); context: measure what fills each session's context (monitor.context).
export function scanOf(options: { agent?: string | undefined; worktree?: string | undefined; temp?: string | undefined; from: number; scores: boolean; context: boolean }) {
  const { from, scores, worktree } = options;
  const wanted = (agent: Agent) => options.agent === undefined || options.agent === agent;
  // Resolved, so that a trailing separator or a .. names the same folder.
  const temp = options.temp === undefined ? undefined : resolve(options.temp);
  // --temp: a working folder that is the temporary folder or below it, where a worker runs its external reviewers.
  const below = (folder: unknown) => {
    if (temp === undefined || typeof folder !== 'string' || !isAbsolute(folder)) return false;
    const path = relative(temp, folder);
    return path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path);
  };
  // A session skipped before its transcript is read, by its working folder as each agent names it: one of another --agent, or
  // another --worktree; a session below --temp is kept on any agent, since a worker runs a reviewer on another agent there.
  const skip = (agent: Agent, folder: unknown) => !below(folder) && (!wanted(agent) || (worktree !== undefined && folder !== worktree));
  const usage = new Map<string, Usage>();
  const tokens = new Map<string, Tokens>();
  // A resumed or forked session repeats records of the session it continues: each message and tool call counts once, for the first file in name order.
  const messages = new Set<string>();
  const calls = new Map<unknown, Usage[]>(); // tool call id: the rows its error counts for
  const inputs = new Map<string, Set<string>>(); // per agent and session: the hashes of its tool calls' tool and input
  const measured = options.context ? new ContextScan() : undefined;

  const recent = (file: string) => { try { return statSync(file).mtimeMs >= from; } catch { return false; } };
  const timeOf = (stamp: unknown) => {
    const at = typeof stamp === 'string' ? Date.parse(stamp) : NaN;
    return at >= from ? new Date(at).toISOString() : undefined;
  };
  // The working folders of each session in the order they appear.
  const cwds = new Map<string, string[]>();
  const note = (session: string, cwd: unknown) => {
    const seen = cwds.get(session) ?? cwds.set(session, []).get(session)!;
    if (typeof cwd === 'string' && isAbsolute(cwd) && seen.at(-1) !== cwd) seen.push(cwd);
  };
  // Each transcript file's project folder and session.
  const read: [folder: string, session: string][] = [];
  // subagent: the transcript is a subagent's, whose tokens count for its session in rows of their own, per type where it names one.
  const counter = (agent: Agent, project: string, session: string, subagent = false, type?: string): Counter => {
    const bump = (time: string, kind: Kind, n: string) => {
      const day = time.slice(0, 10);
      const key = [agent, project, session, day, kind, n].join('\0');
      const row = usage.get(key) ?? { agent, project, session, day, kind, name: n, count: 0, errors: 0, last_used: time, ...zero() };
      row.count++;
      if (time > row.last_used) row.last_used = time;
      usage.set(key, row);
      return row;
    };
    // A repeat: a call with the same tool and input as an earlier call of its session, counted from a hash held in memory only.
    // shortcut: a test rerun after an edit or a poll with the same input counts too; skip those once they dominate the counts.
    const seen = inputs.get(`${agent}\0${session}`) ?? inputs.set(`${agent}\0${session}`, new Set()).get(`${agent}\0${session}`)!;
    const call = (time: string, tool: string, input: string) => {
      const row = bump(time, 'tool', tool);
      if (!scores) return row;
      const hash = createHash('sha256').update(`${tool}\0${input}`).digest('hex');
      row.repeats = (row.repeats ?? 0) + Number(seen.has(hash));
      seen.add(hash);
      return row;
    };
    return { bump, call, spend: (day, model, used, account = null) => {
      const key = [agent, project, session, day, model, account, subagent, type].join('\0');
      const row = tokens.get(key) ?? { agent, project, session, day, model, account, subagent, ...(type === undefined ? {} : { subagent_type: type }), ...zero() };
      addSpent(row, used);
      tokens.set(key, row);
    } };
  };
  // A file's records; a line that is not JSON counts as skipped. Unknown records and fields are ignored: no agent documents its transcript format.
  async function* records(file: string): AsyncGenerator {
    for await (const text of lines(file)) {
      if (!text.trim()) continue;
      try { yield JSON.parse(text); } catch { scan.skipped++; }
    }
  }
  const scan = {
    worktree, temp, wanted, below, skip, recent, timeOf, note, counter, records, usage, tokens, messages, calls, cwds, read, measured,
    // Each tool call's tool, by call id, for the size of its result.
    toolNames: new Map<string, string>(),
    // The lines that are not JSON.
    skipped: 0,
    // What a reader does once every host is read: kept tells whether --project keeps a session of a project folder.
    finish: [] as ((kept: (project: string, session: string) => boolean) => void)[],
  };
  return scan;
}

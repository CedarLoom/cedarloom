// What every host's reader of the usage scan shares: the rows it counts into, the sessions it keeps and the counts that hold across
// hosts. A reader (claude.mts, codex.mts, antigravity.mts, opencode.mts) reads one host's transcripts into them.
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
// Tokens with their sum per model (by), from which a row's cost is computed.
export type Credited = Spent & { by: Map<string, number> };
// The cost the session's own telemetry gives (otel.mts), where it has any.
type Exact = { usd?: number };
// wall_ms: a tool call's time to its result, a skill's from its load to the last record before the next load, prompt or end, a subagent's
// from its spawn to its result or, when it ran on in the background, to its transcript's last record; summed over the row's calls.
// spans: with --spans, the start and end of each tool call, in epoch milliseconds.
export type Usage = { agent: Agent; project: string; session: string; day: string; kind: Kind; name: string; count: number; errors: number; last_used: string; wall_ms: number; repeats?: number; ci_waits?: [string, string][]; spans?: [number, number][] } & Credited & Exact;
export type CallRow = { agent: Agent; repo: string | null; kind: Kind; name: string; count: number; errors: number; sessions: number; last_used: string; wall_ms: number; plugin: string | null; mcp_server?: string; cost_usd: number | null; estimated: boolean } & Spent;
// subagent_type: the type a subagent's transcript names (Claude Code's agentType, Codex's agent_role), where it names one.
export type Tokens = { agent: Agent; project: string; session: string; day: string; model: string; account: string | null; subagent: boolean; subagent_type?: string } & Spent & Exact;
// Part of a session's tokens: those of the turns on one model and account under one skill, in one subagent, that went to one tool. Each
// token is in one cell, so the cells summed by any of these names give the session's total.
export type Cell = { agent: Agent; project: string; session: string; model: string; account: string | null; subagent: string | null; skill: string | null; tool: string | null } & Spent & Exact;
// The counts of one transcript: a tool call's rows (call: the tool's, with its input), the tokens of a model response, their split into
// cells over the tools its turn called, and the type of the subagent it is, where only its spawn names one.
export type Counter = { bump: (time: string, kind: Kind, n: string) => Usage; call: (time: string, tool: string, input: string) => Usage; spend: (day: string, model: string, used: Spent, account?: string | null) => void; attribute: (model: string, used: Spent, skill: Usage | undefined, tools: (string | null)[], account?: string | null) => void; subagentIs: (type: string) => void };
export type Window = ReturnType<ContextScan['transcript']>;

// One host's transcripts: read counts them into scan.
export type Reader = { agent: Agent; read: (scan: Scan) => Promise<void> };

export const zero = (): Spent => ({ input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 });
export const addSpent = (target: Spent, used: Spent) => { for (const k of TOKENS) target[k] += used[k]; };
export const sumOf = (used: Spent) => TOKENS.reduce((n, k) => n + used[k], 0);
export const credited = (): Credited => ({ ...zero(), by: new Map() });
// Adds the tokens of one model to a row.
export const credit = (target: Credited, used: Spent, model: string) => {
  addSpent(target, used);
  // A model without tokens costs nothing, so its missing price takes no row's cost.
  if (hasTokens(used)) target.by.set(model, (target.by.get(model) ?? 0) + sumOf(used));
};
export const creditAll = (target: Credited, used: Credited) => {
  addSpent(target, used);
  for (const [model, n] of used.by) target.by.set(model, (target.by.get(model) ?? 0) + n);
};
// Splits an assistant turn's integer tokens across its tool calls; the remainder goes one token each to the first calls, so the sum matches.
const splitSpent = <T,>(rows: (T | null)[], used: Spent, add: (row: T, part: Spent) => void) => {
  const n = rows.length;
  for (const [i, row] of rows.entries()) {
    if (row === null) continue;
    const part = zero();
    for (const k of TOKENS) part[k] = Math.floor(used[k] / n) + (i < used[k] % n ? 1 : 0);
    add(row, part);
  }
};
export const splitTurn = (rows: (Usage | null)[], used: Spent, model: string) => splitSpent(rows, used, (row, part) => credit(row, part, model));
export const hasTokens = (used: Spent) => TOKENS.some((k) => used[k] > 0);

// The active skill of a transcript and its time: at takes the time of each record of the agent's work in turn, use makes a row the active
// skill from there, and prompt, at a user's, ends it at the last such record, so the wait for the prompt counts for no skill.
export function skillTimer() {
  let row: Usage | undefined, from = 0, last = 0;
  const close = (to: number) => { if (row) row.wall_ms += Math.max(0, to - from); };
  return {
    get row() { return row; },
    at: (ms: number) => { last = Math.max(last, ms); },
    use: (next: Usage | undefined) => { if (next === row) return; close(last); row = next; from = last; },
    prompt: (ms: number) => { close(last); row = undefined; last = Math.max(last, ms); },
  };
}

export type Scan = ReturnType<typeof scanOf>;

// The state of one scan. agent, worktree and temp: the scan's options; from: the first time it counts, in ms; scores: count each tool's
// repeated calls (features.scores); context: measure what fills each session's context (monitor.context).
export function scanOf(options: { agent?: string | undefined; worktree?: string | undefined; temp?: string | undefined; from: number; scores: boolean; context: boolean; spans?: boolean | undefined }) {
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
  const running = new Map<string, { row: Usage; from: number }>(); // tool call id: the tool row its time to the result counts for
  const cells: Cell[] = [];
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
      const row = usage.get(key) ?? { agent, project, session, day, kind, name: n, count: 0, errors: 0, last_used: time, wall_ms: 0, ...credited() };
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
    const own = new Map<string, Cell>();
    return { bump, call, spend: (day, model, used, account = null) => {
      const key = [agent, project, session, day, model, account, subagent, type].join('\0');
      const row = tokens.get(key) ?? { agent, project, session, day, model, account, subagent, ...(type === undefined ? {} : { subagent_type: type }), ...zero() };
      addSpent(row, used);
      tokens.set(key, row);
    }, attribute: (model, used, skill, tools, account = null) => splitSpent(tools.length ? tools.map((t) => t ?? '') : [''], used, (tool, part) => {
      const key = [model, account, skill?.name, tool].join('\0');
      let cell = own.get(key);
      if (!cell) {
        cell = { agent, project, session, model, account, subagent: subagent ? type ?? 'other' : null, skill: skill?.name ?? null, tool: tool || null, ...zero() };
        own.set(key, cell);
        cells.push(cell);
      }
      addSpent(cell, part);
    }), subagentIs: (named) => { if (type === undefined) for (const cell of own.values()) cell.subagent = named; } };
  };
  const timed = (row: Usage, start: number, end: number) => {
    row.wall_ms += Math.max(0, end - start);
    if (options.spans) (row.spans ??= []).push([start, Math.max(start, end)]);
  };
  // The time of a tool call to its result; a result that comes again, in a resumed session, counts once.
  const began = (call: string, row: Usage, time: string) => { running.set(call, { row, from: Date.parse(time) }); };
  const done = (call: unknown, time: string) => {
    const run = running.get(call as string);
    if (!run) return;
    timed(run.row, run.from, Date.parse(time));
    running.delete(call as string);
  };
  // A file's records; a line that is not JSON counts as skipped. Unknown records and fields are ignored: no agent documents its transcript format.
  async function* records(file: string): AsyncGenerator {
    for await (const text of lines(file)) {
      if (!text.trim()) continue;
      try { yield JSON.parse(text); } catch { scan.skipped++; }
    }
  }
  const scan = {
    from, worktree, temp, wanted, below, skip, recent, timeOf, note, counter, records, usage, tokens, cells, messages, calls, began, done, timed, cwds, read, measured,
    // The ids of the transcripts whose tokens count for a session, by agent and session, where they are not the session's own id alone.
    parts: new Map<string, string[]>(),
    // Each tool call's tool, by call id, for the size of its result.
    toolNames: new Map<string, string>(),
    // The lines that are not JSON.
    skipped: 0,
    // What a reader does once every host is read: kept tells whether --project keeps a session of a project folder.
    finish: [] as ((kept: (project: string, session: string) => boolean) => void)[],
  };
  return scan;
}

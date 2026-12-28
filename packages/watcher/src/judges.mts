// Child runs, one model call without tools on an agent's CLI: the agents that make one, its answer, and the candidate of the judge role that grades a run.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveConfig } from '@cedarloom/config/config';
import { agent } from '@cedarloom/hosts/agent/contract';
import { type Agent } from '@cedarloom/hosts/registry';
import { lastJson } from '@cedarloom/hosts/agent/usage';
import { batchOf } from '@cedarloom/providers/batch/registry';
import { program } from '@cedarloom/shared/git';

type Env = Record<string, string | undefined>;
export type Candidate = { agent: string; model: string; effort?: string };
// The tokens of one child run: input without cache reads, output, and cache writes.
export type Tokens = { input: number; output: number; cacheWrite: number };
// A judge answers a prompt on a candidate with its text and its call's tokens, null where they were not read.
export type Judge = (c: Candidate, prompt: string) => { text: string; tokens: Tokens | null };

// The agents a child run uses (the rubric judge, kaizen's improve step and a ticket's triage), each with what reads its answer, its JSON print
// mode's arguments after the program and its stdin where that is not the prompt itself: no hook, MCP server, user config or kept session, and no tool on
// Claude Code; Codex keeps its shell in its read-only sandbox. Antigravity has no switch for any of these: its plan mode denies commands and file writes.
// shortcut: OpenCode and Copilot CLI, both experimental, run no child; add their print mode once a live run shows that it can hold their tools back.
export const CHILDREN: Record<string, { answer: (out: string) => ReturnType<Judge>; args: (c: Candidate) => string[]; input?: (prompt: string) => string }> = {
  claude: { answer: claudeAnswer, args: (c) => ['-p', '--output-format', 'json', '--no-session-persistence', '--setting-sources', 'user', '--strict-mcp-config', '--settings', '{"disableAllHooks":true}', '--model', c.model, ...(c.effort ? ['--effort', c.effort] : []), '--tools', ''] },
  codex: { answer: codexAnswer, args: (c) => ['exec', '--json', '--sandbox', 'read-only', '--skip-git-repo-check', '--ephemeral', '--ignore-user-config', '-m', c.model, ...(c.effort ? ['-c', `model_reasoning_effort="${c.effort}"`] : []), '-'] },
  // https://antigravity.google/docs/cli/headless: only stream-json reads the prompt from stdin, and it drops the one -p takes.
  antigravity: { answer: antigravityAnswer, args: (c) => ['--input-format', 'stream-json', '--output-format', 'stream-json', '--mode', 'plan', '--model', c.model, '-p', ''], input: (prompt) => `${JSON.stringify({ event: 'user', message: { content: prompt } })}\n` },
};

// Claude Code's -p --output-format json answer: its result text and the call's usage.
function claudeAnswer(out: string): { text: string; tokens: Tokens | null } {
  const answer = JSON.parse(out) as { result?: unknown; usage?: Record<string, unknown> };
  if (typeof answer.result !== 'string') throw new Error('the child answered no result');
  const u = answer.usage ?? {};
  const n = (k: string) => (typeof u[k] === 'number' ? u[k] : null);
  const [input, output, cacheWrite] = [n('input_tokens'), n('output_tokens'), n('cache_creation_input_tokens')];
  return { text: answer.result, tokens: input === null || output === null || cacheWrite === null ? null : { input, output, cacheWrite } };
}

// Codex's exec --json JSONL answer: its last agent_message text and the summed usage of its turn.completed events
// (input_tokens holds cached reads and writes, as in scan.mts).
function codexAnswer(out: string): { text: string; tokens: Tokens | null } {
  let text: string | undefined;
  let input = 0, output = 0, cacheWrite = 0, readAny = false;
  for (const line of out.split('\n')) {
    if (!line.trim()) continue;
    let event: { type?: unknown; item?: { type?: unknown; text?: unknown }; usage?: Record<string, unknown> } | null;
    try { event = JSON.parse(line) as typeof event; } catch { continue; }
    if (event?.type === 'item.completed' && event.item?.type === 'agent_message' && typeof event.item.text === 'string') {
      text = event.item.text;
    } else if (event?.type === 'turn.completed' && event.usage && typeof event.usage['input_tokens'] === 'number' && typeof event.usage['output_tokens'] === 'number') {
      const read = typeof event.usage['cached_input_tokens'] === 'number' ? event.usage['cached_input_tokens'] : 0;
      const write = typeof event.usage['cache_write_input_tokens'] === 'number' ? event.usage['cache_write_input_tokens'] : 0;
      input += Math.max(0, event.usage['input_tokens'] - read - write);
      output += event.usage['output_tokens'];
      cacheWrite += write;
      readAny = true;
    }
  }
  if (text === undefined) throw new Error('the child answered no message');
  return { text, tokens: readAny ? { input, output, cacheWrite } : null };
}

// Antigravity's stream-json answer: the response and usage of its result event, whose input_tokens leave cached reads out; it names no cache write.
function antigravityAnswer(out: string): { text: string; tokens: Tokens | null } {
  const result = lastJson(out, (v) => v['event'] === 'result')?.['result'] as { status?: unknown; response?: unknown; usage?: Record<string, unknown> } | undefined;
  if (result?.status !== 'SUCCESS' || typeof result.response !== 'string') throw new Error('the child answered no result');
  const { input_tokens: input, output_tokens: output } = result.usage ?? {};
  return { text: result.response, tokens: typeof input === 'number' && typeof output === 'number' ? { input, output, cacheWrite: 0 } : null };
}

// One child run on its agent's CLI, in an empty folder so no project instructions load, with the prompt on stdin, for at most ms.
export const runChild = (c: Candidate, text: string, ms = 600_000): ReturnType<Judge> => {
  const child = Object.hasOwn(CHILDREN, c.agent) ? CHILDREN[c.agent] : undefined;
  if (!child) throw new Error(`${c.agent}: unsupported child agent; supported are ${Object.keys(CHILDREN).join(', ')}`);
  const { program: name } = agent(c.agent as Agent);
  const file = program(name);
  if (!file) throw new Error(`${c.agent}: its program ${name} is not on PATH`);
  const dir = mkdtempSync(join(tmpdir(), 'cedarloom-child-'));
  try {
    const out = execFileSync(file, child.args(c), { cwd: dir, input: child.input?.(text) ?? text, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 1 << 24, timeout: ms, killSignal: 'SIGKILL', windowsHide: true });
    return child.answer(out);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

// The judge of a run whose builder ran on builder: the judge role's first candidate on a judge agent (or a batch provider's model) of
// another vendor than the builder's, else its first there. shortcut: an agent stands for its vendor, so an Antigravity, OpenCode or
// Copilot CLI model of the builder's vendor counts as another.
export function judgeOf(role: { candidates: Candidate[] }, builder: string | null): Candidate | undefined {
  const runnable = role.candidates.filter((c) => Object.hasOwn(CHILDREN, c.agent) || batchOf(c.agent, c.model));
  return runnable.find((c) => c.agent !== builder) ?? runnable[0];
}

// The first candidate of the improve role on an agent a child run uses, on which kaizen finds causes.
export const improverOf = (role: { candidates: Candidate[] }): Candidate | undefined => role.candidates.find((c) => Object.hasOwn(CHILDREN, c.agent));

// A candidate's name where room is checked per model, as usage lines may name one.
export const modelName = (c: Candidate): string => `${c.agent}:${c.model}`;

// The candidates of picks in the user config and in each of its owners and repos sections, each model once.
function everywhere(env: Env, picks: (config: ReturnType<typeof resolveConfig>) => (Candidate | undefined)[]): Candidate[] {
  const user = resolveConfig({ project: null, env });
  const doc = (user.files.user === undefined ? {} : JSON.parse(readFileSync(user.files.user, 'utf8'))) as { owners?: Record<string, unknown>; repos?: Record<string, unknown> };
  const named = (section: Record<string, unknown> | undefined) => Object.keys(section ?? {}).filter((k) => !k.startsWith('//'));
  // A repository name no repos section holds resolves its owner's section alone.
  const repos = [...named(doc.owners).map((login) => `${login}/${login}-owner-section`), ...named(doc.repos)].map((repo) => resolveConfig({ project: null, repo, env }));
  return [...new Map([user, ...repos].flatMap(picks).flatMap((c) => (c ? [[modelName(c), c] as const] : []))).values()];
}

// Each judge score() may use for the watcher's jobs, where features.judge is on: the role's first and, for a job built on that agent, the
// first of another vendor.
export const judges = (env: Env = process.env): Candidate[] => everywhere(env, ({ features, models: { judge } }) => {
  if (!features.judge) return [];
  const first = judgeOf(judge, null);
  return [first, first && judgeOf(judge, first.agent)];
});

// Each candidate kaizen may find a project's causes on.
export const improvers = (env: Env = process.env): Candidate[] => everywhere(env, ({ models }) => [improverOf(models.improve)]);

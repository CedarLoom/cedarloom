// The judge of a run: the agents a child run uses, and the candidate of the judge role that grades a run.
import { readFileSync } from 'node:fs';
import { resolveConfig } from '@cedarloom/config/config';
import { batchOf } from '@cedarloom/providers/batch/registry';

type Env = Record<string, string | undefined>;
export type Candidate = { agent: string; model: string; effort?: string };

// The agents a child run uses (the rubric judge and kaizen's improve step), each with its JSON print mode's arguments after the
// program: no hook, MCP server, user config or kept session, and no tool on Claude Code; Codex keeps its shell in its read-only sandbox.
// shortcut: Antigravity, OpenCode and Copilot CLI child runs are not run; add their print mode once one is the only other vendor a user enables.
export const CHILD_ARGS: Record<string, (c: Candidate) => string[]> = {
  claude: (c) => ['-p', '--output-format', 'json', '--no-session-persistence', '--setting-sources', 'user', '--strict-mcp-config', '--settings', '{"disableAllHooks":true}', '--model', c.model, ...(c.effort ? ['--effort', c.effort] : []), '--tools', ''],
  codex: (c) => ['exec', '--json', '--sandbox', 'read-only', '--skip-git-repo-check', '--ephemeral', '--ignore-user-config', '-m', c.model, ...(c.effort ? ['-c', `model_reasoning_effort="${c.effort}"`] : []), '-'],
};

// The judge of a run whose builder ran on builder: the judge role's first candidate on a judge agent (or a batch provider's model) of
// another vendor than the builder's, else its first there. shortcut: an agent stands for its vendor, so an Antigravity, OpenCode or
// Copilot CLI model of the builder's vendor counts as another.
export function judgeOf(role: { candidates: Candidate[] }, builder: string | null): Candidate | undefined {
  const runnable = role.candidates.filter((c) => Object.hasOwn(CHILD_ARGS, c.agent) || batchOf(c.agent, c.model));
  return runnable.find((c) => c.agent !== builder) ?? runnable[0];
}

// The judge of the watcher's jobs on each judge agent score() uses, each agent once: of the user config and of each of its owners and
// repos sections, where features.judge is on. Their builder is Claude Code, the only one score() grades.
export function judges(env: Env = process.env): Candidate[] {
  const user = resolveConfig({ project: null, env });
  const doc = (user.files.user === undefined ? {} : JSON.parse(readFileSync(user.files.user, 'utf8'))) as { owners?: Record<string, unknown>; repos?: Record<string, unknown> };
  const named = (section: Record<string, unknown> | undefined) => Object.keys(section ?? {}).filter((k) => !k.startsWith('//'));
  // A repository name no repos section holds resolves its owner's section alone.
  const repos = [...named(doc.owners).map((login) => `${login}/${login}-owner-section`), ...named(doc.repos)].map((repo) => resolveConfig({ project: null, repo, env }));
  const found = [user, ...repos].flatMap((c) => (c.features.judge ? [judgeOf(c.models.judge, 'claude')] : []));
  return found.filter((c, i): c is Candidate => c !== undefined && found.findIndex((d) => d?.agent === c.agent) === i);
}

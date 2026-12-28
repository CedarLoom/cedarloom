// The agents by name. No import, so the app's browser code can read them too; registry.mts holds what each one is.

// The agents a candidate names, one per host: the watcher starts workers on each, and each has a usage reader.
export const AGENTS = ['claude', 'codex', 'antigravity', 'opencode', 'copilot'] as const;
export type Agent = (typeof AGENTS)[number];
// The agent where nothing names another: a session's, the plugin's install, and the one agent of a config that sets no agents.
export const DEFAULT_AGENT = 'claude' satisfies Agent;
// Whether a candidate on the agent names an effort; false: its model's name holds it. registry.mts holds each host's candidate to it.
export const TAKES_EFFORT = { claude: true, codex: true, antigravity: false, opencode: true, copilot: true } as const satisfies Record<Agent, boolean>;
// The variables each agent sets for the commands its session runs. Claude Code: https://code.claude.com/docs/en/env-vars. Codex:
// codex-rs/protocol/src/shell_environment.rs, CODEX_SANDBOX and CODEX_CI beside it. Copilot: its changelog. The others: as GitHub CLI tells them
// (cli/cli internal/agents/detect.go).
const MARKS = {
  // Not CLAUDECODE, which the terminals of an editor with its extension carry too.
  claude: ['CLAUDE_CODE_CHILD_SESSION'],
  codex: ['CODEX_THREAD_ID', 'CODEX_SANDBOX', 'CODEX_CI'],
  antigravity: ['ANTIGRAVITY_AGENT'],
  opencode: ['OPENCODE'],
  copilot: ['COPILOT_CLI', 'COPILOT_AGENT_SESSION_ID'],
} as const satisfies Record<Agent, readonly string[]>;
/** The variables that mark a command as run by an agent's session: each agent's, the one agents share and the one of CedarLoom's workers. */
export const SESSION_MARKS: readonly string[] = ['AI_AGENT', 'CEDARLOOM_WORKER', ...Object.values(MARKS).flat()];
/** Whether an environment is that of a command an agent's session runs. */
export const inSession = (env: Readonly<Record<string, string | undefined>>): boolean => SESSION_MARKS.some((name) => Boolean(env[name]));

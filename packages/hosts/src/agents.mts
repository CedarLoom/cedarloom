// The agents by name. No import, so the app's browser code can read them too; registry.mts holds what each one is.

// The agents a candidate names, one per host: the watcher starts workers on each, and each has a usage reader.
export const AGENTS = ['claude', 'codex', 'antigravity', 'opencode', 'copilot'] as const;
export type Agent = (typeof AGENTS)[number];
// The agent where nothing names another: a session's, the plugin's install, and always among the agents of a config.
export const DEFAULT_AGENT = 'claude' satisfies Agent;
// Whether a candidate on the agent names an effort; false: its model's name holds it. registry.mts holds each host's candidate to it.
export const TAKES_EFFORT = { claude: true, codex: true, antigravity: false, opencode: true, copilot: true } as const satisfies Record<Agent, boolean>;

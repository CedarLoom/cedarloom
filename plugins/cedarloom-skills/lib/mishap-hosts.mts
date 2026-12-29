// How each agent gets the mishap line, one row per agent: the hook file the agent reads and what stands in it, which
// .github/scripts/agent-files.mjs and the build write from here, and the hook's answer with the line, null for none.
// off: the answer while the log is off, where the agent needs one.
type Host = { file?: string; hooks?: object; answer: (line: string, source: unknown) => object | null; off?: object };

const groups = (handler: object) => ({ hooks: { SessionStart: [{ matcher: 'startup|clear|compact', hooks: [{ type: 'command', ...handler }] }] } });
const context = (line: string) => ({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: line } });

export const MISHAP_HOSTS: Record<string, Host> = {
  claude: {
    file: 'hooks/claude-code.json',
    hooks: groups({ command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/hooks/mishap-hook.mts'] }),
    answer: context,
  },
  codex: {
    file: 'hooks/codex.json',
    hooks: groups({ command: 'node "${PLUGIN_ROOT}/hooks/mishap-hook.mts" --agent codex' }),
    answer: context,
  },
  antigravity: {
    file: 'hooks.json',
    hooks: { 'cedarloom-skills': { SessionStart: [{ type: 'command', command: 'node ./hooks/mishap-hook.mts --agent antigravity', timeout: 15 }] } },
    answer: (line) => ({ injectSteps: [{ systemMessage: { systemMessage: line } }] }),
    off: {},
  },
  // OpenCode has no hook file: the OpenCode shim of the cedarloom plugin starts the hook and reads its answer.
  opencode: { answer: context },
  // The one place Copilot reads the hooks of a plugin whose manifest names the Agent Plugins schema
  // (https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-plugin-reference#components). sessionStart takes no matcher,
  // and a resumed session has the line already.
  copilot: {
    file: 'com.github.copilot/hooks/hooks.json',
    hooks: { version: 1, hooks: { sessionStart: [{ type: 'command', bash: 'node "$PLUGIN_ROOT/hooks/mishap-hook.mts" --agent copilot', timeoutSec: 15 }] } },
    answer: (line, source) => (source === 'resume' ? null : { additionalContext: line }),
  },
};

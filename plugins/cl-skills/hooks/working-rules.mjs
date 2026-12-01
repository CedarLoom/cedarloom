// SessionStart and SubagentStart hook: adds the working rules (rules/global.md) to the context of a session or a subagent,
// unless the plugin option rules is false.
import { readFileSync } from 'node:fs';

const RULES = new URL('../rules/global.md', import.meta.url);

// Built-in agents that start without CLAUDE.md (https://code.claude.com/docs/en/sub-agents#what-loads-at-startup) get no rules either.
const LEAN_AGENTS = new Set(['Explore', 'Plan', 'web-fetch']);

// Claude Code exports the option only once it is saved, so unset is the manifest default: on.
const off = process.env.CLAUDE_PLUGIN_OPTION_RULES?.trim().toLowerCase() === 'false';

// The rules text, or '' when the file is missing: a session without the rules still starts.
const read = () => {
  try {
    return readFileSync(RULES, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return '';
    throw error;
  }
};

const { hook_event_name: event, agent_type: agent } = JSON.parse(readFileSync(0, 'utf8'));
const skip = off || (event === 'SubagentStart' && LEAN_AGENTS.has(agent));
const rules = skip ? '' : read();
if (rules) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: rules } }));

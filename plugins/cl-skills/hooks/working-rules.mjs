// SessionStart hook: adds the working rules (rules/global.md) to the context of a session, unless the plugin option rules is false.
// Subagents get none: their brief and agent definition carry what they need.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const RULES = new URL('../rules/global.md', import.meta.url);

// Claude Code exports the option only once it is saved, so unset is the manifest default: on.
const off = process.env.CLAUDE_PLUGIN_OPTION_RULES?.trim().toLowerCase() === 'false';

// The hook output: the rules as context, or a warning shown to the user when the file cannot be read, so the session still starts.
const output = (event) => {
  try {
    return { hookSpecificOutput: { hookEventName: event, additionalContext: readFileSync(RULES, 'utf8') } };
  } catch (error) {
    const warning = `cl-skills: cannot read ${fileURLToPath(RULES)} (${error.code ?? error.message}), the working rules were not added`;
    process.stderr.write(`${warning}\n`);
    return { systemMessage: warning };
  }
};

const { hook_event_name: event } = JSON.parse(readFileSync(0, 'utf8'));
if (!off) process.stdout.write(JSON.stringify(output(event)));

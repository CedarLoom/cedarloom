// SessionStart hook: adds the plugin's global rules (rules/global.md) to the session's context, unless the plugin option rules is false.
import { readFileSync } from 'node:fs';

const RULES = new URL('../rules/global.md', import.meta.url);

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

const rules = off ? '' : read();
if (rules) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: rules } }));

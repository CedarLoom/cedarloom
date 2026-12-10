// SessionStart hook: adds the working rules (instructions/global.md) to the context of a session, unless the feature rules is off.
// Subagents get none: the brief that starts one carries the rules it needs.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { hookSettings } from '../skills/workflow/config.mts';

const RULES = new URL('../instructions/global.md', import.meta.url);

if (!hookSettings().features.rules) process.exit(0);

// The hook output: the rules as context, or a warning shown to the user when the file cannot be read, so the session still starts.
const output = (event: string) => {
  try {
    return { hookSpecificOutput: { hookEventName: event, additionalContext: readFileSync(RULES, 'utf8') } };
  } catch (error) {
    const warning = `cedarloom: cannot read ${fileURLToPath(RULES)} (${(error as NodeJS.ErrnoException).code ?? (error as Error).message}), the working rules were not added`;
    process.stderr.write(`${warning}\n`);
    return { systemMessage: warning };
  }
};

const { hook_event_name: event } = JSON.parse(readFileSync(0, 'utf8'));
process.stdout.write(JSON.stringify(output(event)));

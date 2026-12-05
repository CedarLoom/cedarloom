// SessionStart hook: one line that tells the session when to record a mishap and the command; subagents report to their session.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const command = `node ${JSON.stringify(fileURLToPath(new URL('../mishap.mts', import.meta.url)))}`;
const line = `Mishap log (cl-monitor): record a failure, a correction from the user, a rule or guard that blocked legitimate work, or waste over about 10 extra tool calls, 15 minutes or 50k tokens, with \`${command} add --slug <cause> --kind <kind> --cost <cost> --who <who> --text <text>\`. The same script's \`list\` shows the known causes to reuse, \`--help\` the rules.`;

const { hook_event_name: event } = JSON.parse(readFileSync(0, 'utf8')) as { hook_event_name: string };
process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: line } }));

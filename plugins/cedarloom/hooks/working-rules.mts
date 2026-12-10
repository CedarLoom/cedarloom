// SessionStart hook: adds the working rules (instructions/global.md) to the context of a session, unless the feature rules is off.
// Subagents get none: the brief that starts one carries the rules it needs.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { hookConfig } from './hook-config.mts';

const RULES = new URL('../instructions/global.md', import.meta.url);

const loaded = await hookConfig('working rules');
// A config that cannot load leaves the rules on, their default, so an unattended worker keeps them.
if (!('warning' in loaded) && !loaded.settings.features.rules) process.exit(0);

// The rules as context, and a warning shown to the user when the config or the rules file cannot be read, so the session still starts.
const warnings = 'warning' in loaded ? [loaded.warning] : [];
const context = 'warning' in loaded ? [loaded.notice] : [];
try {
  context.unshift(readFileSync(RULES, 'utf8'));
} catch (error) {
  const warning = `cedarloom: cannot read ${fileURLToPath(RULES)} (${(error as NodeJS.ErrnoException).code ?? (error as Error).message}), the working rules were not added`;
  process.stderr.write(`${warning}\n`);
  warnings.push(warning);
}

const { hook_event_name: event } = JSON.parse(readFileSync(0, 'utf8'));
process.stdout.write(JSON.stringify({ ...(warnings.length ? { systemMessage: warnings.join('\n') } : {}), ...(context.length ? { hookSpecificOutput: { hookEventName: event, additionalContext: context.join('\n') } } : {}) }));

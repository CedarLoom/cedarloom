// SessionStart hook: adds the working rules (instructions/global.md) to the context of a session, then the organization's rules file
// (rules.extra of the machine config), unless the feature rules is off.
// Subagents get none: the brief that starts one carries the rules it needs.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { hookConfig, RULES } from './hook-config.mts';

const loaded = await hookConfig('working rules');
// A config that cannot load leaves the rules on, their default, so an unattended worker keeps them.
if (!('warning' in loaded) && !loaded.settings.features.rules) process.exit(0);

// The rules as context, and a warning shown to the user when the config or the rules file cannot be read, so the session still starts.
const warnings = 'warning' in loaded ? [loaded.warning] : [];
const context: string[] = [];
try {
  context.push(readFileSync(RULES, 'utf8'));
} catch (error) {
  const warning = `cedarloom: cannot read ${fileURLToPath(RULES)} (${(error as NodeJS.ErrnoException).code ?? (error as Error).message}), the working rules were not added`;
  process.stderr.write(`${warning}\n`);
  warnings.push(warning);
}

// The organization layer after the rules. A hook cannot stop a session start on every host, so a broken one asks the host to stop
// (continue), warns the user and tells the model to do no work.
const org = loaded.config?.organizationRules();
let stop: string | undefined;
if (org && 'error' in org) {
  stop = `cedarloom: the organization rules file (rules.extra) was not added: ${org.error}`;
  process.stderr.write(`${stop}\n`);
  warnings.push(stop);
  context.push(`CedarLoom: this machine's organization rules file could not be added (${org.error}). Do no work in this session: tell the user to fix rules.extra in the machine config, and end. Unattended, end with that as your reason.`);
} else if (org) context.push(org.text);
if (loaded.notice) context.push(loaded.notice);

const { hook_event_name: event } = JSON.parse(readFileSync(0, 'utf8'));
process.stdout.write(JSON.stringify({ ...(stop ? { continue: false, stopReason: stop } : {}), ...(warnings.length ? { systemMessage: warnings.join('\n') } : {}), ...(context.length ? { hookSpecificOutput: { hookEventName: event, additionalContext: context.join('\n') } } : {}) }));

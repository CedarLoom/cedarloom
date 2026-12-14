// Usage, as a hook command: node working-rules.mts [--host claude|codex|antigravity|opencode]
// SessionStart hook: adds the working rules (instructions/global.md) to the context of a session, then the organization's rules file
// (rules.extra of the user config), unless the feature rules is off. Their section 9 (instructions/style.md) loads as the plugin's
// output style in Claude Code and as its rules/writing.md in Antigravity, so the hook adds it after the rules on Codex and OpenCode
// alone. At SubagentStart (Claude Code alone) it adds sections 7 and 8 of the rules to each subagent but the plugin's own, which
// carry their own lines; a subagent's brief carries the rest.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { hookConfig, RULES, STYLE } from './hook-config.mts';

const { hook_event_name: event, agent_type: agent } = JSON.parse(readFileSync(0, 'utf8'));
const subagent = event === 'SubagentStart';
const { argv } = process;
const host = argv.includes('--host') ? argv[argv.indexOf('--host') + 1] : 'claude';
if (subagent && String(agent).startsWith('cedarloom:')) process.exit(0);

const loaded = await hookConfig('working rules');
// A config that cannot load leaves the rules on, their default, so an unattended worker keeps them.
if (!('warning' in loaded) && !loaded.settings.features.rules) process.exit(0);

// The rules as context, and a warning shown to the user when the config or the rules file cannot be read, so the session still starts.
// The session start already showed a config warning, so a subagent start does not repeat it.
const warnings = 'warning' in loaded && !subagent ? [loaded.warning] : [];
const context: string[] = [];
let file = RULES;
try {
  const rules = readFileSync(RULES, 'utf8');
  const text = subagent ? rules.match(/^## 7\. [\s\S]*/m)?.[0].trimEnd() : rules;
  if (text === undefined) throw new Error('no sections 7 and 8');
  file = STYLE;
  const style = subagent || host === 'claude' || host === 'antigravity' ? [] : [readFileSync(STYLE, 'utf8').replace(/^---\n[\s\S]*?\n---\n+/, '')];
  context.push(text, ...style);
} catch (error) {
  const warning = `cedarloom: cannot read ${fileURLToPath(file)} (${(error as NodeJS.ErrnoException).code ?? (error as Error).message}), the working rules were not added`;
  process.stderr.write(`${warning}\n`);
  warnings.push(warning);
}

// The config notice before the organization layer, so it is not read as an organization rule. A subagent gets the sections alone.
if (loaded.notice && !subagent) context.push(loaded.notice);

// The organization layer after the rules, under its heading. A hook cannot stop a session start (Claude Code proceeds), so a broken
// one warns the user with the error and tells the model, in a fixed line without the file's path, to do no work.
const { config } = loaded;
const org = subagent ? undefined : config?.organizationRules();
if (org && 'error' in org) {
  const warning = `cedarloom: the organization rules file (rules.extra) was not added: ${org.error}`;
  process.stderr.write(`${warning}\n`);
  warnings.push(warning);
  context.push("CedarLoom: this machine's organization rules file (rules.extra) could not be added; the hook's warning names the error. Do no work in this session: tell the user to fix rules.extra in the user config, and end.");
} else if (org && config) context.push(`${config.ORGANIZATION_HEADING}${org.text}`);

process.stdout.write(JSON.stringify({ ...(warnings.length ? { systemMessage: warnings.join('\n') } : {}), ...(context.length ? { hookSpecificOutput: { hookEventName: event, additionalContext: context.join('\n') } } : {}) }));

// Usage, as a hook command: node working-rules.mts [--agent claude|codex|antigravity|opencode|copilot]
// SessionStart hook: adds the working rules (instructions/global.md) to the context of a session, then the organization's rules file
// (rules.extra of the user config) and the repository's local rules file (rules.extra of its repos section), unless the feature rules is off.
// At SubagentStart (Claude Code, Codex and Copilot CLI, whose built-in general-purpose agent sends none) it adds the SUBAGENT_SECTIONS of the rules to each subagent but the plugin's own, which
// carry their own lines; a subagent's brief carries the rest.
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { text as read } from 'node:stream/consumers';
import { parseArgs } from 'node:util';
import type { Agent } from '@cedarloom/hosts/registry';

const { hook_event_name: event, agent_type: agent, cwd } = JSON.parse(await read(process.stdin));
const subagent = event === 'SubagentStart';
const { values: { agent: named } } = parseArgs({ args: process.argv.slice(2), options: { agent: { type: 'string' } }, strict: false });
await import('@cedarloom/shared/compile-cache').catch(() => {});
const { DEFAULT_AGENT, HOSTS } = await import('@cedarloom/hosts/registry');
const host = HOSTS[(typeof named === 'string' ? named : DEFAULT_AGENT) as Agent];
// The plugin's own agents: cedarloom-<agent> on a host whose agent files carry that name, else cedarloom:<agent>.
if (subagent && String(agent).startsWith(basename(host.agents.file('')).startsWith('cedarloom-') ? 'cedarloom-' : 'cedarloom:')) process.exit(0);
// The sections of the rules a subagent gets, by heading, in the rules' order: those no request loosens.
const SUBAGENT_SECTIONS = ['Safe by default', 'Claims carry evidence'];

const { hookConfig, RULES, withSharedRiskClasses } = await import('@cedarloom/config/hook-config');
const loaded = await hookConfig('working rules');
// A config that cannot load leaves the rules on, their default, so an unattended worker keeps them.
if (!('warning' in loaded) && !loaded.settings.features.rules) process.exit(0);

// The rules as context, and a warning shown to the user when the config or the rules file cannot be read, so the session still starts.
// The session start already showed a config warning, so a subagent start does not repeat it.
const warnings = 'warning' in loaded && !subagent ? [loaded.warning] : [];
const context: string[] = [];
try {
  const rules = readFileSync(RULES, 'utf8');
  let text = subagent ? rules : withSharedRiskClasses(rules);
  if (subagent) {
    const sections = rules.split(/^(?=## )/m).filter((s) => SUBAGENT_SECTIONS.some((name) => s.startsWith(`## ${name}\n`)));
    if (sections.length !== SUBAGENT_SECTIONS.length) throw new Error(`no sections ${SUBAGENT_SECTIONS.join(' and ')}`);
    text = sections.map((s) => s.trimEnd()).join('\n\n');
  }
  context.push(text);
} catch (error) {
  const warning = `cedarloom: cannot read ${RULES} (${(error as NodeJS.ErrnoException).code ?? (error as Error).message}), the working rules were not added`;
  process.stderr.write(`${warning}\n`);
  warnings.push(warning);
}

// The config notice before the organization layer, so it is not read as an organization rule. A subagent gets the sections alone.
if (loaded.notice && !subagent) context.push(loaded.notice);

// The organization layer after the rules, then the repository's local layer, each under its heading. A hook cannot stop a session
// start (Claude Code proceeds), so a broken one warns the user with the error and tells the model, in a fixed line without the
// file's path, to do no work.
const { config } = loaded;
if (config && !subagent) {
  const layers = [
    { layer: config.organizationRules(), heading: config.ORGANIZATION_HEADING, what: 'organization rules file (rules.extra)', key: 'rules.extra' },
    { layer: config.localRules(() => config.originRepo(cwd || '.')), heading: config.LOCAL_HEADING, what: 'local rules file of this repository (rules.extra of its repos section)', key: "rules.extra of this repository's repos section" },
  ];
  for (const { layer, heading, what, key } of layers) {
    if (layer && 'error' in layer) {
      const warning = `cedarloom: the ${what} was not added: ${layer.error}`;
      process.stderr.write(`${warning}\n`);
      warnings.push(warning);
      context.push(`CedarLoom: this machine's ${what} could not be added; the hook's warning names the error. Do no work in this session: tell the user to fix ${key} in the user config, and end.`);
    } else if (layer) context.push(`${heading}${layer.text}`);
  }
}

process.stdout.write(JSON.stringify({ ...(warnings.length ? { systemMessage: warnings.join('\n') } : {}), ...(context.length ? { hookSpecificOutput: { hookEventName: event, additionalContext: context.join('\n') } } : {}) }));

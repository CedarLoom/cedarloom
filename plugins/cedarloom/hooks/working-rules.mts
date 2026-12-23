// Usage, as a hook command: node working-rules.mts
// SessionStart hook: adds the working rules (instructions/global.md) to the context of a session, then the organization's rules file
// (rules.extra of the user config) and the repository's local rules file (rules.extra of its repos section), unless the feature rules is off.
// After a compaction it first sends a watcher's worker back to its brief, whose text the summary drops.
// At SubagentStart (Claude Code, Codex and Copilot CLI, whose built-in general-purpose agent sends none) it adds the heading and
// the SUBAGENT_RULES to each subagent; its brief carries the rest.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { text as read } from 'node:stream/consumers';

const { hook_event_name: event, cwd, source } = JSON.parse(await read(process.stdin));
const subagent = event === 'SubagentStart';
await import('@cedarloom/shared/compile-cache').catch(() => {});
// The rules a subagent gets, by number: checks, risky steps and whose instructions count.
const SUBAGENT_RULES = /^(?:# .*|[456]\. .*)$/gm;

const { hookConfig, RULES } = await import('@cedarloom/config/hook-config');
const loaded = await hookConfig('working rules');
const brief: string[] = [];
if (source === 'compact' && process.env['CEDARLOOM_WORKER']) {
  const { BRIEF } = await import('@cedarloom/providers/session/worker-files');
  if (existsSync(join(process.env['CLAUDE_PROJECT_DIR'] || cwd || '.', BRIEF))) brief.push(`Your context was compacted. Before anything else, read \`${BRIEF}\` in your worktree again: it holds your whole task and the text of the skill to follow. Then go on where you were.`);
}
const say = (context: string[], warnings: string[]) => process.stdout.write(JSON.stringify({ ...(warnings.length ? { systemMessage: warnings.join('\n') } : {}), ...(context.length ? { hookSpecificOutput: { hookEventName: event, additionalContext: context.join('\n') } } : {}) }));
// A config that cannot load leaves the rules on, their default, so an unattended worker keeps them.
if (!('warning' in loaded) && !loaded.settings.features.rules) {
  if (brief.length) say(brief, []);
  process.exit(0);
}

// The rules as context, and a warning shown to the user when the config or the rules file cannot be read, so the session still starts.
// The session start already showed a config warning, so a subagent start does not repeat it.
const warnings = 'warning' in loaded && !subagent ? [loaded.warning] : [];
const context: string[] = [...brief];
try {
  const rules = readFileSync(RULES, 'utf8');
  context.push(subagent ? (rules.match(SUBAGENT_RULES) ?? []).join('\n') : rules);
} catch (error) {
  const warning = `cedarloom: cannot read ${RULES} (${(error as NodeJS.ErrnoException).code ?? (error as Error).message}), the working rules were not added`;
  process.stderr.write(`${warning}\n`);
  warnings.push(warning);
}

// The config notice before the organization layer, so it is not read as an organization rule. A subagent gets its rules alone.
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

say(context, warnings);

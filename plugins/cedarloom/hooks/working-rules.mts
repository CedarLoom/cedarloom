// Usage, as a hook command: node working-rules.mts [--agent claude|codex|antigravity|opencode]
// SessionStart hook: adds the working rules (instructions/global.md) to the context of a session, then the organization's rules file
// (rules.extra of the user config) and the repository's local rules file (rules.extra of its repos section), unless the feature rules is off. Their section Write for the reader (instructions/style.md) loads as the plugin's
// rules/writing.md in Antigravity, and in Claude Code as the output style cedarloom:CedarLoom where the settings select it; elsewhere
// the hook adds it after the rules. At SubagentStart (Claude Code alone) it adds the SUBAGENT_SECTIONS of the rules to each subagent but the plugin's own, which
// carry their own lines; a subagent's brief carries the rest.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRiskClasses } from '../core/skills.mts';
import { hookConfig, RULES, STYLE, styleBody } from './hook-config.mts';

const { hook_event_name: event, agent_type: agent, cwd } = JSON.parse(readFileSync(0, 'utf8'));
const subagent = event === 'SubagentStart';
const { argv } = process;
const agentName = argv.includes('--agent') ? argv[argv.indexOf('--agent') + 1] : 'claude';
if (subagent && String(agent).startsWith('cedarloom:')) process.exit(0);
// The sections of the rules a subagent gets, by heading, in the rules' order: those no request loosens.
const SUBAGENT_SECTIONS = ['Safe by default', 'Claims carry evidence'];

// Whether Claude Code's settings select the plugin's output style: the outputStyle of the last of the user, project and local settings
// that sets one. A file that cannot be read sets none, so Write for the reader comes from the hook then.
// shortcut: managed settings and --settings go unread, so a style selected only there loads Write for the reader twice; read them when a launcher sets it there.
function styleSelected(): boolean {
  // Claude Code reads the project settings in the folder it started in, which CLAUDE_PROJECT_DIR names; the session may have moved since.
  const project = join(process.env['CLAUDE_PROJECT_DIR'] || cwd || process.cwd(), '.claude');
  let style: unknown;
  for (const file of [join(process.env['CLAUDE_CONFIG_DIR'] || join(homedir(), '.claude'), 'settings.json'), join(project, 'settings.json'), join(project, 'settings.local.json')]) {
    try {
      style = JSON.parse(readFileSync(file, 'utf8')).outputStyle ?? style;
    } catch {}
  }
  return style === 'cedarloom:CedarLoom';
}

const loaded = await hookConfig('working rules');
// A config that cannot load leaves the rules on, their default, so an unattended worker keeps them.
if (!('warning' in loaded) && !loaded.settings.features.rules) process.exit(0);

// Replaces ## Classify the risk in global.md with the canonical classes and escalation rules from @cedarloom/skills when installed.
function withSharedRiskClasses(rules: string): string {
  const shared = loadRiskClasses();
  if (!shared) return rules;
  const trimmed = shared.text.replace(/^# .*\r?\n+/, '').split(/^## Care by class\b/m)[0]?.trim();
  if (!trimmed) return rules;
  const body = trimmed.replace(/^## /gm, '### ');
  return rules.replace(/^## Classify the risk\r?\n[\s\S]*?(?=\r?\n## )/m, () => `## Classify the risk\n\n${body}\n`);
}

// The rules as context, and a warning shown to the user when the config or the rules file cannot be read, so the session still starts.
// The session start already showed a config warning, so a subagent start does not repeat it.
const warnings = 'warning' in loaded && !subagent ? [loaded.warning] : [];
const context: string[] = [];
let file = RULES;
try {
  const rules = readFileSync(RULES, 'utf8');
  let text = subagent ? rules : withSharedRiskClasses(rules);
  if (subagent) {
    const sections = rules.split(/^(?=## )/m).filter((s) => SUBAGENT_SECTIONS.some((name) => s.startsWith(`## ${name}\n`)));
    if (sections.length !== SUBAGENT_SECTIONS.length) throw new Error(`no sections ${SUBAGENT_SECTIONS.join(' and ')}`);
    text = sections.map((s) => s.trimEnd()).join('\n\n');
  }
  file = STYLE;
  const style = subagent || agentName === 'antigravity' || (agentName === 'claude' && styleSelected()) ? [] : [styleBody()];
  context.push(text, ...style);
} catch (error) {
  const warning = `cedarloom: cannot read ${fileURLToPath(file)} (${(error as NodeJS.ErrnoException).code ?? (error as Error).message}), the working rules were not added`;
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
  let repo: string | undefined;
  try { repo = config.originRepo(cwd || '.'); } catch { /* no origin git can read: no local layer */ }
  const layers = [
    { layer: config.organizationRules(), heading: config.ORGANIZATION_HEADING, what: 'organization rules file (rules.extra)', key: 'rules.extra' },
    { layer: config.localRules(repo), heading: config.LOCAL_HEADING, what: 'local rules file of this repository (repos section, rules.extra)', key: `rules.extra in the repos section of ${repo ?? 'this repository'}` },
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

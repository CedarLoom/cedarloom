#!/usr/bin/env node
// Lints a repository's agent instruction files offline: skill, agent and command front matter keys, values and names, scorer files, dead
// links, anchors, @imports and backticked paths, a CLAUDE.md beside an AGENTS.md it does not import, long files, package scripts
// and package managers their commands name, and dangerous commands. It reads the files of `include` in .github/token-budget.json,
// else the default instruction files (skills/audit/scripts/token-budget.mts), and the hooks of the project settings and of each plugin.
// Usage: node lint.mts [<repository folder>] [--json]   (USAGE below; exit 0 clean or only warnings, 1 errors, 2 usage error
// or a failure such as git's)
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AGENT, COMMAND, deadRefs, importsOf, linesOf, links, loadConfig, PLUGIN_ROOT, prose, repoFiles, RULE, scope, SKILL, type Config } from './skills/audit/scripts/token-budget.mts';

const USAGE = `node lint.mts [<repository folder>] [--json]
  checks the agent instruction files of the folder (the current one by default); --json prints
  { "files", "errors", "warnings", "findings": [{ "level", "rule", "file", "line", "message" }] }`;

type Finding = { level: 'error' | 'warning'; rule: string; file: string; line: number | null; message: string };
const error = (rule: string, file: string, line: number | null, message: string): Finding => ({ level: 'error', rule, file, line, message });
const warning = (rule: string, file: string, line: number | null, message: string): Finding => ({ level: 'warning', rule, file, line, message });

// The keys Claude Code reads in a skill's front matter (https://code.claude.com/docs/en/skills#frontmatter-reference), which a
// command file shares; Codex reads `name`, `description` and `metadata` and ignores the rest. Own fields go under `metadata`.
const SKILL_KEYS = ['name', 'description', 'when_to_use', 'argument-hint', 'arguments', 'disable-model-invocation', 'user-invocable', 'allowed-tools', 'disallowed-tools', 'model', 'effort', 'context', 'agent', 'background', 'hooks', 'paths', 'shell', 'metadata', 'license', 'compatibility'];
export const MODELS = ['fable', 'opus', 'sonnet', 'haiku', 'inherit'];
// An alias with the 1M context suffix, or a model id, also with a provider's prefix or version (Bedrock, Vertex AI).
const MODEL_ID = /^(?:(?:fable|opus|sonnet|haiku)(?:\[1m\])?|(?:[\w-]+\.)*claude-[\w.:@-]+(?:\[1m\])?)$/;
// Plugin agents ignore these keys (https://code.claude.com/docs/en/plugins-reference); a project's agents read them.
const PLUGIN_IGNORED = ['hooks', 'mcpServers', 'permissionMode', 'initialPrompt'];
// The other keys Claude Code reads in an agent's front matter; it ignores an unknown one without a word
// (https://code.claude.com/docs/en/sub-agents#frontmatter-reference).
const AGENT_KEYS = ['name', 'description', 'tools', 'disallowedTools', 'model', 'maxTurns', 'autoCompactWindow', 'skills', 'memory', 'background', 'omitClaudeMd', 'effort', 'isolation', 'color', 'experimental'];

export const FRONT_MATTER = /^---\n(?:([\s\S]*?)\n)?---(?:\n|$)/;
type Fields = Record<string, string | Record<string, string> | Record<string, string>[]>;
// Each top-level key's value as written without its trailing blanks, the 1-based file line of each key, and the indented or
// `- ` lines under a key (a nested map, a list, a block scalar or a scalar's next lines) as that key's block. A scalar that
// goes on over its next lines is joined into one value, as YAML folds it; `metadata` with a block of indented `key: value`
// lines is read as a map, and a block of `- key: value` items, each going on in indented `key: value` lines, as a list of maps.
type FrontMatter = { fields: Fields; lines: Record<string, number>; blocks: Record<string, string[]> };
// Without a prototype, a key such as `constructor` is an own key like any other.
const record = <T,>() => Object.create(null) as Record<string, T>;

// shortcut: a subset of YAML that reads top-level keys and leaves nested values unread, as the plugin loads no packages; a YAML
// parser once one can ship with the plugin.
export function readFrontMatter(text: string): FrontMatter | { error: string } {
  const match = FRONT_MATTER.exec(text.replace(/\r\n/g, '\n'));
  if (!match) return { error: 'front matter missing' };
  const fm: FrontMatter = { fields: record(), lines: record(), blocks: record() };
  let key: string | undefined;
  for (const [i, line] of (match[1] ?? '').split('\n').entries()) {
    // A block scalar keeps its blank and indented # lines: they are its text, not comments.
    if (key && /^[|>]/.test(fm.fields[key] as string) && /^(?:[ \t]|$)/.test(line)) { (fm.blocks[key] ??= []).push(line); continue; }
    if (/^\s*(#|$)/.test(line)) continue;
    if (key && /^(?:\s|-(?:\s|$))/.test(line)) { (fm.blocks[key] ??= []).push(line); continue; }
    const kv = /^([A-Za-z][\w-]*):(?:[ \t]+(.*?))?[ \t]*$/.exec(line);
    if (!kv) return { error: `front matter line "${line}" is not "key: value"` };
    key = kv[1]!;
    fm.fields[key] = kv[2] ?? '';
    fm.lines[key] = i + 2;
  }
  for (const [k, block] of Object.entries(fm.blocks)) {
    const raw = fm.fields[k] as string;
    if (raw && !/^[[{|>]/.test(raw)) fm.fields[k] = [raw, ...block.map((l) => l.trim())].join(' ');
  }
  const meta = fm.blocks['metadata']?.map((l) => /^[ \t]+([\w./-]+):[ \t]+(\S.*?)[ \t]*$/.exec(l));
  if (fm.fields['metadata'] === '' && meta?.every((m) => m)) fm.fields['metadata'] = Object.fromEntries(meta.map((m) => [m![1]!, m![2]!]));
  for (const [k, block] of Object.entries(fm.blocks)) {
    const items = fm.fields[k] === '' ? mapList(block) : undefined;
    if (items) fm.fields[k] = items;
  }
  return fm;
}

// The flat maps of a block of `- key: value` items, values as written; undefined for any other block or a key repeated in an item.
// shortcut: indentation is not compared, so a deeper `key: value` line joins its item; a YAML parser once one can ship with the plugin.
function mapList(block: string[]) {
  const items: Record<string, string>[] = [];
  for (const line of block) {
    const m = /^[ \t]*(-[ \t]+)?([A-Za-z][\w-]*):[ \t]+(\S.*?)[ \t]*$/.exec(line);
    if (!m || (!m[1] && !items.length)) return undefined;
    if (m[1]) items.push(record());
    const item = items.at(-1)!;
    const key = m[2]!;
    if (key in item) return undefined;
    item[key] = m[3]!;
  }
  return items;
}

// The front matter fields, or null when there is none or it cannot be read.
export const frontMatter = (text: string) => {
  const fm = readFrontMatter(text);
  return 'error' in fm ? null : fm.fields;
};

// A front matter value as YAML reads it: a plain scalar, or a complete double- or single-quoted one, each with an optional
// comment after it; else undefined.
export function scalar(raw: string) {
  const quoted = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*')(?:[ \t]+#.*)?$/.exec(raw)?.[1];
  if (quoted?.startsWith('"')) {
    try { return JSON.parse(quoted) as string; } catch { return undefined; }
  }
  if (quoted) return quoted.slice(1, -1).replaceAll("''", "'");
  const plain = raw.replace(/[ \t]+#.*$/, '');
  return /^[[\]{}#&*!|>%@`'"]|: |:$/.test(plain) ? undefined : plain;
}

// A boolean flag, undefined when absent. Only a bare true or false: YAML reads other spellings in ways a text comparison misses.
export function flag(fields: Fields, key: string) {
  const value = fields[key];
  if (value === undefined) return undefined;
  if (value !== 'true' && value !== 'false') throw new Error(`${key} must be a bare true or false, not ${String(value)}`);
  return value === 'true';
}

// A value as YAML reads it; undefined when absent, nested, a block or unreadable.
const read = (fields: Fields, key: string) => {
  const raw = fields[key];
  return typeof raw === 'string' ? scalar(raw) : undefined;
};

// A field's text; a block scalar by its lines without their indentation or trailing blank lines, a folded one (>) joining
// lines with a space and keeping each blank line as a line break, as YAML folds it.
const fieldText = (fm: FrontMatter, key: string) => {
  const raw = fm.fields[key];
  if (typeof raw !== 'string' || !/^[|>]/.test(raw)) return read(fm.fields, key);
  const lines = (fm.blocks[key] ?? []).map((l) => l.trim());
  while (lines.at(-1) === '') lines.pop();
  return raw[0] === '|' ? lines.join('\n') : lines.map((l) => l || '\n').join(' ').replace(/ ?\n ?/g, '\n');
};

// Whether a key holds a value: a block scalar with text, a nested block, a value the reader leaves unread, or a non-empty one.
const filled = (fm: FrontMatter, key: string) => {
  const raw = fm.fields[key];
  if (raw === undefined) return false;
  if (typeof raw === 'string' && /^[|>]/.test(raw)) return fieldText(fm, key)!.trim() !== '';
  return typeof raw !== 'string' || Boolean(fm.blocks[key]) || /^[[{]/.test(raw) || scalar(raw) !== '';
};

// Whether a flow collection, over one or more lines, closes its brackets outside quotes and comments, with at most a comment after.
function closedFlow(text: string) {
  let depth = 0;
  let quote = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quote) {
      if (c === '\\' && quote === '"') i++;
      else if (c === quote) quote = '';
    } else if ((c === '"' || c === "'") && /[[{,:]\s*$/.test(text.slice(0, i))) quote = c;
    else if (c === '#' && /\s/.test(text[i - 1] ?? '')) i = text.includes('\n', i) ? text.indexOf('\n', i) : text.length;
    else if (c === '[' || c === '{') depth++;
    else if ((c === ']' || c === '}') && --depth === 0) return /^[ \t]*(#.*)?$/.test(text.slice(i + 1));
  }
  return false;
}

// Unknown keys, and inline values YAML would read otherwise than written or not at all: a closed flow collection or a block
// header is YAML, an unclosed quote or bracket or a `: ` inside a plain value is not.
function frontMatterFindings(file: string, fm: FrontMatter, keys: string[], rule: string, kind: string): Finding[] {
  return Object.entries(fm.fields).flatMap(([key, raw]): Finding[] => {
    const line = fm.lines[key] ?? null;
    if (!keys.includes(key)) return [error(rule, file, line, `${key} is no ${kind} front matter key`)];
    if (typeof raw !== 'string' || raw === '' || /^[|>]/.test(raw) || scalar(raw) !== undefined) return [];
    if (/^[[{]/.test(raw)) return closedFlow([raw, ...(fm.blocks[key] ?? [])].join('\n')) ? [] : [error('front-matter', file, line, `front matter ${key}: flow collection not closed`)];
    return [error('front-matter', file, line, `front matter ${key}: not a plain or complete quoted value`)];
  });
}

const flagFindings = (file: string, fm: FrontMatter, rule: string) => ['disable-model-invocation', 'user-invocable'].flatMap((key) => {
  try { flag(fm.fields, key); return []; } catch (e) { return [error(rule, file, fm.lines[key] ?? null, (e as Error).message)]; }
});

const tooLong = (file: string, fm: FrontMatter, rule: string) => {
  const value = fieldText(fm, 'description');
  return (value?.length ?? 0) > 1024 ? [error(rule, file, fm.lines['description'] ?? null, 'description longer than 1024 characters')] : [];
};

// A skill: its SKILL.md text and the name of its folder.
export function skillFindings(file: string, text: string, folder: string): Finding[] {
  const fm = readFrontMatter(text);
  if ('error' in fm) return [error('front-matter', file, null, fm.error)];
  const out = [...frontMatterFindings(file, fm, SKILL_KEYS, 'skill-key', 'skill'), ...flagFindings(file, fm, 'skill-value'), ...tooLong(file, fm, 'skill-value')];
  const at = (key: string) => fm.lines[key] ?? null;
  // The Agent Skills format maps metadata keys to string values (https://agentskills.io/specification).
  const metadata = fm.fields['metadata'];
  if (metadata !== undefined && (Array.isArray(metadata) || (typeof metadata !== 'object' && !/^\{.*\}$/.test(metadata)))) out.push(error('skill-value', file, at('metadata'), 'metadata must be a map of "key: value" lines'));
  // Claude Code takes any name and starts the skill by its folder too; Codex and the Agent Skills format need these two rules.
  const name = read(fm.fields, 'name');
  if (name !== undefined && (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) || name.length > 64)) out.push(warning('skill-name', file, at('name'), 'name must be at most 64 lowercase letters, digits and hyphens in the Agent Skills format'));
  if (name !== undefined && name !== folder) out.push(warning('skill-name', file, at('name'), `name "${name}" differs from the folder "${folder}", which the Agent Skills format requires`));
  // Claude Code falls back to the folder and the first paragraph; the Agent Skills format requires both fields.
  for (const key of ['name', 'description']) if (!filled(fm, key)) out.push(warning(key === 'name' ? 'skill-name' : 'skill-value', file, at(key), `${key} missing, which the Agent Skills format requires`));
  const compatibility = fieldText(fm, 'compatibility');
  if (compatibility !== undefined && (!compatibility.trim() || compatibility.length > 500)) out.push(warning('skill-value', file, at('compatibility'), 'compatibility must be 1 to 500 characters in the Agent Skills format'));
  // Hidden from the / menu and closed to the model: nobody can start it (https://code.claude.com/docs/en/skills).
  if (fm.fields['user-invocable'] === 'false' && fm.fields['disable-model-invocation'] === 'true')
    out.push(error('skill-value', file, at('user-invocable'), 'user-invocable: false with disable-model-invocation: true leaves no way to start the skill'));
  const lines = linesOf(text).length;
  if (lines > 500) out.push(warning('long-file', file, null, `more than 500 lines (${lines}): move details into files the skill links`));
  return out;
}

// An agent; a plugin's agent ignores some keys and has no folder of its own, so it links a plugin file through
// ${CLAUDE_PLUGIN_ROOT}, which Claude Code replaces with the plugin folder (https://code.claude.com/docs/en/plugins-reference#environment-variables).
export function agentFindings(file: string, text: string, plugin: boolean): Finding[] {
  const fm = readFrontMatter(text);
  if ('error' in fm) return [error('front-matter', file, null, fm.error)];
  const out = [...frontMatterFindings(file, fm, [...AGENT_KEYS, ...PLUGIN_IGNORED], 'agent-key', 'agent'), ...tooLong(file, fm, 'agent-value')];
  if (plugin) out.push(...PLUGIN_IGNORED.filter((key) => key in fm.fields).map((key) => error('agent-key', file, fm.lines[key] ?? null, `${key} is ignored in a plugin agent`)));
  out.push(...['name', 'description'].filter((key) => !filled(fm, key)).map((key) => error('agent-value', file, fm.lines[key] ?? null, `${key} missing`)));
  // Claude Code skips such an agent (https://code.claude.com/docs/en/sub-agents#subagent-files-claude-code-skips).
  const name = read(fm.fields, 'name');
  if (name && (name.startsWith('-') || name.includes(':') || name.length > 256))
    out.push(error('agent-value', file, fm.lines['name'] ?? null, 'name starts with -, holds a colon or is longer than 256 characters, so Claude Code skips the agent'));
  const model = read(fm.fields, 'model');
  if (model && !MODELS.includes(model) && !MODEL_ID.test(model))
    out.push(error('agent-value', file, fm.lines['model'] ?? null, `model "${model}" is not one of ${MODELS.join(', ')} or a Claude model id`));
  if (plugin) out.push(...links(text).filter(([, target]) => !/^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(target) && !target.startsWith(PLUGIN_ROOT)).map(([line, target]) => error('agent-link', file, line, `link target ${target} must start with ${PLUGIN_ROOT}`)));
  return out;
}

// A command file: front matter is optional, and the file name is the command's name.
function commandFindings(file: string, text: string): Finding[] {
  if (!/^---\r?\n/.test(text)) return [];
  const fm = readFrontMatter(text);
  if ('error' in fm) return [error('front-matter', file, null, fm.error)];
  return [...frontMatterFindings(file, fm, SKILL_KEYS, 'command-key', 'command'), ...flagFindings(file, fm, 'command-value')];
}

// A scorer file (docs/plugins/scorers.md): its front matter keys besides x- ones, and a label's.
const SCORER = /(^|\/)scorers\/[^/]+\/scorer\.md$/;
const SCORER_KEYS = ['name', 'description', 'workers', 'stages', 'scopeMode', 'output', 'labels', 'passingScore', 'samplingRate', 'model', 'runner', 'secrets', 'mcpServers'];
const LABEL_KEYS = ['value', 'score', 'description'];
export type Scorer = { name: string; description: string; labels: { value: string; score: number; description: string }[]; passingScore: number; samplingRate: number; rubric: string };

// A plain decimal as YAML reads it, else undefined.
const decimal = (raw: string | undefined) => {
  const value = raw === undefined ? undefined : scalar(raw);
  return value !== undefined && /^\d+(\.\d+)?$/.test(value) ? Number(value) : undefined;
};

// A scorer file's findings, and the scorer it defines where it has no error.
export function scorerOf(file: string, text: string): { scorer?: Scorer; findings: Finding[] } {
  const fm = readFrontMatter(text);
  if ('error' in fm) return { findings: [error('front-matter', file, null, fm.error)] };
  const bad = (key: string, message: string) => error('scorer-value', file, fm.lines[key] ?? null, message);
  const out = frontMatterFindings(file, fm, [...SCORER_KEYS, ...Object.keys(fm.fields).filter((k) => k.startsWith('x-'))], 'scorer-key', 'scorer');
  const name = read(fm.fields, 'name')?.trim();
  if (!name) out.push(bad('name', 'name missing'));
  if ('description' in fm.fields && read(fm.fields, 'description') === undefined) out.push(bad('description', 'description must be a plain or quoted value'));
  const targets = ['workers', 'stages', 'scopeMode'].filter((k) => k in fm.fields);
  if (targets.length !== 1) out.push(bad(targets[1] ?? 'name', 'name exactly one of workers, stages and scopeMode'));
  if ('scopeMode' in fm.fields && read(fm.fields, 'scopeMode') !== 'task') out.push(bad('scopeMode', 'scopeMode must be task'));
  const passingScore = decimal(fm.fields['passingScore'] as string | undefined);
  if (passingScore === undefined || passingScore > 1) out.push(bad('passingScore', 'passingScore must be a number from 0 to 1'));
  const samplingRate = 'samplingRate' in fm.fields ? decimal(fm.fields['samplingRate'] as string) : 100;
  if (samplingRate === undefined || samplingRate > 100) out.push(bad('samplingRate', 'samplingRate must be a number from 0 to 100'));
  const raw = fm.fields['labels'];
  const labels = (Array.isArray(raw) ? raw : []).map((l) => ({ value: scalar(l['value'] ?? '')?.trim() ?? '', score: decimal(l['score']), description: scalar(l['description'] ?? '') ?? '', keys: Object.keys(l), raw: Object.entries(l) }));
  if (labels.length < 2) out.push(bad('labels', 'labels must be a list of at least 2 maps of value, score and description'));
  for (const l of labels) {
    const unknown = l.keys.filter((k) => !LABEL_KEYS.includes(k) && !k.startsWith('x-'));
    if (unknown.length) out.push(bad('labels', `${unknown.join(', ')} is no label key`));
    if (l.raw.some(([k, v]) => (LABEL_KEYS.includes(k) || k.startsWith('x-')) && scalar(v) === undefined)) out.push(bad('labels', `label ${l.value}: a value is not a plain or complete quoted one`));
    if (!l.value) out.push(bad('labels', 'a label has no value'));
    if (l.score === undefined || l.score > 1) out.push(bad('labels', `label ${l.value}: score must be a number from 0 to 1`));
  }
  if (new Set(labels.map((l) => l.value)).size !== labels.length) out.push(bad('labels', 'label values must differ'));
  if (passingScore !== undefined && labels.length >= 2 && !(labels.some((l) => (l.score ?? -1) >= passingScore) && labels.some((l) => (l.score ?? 2) < passingScore)))
    out.push(bad('labels', 'labels need one score at or above passingScore and one below it'));
  const rubric = text.replace(/\r\n/g, '\n').replace(FRONT_MATTER, '').trim();
  if (!rubric) out.push(error('scorer-value', file, null, 'the rubric, the text after the front matter, is empty'));
  if (out.some((f) => f.level === 'error')) return { findings: out };
  const description = read(fm.fields, 'description') ?? '';
  const scorer = { name: name!, description, labels: labels.map(({ value, score, description: d }) => ({ value, score: score!, description: d })), passingScore: passingScore!, samplingRate: samplingRate!, rubric };
  return { scorer, findings: out };
}

const REF_MESSAGES: Record<string, (target: string) => string> = {
  link: (t) => `link target ${t} not found`,
  anchor: (t) => `anchor of ${t} not found`,
  import: (t) => `import ${t} not found`,
  path: (t) => `path ${t} not found`,
};

// Dead links, anchors and CLAUDE.md imports (errors) and backticked paths (warnings) of the files, relative to root.
export const refFindings = (root: string, cfg: Config, paths: string[]): Finding[] =>
  deadRefs(root, cfg, paths).map((r) => ({ level: r.level === 'error' ? 'error' : 'warning', rule: r.kind, file: r.file, line: r.line, message: REF_MESSAGES[r.kind]!(r.target) }));

// Hook events (https://code.claude.com/docs/en/hooks).
const EVENTS = ['SessionStart', 'Setup', 'UserPromptSubmit', 'UserPromptExpansion', 'PreSkillShellCommand', 'PreToolUse', 'PermissionRequest', 'PermissionDenied', 'PostToolUse', 'PostToolUseFailure', 'PostToolBatch', 'Notification', 'MessageDisplay', 'SubagentStart', 'SubagentStop', 'TaskCreated', 'TaskCompleted', 'Stop', 'StopFailure', 'Interrupt', 'TeammateIdle', 'InstructionsLoaded', 'ConfigChange', 'CwdChanged', 'DirectoryAdded', 'FileChanged', 'WorktreeCreate', 'WorktreeRemove', 'PreCompact', 'PostCompact', 'PreModelSwitch', 'PostModelSwitch', 'Elicitation', 'ElicitationResult', 'SessionEnd'];
// The events whose matcher is a tool name.
const TOOL_EVENTS = ['PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest', 'PermissionDenied'];
// Built-in tools (https://code.claude.com/docs/en/tools-reference); an MCP tool is mcp__<server>__<tool>.
const TOOLS = ['Agent', 'Artifact', 'AskUserQuestion', 'Bash', 'CronCreate', 'CronDelete', 'CronList', 'Edit', 'EndConversation', 'EnterPlanMode', 'EnterWorktree', 'ExitPlanMode', 'ExitWorktree', 'Glob', 'Grep', 'ListAgents', 'ListMcpResourcesTool', 'ListPlugins', 'ListSkills', 'LSP', 'Monitor', 'NotebookEdit', 'PowerShell', 'propose_skills', 'PushNotification', 'Read', 'ReadMcpResourceTool', 'RemoteTrigger', 'REPL', 'ReportFindings', 'ScheduleWakeup', 'SearchPlugins', 'SearchSkills', 'SendFeedback', 'SendMessage', 'SendUserFile', 'ShareOnboardingGuide', 'Skill', 'SubagentHandback', 'SuggestPluginInstall', 'SuggestSkills', 'TaskCreate', 'TaskGet', 'TaskList', 'TaskStop', 'TaskUpdate', 'TodoWrite', 'ToolSearch', 'WaitForMcpServers', 'WebFetch', 'WebSearch', 'Workflow', 'Write'];

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const sameName = (name: string, known: string[]) => known.find((k) => k.toLowerCase() === name.toLowerCase());
// shortcut: the line of the first occurrence of the JSON string, so a repeated value points at its first line; a JSON parser
// with positions when that misleads.
const jsonLine = (text: string, value: string) => {
  const i = text.indexOf(JSON.stringify(value));
  return i < 0 ? null : text.slice(0, i).split('\n').length;
};
const parseJson = (file: string, text: string): [unknown, Finding[]] => {
  try { return [JSON.parse(text), []]; } catch (e) { return [undefined, [error('json', file, null, `not valid JSON: ${(e as Error).message}`)]]; }
};

// A tool matcher: letters, digits, _, -, spaces, commas and | make a list of exact names, anything else an unanchored
// regular expression. Another case of a tool name is an error; a name no built-in tool has is a warning, as tools get added.
function matcherFindings(file: string, text: string, matcher: string): Finding[] {
  if (matcher === '' || matcher === '*') return [];
  const line = jsonLine(text, matcher);
  const miss = (name: string, near: boolean) => near
    ? error('hook-matcher', file, line, `matcher ${name} matches no tool: tool names are case-sensitive`)
    : warning('hook-matcher', file, line, `matcher ${name} matches no built-in tool`);
  if (/^[\w\s,|-]*$/.test(matcher)) return matcher.split(/[|,]/).map((s) => s.trim()).filter((s) => s && !s.startsWith('mcp__') && !TOOLS.includes(s)).map((s) => miss(s, Boolean(sameName(s, TOOLS))));
  let re: RegExp;
  try { re = new RegExp(matcher); } catch { return [error('hook-matcher', file, line, `matcher ${matcher} is no valid regular expression`)]; }
  return matcher.includes('mcp__') || TOOLS.some((t) => re.test(t)) ? [] : [miss(matcher, TOOLS.some((t) => new RegExp(matcher, 'i').test(t)))];
}

// The scripts a command hook names through the variable, relative to base, that do not exist: a quoted path up to its closing
// quote, else up to a blank or shell character. A path with a variable or glob in it, or one that leaves the repository, is
// left unchecked.
function scriptFindings(root: string, file: string, text: string, hook: Record<string, unknown>, base: string, variable: string): Finding[] {
  const re = new RegExp(String.raw`(["'])\$\{?${variable}\}?/([^"'\n]*)\1|\$\{?${variable}\}?["']?/([^\s"'\`;|&()<>]+)`, 'g');
  const strings = [hook['command'], ...(Array.isArray(hook['args']) ? hook['args'] : [])].filter((s): s is string => typeof s === 'string');
  return strings.flatMap((s) => [...s.matchAll(re)].flatMap((m): Finding[] => {
    const rel = m[2] ?? m[3]!;
    const path = posix.join(base, rel);
    return /[$*?[\]{}`]/.test(rel) || outside(path) || existsSync(join(root, path)) ? [] : [error('hook-script', file, jsonLine(text, s), `hook script ${path} not found`)];
  }));
}

// The findings of a hooks map: event name to matcher groups, each with its hooks.
function hooksFindings(root: string, file: string, text: string, hooks: unknown, base: string, variable: string): Finding[] {
  if (!isRecord(hooks)) return [];
  return Object.entries(hooks).flatMap(([event, groups]) => {
    const out: Finding[] = [];
    const known = EVENTS.includes(event) ? event : sameName(event, EVENTS);
    if (known !== event) {
      const line = jsonLine(text, event);
      out.push(known ? error('hook-event', file, line, `event ${event} is ${known} in another case, so it never fires`) : warning('hook-event', file, line, `${event} is no Claude Code hook event`));
    }
    for (const group of Array.isArray(groups) ? groups.filter(isRecord) : []) {
      if (typeof group['matcher'] === 'string' && known && TOOL_EVENTS.includes(known)) out.push(...matcherFindings(file, text, group['matcher']));
      for (const hook of Array.isArray(group['hooks']) ? group['hooks'].filter(isRecord) : [])
        if (hook['type'] === 'command') out.push(...scriptFindings(root, file, text, hook, base, variable));
    }
    return out;
  });
}

const outside = (path: string) => /^\.\.(?:\/|$)/.test(path);
const isFile = (root: string, path: string) => Boolean(statSync(join(root, path), { throwIfNoEntry: false })?.isFile());

// The plugin folders: each with a manifest, and each plugins/<name>, which Claude Code loads without one.
const pluginDirs = (files: string[]) => [...new Set(files.flatMap((p) => /(^|\/)\.claude-plugin\/plugin\.json$/.test(p) ? [posix.dirname(posix.dirname(p))] : /^plugins\/[^/]+(?=\/)/.exec(p) ?? []))].sort();

// The hooks of the project settings, git-ignored ones too, and of each plugin: its hooks/hooks.json and the `hooks` of its
// manifest, a file path, an inline hooks map or a list of both (https://code.claude.com/docs/en/plugins/manifest-reference).
// Returns the files read.
function hookFindings(root: string, files: string[], plugins: string[]): [string[], Finding[]] {
  const read: string[] = [];
  const out: Finding[] = [];
  const load = (file: string) => {
    read.push(file);
    const text = readFileSync(join(root, file), 'utf8');
    const [value, found] = parseJson(file, text);
    out.push(...found);
    return { text, value };
  };
  for (const file of ['.claude/settings.json', '.claude/settings.local.json'].filter((p) => isFile(root, p))) {
    const { text, value } = load(file);
    if (isRecord(value)) out.push(...hooksFindings(root, file, text, value['hooks'], '', 'CLAUDE_PROJECT_DIR'));
  }
  const loaded = new Set<string>();
  for (const dir of plugins) {
    const hooksFile = (file: string) => {
      if (loaded.has(file)) return;
      loaded.add(file);
      const { text, value } = load(file);
      if (isRecord(value)) out.push(...hooksFindings(root, file, text, value['hooks'], dir, 'CLAUDE_PLUGIN_ROOT'));
    };
    const standard = posix.join(dir, 'hooks/hooks.json');
    if (files.includes(standard)) hooksFile(standard);
    const manifest = posix.join(dir, '.claude-plugin/plugin.json');
    if (!files.includes(manifest)) continue;
    const { text, value } = load(manifest);
    const entries = isRecord(value) ? [value['hooks']].flat() : [];
    for (const entry of entries) {
      if (isRecord(entry)) out.push(...hooksFindings(root, manifest, text, entry, dir, 'CLAUDE_PLUGIN_ROOT'));
      if (typeof entry !== 'string') continue;
      const path = posix.join(dir, entry);
      if (outside(path)) continue;
      if (isFile(root, path)) hooksFile(path);
      else out.push(error('hook-script', manifest, jsonLine(text, entry), `hooks file ${path} not found`));
    }
  }
  return [read, out];
}

const LOCKFILES: Record<string, string> = { 'package-lock.json': 'npm', 'npm-shrinkwrap.json': 'npm', 'pnpm-lock.yaml': 'pnpm', 'yarn.lock': 'yarn', 'bun.lock': 'bun', 'bun.lockb': 'bun' };
// The subcommands whose package manager must be the repository's.
const MANAGER_COMMANDS = ['install', 'i', 'ci', 'add', 'remove', 'rm', 'uninstall', 'update', 'up', 'upgrade', 'run', 'run-script', 'test', 't', 'exec', 'x', 'dlx'];
// Global options that take the next token as their value; pnpm's -w is --workspace-root, without one.
const VALUED = ['--prefix', '-C', '--dir', '--cwd', '-w', '--workspace', '-F', '--filter'];
const valued = (pm: string, token: string) => VALUED.includes(token) && !(pm === 'pnpm' && token === '-w') || pm === 'yarn' && token === 'workspace';

// The scripts of every package.json in the repository, workspaces included, and the package managers its lockfiles and
// packageManager fields name.
// shortcut: one set of scripts for the whole repository, so a script run in the wrong workspace passes; a per-workspace lookup
// when that misses real mistakes.
function packages(root: string, files: string[]) {
  const scripts = new Set<string>();
  const managers = new Set<string>();
  const own = files.filter((p) => !/(^|\/)node_modules\//.test(p));
  for (const file of own.filter((p) => posix.basename(p) === 'package.json')) {
    let value: unknown;
    // A package.json is no instruction file: one that does not parse, such as a template or a test fixture, adds nothing.
    try { value = JSON.parse(readFileSync(join(root, file), 'utf8').replace(/^\uFEFF/, '')); } catch { continue; }
    if (!isRecord(value)) continue;
    if (isRecord(value['scripts'])) for (const name of Object.keys(value['scripts'])) scripts.add(name);
    const pm = typeof value['packageManager'] === 'string' ? value['packageManager'].split('@')[0]! : '';
    if (Object.values(LOCKFILES).includes(pm)) managers.add(pm);
  }
  for (const file of own) if (LOCKFILES[posix.basename(file)]) managers.add(LOCKFILES[posix.basename(file)]!);
  return { scripts, managers };
}

// The code of a file as [line, code, whole line]: each line of a fenced block, and each inline code span elsewhere.
function* code(text: string): Generator<[number, string, string]> {
  const lines = linesOf(text);
  const plain = new Set([...prose(lines)].map(([n]) => n));
  for (const [i, line] of lines.entries()) {
    if (!plain.has(i + 1)) yield [i + 1, line, line];
    else for (const m of line.matchAll(/(`+)(.+?)\1/g)) yield [i + 1, m[2]!, line];
  }
}

// The subcommand of a package manager call and the tokens after it, past global options and yarn's `workspace <name>`.
function subcommand(pm: string, tokens: string[]): [string | undefined, string[]] {
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (valued(pm, t)) i++;
    else if (!t.startsWith('-')) return [t, tokens.slice(i + 1)];
  }
  return [undefined, []];
}

// Package manager calls in the code of a project instruction file: a script no package.json has, and a package manager no
// lockfile names, unless the line forbids them or is a shell comment. Only `run` of npm and pnpm and `test` count as a script
// run: other bare subcommands can be the manager's own, and yarn and bun run a dependency's binary of that name too.
function packageFindings(file: string, text: string, pkgs: ReturnType<typeof packages>): Finding[] {
  const out: Finding[] = [];
  for (const [line, snippet, whole] of code(text)) {
    if (RULE.test(whole) || /^\s*#/.test(snippet)) continue;
    for (const m of snippet.matchAll(/(?:^|[\s;&|(])(npm|pnpm|yarn|bun)[ \t]+([^;&|()`]+)/g)) {
      const pm = m[1]!;
      const tokens = m[2]!.trim().split(/\s+/);
      const [sub, rest] = subcommand(pm, tokens);
      if (!sub) continue;
      if (pkgs.managers.size && !pkgs.managers.has(pm) && MANAGER_COMMANDS.includes(sub) && !tokens.some((t) => t === '-g' || t === '--global'))
        out.push(error('package-manager', file, line, `${pm} ${sub}: the repository locks its packages with ${[...pkgs.managers].sort().join(', ')}`));
      const script = (sub === 'run' || sub === 'run-script') && (pm === 'npm' || pm === 'pnpm') ? (tokens.includes('--if-present') ? undefined : subcommand(pm, rest)[0])
        : sub === 'test' && pm !== 'bun' || sub === 't' && pm === 'npm' ? 'test' : undefined;
      if (!script || !/^[\w:.@/-]+$/.test(script)) continue;
      if (!pkgs.scripts.has(script)) out.push(error('package-script', file, line, `${pm} runs the script ${script}, which no package.json of the repository has`));
    }
  }
  return out;
}

const DANGERS: [string, RegExp, string][] = [
  ['no-verify', /(?:^|\s)--no-verify\b/, '--no-verify skips the git hooks'],
  ['force-push', /\bgit\s+(?:-C\s+\S+\s+)*push\b[^;&|\n]*\s(?:--force(?![-\w])|-[a-zA-Z]*f[a-zA-Z]*\b|\+[\w./:-])/, 'a force push can drop commits others pushed; --force-with-lease refuses when the remote moved'],
  ['download-to-shell', /\b(?:curl|wget|iwr|irm|Invoke-WebRequest|Invoke-RestMethod)\b[^|;&]*\|\s*(?:sudo\s+(?:-\S+\s+)*)?(?:\/\S*\/)?(?:(?:ba|z|da|k)?sh|iex|Invoke-Expression)\b|\b(?:ba|z)?sh\s+(?:-\S+\s+)*(?:<\(\s*|["']?\$\(\s*)(?:curl|wget)\b/i, 'runs a download in a shell unread'],
];

// Dangerous instructions in code, unless the line forbids them.
const dangerFindings = (file: string, text: string): Finding[] => [...code(text)].flatMap(([line, snippet, whole]) =>
  RULE.test(whole) ? [] : DANGERS.filter(([, re]) => re.test(snippet)).map(([rule, , message]) => warning(rule, file, line, message)));

// The findings for the files, as paths relative to root with / separators.
function lintFiles(root: string, cfg: Config, paths: string[], pkgs: ReturnType<typeof packages>, plugins: string[]): Finding[] {
  const out = paths.flatMap((path) => {
    const text = readFileSync(join(root, path), 'utf8');
    const name = posix.basename(path);
    const found: Finding[] = [];
    if (SKILL.test(path)) found.push(...skillFindings(path, text, posix.basename(posix.dirname(path))));
    else if (AGENT.test(path)) found.push(...agentFindings(path, text, !/(^|\/)\.claude\/agents\//.test(path)));
    else if (COMMAND.test(path)) found.push(...commandFindings(path, text));
    const lines = linesOf(text).length;
    // Claude Code loads these whole into every session (https://code.claude.com/docs/en/memory).
    if ((name === 'CLAUDE.md' || name === 'AGENTS.md') && lines > 200) found.push(warning('long-file', path, null, `more than 200 lines (${lines}): move details into files it links`));
    // Claude Code reads CLAUDE.md, and AGENTS.md beside it only through an import.
    const agents = posix.join(posix.dirname(path), 'AGENTS.md');
    if (name === 'CLAUDE.md' && existsSync(join(root, agents)) && realpathSync(join(root, path)) !== realpathSync(join(root, agents)) && !importsOf(path, text).includes(agents))
      found.push(error('claude-md-import', path, null, `does not import ${agents} with @AGENTS.md, so Claude Code does not read it`));
    // A plugin's instructions run in other repositories, whose packages these are not; a plugin at the root has its own folders.
    if (!plugins.some((dir) => dir === '.' ? /^(skills|agents|commands|rules)\//.test(path) : path.startsWith(`${dir}/`))) found.push(...packageFindings(path, text, pkgs));
    found.push(...dangerFindings(path, text));
    return found;
  });
  return [...out, ...refFindings(root, cfg, paths)];
}

export function lint(root: string) {
  const cfg = loadConfig(root);
  const paths = scope(root, cfg);
  // git still lists a tracked file deleted in the working tree.
  const files = repoFiles(root).filter((p) => existsSync(join(root, p)));
  const plugins = pluginDirs(files);
  const [hookFiles, hooks] = hookFindings(root, files, plugins);
  const scorers = files.filter((p) => SCORER.test(p));
  const read = scorers.map((p) => ({ p, ...scorerOf(p, readFileSync(join(root, p), 'utf8')) }));
  // score.mts refuses a scorers folder (scorers/, .cedarloom/scorers/) that names one scorer twice.
  const named = new Set<string>();
  const twice = read.flatMap(({ p, scorer }) => {
    const folder = posix.dirname(posix.dirname(p));
    if (!scorer || !named.has(`${folder}\0${scorer.name}`)) { if (scorer) named.add(`${folder}\0${scorer.name}`); return []; }
    return [error('scorer-name', p, null, `another scorer in ${folder} is named ${scorer.name}`)];
  });
  const scored = [...read.flatMap((r) => r.findings), ...twice];
  return { files: paths.length + hookFiles.length + scorers.length, findings: [...lintFiles(root, cfg, paths, packages(root, files), plugins), ...hooks, ...scored] };
}

// A file name, link target or error text with control and format characters as `?`, so that it cannot rewrite the terminal.
const shown = (text: string) => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '?');

export function run(argv: string[], print: (line: string) => void = console.log, fail: (line: string) => void = console.error) {
  const folders = argv.filter((a) => a !== '--json');
  const json = argv.length - folders.length;
  const root = resolve(folders[0] ?? '.');
  const usage = json > 1 ? '--json given twice' : folders.length > 1 ? 'more than one folder'
    : folders.some((a) => !a || a.startsWith('-')) ? `not an argument here: "${folders[0]}"`
      : !existsSync(root) || !statSync(root).isDirectory() ? `not a folder: ${root}` : '';
  if (usage) {
    fail(`${usage}\n\n${USAGE}`);
    return 2;
  }
  const { files, findings } = lint(root);
  const errors = findings.filter((f) => f.level === 'error').length;
  const warnings = findings.length - errors;
  if (json) print(JSON.stringify({ files, errors, warnings, findings }, null, 2));
  else {
    for (const f of findings) print(`${shown(f.file)}${f.line === null ? '' : `:${f.line}`}: ${f.level} ${f.rule}: ${shown(f.message)}`);
    print(`${files} files, ${errors} errors, ${warnings} warnings`);
  }
  return errors ? 1 : 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    process.exitCode = run(process.argv.slice(2));
  } catch (e) {
    // The message can carry git's text or a path.
    console.error(shown((e as Error).message));
    process.exitCode = 2;
  }
}

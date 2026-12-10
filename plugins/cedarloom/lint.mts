#!/usr/bin/env node
// Lints a repository's agent instruction files offline: skill, agent and command front matter keys, values and names, dead
// links, anchors, @imports and backticked paths, a CLAUDE.md beside an AGENTS.md it does not import, and long files. It reads
// the files of `include` in .github/token-budget.json, else the default instruction files (skills/audit/token-budget.mts).
// Usage: node lint.mts [<repository folder>] [--json]   (USAGE below; exit 0 clean or only warnings, 1 errors, 2 usage error
// or a failure such as git's)
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AGENT, COMMAND, deadRefs, importsOf, linesOf, links, loadConfig, PLUGIN_ROOT, scope, SKILL, type Config } from './skills/audit/token-budget.mts';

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
type Fields = Record<string, string | Record<string, string>>;
// Each top-level key's value as written without its trailing blanks, the 1-based file line of each key, and the indented or
// `- ` lines under a key (a nested map, a list, a block scalar or a scalar's next lines) as that key's block. A scalar that
// goes on over its next lines is joined into one value, as YAML folds it; `metadata` with a block of indented `key: value`
// lines is read as a map.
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
  return fm;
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

// Whether a key holds a value: a block, a value the reader leaves unread, or a non-empty one.
const filled = (fm: FrontMatter, key: string) => {
  const raw = fm.fields[key];
  if (raw === undefined) return false;
  return typeof raw !== 'string' || Boolean(fm.blocks[key]) || /^[[{|>]/.test(raw) || scalar(raw) !== '';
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
  const raw = fm.fields['description'];
  // A block scalar, measured by its lines without their indentation.
  const value = typeof raw === 'string' && /^[|>]/.test(raw) ? (fm.blocks['description'] ?? []).map((l) => l.trim()).join(raw[0] === '|' ? '\n' : ' ') : read(fm.fields, 'description');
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
  if (metadata !== undefined && typeof metadata !== 'object' && !/^\{.*\}$/.test(metadata)) out.push(error('skill-value', file, at('metadata'), 'metadata must be a map of "key: value" lines'));
  // Claude Code takes any name and starts the skill by its folder too; Codex and the Agent Skills format need these two rules.
  const name = read(fm.fields, 'name');
  if (name !== undefined && (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) || name.length > 64)) out.push(warning('skill-name', file, at('name'), 'name must be at most 64 lowercase letters, digits and hyphens in the Agent Skills format'));
  if (name !== undefined && name !== folder) out.push(warning('skill-name', file, at('name'), `name "${name}" differs from the folder "${folder}", which the Agent Skills format requires`));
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

const REF_MESSAGES: Record<string, (target: string) => string> = {
  link: (t) => `link target ${t} not found`,
  anchor: (t) => `anchor of ${t} not found`,
  import: (t) => `import ${t} not found`,
  path: (t) => `path ${t} not found`,
};

// Dead links, anchors and CLAUDE.md imports (errors) and backticked paths (warnings) of the files, relative to root.
export const refFindings = (root: string, cfg: Config, paths: string[]): Finding[] =>
  deadRefs(root, cfg, paths).map((r) => ({ level: r.level === 'error' ? 'error' : 'warning', rule: r.kind, file: r.file, line: r.line, message: REF_MESSAGES[r.kind]!(r.target) }));

// The findings for the files, as paths relative to root with / separators.
function lintFiles(root: string, cfg: Config, paths: string[]): Finding[] {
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
    return found;
  });
  return [...out, ...refFindings(root, cfg, paths)];
}

export function lint(root: string) {
  const cfg = loadConfig(root);
  const paths = scope(root, cfg);
  return { files: paths.length, findings: lintFiles(root, cfg, paths) };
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

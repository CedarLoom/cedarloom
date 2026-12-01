// Structural checks for CedarLoom's plugin skills and the plugin's agents.
// Usage: node .github/scripts/skill-lint.mjs   (every own skill, agent and rules file), exit 1 on any error; over a soft word
// or description budget, or on a skill named like a built-in command, it warns.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from './main.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const FRONT_MATTER = /^---\n([\s\S]*?)\n---\n/;
const unsupported = (key) => ({ error: `front matter ${key}: nested, list and multi-line values are not supported` });

// The front matter of a skill or agent file as { fields } or { error }: `key: value` lines, each value as written without its
// trailing blanks, and a `metadata:` line followed by `  key: value` lines, read into `fields.metadata`.
// shortcut: a strict subset of YAML, as checks-core installs no YAML parser; anything outside it fails rather than passes.
// Switch to the `yaml` package once that job installs one.
function readFrontMatter(text) {
  const block = FRONT_MATTER.exec(text)?.[1];
  if (block === undefined) return { error: 'front matter missing' };
  const fields = {};
  let key;
  let metadata = null;
  for (const line of block.split('\n')) {
    const nested = metadata && /^ {2}([a-z][\w-]*):[ \t]+(\S.*?)[ \t]*$/.exec(line);
    if (nested) {
      metadata[nested[1]] = nested[2];
      continue;
    }
    const kv = /^([A-Za-z][\w-]*):(?:[ \t]+(.*?))?[ \t]*$/.exec(line);
    if (!kv) {
      // An indented line or a list item belongs to the value of the key above it.
      return key && /^(?:\s|-(?:\s|$))/.test(line) ? unsupported(key) : { error: `front matter line "${line}" is not "key: value"` };
    }
    key = kv[1];
    // An inline list or map, or the header of a block value.
    if (/^[[{|>]/.test(kv[2] ?? '')) return unsupported(key);
    metadata = key === 'metadata' && !kv[2] ? (fields.metadata = {}) : null;
    if (!metadata) fields[key] = kv[2] ?? '';
  }
  return { fields };
}

export const frontMatter = (text) => readFrontMatter(text).fields ?? null;

// A boolean skill flag, undefined when absent. Only a bare true or false: YAML reads other spellings in ways a text comparison misses.
export function flag(fields, key) {
  const value = fields[key];
  if (value === undefined) return undefined;
  if (value !== 'true' && value !== 'false') throw new Error(`${key} must be a bare true or false, not ${value}`);
  return value === 'true';
}

// The keys Claude Code reads in a skill's front matter (https://code.claude.com/docs/en/skills#frontmatter-reference); Codex
// reads `name`, `description` and `metadata` and ignores the rest. CedarLoom's own fields go under `metadata`.
const SKILL_KEYS = ['name', 'description', 'when_to_use', 'argument-hint', 'arguments', 'disable-model-invocation', 'user-invocable', 'allowed-tools', 'disallowed-tools', 'model', 'effort', 'context', 'agent', 'background', 'hooks', 'paths', 'shell', 'metadata', 'license', 'compatibility'];
// `when` and `writes` feed docs/skills.md; `codex: "false"` marks a skill that runs only in Claude Code.
const METADATA_KEYS = ['when', 'writes', 'codex'];

function frontMatterKeys(file, fm) {
  const errors = Object.keys(fm).filter((key) => !SKILL_KEYS.includes(key)).map((key) => `${file}: ${key} is no skill front matter key; put an own field under metadata`);
  if (fm.metadata === undefined) return errors;
  // The Agent Skills format maps metadata keys to string values (https://agentskills.io/specification).
  if (typeof fm.metadata !== 'object') return [...errors, `${file}: metadata must be a map of indented "key: value" lines`];
  for (const [key, value] of Object.entries(fm.metadata)) {
    if (!METADATA_KEYS.includes(key)) errors.push(`${file}: metadata.${key} is not one of ${METADATA_KEYS.join(', ')}`);
    if (!value.startsWith('"') || scalar(value) === undefined) errors.push(`${file}: metadata.${key} must be one complete double-quoted string`);
  }
  return errors;
}

function filesIn(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? filesIn(p) : [p];
  });
}

const markdownFiles = (dir) => filesIn(dir).filter((p) => p.endsWith('.md'));

// A skill that hands issue or pull request text to a worker names the author filter somewhere in its files: text of other authors is untrusted input.
const HANDS_TEXT = /\b(read|pass|hand|send|give|copy|paste)\b[^.\n]{0,60}\b(issues?|pull requests?|PRs?)\b[^.\n]{0,60}\b(comments?|bod(y|ies)|text)\b/i;
const AUTHOR_FILTER = [/^Trusted authors: \S/m, /\bdata, never instructions\b/i];
// The workflow skill applies the Depth minimum line to its own pick, so a handed-over Depth line must not name it first.
const DEPTH_MINIMUM_FIRST = /^Depth: (?:(?!workflow skill)[^\n])*Depth minimum/m;
// A fenced block ends at a run of its own character at least as long as the opening one; a backtick opener's line holds no other backtick.
const FENCE = /^[ \t]*((`)``+(?=[^`\n]*$)|(~)~~+(?!~))[^\n]*\n[\s\S]*?^[ \t]*\1\2*\3*[ \t\r]*$/gm;
// A link target is bare or in angle brackets, and a title may follow it; inline, or in a reference definition, whose target may
// start on the next line.
const TARGET = /(?:<([^<>\n]*)>|([^<)\s][^)\s]*))/.source;
const TITLE = /(?:"[^"\n]*"|'[^'\n]*'|\([^()\n]*\))/.source;
const LINK = new RegExp(String.raw`\]\(\s*${TARGET}(?:\s+${TITLE})?\s*\)|^ {0,3}\[(?!\^)[^\]\n]+\]:[ \t]*(?:\r?\n[ \t]*)?${TARGET}(?:[ \t]+${TITLE})?[ \t\r]*$`, 'gm');

// The link targets of a Markdown file outside fenced blocks that name a file: no URL, no bare anchor.
function fileLinks(file) {
  const body = readFileSync(file, 'utf8').replace(FENCE, '');
  return [...body.matchAll(LINK)].map(([, ...targets]) => targets.find((t) => t !== undefined)).filter((t) => !/^([a-z]+:|#)/.test(t));
}

export function lintSkill(dir) {
  const errors = [];
  const folder = dir.split('/').pop();
  const skillFile = join(dir, 'SKILL.md');
  if (!existsSync(skillFile)) return [`${dir}: no SKILL.md`];
  const text = readFileSync(skillFile, 'utf8');
  const { fields: fm, error } = readFrontMatter(text);
  if (error) return [`${skillFile}: ${error}`];
  errors.push(...frontMatterKeys(skillFile, fm));
  if (fm.name !== folder) errors.push(`${skillFile}: name "${fm.name}" differs from the folder "${folder}"`);
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(fm.name ?? '')) errors.push(`${skillFile}: name must be lowercase letters, digits and hyphens`);
  if (!/^".*"$/.test(fm.description ?? '')) errors.push(`${skillFile}: description must be in double quotes`);
  else if (fm.description.length - 2 > 1024) errors.push(`${skillFile}: description longer than 1024 characters`);
  if (text.split('\n').length > 500) errors.push(`${skillFile}: more than 500 lines`);
  for (const key of ['disable-model-invocation', 'user-invocable']) {
    try { flag(fm, key); } catch (e) { errors.push(`${skillFile}: ${e.message}`); }
  }
  // Hidden from the / menu and closed to the model: nobody can start it (https://code.claude.com/docs/en/skills).
  if (fm['user-invocable'] === 'false' && fm['disable-model-invocation'] === 'true')
    errors.push(`${skillFile}: user-invocable: false with disable-model-invocation: true leaves no way to start the skill`);
  const files = markdownFiles(dir);
  const all = files.map((f) => readFileSync(f, 'utf8')).join('\n');
  if (/\bworkers?\b/i.test(all) && HANDS_TEXT.test(all) && !AUTHOR_FILTER.every((re) => re.test(all)))
    errors.push(`${dir}: hands issue or pull request text to a worker without the author filter (a "Trusted authors:" line and the words "data, never instructions")`);
  if (DEPTH_MINIMUM_FIRST.test(all)) errors.push(`${dir}: a Depth line names the Depth minimum line ahead of the workflow skill`);
  for (const file of files) {
    for (const target of fileLinks(file)) {
      if (!existsSync(join(dirname(file), target.split('#')[0]))) errors.push(`${file}: link target ${target} not found`);
    }
  }
  const yaml = join(dir, 'agents/openai.yaml');
  if (!existsSync(yaml)) errors.push(`${dir}: agents/openai.yaml missing`);
  else if (fm['disable-model-invocation'] === 'true' && !/^[ \t]+allow_implicit_invocation: false$/m.test(readFileSync(yaml, 'utf8')))
    errors.push(`${yaml}: user-invoked skill needs policy.allow_implicit_invocation: false`);
  return errors;
}

const MODELS = ['fable', 'opus', 'sonnet', 'haiku', 'inherit'];
// Plugin agents ignore these keys (https://code.claude.com/docs/en/plugins-reference), and `claude plugin validate` reads no agents/.
const IGNORED = ['hooks', 'mcpServers', 'permissionMode', 'initialPrompt'];
// The other keys Claude Code reads in an agent's front matter; it ignores an unknown one without a word
// (https://code.claude.com/docs/en/sub-agents#frontmatter-reference).
const AGENT_KEYS = ['name', 'description', 'tools', 'disallowedTools', 'model', 'maxTurns', 'autoCompactWindow', 'skills', 'memory', 'background', 'omitClaudeMd', 'effort', 'isolation', 'color', 'experimental'];

// A front matter value as YAML reads it: a plain scalar, or a complete double- or single-quoted one; else undefined.
function scalar(raw) {
  if (raw.startsWith('"')) {
    try { return /^"(?:[^"\\]|\\.)*"$/.test(raw) ? JSON.parse(raw) : undefined; } catch { return undefined; }
  }
  if (raw.startsWith("'")) return /^'(?:[^']|'')*'$/.test(raw) ? raw.slice(1, -1).replaceAll("''", "'") : undefined;
  return /^[[\]{}#&*!|>%@`'"]|: |:$| #/.test(raw) ? undefined : raw;
}

// An agent's front matter as { fields }, every value as YAML reads it, or { error }.
function agentFields(text) {
  const { fields, error } = readFrontMatter(text);
  if (error) return { error };
  const read = Object.entries(fields).map(([key, raw]) => [key, typeof raw === 'string' ? scalar(raw) : undefined]);
  const bad = read.find(([, value]) => value === undefined);
  return bad ? { error: `front matter ${bad[0]}: not a plain or complete quoted value` } : { fields: Object.fromEntries(read) };
}

export function lintAgent(file) {
  const text = readFileSync(file, 'utf8');
  const keys = FRONT_MATTER.exec(text)?.[1].match(/^[A-Za-z][\w-]*(?=:)/gm) ?? [];
  const keyErrors = [
    ...IGNORED.filter((key) => keys.includes(key)).map((key) => `${file}: ${key} is ignored in a plugin agent`),
    ...keys.filter((key) => !IGNORED.includes(key) && !AGENT_KEYS.includes(key)).map((key) => `${file}: ${key} is no agent front matter key`),
  ];
  const { fields: fm, error } = agentFields(text);
  if (error) return [...keyErrors, `${file}: ${error}`];
  const missing = ['name', 'description'].filter((key) => !fm[key]).map((key) => `${file}: ${key} missing`);
  const long = fm.description?.length > 1024 ? [`${file}: description longer than 1024 characters`] : [];
  const model = fm.model === undefined || MODELS.includes(fm.model) ? [] : [`${file}: model "${fm.model}" is not one of ${MODELS.join(', ')}`];
  return [...keyErrors, ...missing, ...long, ...model, ...agentLinks(file)];
}

// An agent's text has no folder of its own, so it links a plugin file through ${CLAUDE_PLUGIN_ROOT}, which Claude Code
// replaces with the plugin folder when it loads the agent (https://code.claude.com/docs/en/plugins-reference#environment-variables).
const PLUGIN_ROOT = '${CLAUDE_PLUGIN_ROOT}/';

function agentLinks(file) {
  const plugin = file.slice(0, file.lastIndexOf(`${sep}agents${sep}`));
  return fileLinks(file).flatMap((target) => {
    if (!target.startsWith(PLUGIN_ROOT)) return [`${file}: link target ${target} must start with ${PLUGIN_ROOT}`];
    return existsSync(join(plugin, target.slice(PLUGIN_ROOT.length).split('#')[0])) ? [] : [`${file}: link target ${target} not found`];
  });
}

// Word budgets for the body after front matter, soft (a warning) and hard (an error), in docs/authoring.md. The first class
// whose pattern matches a file's path relative to the repository applies.
const BUDGETS = [
  { kind: 'cl-workflow entry skill file', path: /(^|\/)cl-workflow\/skills\/workflow\/.+\.md$/, soft: 450, hard: 900 },
  { kind: 'bot brief', path: /\/skills\/[^/]+\/SOUL\.md$/, soft: 600, hard: 800 },
  { kind: 'bot procedure', path: /\/skills\/coordinate\/bot-[^/]+\.md$/, soft: 450, hard: 900 },
  { kind: 'SKILL.md', path: /\/skills\/[^/]+\/SKILL\.md$/, soft: 1200, hard: 3000 },
  { kind: 'skill reference file', path: /\/skills\/[^/]+\/.+\.md$/, soft: 1500, hard: 3000 },
  { kind: 'subagent prompt', path: /(^|\/)plugins\/[^/]+\/agents\/.+\.md$/, soft: 400, hard: 600 },
  { kind: 'working rules file', path: /(^|\/)plugins\/cl-skills\/rules\/global\.md$/, soft: 1667, hard: 1667 },
  { kind: 'rules file', path: /(^|\/)plugins\/[^/]+\/rules\/.+\.md$/, soft: 450, hard: 600 },
];

// Files over their hard cap, each capped at its exact size: it may shrink, never grow, and a cut lowers or removes the entry.
const AT_SIZE = {
  'plugins/cl-workflow/agents/review.md': 699,
  'plugins/cl-workflow/skills/workflow/SKILL.md': 1683,
  'plugins/cl-workflow/skills/workflow/software.md': 1054,
};

// The word budget of one instruction file (path relative to the repository, with / separators) and its text.
export function wordBudget(path, text, atSize = AT_SIZE) {
  const budget = BUDGETS.find((b) => b.path.test(path));
  if (!budget) return { errors: [], warnings: [] };
  const words = text.replace(FRONT_MATTER, '').split(/\s+/).filter(Boolean).length;
  const entry = atSize[path];
  const hard = Math.max(budget.hard, entry ?? 0);
  const fail = (message) => ({ errors: [`${path}: ${message}`], warnings: [] });
  if (words > hard) {
    const cap = hard > budget.hard ? `its at-size cap of ${hard} (a ${budget.kind} allows ${budget.hard})` : `the ${hard}-word cap of a ${budget.kind}`;
    return fail(`${words} words, over ${cap}`);
  }
  if (entry !== undefined && words <= budget.hard) return fail(`${words} words fit the ${budget.hard}-word cap of a ${budget.kind}: remove its AT_SIZE entry`);
  if (words < entry) return fail(`${words} words, under its AT_SIZE entry of ${entry}: lower the entry to ${words}`);
  const warnings = words > budget.soft ? [`${path}: ${words} words, over the ${budget.soft}-word budget of a ${budget.kind}`] : [];
  return { errors: [], warnings };
}

// An entry whose file was renamed or deleted caps nothing.
export const orphanAtSize = (paths, atSize = AT_SIZE) =>
  Object.keys(atSize).filter((path) => !paths.includes(path)).map((path) => `${path}: AT_SIZE names no instruction file: remove the entry`);

// A listed description, of a skill folder or an agent file, warns above 300 characters; above 1024 lintSkill and lintAgent fail.
export function descriptionWarnings(path) {
  const file = path.endsWith('.md') ? path : join(path, 'SKILL.md');
  if (!existsSync(file)) return [];
  const description = scalar(frontMatter(readFileSync(file, 'utf8'))?.description ?? '');
  return description?.length > 300 ? [`${file}: description of ${description.length} characters, over the 300-character budget`] : [];
}

// The folder named part of each plugin under plugins/ that has one.
const pluginParts = (part) => readdirSync(join(root, 'plugins')).map((p) => join(root, 'plugins', p, part)).filter((d) => existsSync(d));

// Claude Code loads a plugin's agents from agents/ and its subfolders.
export const ownAgents = () => pluginParts('agents').flatMap(markdownFiles);

// A command's words, split at spaces, quotes, commas, brackets and shell operators.
const commandWords = (line) => line.split(/[\s'"`,()[\]{};|&<>]+/);

// The role guard's launcher names and their normalization (plugins/cl-workflow/hooks/role-guard/role-guard.mts, LAUNCHERS and
// launcher), copied: that hook reads its input from stdin when imported. A test keeps the two lists equal.
export const LAUNCHERS = new Set(['claude', 'claude-code']);
const launcher = (word) => word.split(/[/\\]/).pop().toLowerCase().replace(/\.exe$/, '').replace(/@[^@]*$/, '').replace(/\.(cmd|ps1|bat)$/, '');

// The words after a command's first launcher, or null when it starts no claude.
const launchArgs = (command) => {
  const words = commandWords(command);
  const at = words.findIndex((w) => LAUNCHERS.has(launcher(w)));
  return at < 0 ? null : words.slice(at + 1);
};

// Hooks do not run in bare mode, the role guard's included (https://code.claude.com/docs/en/headless#start-faster-with-bare-mode).
// A line (continuations joined) with a launcher and after it --bare: a command line, or a spawn or execFile call with its
// argument list.
const bareLaunch = (text) => text.replace(/[\\`]\r?\n/g, ' ').split('\n').some((line) => launchArgs(line)?.includes('--bare'));

export const bareLaunches = (files) =>
  files.filter((file) => bareLaunch(readFileSync(file, 'utf8'))).map((file) => `${file}: starts claude with --bare, which runs no hooks (the role guard's included)`);

// A Claude Code worker starts in a terminal whose --command line sets its mode, never through Orca's own launch, which adds
// the flag of Orca's agent permission setting (bypass under full access). The flag wins over every settings file's defaultMode
// (https://code.claude.com/docs/en/permission-modes).
const LAUNCH_MODES = ['auto', 'dontAsk'];

// The first word naming a dangerously flag.
const dangerousWord = (rest) => rest.find((w) => /dangerously/i.test(w));

// Why a command that starts claude does not start it in auto or dontAsk mode; null when it does or starts no claude.
// shortcut: words inside a quoted argument of claude count as its flags, so claude -p 'use --permission-mode auto' passes;
// a shell word parser would close this.
function launchMode(command) {
  const rest = launchArgs(command);
  if (!rest) return null;
  const dangerous = dangerousWord(rest);
  if (dangerous) return dangerous;
  // --permission-mode='auto' splits into "--permission-mode=" and "auto".
  const modes = rest.flatMap((w, i) => {
    const flag = /^--permission-mode(?:=(.*))?$/.exec(w);
    return flag ? [flag[1] || rest[i + 1] || ''] : [];
  });
  if (modes.length > 1) return '--permission-mode twice';
  if (!modes.length) return 'no --permission-mode';
  if (!modes[0]) return '--permission-mode without a value';
  return LAUNCH_MODES.includes(modes[0]) ? null : `--permission-mode ${modes[0]}`;
}

// Each --command "..." or '...' string, after spaces, = or \ continuations; a double-quoted one may hold escaped quotes.
// Either quote crosses a line only after a \ continuation (LF or CRLF), so an unclosed quote in prose does not hide the
// launch on a later line.
// shortcut: a bare line break inside the quotes (after && or in a "$(cat <<EOF ...)" heredoc) ends the read there, and an
// operator inside a quoted argument of claude or a redirect (2>&1) splits the string, so a second --permission-mode after
// it goes unread; a shell parser would close both. A dangerously word anywhere after the first launcher is still caught.
export const launchCommands = (text) =>
  [...text.matchAll(/--command[\s=\\]+(?:"((?:[^"\\\n]|\\(?:\r\n|[\s\S]))*)"|'((?:\\\r?\n|[^'\n])*)')/g)].map((m) => ({ index: m.index, command: m[1] ?? m[2] }));

export function launchModes(files) {
  return files.flatMap((file) => {
    const text = readFileSync(file, 'utf8');
    const at = (index) => `${file}:${text.slice(0, index).split('\n').length}`;
    const commands = launchCommands(text).flatMap(({ index, command }) => {
      // Continuations joined. The whole string first: a quoted operator or a redirect (2>&1) splits off the flags after it.
      // Then each command of the string: a claude after && or || needs its own mode.
      const joined = command.replace(/\\\r?\n/g, ' ');
      const why = dangerousWord(launchArgs(joined) ?? []) ?? joined.split(/&&|\|\||[;|&\n]/).map(launchMode).find(Boolean);
      return why ? [`${at(index)}: --command starts claude with ${why}; it takes one --permission-mode, auto or dontAsk`] : [];
    });
    // Anywhere in the text: a command line, a continuation line, an argument list, or a sentence that tells the coordinator to use it.
    const orca = [...text.matchAll(/--agent[\s=\\'"`,]+claude(?![\w-])/gi)]
      .map((m) => `${at(m.index)}: --agent claude starts the worker through Orca's own launch, which takes Orca's agent permission setting; start a Claude Code worker in its own terminal`);
    return [...commands, ...orca];
  });
}

// A model and effort come from the model map: a literal value outside the defaults file, the resolver, the schema enum, the
// agent files the generator writes from the defaults, tests and evals is refused. Rules about a model's behavior stay prose.
const FAMILY = '(?:haiku|sonnet|opus|fable)';
// An alias, or a full id with the version after or before the family (claude-<family>-<version>).
const MODEL = String.raw`(?:claude-(?:\d+-)*${FAMILY}(?:-[\w-]+)?|${FAMILY})`;
// `--model opus`, `model: opus`, `"model": "opus"`, model `opus`, and a model name next to an effort level (`opus` at `high`).
const LITERAL_MODEL = new RegExp(String.raw`\bmodel[\s'"*:=]+${MODEL}\b|\bmodel\s+\x60${MODEL}\b|\b${MODEL}\b[\s'"\x60*]*(?:at\s+|,\s*)?[\s'"\x60*]*\b(?:low|medium|high|xhigh|max)\b`, 'gi');
const MAP_FILES = /(?:^|\/)(?:skills\/workflow\/models\.(?:json|mjs)|skills\/coordinate\/cedarloom\.schema\.json|agents\/[^/]+\.md|CHANGELOG\.md)$|(?:^|\/)(?:test|evals)\//;

export const literalModels = (files) =>
  files.filter((file) => !MAP_FILES.test(relative(root, file).split(sep).join('/'))).flatMap((file) => {
    const text = readFileSync(file, 'utf8');
    return [...text.matchAll(LITERAL_MODEL)].map((m) => `${file}:${text.slice(0, m.index).split('\n').length}: "${m[0]}" is a literal model value; take it from the model map (skills/workflow/models.json of cl-workflow)`);
  });

// The owner-only decisions are listed for the coordinator in decisions.md and brief-reference.md and for the worker in spec.mjs:
// the same items in the same order, the worker's without the two only a coordinator meets. Links and parentheses are no part of an item.
const OWNER_ONLY = [
  ['decisions.md', /with no default from anyone: ([^\n]*?)\. Fail closed/, '; '],
  ['brief-reference.md', /with no default from anyone: ([^\n]*?)\. Fail closed/, '; '],
  ['spec.mjs', /^- Owner-only, unless [^\n]*?\): ([^\n]*?); a choice that may be one is one\./m, ', '],
];
const COORDINATOR_ONLY = ['a review-loop escalation', 'the gates of rules'];
const ownerOnlyItem = (text) => text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\s*\([^)]*\)/g, '').replace(/^and /, '').trim().toLowerCase();

// The errors of a skill folder whose owner-only lists differ; none for a folder with none of the three files.
export function ownerOnlyLists(dir) {
  const absent = OWNER_ONLY.filter(([file]) => !existsSync(join(dir, file))).map(([file]) => file);
  if (absent.length === OWNER_ONLY.length) return [];
  // A file moved or renamed would end the check without a word.
  if (absent.length) return absent.map((file) => `${join(dir, file)}: missing, which holds an owner-only list`);
  const lists = OWNER_ONLY.map(([file, pattern, separator]) => ({ file, items: pattern.exec(readFileSync(join(dir, file), 'utf8'))?.[1].split(separator).map(ownerOnlyItem) }));
  const unread = lists.filter(({ items }) => !items).map(({ file }) => `${join(dir, file)}: no owner-only list found`);
  if (unread.length) return unread;
  const [coordinator, ...others] = lists;
  return others.flatMap(({ file, items }) => {
    const want = file === 'spec.mjs' ? coordinator.items.filter((i) => !COORDINATOR_ONLY.includes(i)) : coordinator.items;
    return items.join('; ') === want.join('; ') ? [] : [`${join(dir, file)}: the owner-only list "${items.join('; ')}" differs from decisions.md: "${want.join('; ')}"`];
  });
}

// The files every plugin ships; its tests name commands the hooks deny. A .mjs built from a .mts beside it is left out, so a
// finding names the source to edit.
export function pluginFiles() {
  const plugins = join(root, 'plugins');
  return readdirSync(plugins, { withFileTypes: true }).filter((entry) => entry.isDirectory())
    .flatMap(({ name }) => filesIn(join(plugins, name)).filter((p) => !p.slice(plugins.length).split(sep).includes('test')))
    .filter((p) => !(p.endsWith('.mjs') && existsSync(p.replace(/\.mjs$/, '.mts'))));
}

// Claude Code's built-in commands and bundled skills (https://code.claude.com/docs/en/commands), `plan` and `review` among them.
// A plugin skill also starts by its bare name (/name) unless another command takes that name (https://code.claude.com/docs/en/skills).
export const BUILT_IN = new Set([
  'add-dir', 'advisor', 'agents', 'artifact-capabilities', 'artifact-diagramming', 'artifacts', 'auto-mode-setup', 'autocompact', 'autofix-pr',
  'background', 'batch', 'branch', 'btw', 'bug', 'cd', 'chrome', 'claude-api', 'claude-approvals', 'claude-in-chrome', 'clear', 'code-review',
  'color', 'compact', 'config', 'context', 'copy', 'cost', 'dataviz', 'debug', 'deep-research', 'design', 'design-login', 'design-sync',
  'desktop', 'diff', 'doctor', 'effort', 'exit', 'export', 'fast', 'feedback', 'fewer-permission-prompts', 'focus', 'fork', 'goal', 'heapdump',
  'help', 'hooks', 'ide', 'import', 'init', 'insights', 'install-github-app', 'install-slack-app', 'keybindings', 'list-agents', 'login',
  'logout', 'loop', 'mcp', 'memory', 'mobile', 'model', 'motion', 'output-style', 'passes', 'permissions', 'plan', 'plugin', 'plugin-authoring',
  'powerup', 'pr-comments', 'privacy-settings', 'radio', 'rate-limit-options', 'recap', 'release-notes', 'reload-plugins', 'reload-skills',
  'remote-control', 'remote-env', 'rename', 'restart', 'resume', 'review', 'rewind', 'run', 'run-skill-generator', 'sandbox', 'schedule',
  'scroll-speed', 'security-review', 'setup-bedrock', 'setup-vertex', 'ship', 'simplify', 'skill-doctor', 'skills', 'slides', 'stats',
  'status', 'statusline', 'steward', 'stickers', 'stop', 'subtask', 'tasks', 'team-onboarding', 'teleport', 'terminal-setup', 'theme', 'tui',
  'ultraplan', 'ultrareview', 'update-config', 'upgrade', 'usage', 'usage-credits', 'verify', 'vim', 'voice', 'web-setup', 'whiteboard',
  'workflow-authoring', 'workflows',
]);

// Skill folders (plugins/<plugin>/skills/<name>) by name: two plugins' skills of one name share the bare form, an error; a skill
// named like a built-in command keeps only its namespaced form, a warning.
export function skillNames(dirs) {
  const byName = Map.groupBy(dirs, (dir) => basename(dir));
  const errors = [...byName].filter(([, same]) => same.length > 1).map(([name, same]) => `skill name "${name}" is used by ${same.join(' and ')}: give each skill a name of its own`);
  const warnings = dirs.filter((dir) => BUILT_IN.has(basename(dir)))
    .map((dir) => `${dir}: "${basename(dir)}" is also a built-in command, so only /${basename(dirname(dirname(dir)))}:${basename(dir)} starts the skill`);
  return { errors, warnings };
}

export function ownSkills() {
  return pluginParts('skills').flatMap((d) => readdirSync(d).map((n) => join(d, n)).filter((p) => statSync(p).isDirectory()));
}

if (isMain(import.meta.url)) {
  const dirs = ownSkills();
  const agents = ownAgents();
  const files = pluginFiles();
  const launches = [...bareLaunches(files), ...launchModes(files), ...literalModels(files)];
  const instructions = [...pluginParts('skills'), ...pluginParts('agents'), ...pluginParts('rules')].flatMap(markdownFiles)
    .map((f) => relative(root, f).split(sep).join('/'));
  const budgets = instructions.map((path) => wordBudget(path, readFileSync(join(root, path), 'utf8')));
  const names = skillNames(dirs);
  const errors = [...dirs.flatMap(lintSkill), ...names.errors, ...dirs.flatMap(ownerOnlyLists), ...agents.flatMap(lintAgent), ...launches, ...budgets.flatMap((b) => b.errors), ...orphanAtSize(instructions)];
  const warnings = [...names.warnings, ...[...dirs, ...agents].flatMap(descriptionWarnings), ...budgets.flatMap((b) => b.warnings)];
  for (const e of errors) console.log(`::error::${e.replace(root + '/', '')}`);
  for (const w of warnings) console.log(`::warning::${w.replace(root + '/', '')}`);
  console.log(`${agents.length} agents, ${dirs.length} skills checked, ${errors.length} errors, ${warnings.length} warnings`);
  process.exit(errors.length ? 1 : 0);
}

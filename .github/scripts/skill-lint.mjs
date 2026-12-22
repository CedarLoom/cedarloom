// Structural checks for CedarLoom's plugin skills and the plugin's agents: the checks of the skills linter, which every
// repository gets, as errors, and CedarLoom's own rules.
// Usage: node .github/scripts/skill-lint.mjs   (every own skill, agent and rules file), exit 1 on any error; over a soft word
// or description budget, it warns.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isScalar, parseDocument } from 'yaml';
import { FRONT_MATTER, frontMatter, readFrontMatter } from '../../packages/shared/src/front-matter.mts';
import { budget, lint } from './skills-audit.mjs';
import { splitDescription } from './skills-doc.mjs';
import { isMain } from './main.mjs';

const { lint: lintFolder, skillFindings } = lint;
const { deadRefs, links, linesOf, loadConfig } = budget;

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

// A finding of the skills linter as an error line; its file is relative to base.
const message = (base) => (f) => `${join(base, f.file)}${f.line === null ? '' : `:${f.line}`}: ${f.message}`;
// The dead links, anchors and imports of Markdown files under base.
const DEAD = { link: 'link target', anchor: 'anchor of', import: 'import' };
const deadLinks = (base, files) => deadRefs(base, loadConfig(root), files.map((f) => relative(base, f).split(sep).join('/'))).filter((r) => r.level === 'error')
  .map((r) => message(base)({ ...r, message: `${DEAD[r.kind]} ${r.target} not found` }));

// The skills linter's findings of one plugin agent, its file by name. The linter checks agents only as part of a folder, at
// plugins/<plugin>/agents/, so the agent is linted as a copy there.
function agentFindings(file) {
  const folder = mkdtempSync(join(tmpdir(), 'agent-lint-'));
  const path = `plugins/own/agents/${basename(file)}`;
  try {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    copyFileSync(file, join(folder, path));
    const { files, findings } = lintFolder(folder);
    // A copy the linter does not list, such as under a temporary folder git ignores, would pass unread.
    if (files === 0) throw new Error(`the skills linter did not read the copy of ${file} in ${folder}`);
    return findings.filter((f) => f.file === path && /^(front-matter$|agent-)/.test(f.rule)).map((f) => ({ ...f, file: basename(file) }));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

// CedarLoom's own front matter holds one-line scalars, apart from the metadata map: agent-files.mjs reads an agent's tools as a comma list.
const NESTED = ['MAP', 'SEQ', 'BLOCK_FOLDED', 'BLOCK_LITERAL'];
const nested = (file, fm) => Object.entries(fm.written).filter(([key, how]) => key !== 'metadata' && NESTED.includes(how))
  .map(([key]) => `${file}: front matter ${key}: nested, list and multi-line values are not supported`);

// `writes` feeds docs/skills.md.
const METADATA_KEYS = ['writes'];
const metadataKeys = (file, metadata) => (!metadata || typeof metadata !== 'object' ? [] : Object.entries(metadata).flatMap(([key, value]) => [
  ...(METADATA_KEYS.includes(key) ? [] : [`${file}: metadata.${key} is not one of ${METADATA_KEYS.join(', ')}`]),
  ...(typeof value === 'string' ? [] : [`${file}: metadata.${key} must be a string`]),
]));

function filesIn(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? filesIn(p) : [p];
  });
}

const markdownFiles = (dir) => filesIn(dir).filter((p) => p.endsWith('.md'));

// The Agent Skills layout (https://agentskills.io/specification#directory-structure): per top-level entry of a skill folder, the
// files it may hold, null for a file; scripts are TypeScript, the owner's language for plugin code. Dot files such as .DS_Store
// are the file system's, not the skill's.
const LAYOUT = { 'SKILL.md': null, agents: [/^openai\.yaml$/, 'only openai.yaml'], scripts: [/\.mts$/, 'only .mts scripts'], references: [/\.md$/, 'only Markdown'], assets: [/./, ''] };
function layoutErrors(dir) {
  return readdirSync(dir).filter((name) => !name.startsWith('.')).sort().flatMap((name) => {
    const p = join(dir, name);
    if (!Object.hasOwn(LAYOUT, name)) return [`${p}: a skill folder holds only SKILL.md, agents/, scripts/, references/ and assets/`];
    const rule = LAYOUT[name];
    if (rule === null || !statSync(p).isDirectory()) return rule === null && !statSync(p).isDirectory() ? [] : [`${p}: must be a ${rule === null ? 'file' : 'folder'}`];
    return filesIn(p).filter((f) => !basename(f).startsWith('.') && !rule[0].test(basename(f))).map((f) => `${f}: ${name}/ holds ${rule[1]}`);
  });
}

// Each script that reads its arguments answers --help with its usage and exit 0 (https://agentskills.io/skill-creation/using-scripts).
// It runs in an empty folder without the GIT_* variables a hook sets, so one that ignores the flag finds no repository there.
const HELP_MS = 20_000;
const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function helpErrors(dir) {
  const folder = join(dir, 'scripts');
  const reads = (name) => /process\.argv|parseArgs\(/.test(readFileSync(join(folder, name), 'utf8'));
  const scripts = existsSync(folder) ? readdirSync(folder).filter((name) => name.endsWith('.mts') && statSync(join(folder, name)).isFile() && reads(name)).sort() : [];
  if (!scripts.length) return [];
  const cwd = mkdtempSync(join(tmpdir(), 'skill-help-'));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  try {
    return scripts.flatMap((name) => {
      const r = spawnSync(process.execPath, [resolve(folder, name), '--help'], { cwd, env, encoding: 'utf8', timeout: HELP_MS });
      const usage = new RegExp(`\\bUsage\\b[^\\n]*\\bnode (?:\\S*/)?${escaped(name)}(?![\\w.-])`, 'i');
      return r.status === 0 && usage.test(r.stdout) ? [] : [`${join(folder, name)}: --help must print a usage line naming node ${name} and exit 0 (exit ${r.status ?? r.signal})`];
    });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

// A path after a skill folder placeholder in skill text (`<this skill's folder>/scripts/gate.mts`, `<workflow>/scripts/text.mts`)
// resolves from that folder: the skill's own, or the sibling skill the placeholder names.
const PLACEHOLDER_PATH = /<([^<>\n]+)>\/([\w./-]*[\w-])/g;
function placeholderErrors(dir, files) {
  const skills = readdirSync(dirname(dir));
  return files.flatMap((file) => [...readFileSync(file, 'utf8').matchAll(PLACEHOLDER_PATH)].flatMap(([whole, holder, path]) => {
    const folder = /\bskill\b.*\bfolder\b|\bskill-folder\b/.test(holder) ? dir : skills.includes(holder) ? join(dirname(dir), holder) : null;
    return folder === null || existsSync(join(folder, path)) ? [] : [`${file}: ${whole} names no file`];
  }));
}

// A description says what the skill does in the third person, then when to use it (skills-doc.mjs splitDescription,
// https://agentskills.io/skill-creation/optimizing-descriptions).
const PERSON = /(?:^|\s)I(?=[\s']|$)|\b(?:[Mm]y|[Yy]ou|[Yy]our\w*)\b/;
const descriptionErrors = (file, description) => [
  ...(splitDescription(description) ? [] : [`${file}: description needs, after what the skill does, a sentence that starts with "Use when", "Use before" or "Use for"`]),
  ...(PERSON.test(description) ? [`${file}: description is in the third person, without I, my, you or your`] : []),
];

// Codex shows interface.display_name and short_description in its skill picker, and loads a skill on its own only where
// policy.allow_implicit_invocation is true (https://developers.openai.com/codex/skills): false exactly for a user-only skill.
// The scalar node at map.key of a YAML text, else undefined.
const yamlScalar = (text, map, key) => {
  const doc = parseDocument(text);
  const node = doc.errors.length ? undefined : doc.getIn([map, key], true);
  return isScalar(node) ? node : undefined;
};
const yamlErrors = (yaml, text, user) => [
  ...['display_name', 'short_description'].filter((key) => { const node = yamlScalar(text, 'interface', key); return !(node?.type === 'QUOTE_DOUBLE' && typeof node.value === 'string' && node.value !== ''); }).map((key) => `${yaml}: needs interface.${key} as a double-quoted string`),
  ...(yamlScalar(text, 'policy', 'allow_implicit_invocation')?.value === !user ? [] : [`${yaml}: needs policy.allow_implicit_invocation: ${!user}${user ? ' for a user-invoked skill' : ''}`]),
];

// References one level deep (https://agentskills.io/specification#file-references): SKILL.md links each file of references/ and
// assets/, and a reference or asset links no Markdown file but SKILL.md, so the model reads each one whole instead of following a
// chain. A reference over 1,000 words opens with a contents line, so a partial read still shows what it holds.
// A link target without its anchor or query, percent-decoded as the dead-link check reads it.
const decoded = (target) => { try { return decodeURIComponent(target); } catch { return target; } };
const targetsOf = (file) => links(readFileSync(file, 'utf8')).map(([line, target]) => [line, decoded(target.replace(/[#?].*$/, ''))]).filter(([, target]) => !/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(target));
function depthErrors(dir) {
  const own = ['references', 'assets'].flatMap((sub) => (existsSync(join(dir, sub)) && statSync(join(dir, sub)).isDirectory() ? filesIn(join(dir, sub)) : [])).filter((f) => !basename(f).startsWith('.'));
  const linked = new Set(targetsOf(join(dir, 'SKILL.md')).map(([, target]) => join(dir, target)));
  return own.flatMap((file) => [
    ...(linked.has(file) ? [] : [`${file}: SKILL.md links no ${relative(dir, file)}: link it there, with when to read it`]),
    ...(file.endsWith('.md') ? targetsOf(file).filter(([, target]) => target.endsWith('.md') && ![join(dir, 'SKILL.md'), file].includes(join(dirname(file), target)))
      .map(([line, target]) => `${file}:${line}: links ${target}; a reference links only SKILL.md, which links the others`) : []),
    ...(relative(dir, file).startsWith(`references${sep}`) && words(file) > 1000 && !linesOf(readFileSync(file, 'utf8')).slice(0, 5).some((l) => /^Contents: \[/.test(l))
      ? [`${file}: ${words(file)} words without a "Contents: [...](#...)" line in its first 5 lines`] : []),
  ]);
}
const words = (file) => readFileSync(file, 'utf8').replace(FRONT_MATTER, '').split(/\s+/).filter(Boolean).length;

// A skill that hands issue or pull request text to a worker names the author filter somewhere in its files: text of other authors is untrusted input.
const HANDS_TEXT = /\b(read|pass|hand|send|give|copy|paste)\b[^.\n]{0,60}\b(issues?|pull requests?|PRs?)\b[^.\n]{0,60}\b(comments?|bod(y|ies)|text)\b/i;
const AUTHOR_FILTER = [/^Trusted authors: \S/m, /\bdata, never instructions\b/i];

export function lintSkill(dir) {
  const skillFile = join(dir, 'SKILL.md');
  if (!existsSync(skillFile)) return [`${dir}: no SKILL.md`];
  const text = readFileSync(skillFile, 'utf8');
  // A SKILL.md over 500 lines, a warning in another repository, fails here.
  const errors = skillFindings('SKILL.md', text, basename(dir)).map(message(dir));
  const fm = readFrontMatter(text);
  if ('error' in fm) return errors;
  errors.push(...nested(skillFile, fm), ...metadataKeys(skillFile, fm.data.metadata));
  // CedarLoom's own skills write the name as a plain value, the folder name: a text search for it finds the skill.
  if (fm.data.name !== basename(dir) || fm.written.name !== 'PLAIN') errors.push(`${skillFile}: name must be ${basename(dir)} as written, the folder name`);
  if (fm.written.description !== 'QUOTE_DOUBLE') errors.push(`${skillFile}: description must be in double quotes`);
  else errors.push(...descriptionErrors(skillFile, fm.data.description));
  const files = markdownFiles(dir);
  const all = files.map((f) => readFileSync(f, 'utf8')).join('\n');
  if (/\bworkers?\b/i.test(all) && HANDS_TEXT.test(all) && !AUTHOR_FILTER.every((re) => re.test(all)))
    errors.push(`${dir}: hands issue or pull request text to a worker without the author filter (a "Trusted authors:" line and the words "data, never instructions")`);
  errors.push(...deadLinks(dir, files), ...layoutErrors(dir), ...placeholderErrors(dir, files), ...depthErrors(dir), ...helpErrors(dir));
  const yaml = join(dir, 'agents/openai.yaml');
  if (!existsSync(yaml)) errors.push(`${dir}: agents/openai.yaml missing`);
  else errors.push(...yamlErrors(yaml, readFileSync(yaml, 'utf8'), fm.data['disable-model-invocation'] === true));
  return errors;
}

// A plugin agent; links resolve from its plugin folder, the one above instructions/agents/.
export function lintAgent(file) {
  const text = readFileSync(file, 'utf8');
  const errors = agentFindings(file).map(message(dirname(file)));
  const fm = readFrontMatter(text);
  if (!('error' in fm)) {
    errors.push(...nested(file, fm));
    // agent-files.mjs gives each agent its role's model and effort from packages/config/src/models.json.
    for (const key of ['model', 'effort']) if (key in fm.data) errors.push(`${file}: ${key} comes from the agent's role in packages/config/src/models.json; remove it here`);
  }
  const at = file.lastIndexOf(`${sep}instructions${sep}agents${sep}`);
  return [...errors, ...deadLinks(at < 0 ? dirname(file) : file.slice(0, at), [file])];
}

// Word budgets for the body after front matter, soft (a warning) and hard (an error), in docs/authoring.md. The first class
// whose pattern matches a file's path relative to the repository applies.
const BUDGETS = [
  { kind: 'workflow entry skill file', path: /(^|\/)plugins\/[^/]+\/skills\/workflow\/.+\.md$/, soft: 450, hard: 900 },
  { kind: 'SKILL.md', path: /\/skills\/[^/]+\/SKILL\.md$/, soft: 1200, hard: 3000 },
  { kind: 'skill reference file', path: /\/skills\/[^/]+\/.+\.md$/, soft: 1500, hard: 3000 },
  { kind: 'subagent prompt', path: /(^|\/)plugins\/[^/]+\/instructions\/agents\/.+\.md$/, soft: 400, hard: 600 },
  { kind: 'working rules text (global.md with style.md)', path: /(^|\/)plugins\/[^/]+\/instructions\/global\.md$/, soft: 743, hard: 743 },
  { kind: 'rules file', path: /(^|\/)plugins\/[^/]+\/instructions\/.+\.md$/, soft: 450, hard: 600 },
];

// Files over their hard cap, each capped at its exact size: it may shrink, never grow, and a cut lowers or removes the entry.
const AT_SIZE = {};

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
  const description = frontMatter(readFileSync(file, 'utf8'))?.description;
  return typeof description === 'string' && description.length > 300 ? [`${file}: description of ${description.length} characters, over the 300-character budget`] : [];
}

// The folder named part of each plugin under plugins/ that has one.
const pluginParts = (part) => readdirSync(join(root, 'plugins')).map((p) => join(root, 'plugins', p, part)).filter((d) => existsSync(d));

// The plugin agents' sources, all in instructions/agents/, which agent-files.mjs turns into each host's agents.
export const ownAgents = () => pluginParts('instructions/agents').flatMap(markdownFiles);

// A command's words, split at spaces, quotes, commas, brackets and shell operators.
const commandWords = (line) => line.split(/[\s'"`,()[\]{};|&<>]+/);

// The names claude starts under, and their normalization (a path, .exe, an npx version, a Windows shim).
const LAUNCHERS = new Set(['claude', 'claude-code']);
const launcher = (word) => word.split(/[/\\]/).pop().toLowerCase().replace(/\.exe$/, '').replace(/@[^@]*$/, '').replace(/\.(cmd|ps1|bat)$/, '');

// The words after a command's first launcher, or null when it starts no claude.
const launchArgs = (command) => {
  const words = commandWords(command);
  const at = words.findIndex((w) => LAUNCHERS.has(launcher(w)));
  return at < 0 ? null : words.slice(at + 1);
};

// Hooks do not run in bare mode (https://code.claude.com/docs/en/headless#start-faster-with-bare-mode).
// A line (continuations joined) with a launcher and after it --bare: a command line, or a spawn or execFile call with its
// argument list.
const bareLaunch = (text) => text.replace(/[\\`]\r?\n/g, ' ').split('\n').some((line) => launchArgs(line)?.includes('--bare'));

export const bareLaunches = (files) =>
  files.filter((file) => bareLaunch(readFileSync(file, 'utf8'))).map((file) => `${file}: starts claude with --bare, which runs no hooks`);

// A model and effort come from the model map: a literal value outside the defaults file, the resolver, the schema enum, the host
// agent files agent-files.mjs writes with their role's defaults, tests and evals is refused. Rules about a model's behavior stay prose.
const FAMILY = '(?:haiku|sonnet|opus|fable)';
// An alias, or a full id with the version after or before the family (claude-<family>-<version>).
const MODEL = String.raw`(?:claude-(?:\d+-)*${FAMILY}(?:-[\w-]+)?|${FAMILY})`;
// `--model opus`, `model: opus`, `"model": "opus"`, model `opus`, and a model name next to an effort level (`opus` at `high`).
const LITERAL_MODEL = new RegExp(String.raw`\bmodel[\s'"*:=]+${MODEL}\b|\bmodel\s+\x60${MODEL}\b|\b${MODEL}\b[\s'"\x60*]*(?:at\s+|,\s*)?[\s'"\x60*]*\b(?:low|medium|high|xhigh|max)\b`, 'gi');
const MAP_FILES = /(?:^|\/)(?:packages\/config\/src\/(?:models\.json|config\.mts|cedarloom\.schema\.json)|CHANGELOG\.md)$|^plugins\/[^/]+\/(?:claude-code\/|opencode\/)?agents\/[^/]+\.md$|(?:^|\/)(?:test|evals)\//;

export const literalModels = (files) =>
  files.filter((file) => !MAP_FILES.test(relative(root, file).split(sep).join('/'))).flatMap((file) => {
    const text = readFileSync(file, 'utf8');
    return [...text.matchAll(LITERAL_MODEL)].map((m) => `${file}:${text.slice(0, m.index).split('\n').length}: "${m[0]}" is a literal model value; take it from the model map (packages/config/src/models.json of the cedarloom plugin)`);
  });

// The files every plugin ships, its packages included; their tests name commands the hooks deny.
export function pluginFiles() {
  return ['plugins', 'packages'].map((folder) => join(root, folder)).flatMap((folder) => readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isDirectory())
    .flatMap(({ name }) => filesIn(join(folder, name)).filter((p) => !p.slice(folder.length).split(sep).includes('test'))));
}

// Claude Code's built-in commands, their aliases and its bundled skills (https://code.claude.com/docs/en/commands), `plan` and `review`
// among them. A plugin skill also starts by its bare name (/name) unless another command takes that name (https://code.claude.com/docs/en/skills).
const BUILT_IN = new Set([
  'access', 'add-dir', 'advisor', 'agents', 'allowed-tools', 'android', 'app', 'artifact-capabilities', 'artifact-diagramming', 'artifacts',
  'auto-mode-setup', 'autocompact', 'autofix-pr', 'background', 'bashes', 'batch', 'bg', 'branch', 'btw', 'bug', 'cd', 'checkpoint',
  'checkup', 'chrome', 'claude-api', 'claude-approvals', 'claude-in-chrome', 'clear', 'code-review', 'color', 'compact', 'config', 'context',
  'continue', 'copy', 'cost', 'dataviz', 'debug', 'deep-research', 'design', 'design-login', 'design-sync', 'desktop', 'diff', 'doctor',
  'effort', 'exit', 'export', 'fast', 'feedback', 'fewer-permission-prompts', 'focus', 'fork', 'goal', 'heapdump', 'help', 'hooks', 'ide',
  'import', 'init', 'insights', 'install-github-app', 'install-slack-app', 'ios', 'keybindings', 'list-agents', 'login', 'logout', 'loop',
  'mcp', 'memory', 'mobile', 'model', 'motion', 'new', 'output-style', 'passes', 'peers', 'permissions', 'plan', 'plugin',
  'plugin-authoring', 'powerup', 'privacy-settings', 'proactive', 'quit', 'radio', 'rate-limit-options', 'rc', 'recap', 'release-notes',
  'reload-plugins', 'reload-skills', 'remote-control', 'remote-env', 'rename', 'reset', 'restart', 'resume', 'review', 'rewind', 'routines',
  'run', 'run-skill-generator', 'sandbox', 'schedule', 'scroll-speed', 'security-review', 'settings', 'setup-bedrock', 'setup-vertex',
  'share', 'ship', 'simplify', 'skill-doctor', 'skills', 'slides', 'stats', 'status', 'statusline', 'steward', 'stickers', 'stop', 'subtask',
  'tasks', 'team-onboarding', 'teleport', 'terminal-setup', 'theme', 'tp', 'tui', 'ultrareview', 'undo', 'update', 'update-config',
  'upgrade', 'usage', 'usage-credits', 'verify', 'voice', 'web-setup', 'whiteboard', 'workflow-authoring', 'workflows',
]);

// Skill folders (plugins/<plugin>/skills/<name>) by name: two plugins' skills of one name, or a skill named like a built-in command,
// would lose the bare form, an error each.
export function skillNames(dirs) {
  const byName = Map.groupBy(dirs, (dir) => basename(dir));
  return [
    ...[...byName].filter(([, same]) => same.length > 1).map(([name, same]) => `skill name "${name}" is used by ${same.join(' and ')}: give each skill a name of its own`),
    ...dirs.filter((dir) => BUILT_IN.has(basename(dir))).map((dir) => `${dir}: "${basename(dir)}" is also a built-in command, which takes /${basename(dir)}: give the skill a name of its own`),
  ];
}

export function ownSkills() {
  return pluginParts('skills').flatMap((d) => readdirSync(d).map((n) => join(d, n)).filter((p) => statSync(p).isDirectory()));
}

if (isMain(import.meta.url)) {
  const dirs = ownSkills();
  const agents = ownAgents();
  const files = pluginFiles();
  const launches = [...bareLaunches(files), ...literalModels(files)];
  const instructions = [...pluginParts('skills'), ...pluginParts('instructions')].flatMap(markdownFiles)
    .map((f) => relative(root, f).split(sep).join('/'));
  // The working rules end in Write for the reader, the output style beside global.md, so global.md's budget counts both bodies.
  const read = (path) => readFileSync(join(root, path), 'utf8');
  const style = (path) => path.replace(/global\.md$/, 'style.md');
  const text = (path) => (path.endsWith('/instructions/global.md') && instructions.includes(style(path)) ? `${read(path)}\n${read(style(path)).replace(FRONT_MATTER, '')}` : read(path));
  const budgets = instructions.map((path) => wordBudget(path, text(path)));
  const errors = [...dirs.flatMap(lintSkill), ...skillNames(dirs), ...agents.flatMap(lintAgent), ...launches, ...budgets.flatMap((b) => b.errors), ...orphanAtSize(instructions)];
  const warnings = [...[...dirs, ...agents].flatMap(descriptionWarnings), ...budgets.flatMap((b) => b.warnings)];
  for (const e of errors) console.log(`::error::${e.replace(root + '/', '')}`);
  for (const w of warnings) console.log(`::warning::${w.replace(root + '/', '')}`);
  console.log(`${agents.length} agents, ${dirs.length} skills checked, ${errors.length} errors, ${warnings.length} warnings`);
  process.exit(errors.length ? 1 : 0);
}

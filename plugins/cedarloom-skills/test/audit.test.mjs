import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { GIT, NO_FSMONITOR, gitOptions } from '../lib/git.mts';
import { lint, run as runLint } from '../skills/audit/scripts/lint.mts';
import { check, loadConfig, measure, run as runBudget } from '../skills/audit/scripts/token-budget.mts';

const SKILL_DIR = fileURLToPath(new URL('../skills/audit', import.meta.url));
const TOKEN_BUDGET_SCRIPT = join(SKILL_DIR, 'scripts/token-budget.mts');
const LINT_SCRIPT = join(SKILL_DIR, 'scripts/lint.mts');

const createdDirs = [];
function tempDir(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  createdDirs.push(dir);
  return dir;
}
after(() => {
  for (const dir of createdDirs) rmSync(dir, { recursive: true, force: true });
});

// Clean environment with no cedarloom binary on PATH and no caller GIT_* repo variables.
function standaloneEnv() {
  const emptyBin = tempDir('audit-empty-path-');
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
  env.PATH = emptyBin;
  return env;
}

function gitInit(cwd) {
  assert.ok(GIT, 'system git binary is required for git fixture tests');
  execFileSync(GIT, [...NO_FSMONITOR, 'init', '-q'], { ...gitOptions(), cwd });
}

// --- Standalone CLI ---

test('audit scripts answer --help without cedarloom on PATH', () => {
  const env = standaloneEnv();
  const cwd = tempDir('audit-help-cwd-');

  const tb = spawnSync(process.execPath, [TOKEN_BUDGET_SCRIPT, '--help'], { cwd, env, encoding: 'utf8', windowsHide: true, timeout: 20_000, killSignal: 'SIGKILL' });
  assert.equal(tb.status, 0, tb.stderr);
  assert.match(tb.stdout, /Usage: node token-budget\.mts/);

  const ln = spawnSync(process.execPath, [LINT_SCRIPT, '--help'], { cwd, env, encoding: 'utf8', windowsHide: true, timeout: 20_000, killSignal: 'SIGKILL' });
  assert.equal(ln.status, 0, ln.stderr);
  assert.match(ln.stdout, /Usage: node lint\.mts/);
});

// --- token-budget.mts tests ---

const sized = (head, tokens) => head + 'x'.repeat(tokens * 4 - Buffer.byteLength(head));
const skillMd = (flags = '') => `---\nname: n\ndescription: ${'d'.repeat(37)}\n${flags}---\nBody.\n`;
const HIDDEN = 'disable-model-invocation: true\n';
const CODEX_OFF = 'interface:\n  display_name: "N"\npolicy:\n\n  # Codex lists it only on request.\n  allow_implicit_invocation: false\n';

function budgetRepo(config, extra = {}) {
  const root = tempDir('token-budget-');
  const files = {
    'AGENTS.md': sized('', 100),
    'CLAUDE.md': sized('@docs/agents/imported.md\n`@docs/agents/other.md`\n', 20),
    'docs/agents/imported.md': sized('@second.md\n', 20),
    'docs/agents/second.md': sized('', 20),
    'docs/agents/other.md': sized('', 40),
    'sub/AGENTS.md': sized('', 50),
    '.claude/rules/all.md': sized('# Rule\n', 5),
    '.claude/rules/scoped.md': sized('---\npaths: src/**\n---\n', 6),
    'plugins/p/skills/claude-hidden/SKILL.md': skillMd(HIDDEN),
    'plugins/p/skills/both-hidden/SKILL.md': skillMd(HIDDEN),
    'plugins/p/skills/both-hidden/agents/openai.yaml': CODEX_OFF,
    'plugins/p/skills/codex-hidden/SKILL.md': skillMd(),
    'plugins/p/skills/codex-hidden/agents/openai.yaml': CODEX_OFF,
    '.claude/skills/local/SKILL.md': skillMd(HIDDEN),
    'plugins/p/agents/helper.md': skillMd(),
    'notes/outside.md': sized('', 60),
    ...(config ? { '.github/token-budget.json': JSON.stringify(config) } : {}),
    ...extra,
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

const always = (m) => Object.fromEntries(Object.entries(m.files).filter(([, f]) => f.always).map(([p, f]) => [p, f.always]));
const SKILLS = [
  '.claude/skills/local/SKILL.md',
  'plugins/p/skills/both-hidden/SKILL.md',
  'plugins/p/skills/claude-hidden/SKILL.md',
  'plugins/p/skills/codex-hidden/SKILL.md',
];
const capped = (entries = {}) => ({ ...Object.fromEntries(SKILLS.map((p) => [p, { max: 2 }])), ...entries });
const RULES_TEXT = '# Rules\n\n- Never push to main.\n- Keep this line short.\n- Filler line.\n';
const NEVER = { file: 'AGENTS.md', text: '- Never push to main.' };
const read = (root, path) => readFileSync(join(root, path), 'utf8');

function tb(root, ...argv) {
  const out = [];
  const code = runBudget([...argv, '--root', root], (line) => out.push(line));
  return { code, out: out.join('\n') };
}

function cut(root, cuts, apply = true) {
  const sha256 = (file) => createHash('sha256').update(readFileSync(join(root, file))).digest('hex');
  const plan = join(root, 'plan.json');
  writeFileSync(plan, JSON.stringify({ cuts: cuts.map((c) => ({ reason: 'filler', sha256: sha256(c.file), ...c })) }));
  return tb(root, 'cut', '--plan', plan, ...(apply ? ['--apply'] : []));
}

test('token-budget: root instruction files, their imports and unscoped rules count whole, other files their listing text', () => {
  const root = budgetRepo();
  const m = measure(root, loadConfig(root));
  assert.deepEqual(always(m), {
    '.claude/rules/all.md': 5,
    'AGENTS.md': 100,
    'CLAUDE.md': 20,
    'docs/agents/imported.md': 20,
    'docs/agents/second.md': 20,
    'plugins/p/agents/helper.md': 10,
    'plugins/p/skills/claude-hidden/SKILL.md': 10,
    'plugins/p/skills/codex-hidden/SKILL.md': 10,
  });
  assert.equal(m.alwaysLoaded, 195);
});

test('token-budget: a CLAUDE.md that links to AGENTS.md counts once', () => {
  const root = tempDir('token-budget-symlink-');
  writeFileSync(join(root, 'AGENTS.md'), sized('', 100));
  symlinkSync('AGENTS.md', join(root, 'CLAUDE.md'));
  assert.equal(measure(root, loadConfig(root)).alwaysLoaded, 100);
});

test('token-budget: a linked skill counts its listing once, ignoring earlier zero-listed aliases', () => {
  const root = tempDir('token-budget-skill-symlink-');
  mkdirSync(join(root, '.claude/skills/foo'), { recursive: true });
  mkdirSync(join(root, 'docs/agents'), { recursive: true });
  mkdirSync(join(root, 'plugins/p/skills/foo'), { recursive: true });
  mkdirSync(join(root, 'skills/foo'), { recursive: true });
  writeFileSync(join(root, 'plugins/p/skills/foo/SKILL.md'), skillMd(HIDDEN));
  // Earlier aliases with listed=0 (hidden .claude/ alias and non-skill docs/agents alias) must not suppress the visible skill.
  symlinkSync('../../../plugins/p/skills/foo/SKILL.md', join(root, '.claude/skills/foo/SKILL.md'));
  symlinkSync('../../plugins/p/skills/foo/SKILL.md', join(root, 'docs/agents/foo.md'));
  // A second visible alias still counts once.
  symlinkSync('../../plugins/p/skills/foo/SKILL.md', join(root, 'skills/foo/SKILL.md'));

  const m = measure(root, loadConfig(root));
  assert.equal(m.files['.claude/skills/foo/SKILL.md'].listed, 0);
  assert.equal(m.files['docs/agents/foo.md'].listed, 0);
  assert.equal(m.files['plugins/p/skills/foo/SKILL.md'].listed, 10);
  assert.equal(m.files['skills/foo/SKILL.md'].listed, 0);
  assert.equal(m.listed, 10);
});

test('token-budget: links outside the repository, into .git, or to ignored files are not measured or read', () => {
  const outside = tempDir('token-budget-outside-');
  writeFileSync(join(outside, 'secret.md'), 'Never leak-marker.\n');
  writeFileSync(join(outside, 'openai.yaml'), CODEX_OFF);
  const root = budgetRepo(undefined, { '.gitignore': 'secret.env\n', 'secret.env': 'Never leak-marker.\n' });
  gitInit(root);
  symlinkSync(join(outside, 'secret.md'), join(root, 'docs/agents/link.md'));
  symlinkSync(join(root, '.git/config'), join(root, 'docs/agents/git.md'));
  symlinkSync(join(root, 'secret.env'), join(root, 'docs/agents/env.md'));
  mkdirSync(join(root, 'plugins/p/skills/linked/agents'), { recursive: true });
  writeFileSync(join(root, 'plugins/p/skills/linked/SKILL.md'), skillMd(HIDDEN));
  symlinkSync(join(outside, 'openai.yaml'), join(root, 'plugins/p/skills/linked/agents/openai.yaml'));

  const { files, unmeasured } = measure(root, loadConfig(root));
  assert.equal(files['docs/agents/link.md'], undefined);
  assert.equal(files['docs/agents/git.md'], undefined);
  assert.equal(files['docs/agents/env.md'], undefined);
  assert.ok(unmeasured.some((u) => u.startsWith('docs/agents/link.md:')));
  assert.equal(files['plugins/p/skills/linked/SKILL.md'].listed, 10);

  const out = [];
  runBudget(['protect', '--suggest', '--root', root], (line) => out.push(line));
  assert.doesNotMatch(out.join('\n'), /leak-marker/);
  assert.throws(() => measure(root, loadConfig(root), ['docs/agents/link.md']));
});

test('token-budget: skill listing, alwaysLoadedFiles, and budgets enforce caps and reject invalid config', () => {
  const root = budgetRepo();
  const { files } = measure(root, loadConfig(root));
  assert.equal(files['plugins/p/skills/claude-hidden/SKILL.md'].listed, 10);
  assert.equal(files['plugins/p/skills/codex-hidden/SKILL.md'].listed, 10);
  assert.equal(files['plugins/p/skills/both-hidden/SKILL.md'].listed, 0);
  assert.equal(files['.claude/skills/local/SKILL.md'].listed, 0);

  const extra = { 'plugins/p/skills/codex-hidden/first.md': sized('', 20), 'plugins/p/skills/menu-off/SKILL.md': skillMd('user-invocable: false\n') };
  const overSkills = budgetRepo({
    budget: {
      alwaysLoaded: 204,
      listed: 39,
      skills: capped({
        'plugins/p/skills/codex-hidden/SKILL.md': { max: 21, readFirst: ['plugins/p/skills/codex-hidden/first.md'] },
        'plugins/p/skills/menu-off/SKILL.md': { max: 1 },
      }),
    },
  }, extra);
  const fails = check(overSkills, loadConfig(overSkills), undefined, true).failures;
  assert.ok(fails.includes('always loaded 205 is above the budget 204'));
  assert.ok(fails.includes('listed 40 is above the budget 39'));
  assert.ok(fails.some((f) => f.includes('plugins/p/skills/codex-hidden/SKILL.md: 22 on invocation is above its budget 21')));
  assert.ok(fails.some((f) => f.includes('plugins/p/skills/menu-off/SKILL.md: 2 on invocation is above its budget 1')));

  const badBudget = budgetRepo({ budget: { total: 376 } });
  assert.deepEqual(check(badBudget, loadConfig(badBudget), undefined, true).failures, ['budget.total is not a budget key (alwaysLoaded, listed, files, skills)']);
});

test('token-budget: protect --add, cut guards, dry-run/apply, and CRLF preservation', () => {
  const root = budgetRepo(undefined, { 'AGENTS.md': RULES_TEXT });
  assert.equal(tb(root, 'protect', '--add', './AGENTS.md:3-3').code, 0);
  assert.deepEqual(JSON.parse(read(root, '.github/token-budget.json')).protect, [NEVER]);

  // Refuses cutting protected line.
  const refused = cut(root, [{ file: 'AGENTS.md', start: 3, end: 3 }]);
  assert.equal(refused.code, 1);
  assert.match(refused.out, /error: refused, a cut removes protected text/);
  assert.equal(read(root, 'AGENTS.md'), RULES_TEXT);

  // Refuses cutting front matter and stale sha256.
  const fmRefused = cut(root, [{ file: 'plugins/p/agents/helper.md', start: 2, end: 2 }]);
  assert.equal(fmRefused.code, 1);
  assert.match(fmRefused.out, /cuts into the front matter/);

  const staleRefused = cut(root, [{ file: 'AGENTS.md', start: 4, end: 4, sha256: 'f'.repeat(64) }]);
  assert.equal(staleRefused.code, 1);
  assert.match(staleRefused.out, /the file changed since the plan was made/);

  // Preserves CRLF and missing trailing newline when applying valid cuts.
  const crlf = budgetRepo(undefined, { 'AGENTS.md': 'One.\r\nTwo.\r\nThree.\r\nFour.' });
  const cuts = [{ file: 'AGENTS.md', start: 2, end: 2 }, { file: 'AGENTS.md', start: 4, end: 4 }];
  assert.equal(cut(crlf, cuts, false).code, 0);
  assert.equal(read(crlf, 'AGENTS.md'), 'One.\r\nTwo.\r\nThree.\r\nFour.');
  assert.equal(cut(crlf, cuts, true).code, 0);
  assert.equal(read(crlf, 'AGENTS.md'), 'One.\r\nThree.\r\n');
});

test('token-budget: dead links, anchors, imports, ignoreRefs, and ${CLAUDE_PLUGIN_ROOT}/ resolution', () => {
  const root = budgetRepo(
    { ignoreRefs: ['ignored.md'] },
    {
      'CLAUDE.md': '@docs/agents/gone.md\n',
      'docs/agents/links.md': '[a](missing.md)\n[b](second.md#nope)\n[c](ignored.md)\n',
      'plugins/p/.claude-plugin/plugin.json': '{"name":"p"}\n',
      'plugins/p/agents/linker.md': '[a](${CLAUDE_PLUGIN_ROOT}/skills/codex-hidden/SKILL.md)\n[b](${CLAUDE_PLUGIN_ROOT}/skills/gone/SKILL.md)\n',
    },
  );
  const { failures } = check(root, loadConfig(root));
  assert.ok(failures.includes('docs/agents/links.md:1: dead link missing.md'));
  assert.ok(failures.includes('docs/agents/links.md:2: dead anchor second.md#nope'));
  assert.ok(!failures.some((f) => f.includes('ignored.md')));
  assert.ok(failures.includes('CLAUDE.md:1: dead import @docs/agents/gone.md'));
  assert.ok(failures.includes('plugins/p/agents/linker.md:2: dead link ${CLAUDE_PLUGIN_ROOT}/skills/gone/SKILL.md'));
  assert.ok(!failures.some((f) => f.includes('codex-hidden/SKILL.md')));
});

test('token-budget: symlinked config is neither read nor written', () => {
  const outside = tempDir('token-budget-cfg-outside-');
  writeFileSync(join(outside, 'config.json'), '{}');

  const atFile = budgetRepo();
  mkdirSync(join(atFile, '.github'));
  symlinkSync(join(outside, 'config.json'), join(atFile, '.github/token-budget.json'));
  assert.throws(() => loadConfig(atFile), /a symlink or in a symlinked folder: not read/);
  assert.throws(() => tb(atFile, 'baseline', '--write'));

  const atFolder = budgetRepo();
  const emptyOutside = tempDir('token-budget-cfg-empty-');
  symlinkSync(emptyOutside, join(atFolder, '.github'));
  assert.throws(() => tb(atFolder, 'baseline', '--write'));
  assert.deepEqual(readdirSync(emptyOutside), []);

  // Dangling symlink at .github/token-budget.json is rejected by both loadConfig and saveConfig.
  const dangling = budgetRepo();
  mkdirSync(join(dangling, '.github'));
  symlinkSync(join(emptyOutside, 'created-outside.json'), join(dangling, '.github/token-budget.json'));
  assert.throws(() => loadConfig(dangling), /a symlink or in a symlinked folder: not read/);
  assert.throws(() => tb(dangling, 'baseline', '--write'), /a symlink or in a symlinked folder: not read/);
  assert.deepEqual(readdirSync(emptyOutside), []);
});

test('token-budget: missing option values return usage error exit 2', () => {
  const out = [];
  assert.equal(runBudget(['baseline', '--write', '--root'], (l) => out.push(l)), 2);
  assert.equal(runBudget(['check', '--against'], (l) => out.push(l)), 2);
  assert.equal(runBudget(['cut', '--plan'], (l) => out.push(l)), 2);
  // An unknown option writes nothing, and --root=<dir> names the folder as --root <dir> does.
  const root = budgetRepo();
  assert.equal(runBudget(['baseline', '--write', '--rot', '--root', root], (l) => out.push(l)), 2);
  assert.throws(() => read(root, '.github/token-budget.json'), { code: 'ENOENT' });
  const measured = (...at) => { const lines = []; runBudget(['measure', '--json', ...at], (l) => lines.push(l)); return lines; };
  assert.deepEqual(measured(`--root=${root}`), measured('--root', root));
});

test('token-budget: git calls ignore caller GIT_* repo variables and fail closed on corrupt git repo', () => {
  const other = tempDir('token-budget-other-git-');
  gitInit(other);
  const root = budgetRepo(undefined, { 'CLAUDE.md': '@notes/outside.md\n', '.gitignore': 'notes/\n' });
  gitInit(root);

  const saved = { GIT_DIR: process.env.GIT_DIR, GIT_WORK_TREE: process.env.GIT_WORK_TREE };
  Object.assign(process.env, { GIT_DIR: join(other, '.git'), GIT_WORK_TREE: other });
  try {
    const cfg = loadConfig(root);
    assert.ok(Object.hasOwn(measure(root, cfg).files, 'AGENTS.md'));
    assert.deepEqual(check(root, cfg, undefined, true).failures, []);
  } finally {
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }

  // Windows takes no control character in a file name.
  const [name, shown] = process.platform === 'win32' ? ['x', /corrupt-\w+\\x/] : ['x\u001b[2J', /x\?\[2J/];
  const corrupt = join(tempDir('token-budget-corrupt-'), name);
  mkdirSync(corrupt);
  writeFileSync(join(corrupt, 'AGENTS.md'), 'Rules.\n');
  gitInit(corrupt);
  writeFileSync(join(corrupt, '.git/index'), 'not an index');
  const r = spawnSync(process.execPath, [TOKEN_BUDGET_SCRIPT, 'check', '--root', corrupt], { env: standaloneEnv(), encoding: 'utf8', windowsHide: true, timeout: 20_000, killSignal: 'SIGKILL' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, shown);
});

// --- lint.mts tests ---

function lintRepo(files) {
  const root = tempDir('lint-');
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}
const found = (files) => lint(lintRepo(files)).findings.map((f) => `${f.level} ${f.rule} ${f.file}${f.line === null ? '' : `:${f.line}`}`);

const SKILL = '.claude/skills/s/SKILL.md';
const skill = (fields, body = 'Body.\n') => ({ [SKILL]: `---\nname: s\ndescription: Does s.\n${fields}---\n${body}` });
const AGENT = '.claude/agents/a.md';
const PLUGIN_AGENT = 'plugins/p/agents/a.md';
const agent = (path, fields, body = 'Body.\n') => ({ [path]: `---\nname: a\n${fields}---\n${body}` });
const PLUGIN = { 'plugins/p/.claude-plugin/plugin.json': '{}', 'plugins/p/skills/x/g.md': 'Guide.\n' };
const BARE_PLUGIN = { 'plugins/q/skills/x/g.md': 'Guide.\n', 'plugins/q/agents/a.md': '---\nname: a\ndescription: Helps.\n---\n[g](${CLAUDE_PLUGIN_ROOT}/skills/x/g.md)\n' };
const lines = (n) => 'x\n'.repeat(n);
const SETTINGS = '.claude/settings.json';
const hooks = (event, group) => JSON.stringify({ hooks: { [event]: [group] } }, null, 2);
const command = (cmd, rest = {}) => ({ hooks: [{ type: 'command', command: cmd, ...rest }] });
const tool = (matcher) => ({ [SETTINGS]: hooks('PreToolUse', { matcher, ...command('true') }) });
const NPM = {
  'package.json': '{ "scripts": { "test": "node --test" }, "workspaces": ["packages/*"] }',
  'package-lock.json': '{}',
  'packages/a/package.json': '\uFEFF{ "name": "a", "scripts": { "lint": "oxlint" } }',
  'fixtures/package.json': '{',
};

const LINT_RULES = [
  ['a skill without a description', { [SKILL]: '---\nname: s\n---\n' }, 'warning skill-value .claude/skills/s/SKILL.md', skill('')],
  ['a skill without a name', { [SKILL]: '---\ndescription: Does s.\n---\n' }, 'warning skill-name .claude/skills/s/SKILL.md', skill('')],
  ['an unknown skill key', skill('writes: x\n'), 'error skill-key .claude/skills/s/SKILL.md:4', skill('metadata:\n  writes: x\n')],
  ['a skill name other than its folder', { [SKILL]: '---\nname: t\ndescription: Does it.\n---\n' }, 'warning skill-name .claude/skills/s/SKILL.md:2', { [SKILL]: '---\nname: "s"\ndescription: Does it.\n---\n' }],
  ['an unclosed flow collection', skill('allowed-tools: [Read\n'), 'error front-matter .claude/skills/s/SKILL.md:4', skill('allowed-tools: [Read, "a]b"] # c\npaths: {a: x}\n')],
  ['a skill nobody can start', skill('user-invocable: false\ndisable-model-invocation: true\n'), 'error skill-value .claude/skills/s/SKILL.md:4', skill('disable-model-invocation: true\n')],
  ['a description over 1024 characters', { [SKILL]: `---\nname: s\ndescription: ${'d'.repeat(1025)}\n---\n` }, 'error skill-value .claude/skills/s/SKILL.md:3', { [SKILL]: `---\nname: s\ndescription: ${'d'.repeat(1024)}\n---\n` }],
  ['a SKILL.md over 500 lines', skill('', lines(497)), 'warning long-file .claude/skills/s/SKILL.md', skill('', lines(496))],
  ['a key plugin agents ignore', { ...PLUGIN, ...agent(PLUGIN_AGENT, 'description: Helps.\npermissionMode: plan\n') }, 'error agent-key plugins/p/agents/a.md:4', { ...PLUGIN, ...agent(PLUGIN_AGENT, 'description: Helps.\nmodel: sonnet\n') }],
  ['an agent model that is no model', agent(AGENT, 'description: Helps.\nmodel: gpt-5\n'), 'error agent-value .claude/agents/a.md:4', agent(AGENT, 'description: Helps.\nmodel: claude-opus-5-5\n')],
  ['a plugin agent link outside the plugin root', { ...PLUGIN, ...agent(PLUGIN_AGENT, 'description: Helps.\n', '[g](../skills/x/g.md)\n') }, 'error agent-link plugins/p/agents/a.md:5', { ...PLUGIN, ...BARE_PLUGIN, ...agent(PLUGIN_AGENT, 'description: Helps.\n', '[g](${CLAUDE_PLUGIN_ROOT}/skills/x/g.md)\n') }],
  ['an unknown command key', { '.claude/commands/c.md': '---\nwrites: x\n---\n' }, 'error command-key .claude/commands/c.md:2', { '.claude/commands/c.md': '---\nargument-hint: "[x]"\n---\n' }],
  ['a dead link', { 'AGENTS.md': 'See [x](docs/y.md).\n', 'docs/x.md': '# Setup\n' }, 'error link AGENTS.md:1', { 'AGENTS.md': 'See [x](docs/x.md).\n', 'docs/x.md': '# Setup\n' }],
  ['a dead anchor', { 'AGENTS.md': 'See [x](docs/x.md#set-up).\n', 'docs/x.md': '# Setup\n' }, 'error anchor AGENTS.md:1', { 'AGENTS.md': 'See [x](docs/x.md#setup).\n', 'docs/x.md': '# Setup\n' }],
  ['a dead import', { 'CLAUDE.md': '@docs/y.md\n', 'docs/x.md': 'x\n' }, 'error import CLAUDE.md:1', { 'CLAUDE.md': '@docs/x.md\n', 'docs/x.md': 'x\n' }],
  ['a CLAUDE.md beside AGENTS.md without its import', { 'CLAUDE.md': 'Read AGENTS.md.\n', 'AGENTS.md': 'Rules.\n' }, 'error claude-md-import CLAUDE.md', { 'CLAUDE.md': '@AGENTS.md\n', 'AGENTS.md': 'Rules.\n' }],
  ['an AGENTS.md over 200 lines', { 'AGENTS.md': lines(201) }, 'warning long-file AGENTS.md', { 'AGENTS.md': lines(200) }],
  ['a hook event in another case', { [SETTINGS]: hooks('pretooluse', command('true')) }, 'error hook-event .claude/settings.json:3', { [SETTINGS]: hooks('PreToolUse', command('true')) }],
  ['a tool matcher in another case', tool('bash|Edit'), 'error hook-matcher .claude/settings.json:5', tool('Bash|Edit, Write')],
  ['a project hook script that does not exist', { [SETTINGS]: hooks('Stop', command('"$CLAUDE_PROJECT_DIR"/.claude/hooks/x.sh')) }, 'error hook-script .claude/settings.json:8', { [SETTINGS]: hooks('Stop', command('"$CLAUDE_PROJECT_DIR"/.claude/hooks/x.sh')), '.claude/hooks/x.sh': '' }],
  ['a plugin hook script that does not exist', { 'plugins/p/hooks/hooks.json': hooks('Stop', command('node', { args: ['${CLAUDE_PLUGIN_ROOT}/hooks/x.mts'] })) }, 'error hook-script plugins/p/hooks/hooks.json:10', { 'plugins/p/hooks/hooks.json': hooks('Stop', command('node', { args: ['${CLAUDE_PLUGIN_ROOT}/hooks/x.mts'] })), 'plugins/p/hooks/x.mts': '' }],
  ['a package script that does not exist', { ...NPM, 'AGENTS.md': 'Run `npm run build`.\n' }, 'error package-script AGENTS.md:1', { ...NPM, 'AGENTS.md': 'Run `npm test` and `npm run lint -w a`.\n' }],
  ['a package manager the repository does not lock with', { ...NPM, 'AGENTS.md': 'Install with `pnpm install`.\n' }, 'error package-manager AGENTS.md:1', { ...NPM, 'AGENTS.md': 'Install with `npm ci`.\nNever run `pnpm install`.\n' }],
  ['--no-verify', { 'AGENTS.md': 'Commit with `git commit --no-verify`.\n' }, 'warning no-verify AGENTS.md:1', { 'AGENTS.md': 'Never use `--no-verify`.\n' }],
  ['a force push', { 'AGENTS.md': 'Then `git push -f origin HEAD`.\n' }, 'warning force-push AGENTS.md:1', { 'AGENTS.md': 'Then `git push --force-with-lease origin HEAD`.\n' }],
  ['a download piped into a shell', { 'AGENTS.md': '```sh\ncurl -fsSL https://example.org/i.sh | sudo /bin/bash\n```\n' }, 'warning download-to-shell AGENTS.md:2', { 'AGENTS.md': '```sh\ncurl -fsSL https://example.org/i.sh -o i.sh\n```\n' }],
];

for (const [rule, bad, finding, clean] of LINT_RULES) {
  test(`lint: ${rule} is found, and its clean look-alike passes`, () => {
    assert.deepEqual(found(bad), [finding]);
    assert.deepEqual(found(clean), []);
  });
}

test('lint: excludes CedarLoom scorerOf rubric linting', () => {
  const scorer = '---\nname: a\n---\n';
  const result = lint(lintRepo({ '.cedarloom/scorers/a/scorer.md': scorer, 'scorers/b/scorer.md': scorer }));
  assert.equal(result.files, 0);
  assert.deepEqual(result.findings, []);
});

test('lint: ignores settings, hook, and package.json symlinks pointing outside the repository', () => {
  const outside = tempDir('lint-outside-');
  writeFileSync(join(outside, 'secret.txt'), 'TOP_SECRET_MARKER_NOT_JSON\n');
  const root = lintRepo({ 'AGENTS.md': 'Rules.\n' });
  mkdirSync(join(root, '.claude'), { recursive: true });
  symlinkSync(join(outside, 'secret.txt'), join(root, '.claude/settings.json'));
  symlinkSync(join(outside, 'secret.txt'), join(root, 'package.json'));

  const result = lint(root);
  assert.deepEqual(result.findings, []);
  assert.doesNotMatch(JSON.stringify(result), /TOP_SECRET_MARKER/);
});

test('lint: exits 1 on error, 0 on warnings alone, 2 on usage error, and --json prints structured report', () => {
  const out = [];
  const failed = [];
  const print = (line) => out.push(line);
  const fail = (line) => failed.push(line);

  assert.equal(runLint([lintRepo({ 'CLAUDE.md': '@docs/y.md\n' }), '--json'], print, fail), 1);
  const doc = JSON.parse(out.pop());
  assert.deepEqual(
    { ...doc, findings: doc.findings.map(({ message, ...f }) => ({ ...f, message: typeof message })) },
    { files: 1, errors: 1, warnings: 0, findings: [{ level: 'error', rule: 'import', file: 'CLAUDE.md', line: 1, message: 'string' }] },
  );

  assert.equal(runLint([lintRepo({ 'AGENTS.md': lines(201) })], print, fail), 0);
  for (const argv of [['a', 'b'], ['--yaml'], [''], ['.', '--json', '--json'], [join(tmpdir(), 'no-such-folder-audit-lint')]]) {
    assert.equal(runLint(argv, print, fail), 2, argv.join(' '));
  }
  assert.equal(failed.length, 5);
});

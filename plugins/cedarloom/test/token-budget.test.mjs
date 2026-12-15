import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { check, loadConfig, measure, run } from '../skills/audit/scripts/token-budget.mts';

// A file of exactly `tokens` estimated tokens (4 bytes each) that starts with `head`.
const sized = (head, tokens) => head + 'x'.repeat(tokens * 4 - Buffer.byteLength(head));
// "n: " plus a 37-character description: 40 bytes, 10 listed tokens.
const skill = (flags = '') => `---\nname: n\ndescription: ${'d'.repeat(37)}\n${flags}---\nBody.\n`;
const HIDDEN = 'disable-model-invocation: true\n';
const CODEX_OFF = 'interface:\n  display_name: "N"\npolicy:\n\n  # Codex lists it only on request.\n  allow_implicit_invocation: false\n';

function repo(config, extra = {}) {
  const root = mkdtempSync(join(tmpdir(), 'token-budget-'));
  const files = {
    'AGENTS.md': sized('', 100),
    'CLAUDE.md': sized('@docs/agents/imported.md\n`@docs/agents/other.md`\n', 20),
    'docs/agents/imported.md': sized('@second.md\n', 20),
    'docs/agents/second.md': sized('', 20),
    'docs/agents/other.md': sized('', 40),
    'sub/AGENTS.md': sized('', 50),
    '.claude/rules/all.md': sized('# Rule\n', 5),
    '.claude/rules/scoped.md': sized('---\npaths: src/**\n---\n', 6),
    'plugins/p/skills/claude-hidden/SKILL.md': skill(HIDDEN),
    'plugins/p/skills/both-hidden/SKILL.md': skill(HIDDEN),
    'plugins/p/skills/both-hidden/agents/openai.yaml': CODEX_OFF,
    'plugins/p/skills/codex-hidden/SKILL.md': skill(),
    'plugins/p/skills/codex-hidden/agents/openai.yaml': CODEX_OFF,
    '.claude/skills/local/SKILL.md': skill(HIDDEN),
    'plugins/p/agents/helper.md': skill(),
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

test('token-budget: root instruction files, their imports and unscoped rules count whole, other files their listing text', () => {
  const root = repo();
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
  const root = mkdtempSync(join(tmpdir(), 'token-budget-'));
  writeFileSync(join(root, 'AGENTS.md'), sized('', 100));
  symlinkSync('AGENTS.md', join(root, 'CLAUDE.md'));
  assert.equal(measure(root, loadConfig(root)).alwaysLoaded, 100);
});

test('token-budget: a link out of the repository is neither measured nor read', () => {
  const outside = mkdtempSync(join(tmpdir(), 'token-budget-outside-'));
  writeFileSync(join(outside, 'secret.md'), 'Never leak-marker.\n');
  writeFileSync(join(outside, 'openai.yaml'), CODEX_OFF);
  const root = repo();
  symlinkSync(join(outside, 'secret.md'), join(root, 'docs/agents/link.md'));
  mkdirSync(join(root, 'plugins/p/skills/linked/agents'), { recursive: true });
  writeFileSync(join(root, 'plugins/p/skills/linked/SKILL.md'), skill(HIDDEN));
  symlinkSync(join(outside, 'openai.yaml'), join(root, 'plugins/p/skills/linked/agents/openai.yaml'));
  const { files, unmeasured } = measure(root, loadConfig(root));
  assert.equal(files['docs/agents/link.md'], undefined);
  assert.ok(unmeasured.some((u) => u.startsWith('docs/agents/link.md:')));
  assert.equal(files['plugins/p/skills/linked/SKILL.md'].listed, 10);
  const out = [];
  run(['protect', '--suggest', '--root', root], (line) => out.push(line));
  assert.doesNotMatch(out.join('\n'), /leak-marker/);
  assert.throws(() => measure(root, loadConfig(root), ['docs/agents/link.md']));
  assert.throws(() => run(['protect', '--suggest', 'docs/agents/link.md', '--root', root]));
});

test('token-budget: a link into .git or to an ignored file is not measured', () => {
  const root = repo(undefined, { '.gitignore': 'secret.env\n', 'secret.env': 'Never leak-marker.\n' });
  execFileSync('git', ['init', '-q'], { cwd: root });
  symlinkSync(join(root, '.git/config'), join(root, 'docs/agents/git.md'));
  symlinkSync(join(root, 'secret.env'), join(root, 'docs/agents/env.md'));
  const { files } = measure(root, loadConfig(root));
  assert.equal(files['docs/agents/git.md'], undefined);
  assert.equal(files['docs/agents/env.md'], undefined);
  assert.equal(files['docs/agents/second.md'].tokens, 20);
});

test('token-budget: a skill is unlisted only when no agent lists it', () => {
  const root = repo();
  const { files } = measure(root, loadConfig(root));
  assert.equal(files['plugins/p/skills/claude-hidden/SKILL.md'].listed, 10);
  assert.equal(files['plugins/p/skills/codex-hidden/SKILL.md'].listed, 10);
  assert.equal(files['plugins/p/skills/both-hidden/SKILL.md'].listed, 0);
  assert.equal(files['.claude/skills/local/SKILL.md'].listed, 0);
});

test('token-budget: alwaysLoadedFiles counts files in scope whole', () => {
  const root = repo({ alwaysLoadedFiles: ['docs/agents/other.md', 'notes/*.md'] });
  const m = measure(root, loadConfig(root));
  assert.equal(m.files['docs/agents/other.md'].always, 40);
  assert.equal(m.files['notes/outside.md'], undefined);
  assert.equal(m.alwaysLoaded, 235);
});

test('token-budget: the total is reported, not capped', () => {
  const root = repo({ budget: { total: 376 } });
  const c = check(root, loadConfig(root), undefined, true);
  assert.deepEqual(c.failures, ['budget.total is not a budget key (alwaysLoaded, listed, files, skills)']);
  assert.match(c.text, /No baseline: 377 estimated tokens/);
});

test('token-budget: an --against file without the new fields reads, with no earlier always-loaded sum', () => {
  const root = repo();
  const against = { files: { 'AGENTS.md': { tokens: 90 } }, total: 90, listed: 7 };
  const c = check(root, loadConfig(root), against, true);
  assert.equal(c.ok, true);
  assert.match(c.text, /: 195 now\b/);
  assert.doesNotMatch(c.text, /before, 195 now/);
  assert.match(c.text, /: 7 before, 30 now\b/);
  const newer = check(root, loadConfig(root), { ...against, alwaysLoaded: 180 }, true);
  assert.match(newer.text, /: 180 before, 195 now\b/);
});

test('token-budget: check fails with one line above budget.alwaysLoaded', () => {
  const over = repo({ budget: { alwaysLoaded: 194 } });
  assert.deepEqual(check(over, loadConfig(over), undefined, true).failures, ['always loaded 195 is above the budget 194']);
  const at = repo({ budget: { alwaysLoaded: 195 } });
  assert.deepEqual(check(at, loadConfig(at), undefined, true).failures, []);
});

test('token-budget: check fails with one line above budget.listed', () => {
  const over = repo({ budget: { listed: 29 } });
  assert.deepEqual(check(over, loadConfig(over), undefined, true).failures, ['listed 30 is above the budget 29']);
  const at = repo({ budget: { listed: 30 } });
  assert.deepEqual(check(at, loadConfig(at), undefined, true).failures, []);
});

// The skills of repo(), each with a body of 2 tokens ("Body.").
const SKILLS = ['.claude/skills/local/SKILL.md', 'plugins/p/skills/both-hidden/SKILL.md', 'plugins/p/skills/claude-hidden/SKILL.md', 'plugins/p/skills/codex-hidden/SKILL.md'];
const capped = (entries = {}) => ({ ...Object.fromEntries(SKILLS.map((p) => [p, { max: 2 }])), ...entries });

test('token-budget: budget.skills caps the SKILL.md body and the read-first files of every skill, user-invocable or not', () => {
  const extra = { 'plugins/p/skills/codex-hidden/first.md': sized('', 20), 'plugins/p/skills/menu-off/SKILL.md': skill('user-invocable: false\n') };
  const failures = (max) => {
    const root = repo({ budget: { skills: capped({ 'plugins/p/skills/codex-hidden/SKILL.md': { max, readFirst: ['plugins/p/skills/codex-hidden/first.md'] }, 'plugins/p/skills/menu-off/SKILL.md': { max: max - 20 } }) } }, extra);
    return check(root, loadConfig(root), undefined, true).failures;
  };
  assert.deepEqual(failures(21), [
    'plugins/p/skills/codex-hidden/SKILL.md: 22 on invocation is above its budget 21; to raise it, raise its max in budget.skills to 100',
    'plugins/p/skills/menu-off/SKILL.md: 2 on invocation is above its budget 1; to raise it, raise its max in budget.skills to 100',
  ]);
  assert.deepEqual(failures(22), []);
});

test('token-budget: budget.skills default caps each skill without an entry', () => {
  const failures = (max) => {
    const root = repo({ budget: { skills: { default: { max }, 'plugins/p/skills/codex-hidden/SKILL.md': { max: 2 } } } }, { 'plugins/p/skills/big/SKILL.md': skill() + sized('', 1000) });
    return check(root, loadConfig(root), undefined, true).failures;
  };
  assert.deepEqual(failures(1001), ['plugins/p/skills/big/SKILL.md: 1002 on invocation is above the default budget 1001; to raise it, add "plugins/p/skills/big/SKILL.md": { "max": 1200 } in budget.skills']);
  assert.deepEqual(failures(1002), []);
});

test('token-budget: check fails for an imported file in the repository that is not measured', () => {
  const root = repo(undefined, { 'CLAUDE.md': '@docs/agents/imported.md\n@notes/outside.md\n@notes/missing.md\n@../away.md\n' });
  assert.deepEqual(check(root, loadConfig(root), undefined, true).failures, ['notes/outside.md: loads every session (imported by CLAUDE.md) but is not measured (include, exclude)']);
});

test('token-budget: check passes for an imported file git ignores', () => {
  const root = repo(undefined, { 'CLAUDE.md': '@notes/outside.md\n', '.gitignore': 'notes/\n' });
  execFileSync('git', ['init', '-q'], { cwd: root });
  assert.deepEqual(check(root, loadConfig(root), undefined, true).failures, []);
});

test('token-budget: check fails for an import through a symlinked directory', () => {
  const root = repo(undefined, { 'CLAUDE.md': '@shared/rules.md\n', 'real/rules.md': sized('', 70) });
  symlinkSync('real', join(root, 'shared'));
  execFileSync('git', ['init', '-q'], { cwd: root });
  assert.deepEqual(check(root, loadConfig(root), undefined, true).failures, ['shared/rules.md: loads every session (imported by CLAUDE.md) but is not measured (include, exclude)']);
});

test('token-budget: check fails for an alwaysLoadedFiles pattern that matches no measured file', () => {
  const root = repo({ alwaysLoadedFiles: ['docs/agents/other.md', 'notes/*.md'] });
  assert.deepEqual(check(root, loadConfig(root), undefined, true).failures, ['alwaysLoadedFiles notes/*.md matches no measured file']);
});

test('token-budget: check fails for a budget it cannot read', () => {
  const failures = (budget) => {
    const root = repo({ budget });
    return check(root, loadConfig(root), undefined, true).failures;
  };
  assert.deepEqual(failures(1200), ['budget is not an object']);
  assert.deepEqual(failures(null), ['budget is not an object']);
  assert.deepEqual(failures({ alwaysloaded: 50 }), ['budget.alwaysloaded is not a budget key (alwaysLoaded, listed, files, skills)']);
  assert.deepEqual(failures({ alwaysLoaded: 'abc' }), ['budget.alwaysLoaded is not a number']);
  assert.deepEqual(failures({ listed: null }), ['budget.listed is not a number']);
  assert.deepEqual(failures({ files: 3 }), ['budget.files is not an object']);
  assert.deepEqual(failures({ files: { 'AGENTS.md': 'abc' } }), ['budget.files AGENTS.md is not a number']);
  assert.deepEqual(failures({ files: { 'CLAUDE2.md': 5 } }), ['budget.files CLAUDE2.md is not a measured file']);
  assert.deepEqual(failures({ files: { 'CLAUDE2.md': -1 } }), ['budget.files CLAUDE2.md is negative', 'budget.files CLAUDE2.md is not a measured file']);
  assert.deepEqual(failures({ files: { 'AGENTS.md': -1 } }), ['budget.files AGENTS.md is negative']);
  assert.deepEqual(failures({ skills: 3 }), ['budget.skills is not an object']);
  assert.deepEqual(failures({ skills: {} }), SKILLS.map((p) => `${p}: 2 on invocation and no budget.skills entry or default; add "${p}": { "max": 100 } in budget.skills`));
  assert.deepEqual(failures({ skills: { default: 'abc' } }), ['budget.skills default is not an object']);
  assert.deepEqual(failures({ skills: { default: { max: 2, readFirst: [] } } }), ['budget.skills default: readFirst is not a key (max)']);
  const codex = 'budget.skills plugins/p/skills/codex-hidden/SKILL.md';
  const entry = (value) => failures({ skills: capped({ 'plugins/p/skills/codex-hidden/SKILL.md': value }) });
  assert.deepEqual(entry(5), [`${codex} is not an object`]);
  assert.deepEqual(entry({ max: 'abc', readfirst: [] }), [`${codex}: readfirst is not a key (max, readFirst)`, `${codex}: max is not a number`]);
  assert.deepEqual(entry({ max: 2, readFirst: 'first.md' }), [`${codex}: readFirst is not a list of paths`]);
  assert.deepEqual(entry({ max: 2, readFirst: ['plugins/p/skills/codex-hidden/missing.md'] }), [`${codex}: read-first file plugins/p/skills/codex-hidden/missing.md is not a regular file in the repository`]);
  assert.deepEqual(failures({ skills: capped({ 'AGENTS.md': { max: 5 } }) }), ['budget.skills AGENTS.md is not a measured skill']);
  assert.deepEqual(failures({ alwaysLoaded: 195, listed: 30, files: { 'AGENTS.md': 100 }, skills: capped() }), []);
});

test('token-budget: git calls ignore the GIT_* variables of the caller', () => {
  const other = mkdtempSync(join(tmpdir(), 'token-budget-other-'));
  execFileSync('git', ['init', '-q'], { cwd: other });
  const root = repo(undefined, { 'CLAUDE.md': '@notes/outside.md\n', '.gitignore': 'notes/\n' });
  execFileSync('git', ['init', '-q'], { cwd: root });
  const saved = { GIT_DIR: process.env.GIT_DIR, GIT_WORK_TREE: process.env.GIT_WORK_TREE };
  Object.assign(process.env, { GIT_DIR: join(other, '.git'), GIT_WORK_TREE: other });
  try {
    const cfg = loadConfig(root);
    assert.ok(Object.hasOwn(measure(root, cfg).files, 'AGENTS.md'));
    assert.deepEqual(check(root, cfg, undefined, true).failures, []);
  } finally {
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});

test('token-budget: git calls keep the GIT_CONFIG_* settings of a caller outside a hook', () => {
  const root = repo(undefined, { 'CLAUDE.md': '@notes/outside.md\n', 'excludes': 'notes/\n' });
  execFileSync('git', ['init', '-q'], { cwd: root });
  const settings = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.excludesFile', GIT_CONFIG_VALUE_0: join(root, 'excludes') };
  const saved = Object.fromEntries(Object.keys(settings).map((k) => [k, process.env[k]]));
  Object.assign(process.env, settings);
  try {
    const cfg = loadConfig(root);
    assert.ok(!Object.hasOwn(measure(root, cfg).files, 'notes/outside.md'));
    assert.deepEqual(check(root, cfg, undefined, true).failures, []);
  } finally {
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});

test('token-budget: a repository whose git fails exits 2 instead of measuring every file', () => {
  const corrupt = repo(undefined, { 'CLAUDE.md': '@notes/outside.md\n', '.gitignore': 'notes/\n' });
  execFileSync('git', ['init', '-q'], { cwd: corrupt });
  writeFileSync(join(corrupt, '.git/index'), 'not an index');
  // A linked worktree whose main clone moved: its .git file names a gitdir that is gone.
  const orphan = repo(undefined, { 'CLAUDE.md': '@notes/outside.md\n', '.gitignore': 'notes/\n' });
  writeFileSync(join(orphan, '.git'), `gitdir: ${join(orphan, 'moved/.git/worktrees/wt')}\n`);
  // A .git folder without HEAD, which git takes for no repository at all.
  const headless = repo(undefined, { 'CLAUDE.md': '@notes/outside.md\n', '.gitignore': 'notes/\n' });
  execFileSync('git', ['init', '-q'], { cwd: headless });
  rmSync(join(headless, '.git/HEAD'));
  const script = fileURLToPath(new URL('../skills/audit/scripts/token-budget.mts', import.meta.url));
  const status = (root) => spawnSync(process.execPath, [script, 'check', '--budget-only', '--root', root], { encoding: 'utf8' }).status;

  const statuses = [status(corrupt), status(orphan), status(headless)];

  assert.deepEqual(statuses, [2, 2, 2]);
});

test('token-budget: the error line of a failed git escapes control characters in its path', () => {
  const root = join(repo(), 'x\u001b[2J');
  mkdirSync(root);
  execFileSync('git', ['init', '-q'], { cwd: root });
  writeFileSync(join(root, '.git/index'), 'not an index');
  const script = fileURLToPath(new URL('../skills/audit/scripts/token-budget.mts', import.meta.url));

  const r = spawnSync(process.execPath, [script, 'check', '--root', root], { encoding: 'utf8' });

  assert.equal(r.status, 2);
  assert.match(r.stderr, /x\?\[2J/);
});

test('token-budget: a command description is listed unless the model cannot invoke it', () => {
  const root = repo(undefined, {
    '.claude/commands/ops/deploy.md': `---\ndescription: ${'d'.repeat(2000)}\n---\nBody.\n`,
    '.claude/commands/hidden.md': `---\ndescription: ${'d'.repeat(32)}\n${HIDDEN}---\nBody.\n`,
  });
  const { files } = measure(root, loadConfig(root));
  // "deploy: " plus the first 1,536 characters: 1,544 bytes.
  assert.equal(files['.claude/commands/ops/deploy.md'].listed, 386);
  assert.equal(files['.claude/commands/hidden.md'].listed, 0);
});

// Line 3 is the rule a protect entry keeps; lines 4 and 5 are free to cut.
const RULES = '# Rules\n\n- Never push to main.\n- Keep this line short.\n- Filler line.\n';
const NEVER = { file: 'AGENTS.md', text: '- Never push to main.' };
const read = (root, path) => readFileSync(join(root, path), 'utf8');

function tb(root, ...argv) {
  const out = [];
  const code = run([...argv, '--root', root], (line) => out.push(line));
  return { code, out: out.join('\n') };
}

// A cut plan with each file's current sha256 and a reason, unless the cut sets its own.
function cut(root, cuts, apply = true) {
  const sha256 = (file) => createHash('sha256').update(readFileSync(join(root, file))).digest('hex');
  const plan = join(root, 'plan.json');
  writeFileSync(plan, JSON.stringify({ cuts: cuts.map((c) => ({ reason: 'filler', sha256: sha256(c.file), ...c })) }));
  return tb(root, 'cut', '--plan', plan, ...(apply ? ['--apply'] : []));
}

test('token-budget: protect --add with a ./ path stores the measured path and refuses a cut of that line', () => {
  const root = repo(undefined, { 'AGENTS.md': RULES });
  assert.equal(tb(root, 'protect', '--add', './AGENTS.md:3-3').code, 0);
  assert.deepEqual(JSON.parse(read(root, '.github/token-budget.json')).protect, [NEVER]);
  const r = cut(root, [{ file: 'AGENTS.md', start: 3, end: 3 }]);
  assert.equal(r.code, 1);
  assert.match(r.out, /error: refused, a cut removes protected text: AGENTS\.md: protected text is gone: "- Never push to main\."/);
  assert.equal(read(root, 'AGENTS.md'), RULES);
});

test('token-budget: a protect entry written with a ./ path refuses a cut of its text', () => {
  const root = repo({ protect: [{ ...NEVER, file: './AGENTS.md' }] }, { 'AGENTS.md': RULES });
  const r = cut(root, [{ file: 'AGENTS.md', start: 3, end: 3 }]);
  assert.equal(r.code, 1);
  assert.match(r.out, /protected floor 6\n/);
  assert.equal(read(root, 'AGENTS.md'), RULES);
});

test('token-budget: protect --suggest prints each file in measured form', () => {
  const root = repo(undefined, { 'AGENTS.md': RULES });
  const r = tb(root, 'protect', '--suggest', './AGENTS.md');
  assert.deepEqual(JSON.parse(r.out), [{ file: 'AGENTS.md', start: 3, end: 3, reason: 'prohibition', text: '- Never push to main.' }]);
});

test('token-budget: cut refuses a plan that breaks a guard and writes nothing', () => {
  const cases = {
    'protected text': [[{ file: 'AGENTS.md', start: 3, end: 3 }], /error: refused, a cut removes protected text: AGENTS\.md: protected text is gone/],
    'front matter': [[{ file: 'plugins/p/agents/helper.md', start: 2, end: 2 }], /error: plugins\/p\/agents\/helper\.md:2-2: cuts into the front matter/],
    symlink: [[{ file: 'docs/agents/link.md', start: 1, end: 1 }], /error: docs\/agents\/link\.md: a symlink or in a symlinked folder/],
    'stale sha256': [[{ file: 'AGENTS.md', start: 4, end: 4, sha256: 'f'.repeat(64) }], /error: AGENTS\.md:4-4: the file changed since the plan was made/],
    overlap: [[{ file: 'AGENTS.md', start: 4, end: 5 }, { file: 'AGENTS.md', start: 5, end: 5 }], /error: AGENTS\.md:5-5: overlaps AGENTS\.md:4-5/],
  };
  for (const [name, [cuts, error]] of Object.entries(cases)) {
    const root = repo({ protect: [NEVER] }, { 'AGENTS.md': RULES });
    if (name === 'symlink') symlinkSync('second.md', join(root, 'docs/agents/link.md'));
    const before = Object.fromEntries(cuts.map((c) => [c.file, read(root, c.file)]));
    const r = cut(root, cuts);
    assert.equal(r.code, 1, name);
    assert.match(r.out, error, name);
    for (const [file, text] of Object.entries(before)) assert.equal(read(root, file), text, name);
  }
});

test('token-budget: an applied cut keeps the other lines byte for byte', () => {
  const root = repo(undefined, { 'AGENTS.md': 'One.\r\nTwo.\r\nThree.\r\nFour.' });
  const cuts = [{ file: 'AGENTS.md', start: 2, end: 2 }, { file: 'AGENTS.md', start: 4, end: 4 }];
  assert.equal(cut(root, cuts, false).code, 0);
  assert.equal(read(root, 'AGENTS.md'), 'One.\r\nTwo.\r\nThree.\r\nFour.');
  const r = cut(root, cuts);
  assert.equal(r.code, 0);
  assert.match(r.out, /2 cuts written/);
  assert.equal(read(root, 'AGENTS.md'), 'One.\r\nThree.\r\n');
});

test('token-budget: protected text gone before the plan is a warning, not a refusal', () => {
  const root = repo({ protect: [{ file: 'AGENTS.md', text: 'Gone rule.' }] }, { 'AGENTS.md': RULES });
  const r = cut(root, [{ file: 'AGENTS.md', start: 5, end: 5 }]);
  assert.equal(r.code, 0);
  assert.match(r.out, /warning: already gone before this plan: AGENTS\.md: protected text is gone: "Gone rule\."/);
  assert.doesNotMatch(r.out, /error:/);
  assert.equal(read(root, 'AGENTS.md'), '# Rules\n\n- Never push to main.\n- Keep this line short.\n');
});

test('token-budget: a cut of the moved copy of protected text gone from its file is refused', () => {
  const moved = '# Sub\n\nKeep rule.\nFiller.\n';
  const root = repo({ protect: [{ file: 'AGENTS.md', text: 'Keep rule.' }] }, { 'AGENTS.md': RULES, 'sub/AGENTS.md': moved });
  const r = cut(root, [{ file: 'sub/AGENTS.md', start: 3, end: 3 }]);
  assert.equal(r.code, 1);
  assert.match(r.out, /error: refused, a cut removes protected text: AGENTS\.md: protected text is gone: "Keep rule\."/);
  assert.equal(read(root, 'sub/AGENTS.md'), moved);
});

test('token-budget: a protect entry on a file that is not measured fails check and cut', () => {
  const entry = { file: 'notes/outside.md', text: 'xxxx' };
  const root = repo({ protect: [entry] }, { 'AGENTS.md': RULES });
  assert.ok(check(root, loadConfig(root)).failures.includes('notes/outside.md: the protected file is not measured (include, exclude): "xxxx"'));
  const r = cut(root, [{ file: 'AGENTS.md', start: 5, end: 5 }]);
  assert.equal(r.code, 1);
  assert.match(r.out, /error: refused, a protect entry guards no measured file:notes\/outside\.md: the protected file is not measured/);
  assert.equal(read(root, 'AGENTS.md'), RULES);
  assert.throws(() => tb(root, 'protect', '--add', 'notes/outside.md:1-1'), /notes\/outside\.md:1-1: not a measured file/);
});

test('token-budget: a strict check fails on a dead link, anchor and import', () => {
  const root = repo(undefined, { 'CLAUDE.md': '@docs/agents/gone.md\n', 'docs/agents/links.md': '[a](missing.md)\n[b](second.md#nope)\n' });
  const { failures } = check(root, loadConfig(root));
  for (const f of ['docs/agents/links.md:1: dead link missing.md', 'docs/agents/links.md:2: dead anchor second.md#nope', 'CLAUDE.md:1: dead import @docs/agents/gone.md']) assert.ok(failures.includes(f), f);
});

test('token-budget: an ignoreRefs entry ignores only the reference it names', () => {
  const root = repo({ ignoreRefs: ['gone.md'] }, { 'docs/agents/links.md': '[a](gone.md)\n[b](goneXmd)\n[c](sub/gone.md)\n' });
  const dead = check(root, loadConfig(root)).failures.filter((f) => f.startsWith('docs/agents/links.md'));
  assert.deepEqual(dead, ['docs/agents/links.md:2: dead link goneXmd', 'docs/agents/links.md:3: dead link sub/gone.md']);
});

test('token-budget: a ${CLAUDE_PLUGIN_ROOT}/ link resolves against the plugin folder that holds the file', () => {
  const root = repo(undefined, {
    'plugins/p/.claude-plugin/plugin.json': '{"name":"p"}\n',
    'plugins/p/agents/linker.md': '[a](${CLAUDE_PLUGIN_ROOT}/skills/codex-hidden/SKILL.md)\n[b](${CLAUDE_PLUGIN_ROOT}/skills/gone/SKILL.md)\n',
  });
  const dead = check(root, loadConfig(root)).failures.filter((f) => f.startsWith('plugins/p/agents/linker.md'));
  assert.deepEqual(dead, ['plugins/p/agents/linker.md:2: dead link ${CLAUDE_PLUGIN_ROOT}/skills/gone/SKILL.md']);
});

test('token-budget: baseline --write and protect --add write no config through a link at the config or its folder', () => {
  const outside = mkdtempSync(join(tmpdir(), 'token-budget-outside-'));
  const atFile = repo();
  mkdirSync(join(atFile, '.github'));
  symlinkSync(join(outside, 'target'), join(atFile, '.github/token-budget.json'));
  const atFolder = repo();
  symlinkSync(outside, join(atFolder, '.github'));

  for (const root of [atFile, atFolder]) {
    assert.throws(() => tb(root, 'baseline', '--write'));
    assert.throws(() => tb(root, 'protect', '--add', 'AGENTS.md:1-1'));
  }

  assert.deepEqual(readdirSync(outside), []);
});

test('token-budget: no config, read-first file or anchor is read from outside the repository, through ../ or a link', () => {
  const outside = mkdtempSync(join(tmpdir(), 'token-budget-outside-'));
  writeFileSync(join(outside, 'config.json'), '{}');
  writeFileSync(join(outside, 'first.md'), sized('', 400));
  writeFileSync(join(outside, 'page.md'), '# Other\n');
  const linked = repo();
  mkdirSync(join(linked, '.github'));
  symlinkSync(join(outside, 'config.json'), join(linked, '.github/token-budget.json'));
  assert.throws(() => loadConfig(linked), /a symlink or in a symlinked folder: not read/);

  const codex = 'plugins/p/skills/codex-hidden/SKILL.md';
  const up = `${'../'.repeat(20)}${outside.slice(1)}/first.md`;
  const root = repo({ budget: { skills: capped({ [codex]: { max: 2, readFirst: [up, 'plugins/p/skills/codex-hidden/link.md'] } }) } }, { 'docs/agents/links.md': `[a](${'../'.repeat(20)}${outside.slice(1)}/page.md#nope)\n` });
  symlinkSync(join(outside, 'first.md'), join(root, 'plugins/p/skills/codex-hidden/link.md'));
  const { failures } = check(root, loadConfig(root));
  assert.deepEqual(failures.filter((f) => f.includes(codex) || f.startsWith('docs/agents/links.md')), [
    `budget.skills ${codex}: read-first file ${up} is not a regular file in the repository`,
    `budget.skills ${codex}: read-first file plugins/p/skills/codex-hidden/link.md is not a regular file in the repository`,
  ]);
});

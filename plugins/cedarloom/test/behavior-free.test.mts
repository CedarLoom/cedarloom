import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { steers } from '../skills/workflow/scripts/behavior-free.mts';
import { clonedRepo, gitAt, initRepo } from '../../../packages/shared/test/git-repo.mts';

const script = fileURLToPath(new URL('../skills/workflow/scripts/behavior-free.mts', import.meta.url));
const run = (repo: string, ...args: string[]) => spawnSync(process.execPath, [script, ...args], { cwd: repo, encoding: 'utf8' });
const tempDir = (t: TestContext) => { const dir = mkdtempSync(join(tmpdir(), 'behavior-free-')); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir; };

test('behavior-free: only plain prose nothing follows, runs or reads is behavior-free', () => {
  const none = () => false;
  for (const path of ['docs/guide.md', 'README.md', 'docs/a/b.rst', 'Guide.ADOC', 'notes.markdown']) assert.equal(steers(path, [], none), null, path);
  const refused: [string, RegExp][] = [
    ['src/app.mjs', /not a prose file/],
    ['notes.txt', /not a prose file/],
    ['site/page.mdx', /not a prose file/],
    ['plugins/p/skills/workflow/SKILL.md', /text agents or tools follow/],
    ['docs/references/x.md', /text agents or tools follow/],
    ['.github/pull_request_template.md', /text agents or tools follow/],
    ['Agents/notes.md', /text agents or tools follow/],
    ['docs/ſkills/x.md', /text agents or tools follow/],
    ['commands/run.md', /text agents or tools follow/],
    ['monitor/scorers/x/scorer.md', /text agents or tools follow/],
    ['.devcontainer/README.md', /text agents or tools follow/],
    ['AGENTS.md', /text agents or tools follow/],
    ['AGENTS.override.md', /text agents or tools follow/],
    ['sub/CLAUDE.local.md', /text agents or tools follow/],
    ['CHANGELOG.md', /text agents or tools follow/],
    ['CHANGELOG-2026.md', /text agents or tools follow/],
    ['RELEASE_NOTES.md', /text agents or tools follow/],
    ['docs/release-notes-1.0.md', /text agents or tools follow/],
    ['docs/private/a.md', /under sensitivePaths/],
    ['docs/Private/a.md', /under sensitivePaths/],
    ['../x.md', /no command could quote/],
    ['/abs.md', /no command could quote/],
    ['a\\b.md', /no command could quote/],
    ['docs/a\nb.md', /no command could quote/],
    ["docs/it's.md", /no command could quote/],
    ['docs/a\u202eb.md', /no command could quote/],
  ];
  for (const [path, why] of refused) assert.match(steers(path, ['docs/private/'], none) ?? '', why, path);
  assert.equal(steers('docs/privateer.md', ['docs/private'], none), null);
  // Through a link of the checkout: CLAUDE.md -> docs/instructions.md.
  assert.match(steers('docs/instructions.md', [], none, [['CLAUDE.md', () => 'docs/instructions.md']]) ?? '', /text agents or tools follow/);
  assert.match(steers('docs/guide.md', [], (name) => name === 'guide.md') ?? '', /named by another file/);
  // A name as the file system holds it and as NFKC writes it.
  assert.match(steers('docs/\ufb01le.md', [], (name) => name === '\ufb01le.md') ?? '', /named by another file/);
  assert.match(steers('docs/\ufb01le.md', [], (name) => name === 'file.md') ?? '', /named by another file/);
  // Any link of the checkout that leads to the file or a folder above it, or out of the checkout.
  for (const [link, target] of [['src/entry.mjs', '../docs/guide.md'], ['src/dir', '../docs'], ['CHANGELOG.md', 'docs/guide.md'], ['out', '/etc'], ['up', '../'.repeat(2)], ['root', '.'], ['x', 'sub/../guide.md']] as [string, string][]) {
    assert.match(steers('docs/guide.md', [], none, [[link, () => target]]) ?? '', /reached through the link/, link);
  }
  assert.equal(steers('docs/guide.md', [], none, [['src/entry.mjs', () => '../docs/other.md']]), null);
});

test('behavior-free: the script judges every committed, staged, unstaged and untracked change against an ancestor base', (t) => {
  const repo = tempDir(t);
  const git = initRepo(repo);
  for (const dir of ['docs', 'src']) mkdirSync(join(repo, dir));
  const files = {
    'docs/guide.md': '# Guide\n',
    'docs/loaded.md': '# Loaded\n',
    'docs/rules.md': '# Rules\n',
    'src/app.mjs': 'export const x = 1;\n',
    'src/load.mjs': "import { readFileSync } from 'node:fs';\nreadFileSync('docs/Loaded.md');\n",
    'AGENTS.md': 'Follow @docs/rules.md.\n',
    'cedarloom.json': JSON.stringify({ sensitivePaths: ['docs/secret'] }),
    // Hides src/load.mjs from a search that skips binary files.
    '.gitattributes': '*.mjs binary\n',
    'docs/target.md': '# Target\n',
  };
  for (const [path, text] of Object.entries(files)) writeFileSync(join(repo, path), text);
  symlinkSync('../docs/target.md', join(repo, 'src', 'entry.mjs'));
  git('add', '-A');
  git('commit', '-qm', 'base');
  git('checkout', '-qb', 'feature');
  // A checkout setting that would hide a submodule from git diff.
  git('config', 'diff.ignoreSubmodules', 'all');
  const check = (...args: string[]) => { const out = run(repo, '--changed', 'main', ...args); return [out.status, out.stdout]; };
  const reset = () => { git('reset', '-q', '--hard', 'start'); git('clean', '-qfd'); };

  assert.deepEqual(check(), [1, 'no change\n']);
  writeFileSync(join(repo, 'docs', 'guide.md'), '# Guide\n\nMore words.\n');
  git('commit', '-qam', 'docs');
  git('tag', 'start');
  writeFileSync(join(repo, 'docs', 'notes.md'), 'n\n');
  assert.deepEqual(check(), [0, 'behavior-free: 2 prose files\n']);

  const refused: [string, () => void][] = [
    // A committed code change the working tree hides, and a staged one it reverts.
    ['src/app.mjs: not a prose file', () => { writeFileSync(join(repo, 'src', 'app.mjs'), 'export const x = 2;\n'); git('commit', '-qam', 'code'); writeFileSync(join(repo, 'src', 'app.mjs'), files['src/app.mjs']); }],
    ['src/app.mjs: not a prose file', () => { writeFileSync(join(repo, 'src', 'app.mjs'), 'export const x = 2;\n'); git('add', 'src/app.mjs'); writeFileSync(join(repo, 'src', 'app.mjs'), files['src/app.mjs']); }],
    ['src/app.mjs: not a prose file', () => { writeFileSync(join(repo, 'src', 'app.mjs'), 'export const x = 2;\n'); git('commit', '-qam', 'code'); git('checkout', 'main', '--', 'src/app.mjs'); }],
    ['src/app.mjs: not a prose file', () => { git('mv', 'src/app.mjs', 'docs/app.md'); git('commit', '-qm', 'rename'); }],
    ['src/new.mjs: not a prose file', () => writeFileSync(join(repo, 'src', 'new.mjs'), 'export {};\n')],
    ['docs/Secret/keys.md: text agents or tools follow, or under sensitivePaths', () => { mkdirSync(join(repo, 'docs', 'Secret')); writeFileSync(join(repo, 'docs', 'Secret', 'keys.md'), 'k\n'); }],
    ['docs/loaded.md: named by another file of the repository, which may read it', () => writeFileSync(join(repo, 'docs', 'loaded.md'), 'changed\n')],
    ['docs/rules.md: named by another file of the repository, which may read it', () => writeFileSync(join(repo, 'docs', 'rules.md'), 'changed\n')],
    ['docs/link.md: not a plain file', () => symlinkSync('../src/app.mjs', join(repo, 'docs', 'link.md'))],
    ['docs/link.md: not a plain file (mode 000000 to 120000)', () => { symlinkSync('../src/app.mjs', join(repo, 'docs', 'link.md')); git('add', 'docs/link.md'); git('commit', '-qm', 'link'); }],
    ['docs/guide.md: not a plain file (mode 100644 to 100755)', () => { chmodSync(join(repo, 'docs', 'guide.md'), 0o755); git('commit', '-qam', 'mode'); }],
    ['docs/run.md: an executable file', () => { writeFileSync(join(repo, 'docs', 'run.md'), 'x\n'); chmodSync(join(repo, 'docs', 'run.md'), 0o755); }],
    ['docs/bin.md: a binary file', () => { writeFileSync(join(repo, 'docs', 'bin.md'), Buffer.from([0x23, 0, 0x01])); git('add', 'docs/bin.md'); git('commit', '-qm', 'bin'); }],
    ['docs/bin.md: a binary file', () => writeFileSync(join(repo, 'docs', 'bin.md'), Buffer.from([0x23, 0, 0x01]))],
    ['docs/late.md: a binary file', () => { writeFileSync(join(repo, 'docs', 'late.md'), Buffer.concat([Buffer.from('a'.repeat(9000)), Buffer.from([0])])); git('add', 'docs/late.md'); git('commit', '-qm', 'late'); }],
    ['docs/latin.md: a binary file', () => writeFileSync(join(repo, 'docs', 'latin.md'), Buffer.from([0x41, 0xff, 0xfe, 0x41]))],
    ['docs/target.md: reached through the link src/entry.mjs', () => writeFileSync(join(repo, 'docs', 'target.md'), 'changed\n')],
    // A staged name git would read as a stage number, and a prose file a link makes code read names the changed one.
    ['1:x.md: a binary file', () => { writeFileSync(join(repo, '1:x.md'), Buffer.from([0x23, 0])); git('add', '1:x.md'); writeFileSync(join(repo, '1:x.md'), 'clean\n'); }],
    ['docs/guide.md: named by another file of the repository, which may read it', () => { writeFileSync(join(repo, 'docs', 'index.md'), 'See guide.md.\n'); symlinkSync('../docs/index.md', join(repo, 'src', 'index.mjs')); git('add', 'docs/index.md', 'src/index.mjs'); git('commit', '-qm', 'linked'); }],
    ['docs/vendor.md: not a plain file (mode 000000 to 160000)', () => { git('update-index', '--add', '--cacheinfo', `160000,${git('rev-parse', 'HEAD').toString().trim()},docs/vendor.md`); git('commit', '-qm', 'submodule'); }],
  ];
  for (const [line, change] of refused) {
    reset();
    change();
    assert.deepEqual(check(), [1, `${line}\n`], line);
  }

  // A merge in progress keeps its review.
  reset();
  git('checkout', '-qb', 'clash', 'start');
  writeFileSync(join(repo, 'docs', 'guide.md'), 'one\n');
  git('commit', '-qam', 'one');
  git('checkout', '-q', 'feature');
  writeFileSync(join(repo, 'docs', 'guide.md'), 'two\n');
  git('commit', '-qam', 'two');
  assert.throws(() => git('merge', '-q', 'clash'));
  assert.deepEqual(check(), [1, 'unmerged files in the index\n']);
  git('merge', '--abort');

  // A base that is no ancestor of HEAD, and bad arguments, exit 2.
  reset();
  git('checkout', '-qb', 'other', 'main');
  git('commit', '-q', '--allow-empty', '-m', 'other');
  git('checkout', '-q', 'feature');
  assert.equal(run(repo, '--changed', 'other').status, 2);
  assert.equal(run(repo, '--changed', 'nothing-here').status, 2);
  assert.equal(run(repo, '--changed').status, 2);
  assert.equal(run(repo, 'main').status, 2);
});

test('behavior-free: without --changed the script compares with the merge base of origin\'s default branch', (t) => {
  const root = tempDir(t);
  const clone = clonedRepo(root);
  const git = gitAt(clone);
  git('checkout', '-qb', 'feature');
  writeFileSync(join(clone, 'docs.md'), 'words\n');
  assert.deepEqual([run(clone).status, run(clone).stdout], [0, 'behavior-free: 1 prose file\n']);
  writeFileSync(join(clone, 'app.mjs'), 'export {};\n');
  assert.equal(run(clone).status, 1);
  rmSync(join(clone, 'app.mjs'));
  // Behind origin's default branch: the checkout lacks what the base added.
  const seed = join(root, 'seed');
  writeFileSync(join(seed, 'cedarloom.json'), JSON.stringify({ sensitivePaths: ['docs.md'] }));
  gitAt(seed)('add', '-A');
  gitAt(seed)('commit', '-qm', 'sensitive');
  gitAt(seed)('push', '-q', join(root, 'origin.git'), 'main');
  assert.deepEqual([run(clone).status, run(clone).stdout], [1, "behind origin's default branch: merge it in\n"]);
});

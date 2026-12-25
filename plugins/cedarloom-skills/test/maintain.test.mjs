import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { GIT, NO_FSMONITOR, gitEnv, gitOptions } from '../lib/git.mts';
import { BadInput, Refused, readBase, writeBase } from '../skills/maintain/scripts/knowledge.mts';

const SKILL_DIR = fileURLToPath(new URL('../skills/maintain', import.meta.url));
const SCRIPT = join(SKILL_DIR, 'scripts/knowledge.mts');
const A_SHA = '037ecd1db38c230c248787e60fd7bfc0cb0101b187b59535b6e7483be762d350';
const NOW = new Date('2026-03-31T12:00:00Z');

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
function standaloneEnv(extra = {}) {
  const emptyBin = tempDir('maintain-empty-path-');
  return { ...gitEnv(process.env), PATH: emptyBin, ...extra };
}

// A repository with a.js and b.js in one commit; returns its root and a git runner.
function repo() {
  assert.ok(GIT, 'system git binary is required for git fixture tests');
  const root = tempDir('knowledge-');
  const git = (...a) => execFileSync(GIT, [...NO_FSMONITOR, '-C', root, ...a], { ...gitOptions(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 't@example.com');
  git('config', 'user.name', 't');
  git('config', 'commit.gpgsign', 'false');
  git('config', 'tag.gpgsign', 'false');
  writeFileSync(join(root, 'a.js'), 'export const a = 1;\n');
  writeFileSync(join(root, 'b.js'), 'export const b = 2;\n');
  git('add', 'a.js', 'b.js');
  git('commit', '-qm', 'init');
  return { root, git };
}

const store = (root, kind, data) => {
  mkdirSync(join(root, '.cedarloom/knowledge'), { recursive: true });
  writeFileSync(join(root, `.cedarloom/knowledge/${kind}.json`), typeof data === 'string' ? data : JSON.stringify(data));
};
const verdict = (fields) => ({ part: 'cleanup', file: 'a.js', name: 'a', commit: 'c'.repeat(40), date: '2026-03-30', files: { 'a.js': A_SHA }, ...fields });

// --- Standalone CLI ---

test('knowledge.mts --help exits 0 and prints usage without cedarloom on PATH', () => {
  const cwd = tempDir('maintain-help-cwd-');
  const r = spawnSync(process.execPath, [SCRIPT, '--help'], {
    cwd,
    env: standaloneEnv(),
    encoding: 'utf8',
    windowsHide: true,
    timeout: 20_000,
    killSignal: 'SIGKILL',
  });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Usage.*node knowledge\.mts read \| node knowledge\.mts write/);
});

// --- Knowledge base ledger behavior ---

test('read: reuses only entries whose files and tree still match, re-checks the rest, ignores broken files', () => {
  const { root, git } = repo();
  const tree = git('rev-parse', 'HEAD^{tree}');
  const reused = [
    verdict({ id: 'fresh', verdict: 'kept', reason: 'public API', revisit: 'package.json no longer exports a.js', tree }),
    verdict({ id: 'rejected-recently', verdict: 'rejected', date: '2026-03-02' }),
  ];
  store(root, 'verdicts', { entries: [
    ...reused,
    verdict({ id: 'changed', verdict: 'open', files: { 'a.js': '0'.repeat(64) } }),
    verdict({ id: 'missing', verdict: 'open', files: { 'gone.js': A_SHA } }),
    verdict({ id: 'tree', verdict: 'open', tree: '1'.repeat(40) }),
    verdict({ id: 'rejected-long-ago', verdict: 'rejected', date: '2026-03-01' }),
    verdict({ id: 'no-revisit', verdict: 'kept', reason: 'public API' }),
    verdict({ id: 'outside', verdict: 'open', files: { '../a.js': A_SHA } }),
    verdict({ id: 'no-proof', verdict: 'open', files: {} }),
    'not an entry',
  ] });
  store(root, 'tests', '{ "entries": [');
  store(root, 'architecture', JSON.stringify({ entries: [], pad: 'x'.repeat(1024 * 1024) }));
  store(root, 'tools', { list: [] });

  const out = readBase(root, NOW);
  assert.deepEqual(out.reuse.verdicts, reused);
  assert.deepEqual(out.recheck.verdicts, [
    { id: 'changed', why: 'a.js changed' },
    { id: 'missing', why: 'gone.js is missing or no regular file' },
    { id: 'tree', why: 'the tree changed' },
    { id: 'rejected-long-ago', why: 'rejected more than 30 days ago' },
    { id: 'no-revisit', why: 'invalid: a kept verdict needs reason and revisit' },
    { id: 'outside', why: 'invalid: files is not path to sha256' },
    { id: 'no-proof', why: 'invalid: neither files, dirs nor tree' },
    { id: null, why: 'invalid: no id' },
  ]);
  assert.deepEqual(out.ignored, ['tests.json does not parse', 'architecture.json is larger than 1 MiB', 'tools.json has no entries list']);
  assert.deepEqual(out.reuse.questions, []);
});

test('write: stores entries local-only with hashes, tree, commit and date, replaces by id, and reads back as reusable', () => {
  const { root, git } = repo();
  const head = git('rev-parse', 'HEAD');
  const first = writeBase(root, { verdicts: [{ id: 'cleanup:a.js:a', part: 'cleanup', file: 'a.js', name: 'a', verdict: 'open', files: ['a.js'], tree: true }] }, NOW);
  assert.deepEqual(first, { written: { verdicts: 1 }, dropped: { verdicts: 0 }, removed: { verdicts: 0 }, excluded: true });
  const second = writeBase(root, { verdicts: [{ id: 'cleanup:a.js:a', part: 'cleanup', file: 'a.js', name: 'a', verdict: 'kept', reason: 'public API', revisit: 'a.js leaves the exports', files: ['a.js'] }] }, NOW);
  assert.deepEqual(second, { written: { verdicts: 1 }, dropped: { verdicts: 0 }, removed: { verdicts: 0 }, excluded: false });

  const expected = { id: 'cleanup:a.js:a', part: 'cleanup', file: 'a.js', name: 'a', verdict: 'kept', reason: 'public API', revisit: 'a.js leaves the exports', commit: head, date: '2026-03-31', files: { 'a.js': A_SHA } };
  assert.deepEqual(JSON.parse(readFileSync(join(root, '.cedarloom/knowledge/verdicts.json'), 'utf8')), { entries: [expected] });
  assert.equal(readFileSync(join(root, '.git/info/exclude'), 'utf8').split('\n').filter((l) => l === '.cedarloom/knowledge/').length, 1);
  assert.equal(git('status', '--porcelain', '--untracked-files=all'), '');
  // Windows has no file modes: folder and file take the access rules of their parent.
  if (process.platform !== 'win32') {
    assert.equal(statSync(join(root, '.cedarloom/knowledge')).mode & 0o777, 0o700);
    assert.equal(statSync(join(root, '.cedarloom/knowledge/verdicts.json')).mode & 0o777, 0o600);
  }
  assert.deepEqual(readBase(root, NOW).reuse.verdicts, [expected]);
});

test('read and write: a working tree that differs from HEAD proves no tree-backed entry', () => {
  const { root, git } = repo();
  writeBase(root, { tools: [{ id: 'knip', tree: true }], verdicts: [{ id: 'v', part: 'cleanup', file: 'a.js', name: 'a', verdict: 'open', files: ['a.js'] }] }, NOW);
  writeFileSync(join(root, 'b.js'), 'export const b = 3;\n');
  const out = readBase(root, NOW);
  assert.deepEqual(out.recheck.tools, [{ id: 'knip', why: 'the working tree differs from HEAD' }]);
  assert.deepEqual(out.reuse.verdicts.map((e) => e.id), ['v']);
  assert.throws(() => writeBase(root, { tools: [{ id: 'knip', tree: true }] }, NOW), BadInput);
  assert.equal(git('status', '--porcelain'), 'M b.js');
});

test('write: drops stored entries whose proof file is gone, also of a kind the input does not name', () => {
  const { root, git } = repo();
  const onA = { id: 'on-a', part: 'cleanup', file: 'a.js', name: 'a', verdict: 'open', files: ['a.js'] };
  writeBase(root, { verdicts: [onA, { ...onA, id: 'on-b', file: 'b.js', name: 'b', files: ['a.js', 'b.js'] }] }, NOW);
  git('rm', '-q', 'b.js');
  git('commit', '-qm', 'drop b');
  assert.deepEqual(readBase(root, NOW).recheck.verdicts, [{ id: 'on-b', why: 'b.js is missing or no regular file' }]);
  // A folder that became a file.
  store(root, 'questions', { entries: [{ id: 'under-a', commit: 'c'.repeat(40), date: '2026-03-30', files: { 'a.js/q.md': A_SHA } }] });

  const out = writeBase(root, { tools: [{ id: 'knip', tree: true }] }, NOW);
  assert.deepEqual(out.removed, { verdicts: 1, tools: 0, questions: 1 });
  assert.deepEqual(JSON.parse(readFileSync(join(root, '.cedarloom/knowledge/questions.json'), 'utf8')).entries, []);
  assert.deepEqual(JSON.parse(readFileSync(join(root, '.cedarloom/knowledge/verdicts.json'), 'utf8')).entries.map((e) => e.id), ['on-a']);
  assert.deepEqual(readBase(root, NOW).recheck.verdicts, []);
});

test('coverage by folder: reused while the folder is unchanged at HEAD, re-checked once a file in it changes, dropped once it is gone', () => {
  const { root, git } = repo();
  for (const dir of ['src/one', 'src/two']) {
    mkdirSync(join(root, dir), { recursive: true });
    writeFileSync(join(root, dir, 'x.js'), `export const x = '${dir}';\n`);
  }
  git('add', 'src');
  git('commit', '-qm', 'components');
  const one = git('rev-parse', 'HEAD:src/one');
  writeBase(root, { coverage: [
    { id: 'src/one', component: 'src/one', categories: ['debt'], dirs: ['src/one'] },
    { id: 'src/two', component: 'src/two', categories: ['debt'], dirs: ['src/two'] },
  ] }, NOW);
  assert.deepEqual(JSON.parse(readFileSync(join(root, '.cedarloom/knowledge/coverage.json'), 'utf8')).entries[0].dirs, { 'src/one': one });
  assert.deepEqual(readBase(root, NOW).reuse.coverage.map((e) => e.id), ['src/one', 'src/two']);

  writeFileSync(join(root, 'src/two/y.js'), 'export const y = 1;\n');
  assert.deepEqual(readBase(root, NOW).recheck.coverage, [
    { id: 'src/one', why: 'the working tree differs from HEAD' },
    { id: 'src/two', why: 'the working tree differs from HEAD' },
  ]);
  git('add', 'src/two/y.js');
  git('commit', '-qm', 'grow two');
  const out = readBase(root, NOW);
  assert.deepEqual(out.reuse.coverage.map((e) => e.id), ['src/one']);
  assert.deepEqual(out.recheck.coverage, [{ id: 'src/two', why: 'src/two changed' }]);

  // An ignored build folder keeps src/two on disk after git removes it.
  writeFileSync(join(root, '.git/info/exclude'), 'dist/\n', { flag: 'a' });
  mkdirSync(join(root, 'src/two/dist'));
  writeFileSync(join(root, 'src/two/dist/x.js'), '1\n');
  git('rm', '-rq', 'src/two');
  git('commit', '-qm', 'drop two');
  assert.deepEqual(writeBase(root, { tools: [{ id: 'knip', tree: true }] }, NOW).removed.coverage, 1);
  assert.throws(() => writeBase(root, { coverage: [{ id: 'f', dirs: ['a.js'] }] }, NOW), BadInput);
  assert.throws(() => writeBase(root, { coverage: [{ id: 'up', dirs: ['../src'] }] }, NOW), BadInput);
  assert.throws(() => writeBase(root, { coverage: [{ id: 'slash', dirs: ['src/one/'] }] }, NOW), /without a trailing \//);
  assert.throws(() => writeBase(root, { coverage: [{ id: 'dot', dirs: ['.'] }] }, NOW), /the whole repository is tree/);
  assert.throws(() => writeBase(root, { coverage: [{ id: 'wide', categories: ['debt', 'cleanup'], dirs: ['src/one'] }] }, NOW), /cleanup, architecture, dependencies need tree/);
});

test('write: keeps a folder entry when another entry proves a folder inside it', () => {
  const { root, git } = repo();
  mkdirSync(join(root, 'src/one'), { recursive: true });
  writeFileSync(join(root, 'src/one/x.js'), 'export const x = 1;\n');
  git('add', 'src');
  git('commit', '-qm', 'nested');
  writeBase(root, { coverage: [
    { id: 'src', component: 'src', categories: ['debt'], dirs: ['src'] },
    { id: 'src/one', component: 'src/one', categories: ['debt'], dirs: ['src/one'] },
  ] }, NOW);
  assert.deepEqual(writeBase(root, { tools: [{ id: 'knip', tree: true }] }, NOW).removed, { tools: 0 });
  assert.deepEqual(readBase(root, NOW).reuse.coverage.map((e) => e.id), ['src', 'src/one']);
});

test('baseline: needs tree and stays reusable after a later commit; approved is a verdict', () => {
  const { root, git } = repo();
  assert.throws(() => writeBase(root, { baseline: [{ id: 'tests', files: ['a.js'] }] }, NOW), BadInput);
  writeBase(root, {
    baseline: [{ id: 'tests', check: 'unit tests', result: 'fail', seconds: 12, failures: ['b.test.js'], tree: true }],
    verdicts: [{ id: 'v', part: 'cleanup', file: 'a.js', name: 'a', verdict: 'approved', files: ['a.js'] }],
  }, NOW);
  writeFileSync(join(root, 'b.js'), 'export const b = 3;\n');
  git('commit', '-qam', 'change b');
  const out = readBase(root, NOW);
  assert.deepEqual(out.reuse.baseline.map((e) => [e.id, e.failures]), [['tests', ['b.test.js']]]);
  assert.deepEqual(out.reuse.verdicts.map((e) => e.verdict), ['approved']);
});

test('write: an ignore rule for one base file still gets the whole base excluded', () => {
  const { root } = repo();
  writeFileSync(join(root, '.git/info/exclude'), '.cedarloom/knowledge/verdicts.json');
  const out = writeBase(root, { tools: [{ id: 'knip', tree: true }] }, NOW);
  assert.equal(out.excluded, true);
  assert.equal(readFileSync(join(root, '.git/info/exclude'), 'utf8'), '.cedarloom/knowledge/verdicts.json\n.cedarloom/knowledge/\n');
});

test('write: a temporary file a killed run of the same process ID left does not block the write', () => {
  const { root } = repo();
  mkdirSync(join(root, '.cedarloom/knowledge'), { recursive: true });
  writeFileSync(join(root, `.cedarloom/knowledge/tools.json.${process.pid}.tmp`), 'half a file');

  writeBase(root, { tools: [{ id: 'knip', tree: true }] }, NOW);

  assert.deepEqual(JSON.parse(readFileSync(join(root, '.cedarloom/knowledge/tools.json'), 'utf8')).entries.map((e) => e.id), ['knip']);
  assert.equal(existsSync(join(root, `.cedarloom/knowledge/tools.json.${process.pid}.tmp`)), false);
});

test('write: drops the oldest entries until the file stays within 1 MiB', () => {
  const { root } = repo();
  const old = Array.from({ length: 3 }, (_, i) => ({ id: `q${i}`, text: 'x'.repeat(340 * 1024), commit: 'c'.repeat(40), date: `2026-01-0${i + 1}`, tree: '1'.repeat(40) }));
  store(root, 'questions', { entries: old });
  const out = writeBase(root, { questions: [{ id: 'new', text: 'y'.repeat(10 * 1024), tree: true }] }, NOW);
  assert.deepEqual(out.dropped, { questions: 1 });
  const path = join(root, '.cedarloom/knowledge/questions.json');
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')).entries.map((e) => e.id), ['q1', 'q2', 'new']);
  assert.ok(statSync(path).size <= 1024 * 1024);
});

test('write: refuses an entry larger than the file may be and keeps the stored entries', () => {
  const { root } = repo();
  const old = Array.from({ length: 10 }, (_, i) => ({ id: `q${i}`, commit: 'c'.repeat(40), date: '2026-01-01', tree: '1'.repeat(40) }));
  store(root, 'questions', { entries: old });
  assert.throws(() => writeBase(root, { questions: [{ id: 'huge', text: 'x'.repeat(1100 * 1024), tree: true }] }, NOW), BadInput);
  assert.deepEqual(JSON.parse(readFileSync(join(root, '.cedarloom/knowledge/questions.json'), 'utf8')).entries.map((e) => e.id), ['q0', 'q1', 'q2', 'q3', 'q4', 'q5', 'q6', 'q7', 'q8', 'q9']);
});

test('write: an ignore rule for the base files only still gets their temporary files ignored', () => {
  const { root, git } = repo();
  writeFileSync(join(root, '.gitignore'), '.cedarloom/knowledge/*.json\n');
  git('add', '.gitignore');
  git('commit', '-qm', 'ignore');
  writeBase(root, { tools: [{ id: 'knip', tree: true }] }, NOW);
  assert.equal(git('check-ignore', '--', '.cedarloom/knowledge/tools.json.1234.tmp'), '.cedarloom/knowledge/tools.json.1234.tmp');
});

test('write: keeps the newest 500 entries of a file, dropping the oldest by date', () => {
  const { root } = repo();
  const old = Array.from({ length: 500 }, (_, i) => ({ id: `t${i}`, commit: 'c'.repeat(40), date: i === 7 ? '2025-01-01' : '2026-01-01', tree: '1'.repeat(40) }));
  store(root, 'tools', { entries: old });
  const out = writeBase(root, { tools: [{ id: 'new', tool: 'knip', tree: true }] }, NOW);
  assert.deepEqual(out.dropped, { tools: 1 });
  const ids = JSON.parse(readFileSync(join(root, '.cedarloom/knowledge/tools.json'), 'utf8')).entries.map((e) => e.id);
  assert.equal(ids.length, 500);
  assert.equal(ids.includes('t7'), false);
  assert.equal(ids.at(-1), 'new');
});

test('read and write refuse a link in the base path and a tracked base, also in another case or as a submodule; write refuses a base git does not ignore or a symlinked exclude; a proof path through a linked folder and bad input write nothing', () => {
  const linked = repo();
  const elsewhere = tempDir('elsewhere-');
  symlinkSync(elsewhere, join(linked.root, '.cedarloom'));
  const entry = { id: 'x', part: 'cleanup', file: 'a.js', name: 'a', verdict: 'open', files: ['a.js'] };
  assert.throws(() => writeBase(linked.root, { verdicts: [entry] }, NOW), Refused);
  assert.throws(() => readBase(linked.root, NOW), Refused);
  assert.equal(existsSync(join(elsewhere, 'knowledge')), false);

  const tracked = repo();
  store(tracked.root, 'verdicts', { entries: [] });
  tracked.git('add', '-f', '.cedarloom/knowledge/verdicts.json');
  tracked.git('commit', '-qm', 'base');
  assert.throws(() => writeBase(tracked.root, { verdicts: [entry] }, NOW), Refused);
  assert.throws(() => readBase(tracked.root, NOW), Refused);

  const otherCase = repo();
  mkdirSync(join(otherCase.root, '.CedarLoom/Knowledge'), { recursive: true });
  writeFileSync(join(otherCase.root, '.CedarLoom/Knowledge/verdicts.json'), JSON.stringify({ entries: [] }));
  otherCase.git('add', '-f', '.CedarLoom/Knowledge/verdicts.json');
  otherCase.git('commit', '-qm', 'base');
  assert.throws(() => readBase(otherCase.root, NOW), Refused);

  const submodule = repo();
  submodule.git('update-index', '--add', '--cacheinfo', `160000,${submodule.git('rev-parse', 'HEAD')},.cedarloom`);
  store(submodule.root, 'verdicts', { entries: [] });
  assert.throws(() => readBase(submodule.root, NOW), Refused);

  const negated = repo();
  writeFileSync(join(negated.root, '.gitignore'), '!.cedarloom/knowledge/\n!.cedarloom/knowledge/*.json\n');
  assert.throws(() => writeBase(negated.root, { verdicts: [entry] }, NOW), Refused);
  assert.throws(() => writeBase(negated.root, { verdicts: [entry] }, NOW), Refused);
  assert.equal(existsSync(join(negated.root, '.cedarloom')), false);
  assert.equal(readFileSync(join(negated.root, '.git/info/exclude'), 'utf8').split('\n').filter((l) => l === '.cedarloom/knowledge/').length, 1);

  const linkExclude = repo();
  const target = join(linkExclude.root, 'target.txt');
  writeFileSync(target, 'keep\n');
  const exclude = join(linkExclude.root, '.git/info/exclude');
  rmSync(exclude, { force: true });
  symlinkSync(target, exclude);
  assert.throws(() => writeBase(linkExclude.root, { verdicts: [entry] }, NOW), { code: 'ELOOP' });
  assert.equal(readFileSync(target, 'utf8'), 'keep\n');

  const outside = repo();
  writeFileSync(join(elsewhere, 'a.js'), 'export const a = 1;\n');
  symlinkSync(elsewhere, join(outside.root, 'linked'));
  assert.throws(() => writeBase(outside.root, { verdicts: [{ ...entry, files: ['linked/a.js'] }] }, NOW), BadInput);
  store(outside.root, 'verdicts', { entries: [verdict({ id: 'through-link', verdict: 'open', files: { 'linked/a.js': A_SHA } })] });
  assert.deepEqual(readBase(outside.root, NOW).recheck.verdicts, [{ id: 'through-link', why: 'linked/a.js is missing or no regular file' }]);

  const bad = repo();
  assert.throws(() => writeBase(bad.root, { verdicts: [entry, { ...entry, id: 'y', verdict: 'kept', reason: 'public API' }] }, NOW), BadInput);
  assert.throws(() => writeBase(bad.root, { verdicts: [{ ...entry, files: undefined }] }, NOW), BadInput);
  assert.throws(() => writeBase(bad.root, { notes: [] }, NOW), BadInput);
  assert.equal(existsSync(join(bad.root, '.cedarloom')), false);
  assert.equal(readFileSync(join(bad.root, '.git/info/exclude'), 'utf8').includes('.cedarloom'), false);
});

test('the script exits 1 when refused, 2 on bad input and 3 outside a repository', () => {
  const runCli = (cwd, args, input = '', extraEnv = {}) => spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd,
    input,
    env: standaloneEnv(extraEnv),
    encoding: 'utf8',
    windowsHide: true,
    timeout: 20_000,
    killSignal: 'SIGKILL',
  }).status;
  const linked = repo();
  symlinkSync(tempDir('elsewhere-'), join(linked.root, '.cedarloom'));
  assert.equal(runCli(linked.root, ['read']), 1);
  const literal = repo();
  store(literal.root, 'tools', { entries: [{ id: 'knip', commit: 'c'.repeat(40), date: '2026-03-30', tree: literal.git('rev-parse', 'HEAD^{tree}') }] });
  const literalRead = spawnSync(process.execPath, [SCRIPT, 'read'], {
    cwd: literal.root,
    env: standaloneEnv({ GIT_LITERAL_PATHSPECS: '1' }),
    encoding: 'utf8',
    windowsHide: true,
    timeout: 20_000,
    killSignal: 'SIGKILL',
  });
  assert.equal(literalRead.status, 0, literalRead.stderr);
  assert.deepEqual(JSON.parse(literalRead.stdout).reuse.tools.map((e) => e.id), ['knip']);
  assert.equal(runCli(literal.root, ['write'], JSON.stringify({ tools: [{ id: 'knip', tree: true }] }), { GIT_LITERAL_PATHSPECS: '1' }), 0);
  assert.equal(runCli(repo().root, ['write'], 'no json'), 2);
  const outside = tempDir('no-repo-');
  // The ceiling stops git from finding a repository above the temp folder.
  assert.equal(runCli(outside, ['read'], '', { GIT_CEILING_DIRECTORIES: dirname(outside) }), 3);
});

test('forge: a gap is a change, and a read the login cannot make is unread, never ok', async () => {
  const { auditRepo } = await import('../skills/maintain/scripts/forge.mts');
  const replies = {
    'repos/o/r': { status: 200, body: { default_branch: 'main', private: false, owner: { type: 'Organization' }, permissions: { admin: false, push: true }, allow_squash_merge: true, allow_merge_commit: true, allow_rebase_merge: false, delete_branch_on_merge: true } },
    'repos/o/r/rules/branches/main': { status: 200, body: [{ type: 'deletion' }, { type: 'non_fast_forward' }, { type: 'pull_request', parameters: { required_review_thread_resolution: false } }, { type: 'required_status_checks' }, { type: 'code_scanning', parameters: { code_scanning_tools: [{ tool: 'zizmor' }] } }, { type: 'required_linear_history' }, { type: 'merge_queue' }] },
    'repos/o/r/contents/.github/workflows?ref=main': { status: 200, body: [{ name: 'ci.yml' }] },
    'repos/o/r/contents/.github/workflows/ci.yml?ref=main': { status: 200, body: { encoding: 'base64', content: Buffer.from('on: [pull_request]\n').toString('base64') } },
    'repos/o/r/private-vulnerability-reporting': { status: 200, body: { enabled: true } },
    'repos/o/r/actions/permissions/workflow': { status: 200, body: { default_workflow_permissions: 'write' } },
    'repos/o/r/actions/permissions/fork-pr-contributor-approval': { status: 403, body: null },
    'repos/o/r/environments': { status: 200, body: { environments: [{ name: 'pages', deployment_branch_policy: { custom_branch_policies: true } }, { name: 'npm', deployment_branch_policy: null }, { name: 'release', deployment_branch_policy: { custom_branch_policies: true } }] } },
    'repos/o/r/environments/pages/deployment-branch-policies': { status: 200, body: { branch_policies: [{ name: 'main', type: 'branch' }] } },
    'repos/o/r/environments/release/deployment-branch-policies': { status: 200, body: { branch_policies: [{ name: 'main', type: 'branch' }, { name: 'release/*', type: 'branch' }] } },
    'repos/o/r/contents/renovate.json?ref=main': { status: 200, body: {} },
  };
  const read = (path) => replies[path.replace(/[?&]per_page=100&page=1$/, '')] ?? { status: 404, body: null };
  const found = Object.fromEntries(auditRepo('o/r', read).map((f) => [f.check, f.status]));
  assert.deepEqual(found, {
    'ruleset.deletion': 'ok',
    'ruleset.non_fast_forward': 'ok',
    'ruleset.pull_request': 'ok',
    'ruleset.required_status_checks': 'ok',
    'ruleset.code_scanning': 'ok',
    'ruleset.required_linear_history': 'ok',
    'ruleset.required_signatures': 'change',
    'ruleset.code_scanning.codeql': 'change',
    'ruleset.merge_queue': 'change',
    'ruleset.pull_request.threads': 'change',
    'merge.methods': 'change',
    'merge.delete-branch': 'ok',
    'security.secret_scanning': 'unread',
    'security.secret_scanning_push_protection': 'unread',
    'security.dependabot_security_updates': 'unread',
    'security.alerts': 'unread',
    'security.reporting': 'ok',
    'actions.token': 'change',
    'actions.fork-approval': 'unread',
    'environments.npm': 'change',
    'environments.pages': 'ok',
    'environments.release': 'note',
    codeql: 'change',
    dependencies: 'ok',
    release: 'note',
  });
});

test('forge: an owner audits its own sources by name, and a failed read stays unread', async () => {
  const { auditOwner } = await import('../skills/maintain/scripts/forge.mts');
  const repo = () => ({ status: 200, body: { default_branch: 'main', private: true, permissions: { admin: true }, allow_squash_merge: true, allow_merge_commit: false, allow_rebase_merge: false, delete_branch_on_merge: true, security_and_analysis: {} } });
  const replies = {
    'users/o': { status: 200, body: { type: 'Organization' } },
    'orgs/o': { status: 200, body: { two_factor_requirement_enabled: true, default_repository_permission: 'write' } },
    'orgs/o/actions/permissions/workflow': { status: 200, body: { default_workflow_permissions: 'read' } },
    'orgs/o/repos?type=sources': { status: 200, body: [{ full_name: 'o/b', owner: { login: 'o' } }, { full_name: 'o/old', archived: true, owner: { login: 'o' } }, { full_name: 'o/fork', fork: true, owner: { login: 'o' } }, { full_name: 'o/a', owner: { login: 'o' } }] },
    'repos/o/a': repo(), 'repos/o/b': repo(),
    'repos/o/b/rules/branches/main': { status: 200, body: [{ type: 'pull_request', parameters: { required_review_thread_resolution: false } }, { type: 'pull_request', parameters: { required_review_thread_resolution: true } }] },
    'repos/o/b/vulnerability-alerts': { status: 403, body: null },
    'repos/o/b/contents/.github/dependabot.yml?ref=main': { status: 500, body: null },
  };
  const found = auditOwner('o', (path) => replies[path.replace(/[?&]per_page=100&page=1$/, '')] ?? { status: 404, body: null });
  assert.deepEqual([...new Set(found.map((f) => f.target))], ['o', 'o/a', 'o/b']);
  const of = (target, check) => found.find((f) => f.target === target && f.check === check)?.status;
  assert.equal(of('o', 'org.base-permission'), 'change');
  assert.equal(of('o/a', 'ruleset'), 'unread');
  assert.equal(of('o/b', 'ruleset.pull_request.threads'), undefined);
  assert.equal(of('o/b', 'security.alerts'), 'unread');
  assert.equal(of('o/b', 'dependencies'), 'unread');
});

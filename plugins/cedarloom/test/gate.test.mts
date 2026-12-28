import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gitAt, initRepo } from '../../../packages/shared/test/git-repo.mts';
import { testFolder } from '../../../packages/shared/test/temp.mts';

const script = fileURLToPath(new URL('../skills/workflow/scripts/gate.mts', import.meta.url));
// Without NODE_TEST_CONTEXT, so a gate's own node --test runs on its own rather than reporting into this run.
const { NODE_TEST_CONTEXT: _, ...env } = process.env;
const gate = (repo: string, args: string[], risk = 'medium') => spawnSync(process.execPath, [script, '--risk', risk, ...args], { cwd: repo, encoding: 'utf8', env });

test('gate exit code: a gate that fails behind its output exits with its code and prints only its failing lines and the log', () => {
  const repo = testFolder('gate-repo-');
  initRepo(repo);
  const { status, stdout } = gate(repo, ['--', 'node', '-e', "console.log('PASS  lint'); console.error('FAIL  tests'); console.log('done'); process.exit(3)"]);
  assert.equal(status, 3);
  const log = stdout.split('\n').map((line) => line.split(' ').at(-1)!).find((word) => word.endsWith('gate.log'))!;
  assert.equal(readFileSync(log, 'utf8'), 'PASS  lint\nFAIL  tests\ndone\n');
  assert.match(stdout, /^FAIL {2}tests$/m);
  assert.doesNotMatch(stdout, /PASS|done/);
  // The log stays in the checkout for the watcher's run journal, out of commits.
  assert.equal(readFileSync(join(repo, '.cedarloom', 'gate.log'), 'utf8'), 'PASS  lint\nFAIL  tests\ndone\n');
  assert.equal(String(gitAt(repo)('status', '--porcelain', '--untracked-files=all')), '');
});

test('gate.before steps: each project flow.points.gate.before step runs before the gate on the changed files its pathspecs match', () => {
  const repo = testFolder('gate-repo-');
  const git = initRepo(repo);
  for (const f of ['a.mts', 'b.mts', 'gone.mts']) writeFileSync(join(repo, f), 'x\n');
  git('add', '-A');
  git('commit', '-qm', 'base');
  git('checkout', '-qb', 'feature');
  writeFileSync(join(repo, 'b.mts'), 'y\n');
  git('commit', '-qam', 'change b');
  rmSync(join(repo, 'gone.mts'));
  writeFileSync(join(repo, '-c.mts'), 'z\n');
  writeFileSync(join(repo, 'notes.md'), 'n\n');
  // Each command records its arguments and rewrites b.mts, as a formatter does.
  const record = (name: string) => ({ run: ['node', '-e', `const fs = require('fs'); fs.writeFileSync('${name}', JSON.stringify(process.argv.slice(1))); fs.writeFileSync('b.mts', 'formatted\\n')`] });
  writeFileSync(join(repo, 'cedarloom.json'), JSON.stringify({ flow: { points: { gate: { before: [{ ...record('mts.json'), files: ['*.mts'] }, { ...record('py.json'), files: ['*.py'] }] } } } }));
  const { status, stdout } = gate(repo, ['--changed', 'main', '--', 'node', '-e', "process.exit(require('fs').existsSync('mts.json') ? 0 : 5)"]);
  assert.equal(status, 0, stdout);
  assert.deepEqual(JSON.parse(readFileSync(join(repo, 'mts.json'), 'utf8')), ['b.mts', './-c.mts']);
  assert.equal(existsSync(join(repo, 'py.json')), false);
  assert.match(stdout, /^gate\.before \(project\): node -e .*: 2 files, exit 0$/m);
  assert.match(stdout, /\bb\.mts\b/);
});

test('gate risk floor: a change under a sensitive path makes the floor critical, so --risk medium exits 1 naming it before any command runs', () => {
  const repo = testFolder('gate-repo-');
  const git = initRepo(repo);
  writeFileSync(join(repo, 'cedarloom.json'), JSON.stringify({ sensitivePaths: ['deploy'], flow: { points: { gate: { before: [{ run: ['node', '-e', "require('fs').writeFileSync('ran', '')"], files: ['*'] }] } } } }));
  mkdirSync(join(repo, 'deploy'));
  writeFileSync(join(repo, 'deploy', 'prod.yml'), 'a\n');
  writeFileSync(join(repo, 'deployment.md'), 'x\n');
  git('add', '-A');
  git('commit', '-qm', 'base');
  git('checkout', '-qb', 'feature');
  // A file beside the sensitive folder, not under it, sets no floor.
  writeFileSync(join(repo, 'deployment.md'), 'y\n');
  assert.equal(gate(repo, ['--changed', 'main', '--', 'node', '-e', '']).status, 0);
  rmSync(join(repo, 'ran'));
  // A deleted file under it does.
  rmSync(join(repo, 'deploy', 'prod.yml'));
  for (const risk of ['low', 'medium', 'high']) {
    const { status, stdout } = gate(repo, ['--changed', 'main', '--', 'node', '-e', ''], risk);
    assert.equal(status, 1, stdout);
    assert.match(stdout, new RegExp(`risk ${risk} is below the floor critical: the branch changes sensitivePaths deploy/prod\\.yml`));
    assert.equal(existsSync(join(repo, 'ran')), false);
  }
  assert.equal(gate(repo, ['--changed', 'main', '--', 'node', '-e', ''], 'critical').status, 0);
  // A committed change that the index and working tree restore, a staged one that the working tree restores, and a committed
  // submodule bump that diff.ignoreSubmodules hides still set it.
  const floor = (file: string) => {
    const { status, stdout } = gate(repo, ['--changed', 'main', '--', 'node', '-e', '']);
    assert.equal(status, 1, stdout);
    assert.match(stdout, new RegExp(`below the floor critical: the branch changes sensitivePaths ${file}`));
  };
  writeFileSync(join(repo, 'deploy', 'prod.yml'), 'b\n');
  git('commit', '-qam', 'deploy');
  git('checkout', 'main', '--', 'deploy/prod.yml');
  floor('deploy/prod\\.yml');
  git('reset', '-q', '--hard', 'main');
  writeFileSync(join(repo, 'deploy', 'prod.yml'), 'b\n');
  git('add', 'deploy/prod.yml');
  writeFileSync(join(repo, 'deploy', 'prod.yml'), 'a\n');
  floor('deploy/prod\\.yml');
  git('reset', '-q', '--hard', 'main');
  git('config', 'diff.ignoreSubmodules', 'all');
  git('update-index', '--add', '--cacheinfo', `160000,${'1'.repeat(40)},deploy/sub`);
  git('commit', '-qm', 'submodule');
  floor('deploy/sub');
  // No risk class is a usage error.
  assert.equal(spawnSync(process.execPath, [script, '--', 'node', '-e', ''], { cwd: repo }).status, 2);
});

test('gate screenshots by ui files: a changed .tsx file prints Screenshots: required with the file, a branch without one Screenshots: not required', () => {
  const repo = testFolder('gate-repo-');
  const git = initRepo(repo);
  git('checkout', '-qb', 'feature');
  writeFileSync(join(repo, 'notes.md'), 'n\n');
  assert.match(gate(repo, ['--changed', 'main', '--', 'node', '-e', '']).stdout, /^Screenshots: not required$/m);
  writeFileSync(join(repo, 'View.tsx'), 'export {};\n');
  assert.match(gate(repo, ['--changed', 'main', '--', 'node', '-e', '']).stdout, /^Screenshots: required: View\.tsx$/m);
});

// main holds lib.mjs answering 1; the branch makes it answer 2 and adds test/lib.test.mjs asserting `expected`.
function redRepo(expected: number) {
  const repo = testFolder('gate-repo-');
  const git = initRepo(repo);
  writeFileSync(join(repo, 'lib.mjs'), 'export const answer = () => 1;\n');
  git('add', '-A');
  git('commit', '-qm', 'base');
  git('checkout', '-qb', 'feature');
  writeFileSync(join(repo, 'lib.mjs'), 'export const answer = () => 2;\n');
  mkdirSync(join(repo, 'test'));
  writeFileSync(join(repo, 'test', 'lib.test.mjs'), `import { answer } from '../lib.mjs';\nif (answer() < ${expected}) process.exit(4);\n`);
  git('add', '-A');
  git('commit', '-qm', 'answer 2');
  return repo;
}
test('gate cut off: a gate killed by a signal reports killed with its step and its last lines, not only those naming a failure', () => {
  const repo = testFolder('gate-repo-');
  initRepo(repo);
  const { status, stdout } = gate(repo, ['--', 'node', '-e', "console.log('FAIL  a'); console.log('still running'); process.kill(process.pid, 'SIGKILL')"]);
  assert.equal(status, 1, stdout);
  assert.match(stdout, /^gate: gate command killed by SIGKILL$/m);
  assert.match(stdout, /^still running$/m);
});

test('gate cut off: a gate past gate.minutes reports timed out with its step', () => {
  const repo = testFolder('gate-repo-');
  initRepo(repo);
  writeFileSync(join(repo, 'cedarloom.json'), JSON.stringify({ gate: { minutes: 7 } }));
  // Shortens the limit's timer alone, so the run reaches it at once.
  const short = 'const real = setTimeout; globalThis.setTimeout = (fn, ms, ...rest) => real(fn, ms === 420_000 ? 500 : ms, ...rest);';
  const { status, stdout } = spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(short)}`, script, '--risk', 'medium', '--', 'node', '-e', 'setTimeout(() => {}, 10_000)'], { cwd: repo, encoding: 'utf8', env });
  assert.equal(status, 1, stdout);
  assert.match(stdout, /^gate: gate command timed out after 7 minutes \(gate\.minutes\)$/m);
});

const redGate = (repo: string) => gate(repo, ['--changed', 'main', '--red-tests', '--', 'node', '--test']);

test('red tests pass on base: a branch test the merge base passes too exits 1 naming the file, and the worktree goes', () => {
  const repo = redRepo(1);
  const { status, stdout } = redGate(repo);
  assert.equal(status, 1, stdout);
  assert.match(stdout, /red tests: the gate passes on the merge base \w+ with the branch's test files test\/lib\.test\.mjs: they catch nothing/);
  assert.equal(gitAt(repo)('worktree', 'list').toString().trim().split('\n').length, 1);
});

test('red tests by language: the run takes the test files of each language and leaves its source files', () => {
  const repo = testFolder('gate-repo-');
  const git = initRepo(repo);
  git('checkout', '-qb', 'feature');
  const tests = ['CTests.cs', 'HTest.php', 'JTest.java', 'a.test.ts', 'a_spec.rb', 'a_test.go', 'src/commonTest/K.kt', 'test_a.py', 'tests/a.rs'];
  for (const f of [...tests, 'C.cs', 'H.php', 'J.java', 'a.ts', 'a.rb', 'a.go', 'src/K.kt', 'a.py', 'src/a.rs']) {
    mkdirSync(dirname(join(repo, f)), { recursive: true });
    writeFileSync(join(repo, f), '');
  }
  git('add', '-A');
  git('commit', '-qm', 'files');
  const { status, stdout } = gate(repo, ['--changed', 'main', '--red-tests', '--', 'node', '-e', '']);
  assert.equal(status, 1, stdout);
  assert.deepEqual(/with the branch's test files (.*): they catch nothing/.exec(stdout)?.[1]?.split(', ').sort(), tests);
});

test('red tests fail on base: a branch test the merge base fails, while the bare merge base passes, exits 0', () => {
  const { status, stdout } = redGate(redRepo(2));
  assert.equal(status, 0, stdout);
  assert.match(stdout, /red tests: the gate fails on the merge base \w+ with the branch's test files test\/lib\.test\.mjs .* and passes without them/);
});

test('red tests base cannot run: a gate that needs an ignored file of the checkout fails on the bare merge base too and exits 3', () => {
  const repo = redRepo(2);
  writeFileSync(join(repo, '.gitignore'), 'dep\n');
  writeFileSync(join(repo, 'dep'), '');
  gitAt(repo)('add', '.gitignore');
  gitAt(repo)('commit', '-qm', 'ignore dep');
  const { status, stdout } = gate(repo, ['--changed', 'main', '--red-tests', '--', 'node', '-e', "require('fs').statSync('dep'); require('child_process').execFileSync(process.execPath, ['--test'])"]);
  assert.equal(status, 3, stdout);
  assert.match(stdout, /red tests: the gate fails on the bare merge base \w+ too .*cannot judge/);
});

test('red tests none changed: a branch without an added or changed test file runs the gate once', () => {
  const repo = testFolder('gate-repo-');
  const git = initRepo(repo);
  git('checkout', '-qb', 'feature');
  writeFileSync(join(repo, 'lib.mjs'), 'export {};\n');
  git('add', '-A');
  git('commit', '-qm', 'lib');
  const { status, stdout } = gate(repo, ['--changed', 'main', '--red-tests', '--', 'node', '-e', "require('fs').appendFileSync('runs', 'x')"]);
  assert.equal(status, 0, stdout);
  assert.equal(readFileSync(join(repo, 'runs'), 'utf8'), 'x');
});

test('gate stop own run: --stop ends the gate of its own checkout and no other', async () => {
  const start = (repo: string) => {
    const child = spawn(process.execPath, [script, '--risk', 'medium', '--', 'node', '-e', "const fs = require('fs'); const t = setInterval(() => { if (fs.existsSync('go')) { fs.writeFileSync('finished', 'x'); clearInterval(t); } }, 50)"], { cwd: repo, env, stdio: 'ignore' });
    return new Promise((resolve) => child.on('close', (code) => resolve(code)));
  };
  const waitFor = async (file: string) => { for (let i = 0; i < 200 && !existsSync(file); i++) await new Promise((r) => setTimeout(r, 50)); assert.ok(existsSync(file), file); };
  const [a, b] = [0, 1].map(() => { const repo = testFolder('gate-repo-'); initRepo(repo); return repo; }) as [string, string];
  const [doneA, doneB] = [start(a), start(b)];
  await Promise.all([a, b].map((repo) => waitFor(join(repo, '.cedarloom', 'gate.run'))));
  const stopped = spawnSync(process.execPath, [script, '--stop'], { cwd: a, encoding: 'utf8', env });
  assert.equal(stopped.status, 0, stopped.stdout + stopped.stderr);
  assert.notEqual(await doneA, 0);
  assert.equal(existsSync(join(a, '.cedarloom', 'gate.run')), false);
  writeFileSync(join(b, 'go'), '');
  assert.equal(await doneB, 0);
  assert.equal(existsSync(join(b, 'finished')), true);
  assert.equal(String(gitAt(a)('status', '--porcelain', '--untracked-files=all')), '');
});

test('gate stop own run: --stop in a checkout with no running gate changes nothing', () => {
  const repo = testFolder('gate-repo-');
  initRepo(repo);
  assert.equal(spawnSync(process.execPath, [script, '--stop'], { cwd: repo, encoding: 'utf8', env }).status, 0);
  assert.equal(existsSync(join(repo, '.cedarloom', 'gate.run')), false);
});

test('gate stop own run: a SIGTERM to gate.mts ends its gate command and removes the record', async () => {
  const repo = testFolder('gate-repo-');
  initRepo(repo);
  const child = spawn(process.execPath, [script, '--risk', 'medium', '--', 'node', '-e', "require('fs').writeFileSync('pid', String(process.pid)); setInterval(() => {}, 1000)"], { cwd: repo, env, stdio: ['ignore', 'pipe', 'ignore'] });
  let stdout = '';
  child.stdout.on('data', (data) => { stdout += data; });
  const closed = new Promise((resolve) => child.on('close', resolve));
  for (let i = 0; i < 200 && !existsSync(join(repo, 'pid')); i++) await new Promise((r) => setTimeout(r, 50));
  const pid = Number(readFileSync(join(repo, 'pid'), 'utf8'));
  child.kill('SIGTERM');
  await closed;
  assert.match(stdout, /^gate: gate command killed by SIGTERM$/m);
  assert.equal(existsSync(join(repo, '.cedarloom', 'gate.run')), false);
  let alive = true;
  for (let i = 0; i < 100 && alive; i++) { try { process.kill(pid, 0); await new Promise((r) => setTimeout(r, 50)); } catch { alive = false; } }
  assert.equal(alive, false);
});

test('gate carried branch: a branch holding the head of another branch of origin is warned, one that shares only merged commits or sits on its base is not', () => {
  const repo = testFolder('gate-repo-');
  const git = initRepo(repo);
  const commit = (name: string) => {
    writeFileSync(join(repo, name), 'x\n');
    git('add', name);
    git('commit', '-qm', name);
  };
  const publish = (branch: string) => git('update-ref', `refs/remotes/origin/${branch}`, 'HEAD');
  const run = (base = 'main') => gate(repo, ['--changed', `origin/${base}`, '--', 'node', '-e', '']);
  commit('base');
  // A branch that was merged into main by a merge commit, its ref still there.
  git('checkout', '-qb', 'merged');
  commit('merged');
  publish('merged');
  git('checkout', '-q', 'main');
  git('merge', '-q', '--no-ff', '-m', 'merge', 'merged');
  publish('main');
  git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  git('checkout', '-qb', 'lower', 'HEAD^1');
  commit('lower');
  publish('lower');
  // Its own pushed head and a merge of main are no other branch's commits.
  git('checkout', '-qb', 'own', 'main~1');
  commit('own');
  publish('own');
  git('merge', '-q', '--no-ff', '-m', 'main', 'main');
  assert.doesNotMatch(run().stdout, /Warning/);
  git('checkout', '-qb', 'upper', 'lower');
  commit('upper');
  const { status, stdout } = run();
  assert.equal(status, 0, stdout);
  assert.match(stdout, /^Warning: .* origin\/lower, .*git rebase --onto origin\/main origin\/lower$/m);
  // A stack's part: its base is the branch below, or its worktree is detached.
  assert.doesNotMatch(run('lower').stdout, /Warning/);
  git('checkout', '-q', '--detach');
  assert.doesNotMatch(run().stdout, /Warning/);
});

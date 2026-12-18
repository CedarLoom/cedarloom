import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { gitProgram } from '../core/git.mts';

const SCRIPT = fileURLToPath(new URL('../skills/workflow/scripts/bisect.mts', import.meta.url));

// A repository of six commits, the fourth bringing in BUG, on branch main; a check on PATH that fails a file holding BUG and rewrites
// the files it is given, which bisect throws away; and a user config whose gate.before step runs it, when steps is true.
function setup(t, steps = true) {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-bisect-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = join(root, 'repo'), bin = join(root, 'bin'), config = join(root, 'config', 'cedarloom');
  mkdirSync(repo);
  mkdirSync(bin);
  mkdirSync(config, { recursive: true });
  writeFileSync(join(bin, 'no-bug'), `#!${process.execPath}
const { readFileSync, writeFileSync } = require('node:fs');
const files = process.argv.slice(2);
const bad = files.some((f) => readFileSync(f, 'utf8').includes('BUG'));
for (const f of files) writeFileSync(f, 'rewritten');
process.exit(bad ? 1 : 0);
`, { mode: 0o755 });
  if (steps) writeFileSync(join(config, 'cedarloom.json'), JSON.stringify({ flow: { points: { gate: { before: [{ run: ['no-bug'], files: ['*.txt'] }] } } } }));
  const { NODE_TEST_CONTEXT: _, ...rest } = process.env;
  const env = { ...rest, PATH: `${bin}${delimiter}${process.env.PATH}`, XDG_CONFIG_HOME: join(root, 'config'), XDG_STATE_HOME: join(root, 'state') };
  const git = (...args) => execFileSync(gitProgram(), ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  const commits = [];
  for (let i = 1; i <= 6; i++) {
    writeFileSync(join(repo, `f${i}.txt`), i === 4 ? 'BUG\n' : `${i}\n`);
    git('add', '.');
    git('commit', '-q', '-m', `c${i}`);
    commits.push(git('rev-parse', 'HEAD'));
  }
  const bisect = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: repo, env, encoding: 'utf8' });
  return { repo, git, commits, bisect };
}

test('bisect finds culprit: the first commit failing the gate.before step, as JSON, back on main with no bisect left', (t) => {
  const { repo, git, commits, bisect } = setup(t);
  const out = bisect('--bad', 'main', '--good', commits[0]);
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), { culprit: commits[3], good: commits[0], bad: commits[5] });
  assert.equal(git('rev-parse', '--abbrev-ref', 'HEAD'), 'main');
  assert.equal(git('status', '--porcelain'), '');
  assert.equal(existsSync(join(repo, '.git', 'BISECT_START')), false);
  // A --good that fails or a --bad that passes is refused, and so is a working tree with changes; each leaves the checkout as it was.
  for (const [args, why] of [[['--good', commits[4], '--bad', 'main'], /--good .* fails the checks/], [['--good', commits[0], '--bad', commits[2]], /--bad .* passes the checks/]]) {
    const r = bisect(...args);
    assert.equal(r.status, 1);
    assert.match(r.stderr, why);
    assert.equal(git('rev-parse', '--abbrev-ref', 'HEAD'), 'main');
    assert.equal(git('status', '--porcelain'), '');
  }
  writeFileSync(join(repo, 'f1.txt'), 'local\n');
  assert.match(bisect('--good', commits[0], '--bad', 'main').stderr, /working tree holds changes/);
  assert.equal(git('status', '--porcelain'), 'M f1.txt');
});

test('bisect missing check: with no gate.before run step it fails closed and checks nothing out; bad arguments exit 2', (t) => {
  const { git, commits, bisect } = setup(t, false);
  const out = bisect('--good', commits[0], '--bad', 'main');
  assert.equal(out.status, 1);
  assert.match(out.stderr, /no flow\.points\.gate\.before run step/);
  assert.equal(git('rev-parse', '--abbrev-ref', 'HEAD'), 'main');
  for (const args of [['--good', commits[0]], ['--good', '-x', '--bad', 'main'], ['--good', 'a..b', '--bad', 'main'], ['--good', commits[0], '--bad', 'main', '--run', 'sh']]) {
    assert.equal(bisect(...args).status, 2, args.join(' '));
  }
});

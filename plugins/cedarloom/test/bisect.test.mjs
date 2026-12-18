import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { gitProgram } from '../core/git.mts';

const SCRIPT = fileURLToPath(new URL('../skills/workflow/scripts/bisect.mts', import.meta.url));

// A repository of six commits, the first with a file named -x.txt, the fourth bringing in BUG and the last a .gitignore of .env, on
// branch main; a check on PATH that fails a file holding BUG or an argument read as an option, and rewrites the files it is given,
// which bisect throws away; a check that fails with no file; and a user config whose gate.before steps run them on *.txt and *.md,
// which no commit holds, when steps is true.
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
if (files.some((f) => f.startsWith('-'))) process.exit(3);
const bad = files.some((f) => readFileSync(f, 'utf8').includes('BUG'));
for (const f of files) writeFileSync(f, 'rewritten');
process.exit(bad ? 1 : 0);
`, { mode: 0o755 });
  writeFileSync(join(bin, 'some-file'), `#!${process.execPath}\nprocess.exit(process.argv.length > 2 ? 0 : 1);\n`, { mode: 0o755 });
  if (steps) writeFileSync(join(config, 'cedarloom.json'), JSON.stringify({ flow: { points: { gate: { before: [{ run: ['no-bug'], files: ['*.txt'] }, { run: ['some-file'], files: ['*.md'] }] } } } }));
  const { NODE_TEST_CONTEXT: _, ...rest } = process.env;
  const env = { ...rest, PATH: `${bin}${delimiter}${process.env.PATH}`, XDG_CONFIG_HOME: join(root, 'config'), XDG_STATE_HOME: join(root, 'state') };
  const git = (...args) => execFileSync(gitProgram(), ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  const commits = [];
  for (let i = 1; i <= 6; i++) {
    writeFileSync(join(repo, `f${i}.txt`), i === 4 ? 'BUG\n' : `${i}\n`);
    if (i === 1) writeFileSync(join(repo, '-x.txt'), '1\n');
    if (i === 6) writeFileSync(join(repo, '.gitignore'), '.env\n');
    git('add', '.');
    git('commit', '-q', '-m', `c${i}`);
    commits.push(git('rev-parse', 'HEAD'));
  }
  const bisect = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: repo, env, encoding: 'utf8' });
  return { repo, git, commits, bisect };
}

test('bisect finds culprit: the first commit failing the gate.before step, as JSON, with the checkout, its changes and its ignored files left as they were', (t) => {
  const { repo, git, commits, bisect } = setup(t);
  // A change, and a file only the last commit ignores, which a checkout of an older commit would count as untracked.
  writeFileSync(join(repo, 'f1.txt'), 'local\n');
  writeFileSync(join(repo, '.env'), 'secret\n');
  const kept = () => {
    assert.equal(git('rev-parse', '--abbrev-ref', 'HEAD'), 'main');
    assert.equal(git('status', '--porcelain'), 'M f1.txt');
    assert.equal(readFileSync(join(repo, '.env'), 'utf8'), 'secret\n');
    assert.equal(git('worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree ')).length, 1);
    assert.equal(existsSync(join(repo, '.git', 'BISECT_START')), false);
  };
  const out = bisect('--bad', 'main', '--good', commits[0]);
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), { culprit: commits[3], good: commits[0], bad: commits[5] });
  kept();
  // A --good that fails or a --bad that passes is refused, each leaving the checkout as it was.
  for (const [args, why] of [[['--good', commits[4], '--bad', 'main'], /--good .* fails the checks/], [['--good', commits[0], '--bad', commits[2]], /--bad .* passes the checks/]]) {
    const r = bisect(...args);
    assert.equal(r.status, 1);
    assert.match(r.stderr, why);
    kept();
  }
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

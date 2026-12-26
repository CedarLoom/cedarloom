import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { clonedRepo, gitAt, plainJob } from '../../shared/test/git-repo.mts';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = realpathSync(mkdtempSync(join(tmpdir(), 'watcher-salvage-')));
const state = join(root, 'state');
process.env['XDG_STATE_HOME'] = state;
process.env['CLAUDE_CODE_TMPDIR'] = join(root, 'scratch');
const dir = join(state, 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
mkdirSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom'), { recursive: true });
writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ daysKept: 7 }));

const clone = clonedRepo(root);
const days = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
// gh: pull request #7 merged 10 days ago, #8 two days ago, the default branch main without a config, and the merged ones merged.json lists, if any; any other call fails, as for a repository it cannot read.
const bin = join(root, 'bin');
mkdirSync(bin);
writeFileSync(join(bin, 'gh'), `#!/bin/sh
case "$*" in
  "pr view 7 -R o/r --json number,"*) echo '{"number":7,"state":"MERGED","author":{"login":"me"},"body":"","headRefName":"feat/7-x","headRefOid":"a1","baseRefName":"main","isDraft":false,"isCrossRepository":false,"labels":[],"mergeStateStatus":"UNKNOWN","autoMergeRequest":null,"createdAt":"2026-12-01T00:00:00Z","closedAt":"${days(10)}","mergedAt":"${days(10)}","mergeCommit":null}' ;;
  "pr view 8 -R o/r --json number,"*) echo '{"number":8,"state":"MERGED","author":{"login":"me"},"body":"","headRefName":"feat/8-x","headRefOid":"a1","baseRefName":"main","isDraft":false,"isCrossRepository":false,"labels":[],"mergeStateStatus":"UNKNOWN","autoMergeRequest":null,"createdAt":"2026-12-01T00:00:00Z","closedAt":"${days(2)}","mergedAt":"${days(2)}","mergeCommit":null}' ;;
  *defaultBranchRef*) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main","target":{"oid":"1111111111111111111111111111111111111111","statusCheckRollup":null,"history":{"nodes":[]}}}}}}' ;;
  "pr list -R o/r --state merged "*) /bin/cat '${root}/merged.json' ;;
  *) exit 1 ;;
esac
`, { mode: 0o755 });
// gh, git, ps (which the plain provider reads a worker's start time with on macOS) and the test setup's container engines, which
// list none.
const git = ['/usr/bin/git', '/usr/local/bin/git', '/opt/homebrew/bin/git'].find((p) => existsSync(p));
process.env['PATH'] = [bin, join(process.env['TMPDIR']!, 'engines'), dirname(git!), '/bin'].join(':');
const { cleanup } = await import('../src/poll/daily-cleanup.mts');

test('watcher cleanup: ended job frees disk: the daily cleanup salvages a built-in provider\'s worker of a pull request merged daysKept days ago, and keeps one merged two days ago untouched', async () => {
  const job = (pr: number) => {
    const { id, worktree } = plainJob(state, clone);
    writeFileSync(join(worktree, 'notes.txt'), `work of #${pr}\n`);
    return { record: { job: id, sessionProvider: 'plain', repo: 'o/r', branch: `feat/${pr}`, pr, closed: true, handled: true, started: days(30) }, worktree };
  };
  const old = job(7), young = job(8);
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([old.record, young.record]));
  await cleanup([['o/r', clone]], 7, false, null, 'daily');
  assert.equal(existsSync(old.worktree), false);
  assert.equal(readFileSync(join(state, 'cedarloom', 'salvage', old.record.job, 'changes.diff'), 'utf8').includes('+work of #7'), true);
  assert.equal(existsSync(young.worktree), true);
  assert.deepEqual(readdirSync(join(state, 'cedarloom', 'salvage')), [old.record.job]);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8')), [young.record]);
});

test('watcher cleanup: a worktree of its own whose folder is gone is forgotten and its merged branch deleted, while git keeps every other one it cannot see, as on a disk that is not mounted; a watcher that is not the installed service\'s deletes no branch of the clone', async () => {
  const at = gitAt(clone), head = String(at('rev-parse', 'origin/HEAD')).trim();
  const own = join(state, 'cedarloom', 'watcher', 'flow-worktrees', 'flow-1'), beside = `${clone}.worktrees/slot-9`, disk = join(root, 'disk'), other = join(disk, 'other');
  for (const [branch, path] of [['feat/21-own', own], ['feat/22-beside', beside], ['feat/23-other', other]] as const) at('worktree', 'add', '-q', '-b', branch, path, 'origin/HEAD');
  at('remote', 'set-url', 'origin', 'https://github.com/o/r.git');
  writeFileSync(join(other, 'staged.txt'), 'staged\n');
  gitAt(other)('add', 'staged.txt');
  writeFileSync(join(root, 'merged.json'), JSON.stringify(['feat/21-own', 'feat/22-beside', 'feat/23-other'].map((headRefName, i) => ({ number: 21 + i, state: 'MERGED', author: { login: 'me' }, body: '', headRefName, headRefOid: head, baseRefName: 'main', isDraft: false, isCrossRepository: false, labels: [], createdAt: days(20), closedAt: days(10), mergedAt: days(10), mergeCommit: null }))));
  writeFileSync(join(dir, 'jobs.json'), '[]');
  for (const path of [own, beside]) rmSync(path, { recursive: true });
  renameSync(disk, join(root, 'unmounted'));
  await cleanup([['o/r', clone]], 7, false, null, 'daily');
  assert.deepEqual(String(at('for-each-ref', '--format=%(refname:lstrip=2)', 'refs/heads/feat')).trim().split('\n'), ['feat/21-own', 'feat/22-beside', 'feat/23-other']);
  writeFileSync(join(dir, 'cedarloom-watcher.service'), `[Service]\nWorkingDirectory=${dir}\n`);
  await cleanup([['o/r', clone]], 7, false, null, 'daily');
  assert.deepEqual(String(at('for-each-ref', '--format=%(refname:lstrip=2)', 'refs/heads/feat')).trim().split('\n'), ['feat/23-other']);
  renameSync(join(root, 'unmounted'), disk);
  assert.equal(String(gitAt(other)('status', '--porcelain')).trim(), 'A  staged.txt');
});

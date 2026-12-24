import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { clonedRepo, plainJob } from '../../shared/test/git-repo.mts';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = realpathSync(mkdtempSync(join(tmpdir(), 'watcher-salvage-')));
const state = join(root, 'state');
process.env['XDG_STATE_HOME'] = state;
const dir = join(state, 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
mkdirSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom'), { recursive: true });
writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ daysKept: 7 }));

const clone = clonedRepo(root);
const days = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
// gh: pull request #7 merged 10 days ago, #8 two days ago; any other call fails, as for a repository it cannot read.
const bin = join(root, 'bin');
mkdirSync(bin);
writeFileSync(join(bin, 'gh'), `#!/bin/sh
case "$*" in
  "pr view 7 -R o/r --json number,"*) echo '{"number":7,"state":"MERGED","author":{"login":"me"},"body":"","headRefName":"feat/7-x","headRefOid":"a1","baseRefName":"main","isDraft":false,"isCrossRepository":false,"labels":[],"mergeStateStatus":"UNKNOWN","autoMergeRequest":null,"createdAt":"2026-12-01T00:00:00Z","closedAt":"${days(10)}","mergedAt":"${days(10)}","mergeCommit":null}' ;;
  "pr view 8 -R o/r --json number,"*) echo '{"number":8,"state":"MERGED","author":{"login":"me"},"body":"","headRefName":"feat/8-x","headRefOid":"a1","baseRefName":"main","isDraft":false,"isCrossRepository":false,"labels":[],"mergeStateStatus":"UNKNOWN","autoMergeRequest":null,"createdAt":"2026-12-01T00:00:00Z","closedAt":"${days(2)}","mergedAt":"${days(2)}","mergeCommit":null}' ;;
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

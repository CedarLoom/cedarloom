import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setup } from './fixtures.mts';

test('cli: clean dry run lists each job folder the cleanup covers with its verdict and reason, and changes nothing', () => {
  const { home, cli } = setup('{}');
  const git = (dir: string, ...args: string[]) => { const out = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' }); assert.equal(out.status, 0, out.stderr); return out.stdout; };
  const seed = join(home, 'seed');
  mkdirSync(seed);
  git(seed, 'init', '-q', '-b', 'main');
  writeFileSync(join(seed, 'README.md'), '# P\n');
  git(seed, 'add', '-A');
  git(seed, '-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'init');
  const clone = join(home, 'clone');
  git(home, 'clone', '-q', seed, clone);
  const day = 86_400_000, closedAt = new Date(Date.now() - 2 * day).toISOString();
  // Two ended plain jobs of merged pull requests, started 10 days ago: #7's worktree is clean, #8's holds an untracked file.
  const job = (id: string, pr: number) => {
    const worktree = join(home, 'clone.worktrees', `wt-${pr}`);
    git(clone, 'worktree', 'add', '-q', '--detach', worktree, 'origin/HEAD');
    mkdirSync(join(home, 'state', 'cedarloom', 'session', 'plain', id), { recursive: true });
    writeFileSync(join(home, 'state', 'cedarloom', 'session', 'plain', id, 'job.json'), JSON.stringify({ job: id, pid: 2 ** 22 + 1, started: 'never', repo: clone, worktree, gitDir: git(worktree, 'rev-parse', '--absolute-git-dir').trim(), branch: `feat/${pr}`, agent: 'claude' }));
    return { job: id, sessionProvider: 'plain', repo: 'acme/app', branch: `feat/${pr}`, pr, closed: true, handled: true, started: new Date(Date.now() - 10 * day - 60_000).toISOString() };
  };
  const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'] as const;
  mkdirSync(join(home, 'state', 'cedarloom', 'watcher'), { recursive: true });
  writeFileSync(join(home, 'state', 'cedarloom', 'watcher', 'jobs.json'), JSON.stringify([job(ids[0], 7), job(ids[1], 8)]));
  writeFileSync(join(home, 'clone.worktrees', 'wt-8', 'notes.txt'), 'mine\n');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\ncase "$*" in\n  "pr view "?" -R acme/app --json number,"*) echo '{"number":7,"state":"MERGED","author":{"login":"me"},"body":"","headRefName":"feat/7","headRefOid":"a1","baseRefName":"main","isDraft":false,"isCrossRepository":false,"labels":[],"mergeStateStatus":"UNKNOWN","autoMergeRequest":null,"createdAt":"${closedAt}","closedAt":"${closedAt}","mergedAt":"${closedAt}","mergeCommit":null}' ;;\n  *) exit 1 ;;\nesac\n`, { mode: 0o755 });
  const out = cli.env({ PATH: `${bin}:${process.env['PATH']}` })('clean', '--dry-run', '--json');
  assert.equal(out.status, 0, out.stderr);
  const { rows } = JSON.parse(out.stdout);
  assert.ok(rows.every((r: { bytes: number }) => r.bytes > 0), out.stdout);
  const salvageFrom = new Date(Date.parse(closedAt) + 7 * day).toISOString().slice(0, 10);
  assert.deepEqual(rows.map((r: object) => ({ ...r, bytes: undefined, reason: undefined })), [
    { job: ids[0], repo: 'acme/app', pr: 7, age: 10, bytes: undefined, verdict: 'remove', reason: undefined },
    { job: ids[1], repo: 'acme/app', pr: 8, age: 10, bytes: undefined, verdict: 'keep', reason: undefined },
  ]);
  assert.match(rows[1].reason, new RegExp(salvageFrom));
  assert.equal(existsSync(join(home, 'clone.worktrees', 'wt-7')), true);
  assert.equal(readFileSync(join(home, 'clone.worktrees', 'wt-8', 'notes.txt'), 'utf8'), 'mine\n');
  assert.equal(existsSync(join(home, 'state', 'cedarloom', 'salvage')), false);
  assert.deepEqual(readdirSync(join(home, 'state', 'cedarloom', 'session', 'plain')).sort(), ids);
});

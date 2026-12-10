import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { writeJson } from '../pipeline/job.mts';
import { runJob } from '../pipeline/run.mts';
import { initRepo } from './git-repo.mjs';

const WORKTREE = fileURLToPath(new URL('../pipeline/worktree.mts', import.meta.url));

// A job folder for issue 12 of acme/app, with the job.json and issue.json fields given.
function job(root, name, fields = {}, issue) {
  const folder = join(root, name);
  mkdirSync(folder);
  writeFileSync(join(folder, 'job.json'), JSON.stringify({ repo: 'acme/app', issue: 12, clone: join(root, 'clone'), ...fields }));
  if (issue) writeFileSync(join(folder, 'issue.json'), JSON.stringify(issue));
  return folder;
}

// Step scripts that print what they are given, one per name.
function steps(root, scripts) {
  const dir = join(root, 'steps');
  mkdirSync(dir);
  for (const [name, body] of Object.entries(scripts)) writeFileSync(join(dir, `${name}.mts`), body);
  return dir;
}

test('pipeline: two jobs that each write findings.json keep 2 files', () => {
  const root = mkdtempSync(join(tmpdir(), 'pipeline-'));
  const one = job(root, 'one'), two = job(root, 'two');
  writeJson(one, 'findings.json', { job: 'one' });
  writeJson(two, 'findings.json', { job: 'two' });
  assert.deepEqual([one, two].map((f) => JSON.parse(readFileSync(join(f, 'findings.json'), 'utf8')).job), ['one', 'two']);
});

test('pipeline: a step printing not json gives needs-owner, and the job folder holds its log tail', () => {
  const root = mkdtempSync(join(tmpdir(), 'pipeline-'));
  const folder = job(root, 'job');
  const dir = steps(root, { bad: "for (let i = 1; i <= 70; i++) console.error(`line ${i}`);\nconsole.log('not json');\n", after: "console.log('{\"kind\":\"done\"}');\n" });
  const outcome = runJob(folder, ['bad', 'after'], dir);
  assert.deepEqual(outcome, { kind: 'needs-owner', reason: 'the bad step printed no outcome; its last 60 log lines are in bad.log' });
  const tail = readFileSync(join(folder, 'bad.log'), 'utf8').trimEnd().split('\n');
  assert.deepEqual([tail.length, tail[0], tail.at(-1)], [60, 'line 12', 'not json']);
  assert.deepEqual(readFileSync(join(folder, 'steps.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l).step), ['bad']);
  assert.equal(JSON.parse(readFileSync(join(folder, 'job.json'), 'utf8')).step, undefined);
});

test('pipeline: a resumed job runs the steps after its last finished one and records each', () => {
  const root = mkdtempSync(join(tmpdir(), 'pipeline-'));
  const folder = job(root, 'job', { step: 'issue' });
  const dir = steps(root, { issue: "console.log('not json');\n", worktree: "console.log('{\"kind\":\"done\"}');\n" });
  assert.deepEqual(runJob(folder, ['issue', 'worktree'], dir), { kind: 'done' });
  assert.equal(JSON.parse(readFileSync(join(folder, 'job.json'), 'utf8')).step, 'worktree');
  assert.deepEqual(readFileSync(join(folder, 'steps.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).map(({ step, kind }) => [step, kind]), [['worktree', 'done']]);
});

// A clone whose origin is a bare repository holding main; the job's issue asks for branch feat/12-x on main.
function cloned() {
  const root = mkdtempSync(join(tmpdir(), 'pipeline-'));
  const origin = join(root, 'origin.git'), seed = join(root, 'seed');
  mkdirSync(seed);
  const git = initRepo(seed);
  git('clone', '-q', '--bare', seed, origin);
  execFileSync('git', ['clone', '-q', origin, join(root, 'clone')]);
  const folder = job(root, 'job', {}, { branch: 'feat/12-x', base: 'main' });
  const at = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
  const run = () => spawnSync(process.execPath, [WORKTREE, folder], { encoding: 'utf8' });
  return { root, folder, at, run, main: at(seed, 'rev-parse', 'HEAD') };
}

test('pipeline: the worktree step adds the branch from the default branch, and leaves a worktree already at the branch\'s head', () => {
  const { root, folder, at, run, main } = cloned();
  assert.equal(run().stdout.trim(), '{"kind":"done"}');
  const worktree = join(folder, 'worktree');
  assert.deepEqual([at(worktree, 'branch', '--show-current'), at(worktree, 'rev-parse', 'HEAD')], ['feat/12-x', main]);
  // A commit of a resumed job, then the step again: the worktree keeps it.
  writeFileSync(join(worktree, 'work.txt'), 'abc\n');
  at(worktree, 'add', 'work.txt');
  at(worktree, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'abc');
  const abc = at(worktree, 'rev-parse', 'HEAD');
  assert.equal(run().stdout.trim(), '{"kind":"done"}');
  assert.deepEqual([at(worktree, 'branch', '--show-current'), at(worktree, 'rev-parse', 'HEAD'), readdirSync(join(root, 'clone')).includes('work.txt')], ['feat/12-x', abc, false]);
});

test('pipeline: a worktree on another branch gives needs-owner', () => {
  const { root, folder, at, run } = cloned();
  at(join(root, 'clone'), 'worktree', 'add', '-q', '-b', 'other', join(folder, 'worktree'));
  assert.deepEqual(JSON.parse(run().stdout), { kind: 'needs-owner', reason: 'the worktree is on other, not on feat/12-x' });
});

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { stagedSkills } from './bundled.mjs';
import { initRepo } from './git-repo.mjs';

const SCRIPT = fileURLToPath(new URL('../monitor/mishap.mts', import.meta.url));
// The detectors record, and the log is read, through the skills script.
const SKILLS = stagedSkills();
const LOG = join(SKILLS, 'skills', 'kaizen', 'scripts', 'mishap.mts');

test('mishap detect: the detectors record three failed ends in a row of one agent and model, one job red on three pull requests within 7 days and held starts of no reason class, each once under its own date', () => {
  const root = mkdtempSync(join(tmpdir(), 'mishap-'));
  const env = { ...process.env, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config'), CEDARLOOM_SKILLS_DIR: SKILLS };
  const watcher = join(root, 'state', 'cedarloom', 'watcher');
  mkdirSync(watcher, { recursive: true });
  // The state folder lies below a clone, as with a dotfiles repository at home: the Seen lines still name no repository.
  initRepo(root)('remote', 'add', 'origin', 'git@github.com:acme/dotfiles.git');
  const end = (at, agent, model, outcome, issue) => JSON.stringify({ event: 'ended', at, repo: 'o/r', issue, pr: null, agent, model, outcome });
  // gemini fails three times in a row; claude's row of failures breaks at a done end.
  writeFileSync(join(watcher, 'tasks.jsonl'), [
    end('2026-11-01T01:00:00.000Z', 'gemini', 'g-pro', 'failed', 1),
    end('2026-11-01T02:00:00.000Z', 'claude', 'opus', 'failed', 4),
    end('2026-11-01T03:00:00.000Z', 'gemini', 'g-pro', 'failed', 2),
    end('2026-11-01T04:00:00.000Z', 'claude', 'opus', 'failed', 5),
    end('2026-11-01T05:00:00.000Z', 'claude', 'opus', null, 6),
    end('2026-11-02T01:00:00.000Z', 'claude', 'opus', 'failed', 7),
    end('2026-11-02T03:00:00.000Z', 'gemini', 'g-pro', 'failed', 3),
  ].join('\n') + '\n');
  // The matrix job test (ubuntu, 22) is red on #1, #2 and #3 within 6 days, lint and test (macos, 22) on #1 alone; two of three held
  // starts fit no reason class.
  writeFileSync(join(watcher, 'watcher.log'), [
    '2026-11-03T10:00:00.000Z info o/r#1: follow-up 1 started: CI red: lint, test (macos, 22), test (ubuntu, 22)',
    '2026-11-04T10:00:00.000Z info o/r#1: follow-up 2 started: CI red: test (ubuntu, 22)',
    '2026-11-05T10:00:00.000Z info o/r#2: wait: o/r is paused, no follow-up for CI red: test (ubuntu, 22); a merge conflict with main',
    '2026-11-06T08:00:00.000Z info o/r#7: not picked: something new',
    '2026-11-06T09:00:00.000Z info o/r#8: not picked: o/r is paused',
    '2026-11-06T09:30:00.000Z info o/r#9: held: a reason nobody knows',
    '2026-11-09T10:00:00.000Z info o/r#3: follow-up 1 started: CI red: test (ubuntu, 22)',
  ].join('\n') + '\n');
  const run = (...args) => {
    const r = spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  run('detect');
  // A second run finds nothing new since the first, and a run without the mark, as after a run that failed before writing it, records
  // nothing twice.
  run('detect');
  rmSync(join(watcher, 'mishaps-detected'));
  run('detect');
  assert.deepEqual(JSON.parse(spawnSync(process.execPath, [LOG, 'list', '--json'], { env, encoding: 'utf8' }).stdout).causes, [
    { slug: 'ci-job-red-on-three-pull-requests', kind: 'failure', status: 'new', status_date: null, seen: ['2026-11-09'], places: [{ date: '2026-11-09', repo: null }] },
    { slug: 'start-held-for-reason-other', kind: 'rule blocked work', status: 'new', status_date: null, seen: ['2026-11-06'], places: [{ date: '2026-11-06', repo: null }] },
    { slug: 'worker-ends-failed', kind: 'failure', status: 'new', status_date: null, seen: ['2026-11-02'], places: [{ date: '2026-11-02', repo: null }] },
  ]);
});

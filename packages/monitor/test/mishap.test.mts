import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { SKILLS } from '../../shared/test/bundled.mts';
import { reasonOf } from '../../watcher/src/starts.mts';

const SCRIPT = fileURLToPath(new URL('../src/mishap.mts', import.meta.url));
// The log's one writer, the kaizen skill's own script.
const LOG = join(SKILLS, 'skills', 'kaizen', 'scripts', 'mishap.mts');

test('mishap detect: the detectors record three failed ends in a row of one agent and model, one job red on three pull requests within 7 days and held starts of no reason class, each once under its own date', () => {
  const root = mkdtempSync(join(tmpdir(), 'mishap-'));
  const env = { ...process.env, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config'), CEDARLOOM_SKILLS_DIR: SKILLS };
  const watcher = join(root, 'state', 'cedarloom', 'watcher');
  mkdirSync(watcher, { recursive: true });
  const end = (at: string, agent: string, model: string, outcome: string | null, issue: number) => JSON.stringify({ event: 'ended', at, repo: 'o/r', issue, pr: null, agent, model, outcome });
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
    '2026-11-03T10:00:00.000Z info o/r#1: follow-up 1 started: CI red: check, lint, test (macos, 22), test (ubuntu, 22)',
    '2026-11-04T10:00:00.000Z info o/r#1: follow-up 2 started: CI red: test (ubuntu, 22)',
    '2026-11-05T10:00:00.000Z info o/r#2: wait: the repository is in work mode watch, no follow-up for CI red: check, test (ubuntu, 22); a merge conflict with main',
    '2026-11-06T08:00:00.000Z info o/r#7: not picked: something new',
    '2026-11-06T09:00:00.000Z info o/r#8: not picked: the repository is in work mode watch',
    '2026-11-06T09:30:00.000Z info o/r#9: held: a reason nobody knows',
    '2026-11-09T10:00:00.000Z info o/r#3: follow-up 1 started: CI red: check, test (ubuntu, 22)',
    // The hold the day before the follow-up names no pictures; the follow-up's own line does, and its day counts.
    ...[4, 5, 6].flatMap((n) => [
      `2026-11-09T1${n}:00:00.000Z info o/r#${n}: follow-up held: worker cap, waits with CI red: app-e2e (1), check`,
      `2026-11-10T1${n}:30:00.000Z info o/r#${n}: follow-up 1 started: CI red: app-e2e (1), check; pictures only: app-e2e (1)`,
    ]),
    '2026-11-10T20:00:00.000Z info queue o/x#1: held: o/x is not watched and not in providers.issueMap',
  ].join('\n') + '\n');
  const run = (script: string, ...args: string[]) => {
    const r = spawnSync(process.execPath, [script, ...args], { env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  // Without the skills nothing is recorded and no mark is kept, so the next run still finds it all.
  const refused = spawnSync(process.execPath, [SCRIPT, 'detect'], { env: { ...env, CEDARLOOM_SKILLS_DIR: join(root, 'absent') }, encoding: 'utf8' });
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /install the cedarloom-skills plugin/);
  assert.equal(existsSync(join(watcher, 'mishaps-detected')), false);
  run(SCRIPT, 'detect');
  // A second run finds nothing new since the first, and a run without the mark, as after a run that failed before writing it, records
  // nothing twice.
  run(SCRIPT, 'detect');
  rmSync(join(watcher, 'mishaps-detected'));
  run(SCRIPT, 'detect');
  const folder = run(LOG, 'list').split('\n')[0]!.replace(/^folder: /, '');
  const seen = (slug: string) => readFileSync(join(folder, `${slug}.md`), 'utf8').split('\n').filter((l) => l.startsWith('- 2026-'));
  assert.deepEqual(seen('ci-job-red-on-three-pull-requests').map((l) => l.slice(l.indexOf(': ') + 2)), ['test (ubuntu, 22) red on #1, #2, #3']);
  assert.match(seen('ci-pictures-changed-on-three-pull-requests').join(), /app-e2e \(1\) red on #4, #5, #6/);
  assert.match(seen('start-held-for-reason-other').join(), /other: 2,/);
  // The health checks of this machine are no part of what the fixture state says.
  assert.deepEqual(JSON.parse(run(LOG, 'list', '--json')).causes.filter((c: { slug: string }) => !c.slug.startsWith('health-')), [
    { slug: 'ci-job-red-on-three-pull-requests', kind: 'failure', status: 'new', status_date: null, seen: ['2026-11-09'], places: [{ date: '2026-11-09', repo: null }] },
    { slug: 'ci-pictures-changed-on-three-pull-requests', kind: 'failure', status: 'new', status_date: null, seen: ['2026-11-10'], places: [{ date: '2026-11-10', repo: null }] },
    { slug: 'start-held-for-reason-other', kind: 'rule blocked work', status: 'new', status_date: null, seen: ['2026-11-06'], places: [{ date: '2026-11-06', repo: null }] },
    { slug: 'worker-ends-failed', kind: 'failure', status: 'new', status_date: null, seen: ['2026-11-02'], places: [{ date: '2026-11-02', repo: null }] },
  ]);
});

test('health mishap once: a failing health check records one mishap a day however often detect reads it', () => {
  const root = mkdtempSync(join(tmpdir(), 'mishap-'));
  const env = { ...process.env, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config'), CEDARLOOM_SKILLS_DIR: SKILLS };
  mkdirSync(join(root, 'state', 'cedarloom', 'watcher'), { recursive: true });
  const run = (script: string, ...args: string[]) => {
    const r = spawnSync(process.execPath, [script, ...args], { env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  // No watcher runs in this state, so its watcher-alive check fails, and six errors of one line fail log-errors over its limit of 5.
  writeFileSync(join(root, 'state', 'cedarloom', 'watcher', 'watcher.log'), Array.from({ length: 6 }, () => `${new Date().toISOString()} error poll failed: boom\n`).join(''));
  const day = () => new Date().toISOString().slice(0, 10);
  const first = day();
  for (let i = 0; i < 3; i++) run(SCRIPT, 'detect');
  // The mark of the first run would hide none of it: a run without the mark reads every check again.
  rmSync(join(root, 'state', 'cedarloom', 'watcher', 'mishaps-detected'));
  run(SCRIPT, 'detect');
  const cause = JSON.parse(run(LOG, 'list', '--json')).causes.find((c: { slug: string }) => c.slug === 'health-watcher-alive');
  // One line per day: two days only if the runs crossed UTC midnight.
  assert.deepEqual([cause.kind, cause.status, cause.seen], ['failure', 'new', [...new Set([first, day()])]]);
  const finding = readFileSync(join(run(LOG, 'list').split('\n')[0]!.replace(/^folder: /, ''), 'health-log-errors.md'), 'utf8');
  assert.match(finding, /^The health check log-errors of the bugs area was warn at 6 against /m);
});

test('mishap detect: a gate below its floor, a push the merge queue refused and a fix elsewhere have their own class, other shows its raw reason', () => {
  const root = mkdtempSync(join(tmpdir(), 'mishap-'));
  const env = { ...process.env, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config'), CEDARLOOM_SKILLS_DIR: SKILLS };
  const watcher = join(root, 'state', 'cedarloom', 'watcher');
  mkdirSync(watcher, { recursive: true });
  const texts = [
    'gate.mjs --risk high refuses: risk high is below the floor critical: the branch changes sensitivePaths a.mts',
    'The push was refused: the pull request is in the merge queue, and queued branches cannot be updated.',
    'The failure is not from this pull request. Another session has claimed the fix in #3514.',
    'The spec names a file that does not exist.',
  ];
  // Each agent's row of three ends in one of the texts, as the watcher classes it.
  writeFileSync(join(watcher, 'tasks.jsonl'), texts.flatMap((text, i) => [1, 2, 3].map((n) => JSON.stringify({ event: 'ended', at: `2026-11-0${i + 1}T0${n}:00:00.000Z`, repo: 'o/r', issue: n, pr: null, agent: `a${i}`, model: 'm', outcome: 'failed', reason: reasonOf({}, 'failed', { status: 'failed', result: { reason: text, question: null } }) }))).join('\n') + '\n');
  const run = (script: string, ...args: string[]) => {
    const r = spawnSync(process.execPath, [script, ...args], { env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  run(SCRIPT, 'detect');
  const log = readFileSync(join(run(LOG, 'list').split('\n')[0]!.replace(/^folder: /, ''), 'worker-ends-failed.md'), 'utf8');
  assert.deepEqual([...log.matchAll(/^- 2026-.*03:00Z, ([a-z ]+)/gm)].map((m) => m[1]), ['gate floor', 'merge queue', 'fixed elsewhere', 'other']);
  assert.match(log, /other: The spec names a file/);
});

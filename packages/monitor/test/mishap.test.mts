import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { startTime } from '@cedarloom/shared/lock';
import { initRepo } from '../../shared/test/git-repo.mts';

const SCRIPT = fileURLToPath(new URL('../src/mishap.mts', import.meta.url));

test('mishap add: a new cause writes its file, the same slug again appends a Seen line instead of a second file', () => {
  const root = mkdtempSync(join(tmpdir(), 'mishap-'));
  const env = { ...process.env, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config') };
  const add = (who: string, cost: string) => {
    const r = spawnSync(process.execPath, [SCRIPT, 'add', '--slug', 'guard-refuses-heredoc', '--kind', 'rule blocked work', '--cost', cost, '--who', who, '--text', 'The guard refused a heredoc.'], { cwd: root, env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  };
  add('builder in repo a', '3 retries');
  add('reviewer in repo b', '10 minutes');
  const folder = join(root, 'state', 'cedarloom', 'mishaps');
  assert.deepEqual(readdirSync(folder), ['guard-refuses-heredoc.md']);
  const text = readFileSync(join(folder, 'guard-refuses-heredoc.md'), 'utf8');
  const date = new Date().toISOString().slice(0, 10);
  assert.equal(text, `# Guard refuses heredoc

- When: ${date}
- Who: builder in repo a
- Kind: rule blocked work
- Cost: 3 retries
- Status: new

The guard refused a heredoc.

## Seen
- ${date} builder in repo a: 3 retries
- ${date} reviewer in repo b: 10 minutes
`);
});

test('mishap places: a cause seen twice in a repository and once machine-wide lists each Seen line with its repository', () => {
  const root = mkdtempSync(join(tmpdir(), 'mishap-'));
  const env = { ...process.env, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config'), GH_HOST: '' };
  const clone = join(root, 'clone');
  mkdirSync(join(clone, 'src'), { recursive: true });
  initRepo(clone)('remote', 'add', 'origin', 'git@github.com:acme/widget.git');
  const run = (cwd: string, ...args: string[]) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd, env, encoding: 'utf8' });
  const add = (cwd: string, ...extra: string[]) => {
    const r = run(cwd, 'add', '--slug', 'flaky-test', '--kind', 'failure', '--cost', '1 retry', '--who', 'builder', '--text', 'A test failed.', ...extra);
    assert.equal(r.status, 0, r.stderr);
  };
  // The clone's origin by default, from a folder below its top; none outside a clone; --repo names one anywhere, listed in lower case.
  add(join(clone, 'src'));
  add(root);
  add(root, '--repo', 'Acme/Widget');
  for (const wrong of [['--repo', 'acme/widget/x/y'], ['--who', '[acme/other] builder']]) {
    const refused = run(root, 'add', '--slug', 'flaky-test', '--cost', '1 retry', '--who', 'builder', ...wrong);
    assert.equal(refused.status, 1, wrong.join(' '));
  }
  const date = new Date().toISOString().slice(0, 10);
  const [cause] = JSON.parse(run(root, 'list', '--json').stdout).causes;
  assert.deepEqual(cause.seen, [date, date, date]);
  assert.deepEqual(cause.places, [{ date, repo: 'acme/widget' }, { date, repo: null }, { date, repo: 'acme/widget' }]);
});

// A mishap folder with a cause accepted 40 days ago (UTC), seen 4 times in the 28 days up to that day and never since, and a new cause.
function listJson() {
  const root = mkdtempSync(join(tmpdir(), 'mishap-'));
  const folder = join(root, 'state', 'cedarloom', 'mishaps');
  mkdirSync(folder, { recursive: true });
  // Each date once, so the expected values match the fixture even across UTC midnight.
  const dates = Object.fromEntries([67, 60, 50, 40, 3].map((n) => [n, new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10)]));
  const ago = (days: number) => dates[days];
  const seen = (days: number[]) => days.map((d) => `- ${ago(d)} SECRET-WHO: SECRET-COST`).join('\n');
  writeFileSync(join(folder, 'guard-refuses-heredoc.md'), `# Guard refuses heredoc\n\n- When: ${ago(67)}\n- Who: SECRET-WHO\n- Kind: rule blocked work\n- Cost: SECRET-COST\n- Status: accepted ${ago(40)}\n\nSECRET-TEXT\n\n## Seen\n${seen([67, 60, 50, 40])}\n`);
  writeFileSync(join(folder, 'flaky-test.md'), `# Flaky test\n\n- When: ${ago(3)}\n- Who: SECRET-WHO\n- Kind: failure\n- Cost: SECRET-COST\n- Status: new\n\nSECRET-TEXT\n\n## Seen\n${seen([3])}\n`);
  const r = spawnSync(process.execPath, [SCRIPT, 'list', '--json'], { env: { ...process.env, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config') }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return { stdout: r.stdout, ago };
}

test('mishap list --json: an accepted cause seen 4 times in the 28 days up to its status date and never after gives 1 and 0 per week', () => {
  const { stdout, ago } = listJson();
  assert.deepEqual(JSON.parse(stdout), {
    schema_version: 1,
    causes: [
      { slug: 'guard-refuses-heredoc', kind: 'rule blocked work', status: 'accepted', status_date: ago(40), seen: [ago(67), ago(60), ago(50), ago(40)], places: [67, 60, 50, 40].map((d) => ({ date: ago(d), repo: null })), seen_per_week_before: 1, seen_per_week_after: 0 },
      { slug: 'flaky-test', kind: 'failure', status: 'new', status_date: null, seen: [ago(3)], places: [{ date: ago(3), repo: null }] },
    ],
  });
});

test('mishap list --json: the output holds only allowlisted keys and never the text, cost or who of a cause', () => {
  const { stdout } = listJson();
  assert.doesNotMatch(stdout, /SECRET/);
  const allowed = ['schema_version', 'causes', 'slug', 'kind', 'status', 'status_date', 'seen', 'places', 'date', 'repo', 'seen_per_week_before', 'seen_per_week_after'];
  const keys = (value: unknown): string[] => (Array.isArray(value) ? value.flatMap(keys) : value && typeof value === 'object' ? Object.entries(value).flatMap(([k, v]) => [k, ...keys(v)]) : []);
  assert.deepEqual([...new Set(keys(JSON.parse(stdout)))].filter((k) => !allowed.includes(k)), []);
});

test('mishap top and status: top ranks by Seen and filters by status; status rewrites only the Status line, done keeping the accepted date', () => {
  const root = mkdtempSync(join(tmpdir(), 'mishap-'));
  const folder = join(root, 'state', 'cedarloom', 'mishaps');
  mkdirSync(folder, { recursive: true });
  const cause = (status: string, seen: number) => `# A cause\n\n- Kind: failure\n- Status: ${status}\n\nText.\n\n## Seen\n${Array.from({ length: seen }, (_, i) => `- 2026-11-0${i + 1} builder: 1 retry\n`).join('')}`;
  const files = { 'flaky-test': cause('new', 3), 'slow-ci': cause('accepted 2026-11-01', 5), 'stale-docs': cause('proposed 2026-11-02', 2), 'lost-branch': cause('new', 1) };
  for (const [slug, text] of Object.entries(files)) writeFileSync(join(folder, `${slug}.md`), text);
  const run = (...args: string[]) => spawnSync(process.execPath, [SCRIPT, ...args], { env: { ...process.env, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config') }, encoding: 'utf8' });
  const out = (...args: string[]) => {
    const r = run(...args);
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  assert.equal(out('top', '2', '--status', 'new,proposed'), `folder: ${folder}\n3 flaky-test (new)\n2 stale-docs (proposed 2026-11-02)\n`);
  assert.equal(out('top', '2'), `folder: ${folder}\n5 slow-ci (accepted 2026-11-01)\n3 flaky-test (new)\n`);
  const today = new Date().toISOString().slice(0, 10);
  out('status', 'flaky-test', 'accepted');
  assert.equal(readFileSync(join(folder, 'flaky-test.md'), 'utf8'), files['flaky-test'].replace('- Status: new\n', `- Status: accepted ${today}\n`));
  out('status', 'slow-ci', 'done');
  assert.equal(readFileSync(join(folder, 'slow-ci.md'), 'utf8'), files['slow-ci'].replace('- Status: accepted 2026-11-01\n', '- Status: done 2026-11-01\n'));
  for (const args of [['status', 'lost-branch', 'done'], ['status', 'no-such-cause', 'accepted'], ['status', 'lost-branch', 'maybe'], ['status', 'lost-branch'], ['top', '0'], ['top', '2', '--status', 'open']]) {
    const r = run(...args);
    assert.equal(r.status, 1, args.join(' '));
    assert.match(r.stderr, /^mishap: /, args.join(' '));
  }
  assert.equal(readFileSync(join(folder, 'lost-branch.md'), 'utf8'), files['lost-branch']);
  assert.deepEqual(readdirSync(folder).sort(), ['flaky-test.md', 'lost-branch.md', 'slow-ci.md', 'stale-docs.md']);
});

test('mishap lock: add and status wait while the cause file is locked, then both writes stay; a lock whose holder no longer runs is taken over', async () => {
  const root = mkdtempSync(join(tmpdir(), 'mishap-'));
  const folder = join(root, 'state', 'cedarloom', 'mishaps');
  mkdirSync(folder, { recursive: true });
  const file = join(folder, 'flaky-test.md');
  const before = '# Flaky test\n\n- Kind: failure\n- Status: new\n\nText.\n\n## Seen\n- 2026-11-01 builder: 1 retry\n';
  writeFileSync(file, before);
  const env = { ...process.env, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config') };
  const run = (...args: string[]) => new Promise<{ status: number | null; stderr: string }>((done) => {
    const child = spawn(process.execPath, [SCRIPT, ...args], { cwd: root, env, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('close', (status) => done({ status, stderr }));
  });
  // Another run holds the cause: both runs wait, and the file stays as it was.
  // This process is the live holder: its pid and start time, as packages/shared/src/lock.mts writes them.
  writeFileSync(`${file}.lock`, `${process.pid}\n${startTime(process.pid)}\nholder\n`);
  const runs = [run('add', '--slug', 'flaky-test', '--cost', '2 retries', '--who', 'reviewer'), run('status', 'flaky-test', 'accepted')];
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(readFileSync(file, 'utf8'), before);
  rmSync(`${file}.lock`);
  for (const r of await Promise.all(runs)) assert.equal(r.status, 0, r.stderr);
  const today = new Date().toISOString().slice(0, 10);
  assert.equal(readFileSync(file, 'utf8'), before.replace('- Status: new\n', `- Status: accepted ${today}\n`) + `- ${today} reviewer: 2 retries\n`);
  assert.equal(existsSync(`${file}.lock`), false);
  // A lock a crashed run left, whose process is gone, is removed and the run goes on.
  const gone = spawnSync(process.execPath, ['-e', '']);
  writeFileSync(`${file}.lock`, `${gone.pid}\nstart\nholder\n`);
  const late = await run('status', 'flaky-test', 'declined');
  assert.equal(late.status, 0, late.stderr);
  assert.match(readFileSync(file, 'utf8'), new RegExp(`^- Status: declined ${today}$`, 'm'));
  assert.deepEqual(readdirSync(folder), ['flaky-test.md']);
});

test('mishap detect: the detectors record three failed ends in a row of one agent and model, one job red on three pull requests within 7 days and held starts of no reason class, each once under its own date', () => {
  const root = mkdtempSync(join(tmpdir(), 'mishap-'));
  const env = { ...process.env, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config') };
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
    '2026-11-03T10:00:00.000Z info o/r#1: follow-up 1 started: CI red: lint, test (macos, 22), test (ubuntu, 22)',
    '2026-11-04T10:00:00.000Z info o/r#1: follow-up 2 started: CI red: test (ubuntu, 22)',
    '2026-11-05T10:00:00.000Z info o/r#2: wait: o/r is paused, no follow-up for CI red: test (ubuntu, 22); a merge conflict with main',
    '2026-11-06T08:00:00.000Z info o/r#7: not picked: something new',
    '2026-11-06T09:00:00.000Z info o/r#8: not picked: o/r is paused',
    '2026-11-06T09:30:00.000Z info o/r#9: held: a reason nobody knows',
    '2026-11-09T10:00:00.000Z info o/r#3: follow-up 1 started: CI red: test (ubuntu, 22)',
  ].join('\n') + '\n');
  const run = (...args: string[]) => {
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
  // The health checks of this machine are no part of what the fixture state says.
  assert.deepEqual(JSON.parse(run('list', '--json')).causes.filter((c: { slug: string }) => !c.slug.startsWith('health-')), [
    { slug: 'ci-job-red-on-three-pull-requests', kind: 'failure', status: 'new', status_date: null, seen: ['2026-11-09'], places: [{ date: '2026-11-09', repo: null }] },
    { slug: 'start-held-for-reason-other', kind: 'rule blocked work', status: 'new', status_date: null, seen: ['2026-11-06'], places: [{ date: '2026-11-06', repo: null }] },
    { slug: 'worker-ends-failed', kind: 'failure', status: 'new', status_date: null, seen: ['2026-11-02'], places: [{ date: '2026-11-02', repo: null }] },
  ]);
});

test('health mishap once: a failing health check records one mishap a day however often detect reads it', () => {
  const root = mkdtempSync(join(tmpdir(), 'mishap-'));
  const env = { ...process.env, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config') };
  mkdirSync(join(root, 'state', 'cedarloom', 'watcher'), { recursive: true });
  const run = (...args: string[]) => {
    const r = spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  // No watcher runs in this state, so its watcher-alive check fails.
  const day = () => new Date().toISOString().slice(0, 10);
  const first = day();
  for (let i = 0; i < 3; i++) run('detect');
  // The mark of the first run would hide none of it: a run without the mark reads every check again.
  rmSync(join(root, 'state', 'cedarloom', 'watcher', 'mishaps-detected'));
  run('detect');
  const cause = JSON.parse(run('list', '--json')).causes.find((c: { slug: string }) => c.slug === 'health-watcher-alive');
  // One line per day: two days only if the runs crossed UTC midnight.
  assert.deepEqual([cause.kind, cause.status, cause.seen], ['failure', 'new', [...new Set([first, day()])]]);
});

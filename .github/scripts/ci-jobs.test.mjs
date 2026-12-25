// Which jobs of ci.yml run, and whether the required check `check` is reported and passes: evaluates the `if`, `name` and `env` of its
// jobs and runs the skip list of `check`, as GitHub does.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { parse } from 'yaml';

const { on, concurrency, jobs } = parse(readFileSync(new URL('../workflows/ci.yml', import.meta.url), 'utf8'));
const list = (x) => (x === undefined ? [] : [x].flat());

// An expression in JavaScript, whose operators do the same on the strings and booleans used here; a missing property is null in GitHub.
function value(source, scope) {
  const js = String(source).replace(/^\$\{\{|\}\}$/g, '').replace(/\.([a-z][\w-]*)/gi, '?.["$1"]');
  return runInNewContext(js, scope);
}

// A run of ci.yml. reached: the outputs of `changes` that are true; failed: jobs that fail; cancelled: jobs GitHub cancels.
function run({ event = 'pull_request', draft = false, branch = 'topic', reached = [], light = false, failed = [], cancelled = [], action = 'synchronize', changes }) {
  const pull = event === 'pull_request';
  const github = { event_name: event, head_ref: pull ? branch : '', event: pull ? { action, changes, pull_request: { draft } } : {} };
  const outputs = { changes: { specs: reached.includes('app') ? 'all' : 'none' }, 'release-pr': { light: String(light) } };
  for (const k of ['plugin', 'app', 'cli', 'srt', 'devcontainer', 'macos', 'site']) outputs.changes[k] = String(reached.includes(k));
  const results = {};
  const scope = (id) => {
    const needs = Object.fromEntries(list(jobs[id].needs).map((n) => [n, { result: results[n], outputs: results[n] === 'success' ? outputs[n] : {} }]));
    return { github, needs, always: () => true, cancelled: () => false, startsWith: (a, b) => (a ?? '').startsWith(b), contains: () => false };
  };
  const finish = (id) => {
    if (id in results) return;
    list(jobs[id].needs).forEach(finish);
    const s = scope(id), cond = String(jobs[id].if ?? 'true');
    const open = /(always|cancelled)\(\)/.test(cond) || Object.values(s.needs).every((n) => n.result === 'success');
    results[id] = !open || !value(cond, s) ? 'skipped' : failed.includes(id) ? 'failure' : cancelled.includes(id) ? 'cancelled' : 'success';
  };
  Object.keys(jobs).forEach(finish);
  const { name, steps } = jobs.required, s = scope('required');
  const runs = steps.filter((step) => step.if === undefined || value(step.if, s));
  const skips = runs.find((step) => step.id === 'skips');
  let passes = true;
  if (skips) {
    assert.ok(runs.some((step) => step.uses?.startsWith('re-actors/alls-green@')));
    const dir = mkdtempSync(join(tmpdir(), 'ci-jobs-'));
    try {
      const env = Object.fromEntries(Object.entries(skips.env).map(([k, v]) => [k, String(value(v, s) ?? '')]));
      const r = spawnSync('bash', ['-e', '-c', skips.run], { env: { PATH: process.env.PATH, ...env, GITHUB_OUTPUT: join(dir, 'out') }, encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr);
      const allowed = readFileSync(join(dir, 'out'), 'utf8').trim().replace('list=', '').split(',');
      passes = Object.entries(s.needs).every(([n, { result }]) => result === 'success' || (result === 'skipped' && allowed.includes(n)));
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  const ran = Object.keys(jobs).filter((id) => results[id] !== 'skipped' && id !== 'required');
  // A skipped job may show under its name or its key: either being `check` would report a skipped `check`, which counts as passed.
  const shown = value(name, s), skipped = results.required === 'skipped';
  return { ran, check: skipped ? (shown === 'check' ? 'skipped check' : 'not reported') : shown === 'check' ? passes : 'not reported' };
}
const ALWAYS = ['gates', 'codeql', 'static', 'pictures', 'changes', 'release-pr'];
const jobsOf = (r) => r.ran.filter((id) => !ALWAYS.includes(id)).sort();
const everything = ['plugin', 'app', 'cli', 'srt', 'devcontainer', 'macos', 'site'];
// The Linux jobs of a ready pull request whose change reaches all, and of a draft.
const linux = ['app', 'app-e2e', 'cli', 'devcontainer', 'plugin-tests', 'site', 'srt-linux'];
const drafted = ['app', 'cli', 'devcontainer', 'plugin-tests', 'site'];

test('ci.yml: a draft never reports `check`, whatever its jobs did', () => {
  for (const c of [{}, { reached: everything }, { failed: ['static'] }, { cancelled: ['changes'] }, { branch: 'release-please--main' }]) assert.equal(run({ draft: true, ...c }).check, 'not reported', JSON.stringify(c));
});

test('ci.yml: a draft runs the static checks and the tests its change reaches, without CodeQL, live srt and end-to-end jobs', () => {
  assert.deepEqual(jobsOf(run({ draft: true })), []);
  assert.deepEqual(jobsOf(run({ draft: true, reached: ['plugin', 'cli'] })), ['cli', 'plugin-tests']);
  assert.deepEqual(jobsOf(run({ draft: true, reached: everything })), drafted);
  assert.deepEqual(run({ draft: true, reached: everything, branch: 'release-please--main' }).ran.filter((id) => ['codeql', 'srt-linux', 'app-e2e', 'app-e2e-firefox'].includes(id)), []);
  assert.deepEqual(run({ draft: true }).ran.sort(), ['changes', 'gates', 'release-pr', 'static']);
});

test('ci.yml: marking a draft ready starts the full run after the draft run, and a push cancels the run before it', () => {
  assert.deepEqual(on.pull_request.types, ['opened', 'reopened', 'synchronize', 'ready_for_review', 'converted_to_draft', 'edited']);
  // One group per event and branch, the draft state no part of it.
  const group = (action, changes) => value(concurrency.group.split('-${{').at(-1).replace(/^/, '${{'), { github: { run_id: 7, event: { action, changes } } });
  assert.match(concurrency.group, /^\$\{\{ github\.workflow \}\}-\$\{\{ github\.event_name \}\}-\$\{\{ github\.head_ref \|\| github\.ref \}\}-/);
  assert.deepEqual([group('synchronize'), group('edited', { base: {} }), group('edited', { title: {} })], ['', '', 7]);
  for (const [event_name, action, cancels] of [['pull_request', 'synchronize', true], ['pull_request', 'converted_to_draft', true], ['pull_request', 'ready_for_review', false], ['merge_group', 'checks_requested', false]])
    assert.equal(value(concurrency['cancel-in-progress'], { github: { event_name, event: { action } } }), cancels, action);
  assert.deepEqual(jobsOf(run({})), ['plugin-tests']);
  assert.deepEqual(jobsOf(run({ reached: everything })), [...linux, 'plugin-tests-macos'].sort());
});

test('ci.yml: on a ready pull request `check` passes only with every job its change needs', () => {
  assert.equal(run({}).check, true);
  assert.equal(run({ reached: everything }).check, true);
  for (const id of ['gates', 'static', 'pictures', 'changes', ...linux, 'plugin-tests-macos']) {
    assert.equal(run({ reached: everything, failed: [id] }).check, false, `${id} failed`);
    assert.equal(run({ reached: everything, cancelled: [id] }).check, false, `${id} cancelled`);
  }
});

test('ci.yml: a push to main runs CodeQL and writes the browser caches', () => {
  assert.deepEqual(run({ event: 'push' }).ran.sort(), ['browser-cache', 'codeql']);
});

test('ci.yml: `check` judges every job but CodeQL, which has its own rule, and browser-cache, which only a push runs, and no job hides its failure', () => {
  assert.deepEqual(new Set(jobs.required.needs), new Set(Object.keys(jobs).filter((id) => !['required', 'codeql', 'browser-cache', 'failure-issue'].includes(id))));
  assert.deepEqual(jobs.required.steps.find((step) => step.uses?.startsWith('re-actors/alls-green@')).with, { jobs: '${{ toJSON(needs) }}', 'allowed-skips': '${{ steps.skips.outputs.list }}' });
  for (const [id, job] of Object.entries(jobs)) assert.equal(job['continue-on-error'], undefined, id);
  for (const step of jobs.required.steps) assert.equal(step['continue-on-error'], undefined);
});

test('ci.yml: no job has the key `check`, which a skipped job may show under', () => assert.equal(jobs.check, undefined));

test('ci.yml: a changed base starts the full run of a ready pull request and the draft run of a draft, a changed title or text nothing', () => {
  const base = { action: 'edited', changes: { base: { ref: { from: 'topic-below' } } }, reached: everything };
  const ready = run(base), draft = run({ ...base, draft: true });
  assert.deepEqual([jobsOf(ready), ready.check], [[...linux, 'plugin-tests-macos'].sort(), true]);
  assert.deepEqual([jobsOf(draft), draft.check], [drafted, 'not reported']);
  for (const isDraft of [false, true]) for (const branch of ['topic', 'release-please--main'])
    assert.deepEqual(run({ action: 'edited', changes: { body: { from: '' } }, reached: everything, draft: isDraft, branch }), { ran: [], check: 'not reported' });
});

test('ci.yml: macOS takes every plugin test on the release pull request, one job of the tests that need a Mac elsewhere', () => {
  const { strategy, steps } = jobs['plugin-tests-macos'];
  const matrix = (head_ref) => [...value(strategy.matrix.tests, { github: { head_ref }, fromJSON: JSON.parse, startsWith: (a, b) => a.startsWith(b) })];
  assert.deepEqual([matrix('release-please--main'), matrix('topic')], [['1/3', '2/3', '3/3'], ['mac-only']]);
  const named = (tests) => steps.filter((step) => step.name && value(step.if, { matrix: { tests } })).map((step) => step.name);
  assert.deepEqual([named('1/3'), named('mac-only')], [['Plugin tests'], ['Tests that need a Mac']]);
  assert.ok(steps.find((step) => step.name === 'Tests that need a Mac').run.includes('--test packages/providers/test/sandbox.test.mts packages/watcher/test/watcher-merge.test.mts\n'));
});

test('ci.yml: the e2e report takes a machine on a pull request only for a failed shard, and always in the merge queue', () => {
  assert.ok(run({ reached: ['app'], failed: ['app-e2e'] }).ran.includes('app-e2e-report'));
  assert.ok(!run({ reached: ['app'] }).ran.includes('app-e2e-report'));
  const queue = run({ event: 'merge_group', reached: ['app'], failed: ['app-e2e-report'] });
  assert.deepEqual([queue.ran.includes('app-e2e-report'), queue.check], [true, false]);
});

test('ci.yml: a pull request runs the plugin tests on the newest Node.js, the release pull request and the merge queue on both', () => {
  const nodes = (event_name, head_ref) => [...value(jobs['plugin-tests'].strategy.matrix.node, { github: { event_name, head_ref }, fromJSON: JSON.parse, startsWith: (a, b) => a.startsWith(b) })];
  assert.deepEqual([nodes('pull_request', 'topic'), nodes('pull_request', 'release-please--main'), nodes('merge_group', ''), nodes('schedule', '')], [['26.13.0'], ['26.13.0', '22.18.0'], ['26.13.0', '22.18.0'], ['26.13.0', '22.18.0']]);
});

test('ci.yml: a red `static` keeps a pull request off the Macs, never the release pull request', () => {
  assert.ok(!run({ reached: ['macos'], failed: ['static'] }).ran.includes('plugin-tests-macos'));
  assert.ok(run({ branch: 'release-please--main', failed: ['static'] }).ran.includes('plugin-tests-macos'));
});

test('ci.yml: the merge queue, the weekly run and the release pull request run their full sets', () => {
  const queue = run({ event: 'merge_group', reached: ['cli', 'srt'] });
  assert.deepEqual([jobsOf(queue), queue.check], [['cli', 'plugin-tests', 'srt-linux'], true]);
  const weekly = run({ event: 'schedule', reached: everything.filter((k) => k !== 'macos') });
  assert.deepEqual([jobsOf(weekly), weekly.check], [[...linux, 'app-e2e-report', 'app-platforms', 'failure-issue'].sort(), true]);
  const release = run({ branch: 'release-please--main', light: true });
  assert.deepEqual([jobsOf(release), release.check], [['cli-windows', 'plugin-tests-macos'], true]);
});

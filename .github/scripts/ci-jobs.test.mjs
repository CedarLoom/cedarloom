// Which jobs of ci.yml and base-change.yml run, and whether the required check `check` is reported and passes: evaluates the `if`, `name` and `env` of its
// jobs and runs the skip list of `check`, as GitHub does. And that live-providers.yml, which no pull request runs, runs each agent and any one job.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { parse } from 'yaml';

const { on, concurrency, jobs } = parse(readFileSync(new URL('../workflows/ci.yml', import.meta.url), 'utf8'));
const list = (x) => (x === undefined ? [] : [x].flat());

// An expression in JavaScript, whose operators do the same on the strings and booleans used here; a missing property is null in GitHub.
function value(source, scope) {
  const js = String(source).replace(/^\$\{\{|\}\}$/g, '').replace(/('[^']*')|\.([a-z][\w-]*)/gi, (_, quoted, name) => quoted ?? `?.["${name}"]`);
  return runInNewContext(js, scope);
}

const everything = ['plugin', 'app', 'cli', 'contract', 'srt', 'devcontainer', 'image', 'site'];
// A text with expressions in it, as a concurrency group.
const filled = (source, scope) => String(source).replace(/\$\{\{.*?\}\}/g, (x) => value(x, scope));

// A run of ci.yml. reached: the outputs of `changes` that are true; failed: jobs that fail; cancelled: jobs GitHub cancels.
function run({ event = 'pull_request', action = 'synchronize', draft = false, branch = 'topic', reached = [], light = false, failed = [], cancelled = [] }) {
  const pull = event === 'pull_request';
  const github = { event_name: event, head_ref: pull ? branch : '', event: pull ? { action, pull_request: { draft } } : {} };
  const outputs = { changes: { specs: reached.includes('app') ? 'all' : 'none' }, 'release-pr': { light: String(light) } };
  for (const k of everything) outputs.changes[k] = String(reached.includes(k));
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
// The jobs of a ready pull request whose change reaches all, and of a draft; then those only the release pull request runs before a release.
const ready = ['app', 'app-e2e', 'cli', 'devcontainer', 'devcontainer-image', 'plugin-tests', 'site', 'srt-linux'];
const drafted = ['app', 'cli', 'devcontainer', 'devcontainer-image', 'plugin-tests', 'site'];
const releaseOnly = ['app-e2e-firefox', 'app-platforms', 'cli-windows', 'plugin-tests', 'plugin-tests-macos', 'update-test'];

test('ci.yml: a draft never reports `check`, whatever its jobs did', () => {
  for (const c of [{}, { reached: everything }, { failed: ['static'] }, { cancelled: ['changes'] }, { branch: 'release-please--main' }]) assert.equal(run({ draft: true, ...c }).check, 'not reported', JSON.stringify(c));
});

test('ci.yml: a draft runs the static checks and the tests its change reaches, without CodeQL, live srt and end-to-end jobs', () => {
  assert.deepEqual(jobsOf(run({ draft: true })), []);
  assert.deepEqual(jobsOf(run({ draft: true, reached: ['app', 'site'] })), ['app', 'site']);
  assert.deepEqual(jobsOf(run({ draft: true, reached: ['plugin', 'cli'] })), ['cli', 'plugin-tests']);
  assert.deepEqual(jobsOf(run({ draft: true, reached: everything })), drafted);
  assert.deepEqual(run({ draft: true, reached: everything, branch: 'release-please--main' }).ran.filter((id) => ['codeql', 'srt-linux', 'app-e2e', 'app-e2e-firefox'].includes(id)), []);
  assert.deepEqual(run({ draft: true }).ran.sort(), ['changes', 'gates', 'release-pr', 'static']);
});

test('ci.yml: turning a pull request into a draft starts no static check and no test job, and never reports `check`', () => {
  for (const branch of ['topic', 'release-please--main']) {
    const converted = run({ action: 'converted_to_draft', draft: true, reached: everything, branch });
    // Two jobs run: a run that skips every job blocks a green pull request.
    assert.deepEqual([converted.ran.sort(), converted.check], [['gates', 'release-pr'], 'not reported'], branch);
  }
});

test('ci.yml: a draft run never stops the full run, turning the pull request into a draft does, and a push cancels the run before it', () => {
  // `edited` is not among them: a run of this workflow that skips every job, as an edit of the text starts it, blocks a green pull request.
  assert.deepEqual(on.pull_request.types, ['opened', 'reopened', 'synchronize', 'ready_for_review', 'converted_to_draft']);
  const group = (event_name, event, head_ref = '') => filled(concurrency.group, { github: { workflow: 'CI', event_name, head_ref, ref: 'refs/heads/main', event } });
  const pull = (action, draft) => group('pull_request', { action, pull_request: { draft } }, 'topic');
  for (const action of ['opened', 'reopened', 'synchronize']) assert.deepEqual([pull(action, true), pull(action, false)], ['CI-pull_request-topic-draft', 'CI-pull_request-topic-ready'], action);
  assert.deepEqual([pull('ready_for_review', false), pull('converted_to_draft', true)], ['CI-pull_request-topic-ready', 'CI-pull_request-topic-ready']);
  assert.deepEqual([group('push', {}), group('schedule', {})], ['CI-push-refs/heads/main-ready', 'CI-schedule-refs/heads/main-ready']);
  for (const [event_name, action, cancels] of [['pull_request', 'synchronize', true], ['pull_request', 'converted_to_draft', true], ['pull_request', 'ready_for_review', false], ['merge_group', 'checks_requested', false]])
    assert.equal(value(concurrency['cancel-in-progress'], { github: { event_name, event: { action } } }), cancels, action);
  assert.deepEqual(jobsOf(run({})), []);
  assert.deepEqual(jobsOf(run({ reached: everything })), ready);
});

test('ci.yml: on a ready pull request `check` passes only with every job its change needs', () => {
  assert.equal(run({}).check, true);
  assert.equal(run({ reached: everything }).check, true);
  // A change that reaches the app or the site alone runs no plugin test.
  const app = run({ reached: ['app', 'site'] });
  assert.deepEqual([app.ran.includes('plugin-tests'), app.check], [false, true]);
  for (const id of ['gates', 'static', 'pictures', 'changes', ...ready]) {
    assert.equal(run({ reached: everything, failed: [id] }).check, false, `${id} failed`);
    assert.equal(run({ reached: everything, cancelled: [id] }).check, false, `${id} cancelled`);
  }
});

test('ci.yml: `pictures` reads the pictures app-e2e rendered, so it waits for it, runs only where the change reaches the app and leaves a red app-e2e to `check`', () => {
  assert.ok(list(jobs.pictures.needs).includes('app-e2e'));
  const unreached = run({ reached: ['cli', 'site'] });
  assert.deepEqual([unreached.ran.includes('pictures'), unreached.check], [false, true]);
  assert.deepEqual([run({ reached: ['app'] }).ran.includes('pictures'), run({ reached: ['app'], failed: ['pictures'] }).check], [true, false]);
  const red = run({ reached: ['app'], failed: ['app-e2e'] });
  assert.deepEqual([red.ran.includes('pictures'), red.check], [false, false]);
});

test('ci.yml: the contract runs on a pull request only where the change reaches it, and always in the merge queue and the weekly run', () => {
  const step = (name) => jobs.static.steps.find((one) => one.name === name);
  const runs = (name, event_name, contract) => Boolean(value(step(name).if, { github: { event_name }, needs: { changes: { outputs: { contract } } } }));
  assert.deepEqual(['true', 'false', undefined].map((contract) => runs('Contract', 'pull_request', contract)), [true, false, true]);
  for (const event_name of ['merge_group', 'schedule']) assert.equal(runs('Contract', event_name, 'false'), true, event_name);
  assert.equal(runs('Contract breaking mark', 'pull_request', 'false'), true);
  // The static checks run whatever `changes` did.
  assert.ok(run({ failed: ['changes'] }).ran.includes('static'));
});

test('ci.yml: only the shard of app-e2e that runs the showcase renders the views of the base', (t) => {
  const { steps, strategy } = jobs['app-e2e'];
  const shard = steps.find((one) => one.id === 'shard'), base = steps.find((one) => one.id === 'base');
  const dir = mkdtempSync(join(tmpdir(), 'ci-jobs-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const renders = (SPECS) => strategy.matrix.shard.map((i) => {
    const out = join(dir, `out-${i}`);
    writeFileSync(out, '');
    const r = spawnSync('bash', ['-e', '-c', filled(shard.run, { matrix: { shard: i } })], { cwd: new URL('../..', import.meta.url), env: { PATH: process.env.PATH, SPECS, GITHUB_OUTPUT: out }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const files = readFileSync(out, 'utf8').trim().replace('files=', '');
    return Boolean(value(base.if, { github: { event_name: 'pull_request' }, steps: { shard: { outputs: { files } } }, contains: (a, b) => a.includes(b) }));
  });
  assert.equal(renders('all').filter(Boolean).length, 1);
  assert.equal(renders('e2e/showcase.spec.ts').filter(Boolean).length, 1);
  assert.deepEqual(renders('e2e/home.spec.ts'), [false, false]);
});

test('pictures.yml: a merge that can change a view renders the pictures, the merge of the pictures alone does not, and the job that runs the app holds no secret', () => {
  const pictures = parse(readFileSync(new URL('../workflows/pictures.yml', import.meta.url), 'utf8'));
  const paths = ['app/**', 'packages/**', 'ci/tools/**', '.github/actions/**', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', '.github/workflows/pictures.yml', '!app/docs/screenshots/**'];
  assert.deepEqual(pictures.on, { push: { branches: ['main'], paths } });
  const { render, bring } = pictures.jobs;
  assert.equal(bring.needs, 'render');
  assert.deepEqual([render.environment, render.permissions, /secrets\./.test(JSON.stringify(render))], [undefined, { contents: 'read' }, false]);
});

test('pictures.yml: auto-merge ends up on after a push and for pictures the pull request holds already, another error fails the run, and a queued pull request takes no write', () => {
  const { env, run: script } = parse(readFileSync(new URL('../workflows/pictures.yml', import.meta.url), 'utf8')).jobs.bring.steps.at(-1);
  // `held`: the open pull request has the rendered pictures. GitHub refuses `stale` times with `error`.
  const bring = (held, stale, error = 'gh: expected head oid does not match the current head oid', queued = false) => {
    const stubs = `
      sleep() { left=$((left - 1)); }; base64() { :; }; jq() { cat >/dev/null 2>&1 || :; }; left=${stale}
      git() { case "$*" in *--name-only*) echo app/docs/screenshots/a.png ;; *"--quiet tip"*) ${held} ;; esac; }
      gh() { case "$*" in
        *matching-refs*) echo tip ;;
        *'--json number'*) echo 1 ;;
        *'pr list'*) echo id ;;
        *isInMergeQueue*) echo ${queued} ;;
        *'-X '*) [ ${queued} = false ] || echo written >&3 ;;
        *graphql*) if ((left > 0)); then echo '${error}' >&2; return 1; fi; echo on >&3 ;;
      esac; }
    `;
    const result = spawnSync('bash', ['-e', '-c', stubs + script], { env: { PATH: process.env.PATH, RUNNER_TEMP: mkdtempSync(join(tmpdir(), 'pictures-')), ...env, GH_TOKEN: '' }, stdio: ['ignore', 'ignore', 'ignore', 'pipe'], encoding: 'utf8' });
    return [result.status, result.output[3]];
  };
  for (const held of [false, true]) {
    assert.deepEqual(bring(held, 2), [0, 'on\n'], `held: ${held}`);
    assert.deepEqual(bring(held, 1, 'gh: Resource not accessible by integration'), [1, ''], `held: ${held}`);
  }
  for (const held of [false, true]) assert.deepEqual(bring(held, 1, 'gh: already in the queue', true), [0, ''], `in the merge queue, held: ${held}`);
});

test('ci.yml: Schemathesis runs in the weekly run alone', () => {
  const step = jobs.app.steps.find((one) => one.name === 'Schemathesis');
  for (const event_name of ['pull_request', 'merge_group', 'schedule']) assert.equal(value(step.if, { github: { event_name } }), event_name === 'schedule', event_name);
});

test('ci.yml: a push to main runs CodeQL alone', () => {
  assert.deepEqual(run({ event: 'push' }).ran, ['codeql']);
});

test('browser-cache.yml: writes both browser caches daily and on a push to main that changes what they hold', () => {
  const cache = parse(readFileSync(new URL('../workflows/browser-cache.yml', import.meta.url), 'utf8'));
  assert.deepEqual(cache.on.push, { branches: ['main'], paths: ['pnpm-lock.yaml', '.github/actions/playwright-browser/**'] });
  assert.match(cache.on.schedule[0].cron, /^\d+ \d+ \* \* \*$/);
  assert.deepEqual(cache.jobs['browser-cache'].strategy.matrix.browser, ['chromium', 'firefox']);
});

test('ci.yml: `check` judges every job but CodeQL, which has its own rule, and no job hides its failure', () => {
  assert.deepEqual(new Set(jobs.required.needs), new Set(Object.keys(jobs).filter((id) => !['required', 'codeql', 'failure-issue'].includes(id))));
  assert.deepEqual(jobs.required.steps.find((step) => step.uses?.startsWith('re-actors/alls-green@')).with, { jobs: '${{ toJSON(needs) }}', 'allowed-skips': '${{ steps.skips.outputs.list }}' });
  for (const [id, job] of Object.entries(jobs)) assert.equal(job['continue-on-error'], undefined, id);
  for (const step of jobs.required.steps) assert.equal(step['continue-on-error'], undefined);
});

test('ci.yml: no job has the key `check`, which a skipped job may show under', () => assert.equal(jobs.check, undefined));

test('base-change.yml: a changed base runs ci.yml in place of a run on the old base and reports `check`, a changed title or text nothing', () => {
  const change = parse(readFileSync(new URL('../workflows/base-change.yml', import.meta.url), 'utf8'));
  assert.equal(change.jobs.ci.uses, './.github/workflows/ci.yml');
  const edit = (changes, draft) => {
    const scope = { github: { run_id: 7, head_ref: 'topic', event: { changes, pull_request: { draft } } }, cancelled: () => false, format: (f, ...xs) => xs.reduce((text, x, i) => text.replace(`{${i}}`, x), f) };
    const { ci, required } = change.jobs;
    return [ci.if, ci.concurrency.group, required.if, required.name].map((x, i) => (i % 2 ? value(x, scope) : Boolean(value(x, scope))));
  };
  const base = { base: { ref: { from: 'topic-below' } } }, text = { body: { from: '' } };
  assert.deepEqual(edit(base, false), [true, 'CI-pull_request-topic-ready', true, 'check']);
  assert.deepEqual(edit(base, true), [true, 'CI-pull_request-topic-draft', false, 'draft, title or text edit']);
  for (const draft of [false, true]) assert.deepEqual(edit(text, draft), [false, 7, false, 'draft, title or text edit']);
});

test('ci.yml: the e2e report takes a machine on a pull request only for a failed shard, and always in the merge queue', () => {
  assert.ok(run({ reached: ['app'], failed: ['app-e2e'] }).ran.includes('app-e2e-report'));
  assert.ok(!run({ reached: ['app'] }).ran.includes('app-e2e-report'));
  const queue = run({ event: 'merge_group', reached: ['app'], failed: ['app-e2e-report'] });
  assert.deepEqual([queue.ran.includes('app-e2e-report'), queue.check], [true, false]);
});

test('ci.yml: the two shards of each e2e job give Playwright every spec once, and a shard without one starts no Playwright', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ci-jobs-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'pnpm'), '#!/bin/sh\necho "$@"\n', { mode: 0o755 });
  const root = new URL('../..', import.meta.url);
  // The arguments each shard passes after `playwright test`; none where it does not start it.
  const shards = (id, SPECS) => jobs[id].strategy.matrix.shard.map((shard) => {
    // app-e2e picks its files in the step `shard`, whose output the test step reads as FILES.
    const [pick, tests] = ['shard', undefined].map((step) => jobs[id].steps.find((one) => (step ? one.id === step : one.run?.includes('playwright test "')))?.run);
    const script = pick ? `${pick}\nFILES=$(sed -n s/^files=//p "$GITHUB_OUTPUT")\n${tests}` : tests;
    const out = join(dir, 'out');
    writeFileSync(out, '');
    const r = spawnSync('bash', ['-e', '-c', filled(script, { matrix: { shard } })], { cwd: root, env: { PATH: `${dir}:${process.env.PATH}`, SPECS, GITHUB_OUTPUT: out }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim().split(' playwright test ')[1]?.split(' ') ?? [];
  });
  const specs = readdirSync(new URL('app/packages/ui/e2e', root)).filter((f) => f.endsWith('.spec.ts')).map((f) => `e2e/${f}`).sort();
  // `--project` takes every argument after it, so the files stand before it.
  const files = (args) => args.slice(0, args.indexOf('--project'));
  for (const id of ['app-e2e', 'app-e2e-firefox']) {
    const both = shards(id, 'all').map(files);
    assert.equal(both.length, 2, id);
    assert.ok(both.every((one) => one.length), id);
    assert.deepEqual(both.flat().sort(), specs, id);
  }
  assert.deepEqual(shards('app-e2e', 'e2e/home.spec.ts'), [['e2e/home.spec.ts', '--project', 'chromium', '--project', 'showcase'], []]);
});

test('ci.yml: the plugin tests run on Node.js 22 on the release pull request and in the weekly run, on 26 everywhere else, and the queue waits for no other job', () => {
  const nodes = (event_name, head_ref) => [...value(jobs['plugin-tests'].strategy.matrix.node, { github: { event_name, head_ref }, fromJSON: JSON.parse, startsWith: (a, b) => a.startsWith(b) })];
  assert.deepEqual([nodes('pull_request', 'topic'), nodes('pull_request', 'release-please--main'), nodes('schedule', '')], [['26.15.1'], ['22.18.0'], ['26.15.1', '22.18.0']]);
  assert.equal(jobs['plugin-tests-queue'].needs, undefined);
});

test('ci.yml: the merge queue and the weekly run run their full sets', () => {
  const queue = run({ event: 'merge_group', reached: ['cli'] });
  assert.deepEqual([jobsOf(queue), queue.check], [['cli', 'plugin-tests-queue'], true]);
  const all = { event: 'merge_group', reached: everything };
  assert.deepEqual([jobsOf(run(all)), run(all).check], [[...ready.filter((id) => id !== 'plugin-tests'), 'app-e2e-report', 'plugin-tests-queue'].sort(), true]);
  for (const id of ['plugin-tests-queue', 'cli', 'srt-linux', 'devcontainer']) assert.equal(run({ ...all, failed: [id] }).check, false, id);
  const weekly = run({ event: 'schedule', reached: everything });
  assert.deepEqual([jobsOf(weekly), weekly.check], [[...ready, 'app-e2e-report', 'app-platforms', 'failure-issue'].sort(), true]);
  assert.equal(run({ event: 'schedule', reached: everything, failed: ['app-platforms'] }).check, false);
});

test('ci.yml: the release pull request runs what runs nowhere else before a release, light or not and whatever it changes, and `check` needs each', () => {
  for (const pull of [{ light: true }, { light: true, reached: everything }, {}, { reached: everything }, { failed: ['changes'] }, { failed: ['static'] }]) {
    const release = { branch: 'release-please--main', ...pull };
    assert.deepEqual(releaseOnly.filter((id) => !run(release).ran.includes(id)), [], JSON.stringify(pull));
    assert.equal(run(release).check, !pull.failed, JSON.stringify(pull));
  }
  for (const id of releaseOnly) {
    for (const end of ['failed', 'cancelled']) assert.equal(run({ branch: 'release-please--main', light: true, [end]: [id] }).check, false, `${id} ${end}`);
  }
});

test('ci.yml: a job that a condition leaves out by mistake turns `check` red in every kind of run that has it', () => {
  for (const kind of [{}, { event: 'merge_group' }, { event: 'schedule' }, { branch: 'release-please--main' }, { branch: 'release-please--main', light: true }]) {
    const whole = { ...kind, reached: everything };
    // release-pr skips off the release pull request, and without its answer everything runs; CodeQL has its own rule; failure-issue follows `check`.
    for (const id of run(whole).ran.filter((one) => !['release-pr', 'codeql', 'failure-issue'].includes(one))) {
      const cond = jobs[id].if;
      jobs[id].if = 'false';
      try { assert.equal(run(whole).check, false, `${JSON.stringify(kind)}: ${id}`); } finally { jobs[id].if = cond; }
    }
  }
});

test('live-providers.yml: by hand alone, all jobs or the one its input names, every real agent CLI among them, without secrets', () => {
  const text = readFileSync(new URL('../workflows/live-providers.yml', import.meta.url), 'utf8'), live = parse(text);
  assert.deepEqual(Object.keys(live.on), ['workflow_dispatch']);
  assert.deepEqual(live.on.workflow_dispatch.inputs.job.options, ['all', ...Object.keys(live.jobs)]);
  for (const agent of ['claude', 'codex', 'antigravity', 'opencode', 'copilot']) assert.ok(live.jobs[agent].steps.some((step) => step.run === `node .github/scripts/live-agents.mjs ${agent}`), agent);
  assert.doesNotMatch(text, /\bsecrets\b|github\.token/);
  for (const [id, job] of Object.entries(live.jobs)) {
    const ran = ['all', ...Object.keys(live.jobs)].filter((one) => runInNewContext(job.if, { github: { repository: 'CedarLoom/cedarloom' }, inputs: { job: one } }));
    assert.deepEqual(ran, ['all', id]);
    assert.deepEqual([job['continue-on-error'], job.steps.some((step) => step['continue-on-error'])], [undefined, false], id);
  }
});

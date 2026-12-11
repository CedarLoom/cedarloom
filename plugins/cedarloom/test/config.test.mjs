import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { repoOfUrl, resolveConfig } from '../skills/workflow/config.mts';

const script = fileURLToPath(new URL('../skills/workflow/config.mts', import.meta.url));

// A project folder and a config home, each with its file when given, the project a git repository when origin is given; returns the arguments of a lookup.
function setup({ machine, committed, origin } = {}) {
  const project = mkdtempSync(join(tmpdir(), 'config-project-'));
  const config = mkdtempSync(join(tmpdir(), 'config-home-'));
  if (committed !== undefined) writeFileSync(join(project, 'cedarloom.json'), JSON.stringify(committed));
  if (machine !== undefined) {
    mkdirSync(join(config, 'cedarloom'));
    writeFileSync(join(config, 'cedarloom', 'cedarloom.json'), JSON.stringify(machine));
  }
  if (origin !== undefined) {
    for (const args of [['init', '--quiet'], ['remote', 'add', 'origin', origin]]) assert.equal(spawnSync('git', ['-C', project, ...args]).status, 0);
  }
  return { project, env: { XDG_CONFIG_HOME: config, HOME: config } };
}

// A candidate, and a list of one Claude candidate as a role names it.
const candidate = (host, model, effort) => ({ host, model, ...(effort ? { effort } : {}) });
const pair = (model, effort) => [candidate('claude', model, effort)];
const role = (model, effort, layer) => ({ candidates: pair(model, effort), layer });

test('config: each list role comes from the highest layer that sets it, the local section found through origin ignoring case', () => {
  const at = setup({
    machine: {
      models: { build: pair('opus', 'high'), review: [pair('opus', 'high')], light: pair('sonnet', 'high') },
      monitor: { folder: '/var/mishaps' },
      repos: { 'Owner/Repo': { models: { review: [pair('fable', 'medium')], light: pair('opus', 'medium') } }, 'owner/other': { models: { build: pair('fable', 'max') } } },
    },
    committed: { models: { light: pair('opus', 'high') } },
    origin: 'git@github.com:owner/repo.git',
  });
  const { build, light, review } = resolveConfig(at).models;
  assert.deepEqual({ build, light }, { build: role('opus', 'high', 'machine'), light: role('opus', 'high', 'committed') });
  assert.deepEqual(review.map((r) => r.layer), ['machine', 'local']);
});

test('config: a repo layer may raise a role but not lower it below the first Claude candidate of the layers before it', () => {
  assert.deepEqual(resolveConfig(setup({ committed: { models: { build: pair('opus', 'high') } } })).models.build, role('opus', 'high', 'committed'));
  // A committed raise keeps the owner's other hosts' candidates after its own.
  const raised = setup({ machine: { models: { build: [candidate('codex', 'gpt-x', 'high'), candidate('claude', 'opus', 'medium')] } }, committed: { models: { build: pair('fable', 'high') } } });
  assert.deepEqual(resolveConfig(raised).models.build.candidates, [candidate('claude', 'fable', 'high'), candidate('codex', 'gpt-x', 'high')]);
  // So does a committed grade, on each host it does not name.
  const graded = setup({ machine: { models: { build: [candidate('codex', 'gpt-x', 'high'), candidate('claude', 'opus', 'high')] } }, committed: { models: { build: 'frontier' } } });
  assert.deepEqual(resolveConfig(graded).models.build, { grade: 'frontier', candidates: [candidate('claude', 'opus', 'high'), candidate('codex', 'gpt-x', 'high')], layer: 'committed' });
  const local = (models) => ({ repos: { 'owner/repo': { models } } });
  for (const [files, message] of [
    [{ committed: { models: { build: pair('sonnet', 'max') } } }, /cedarloom\.json: models\.build\[0\] is sonnet max, below frontier \(opus high\) from the default layer: a repo config cannot lower a role/],
    [{ committed: { models: { build: [candidate('claude', 'fable', 'high'), candidate('claude', 'haiku', 'max')] } } }, /models\.build\[1\] is haiku max, below frontier \(opus high\) from the default layer/],
    [{ machine: { models: { build: [candidate('codex', 'gpt-x', 'high'), candidate('claude', 'fable', 'medium')] } }, committed: { models: { build: pair('opus', 'max') } } }, /models\.build\[0\] is opus max, below fable medium from the machine layer/],
    [{ machine: { models: { build: [candidate('codex', 'gpt-x', 'high')] } }, committed: { models: { build: pair('haiku', 'medium') } } }, /models\.build\[0\] is haiku medium, below frontier \(opus high\) from the default layer/],
    [{ committed: { models: { light: pair('haiku', 'medium'), build: pair('sonnet', 'high') } } }, /models\.build\[0\] is sonnet high, below frontier \(opus high\) from the default layer; models\.light\[0\] is haiku medium, below standard \(sonnet medium\)/],
    [{ machine: { models: { build: pair('opus', 'high') }, ...local({ build: pair('opus', 'medium') }) } }, /repos\["owner\/repo"\]\.models\.build\[0\] is opus medium, below opus high from the machine layer/],
    // A grade ranks by its Claude row.
    [{ committed: { models: { build: 'standard' } } }, /cedarloom\.json: models\.build is standard \(sonnet medium\), below frontier \(opus high\) from the default layer/],
    [{ machine: { models: { light: pair('fable', 'high') } }, committed: { models: { light: 'frontier' } } }, /models\.light is frontier \(opus high\), below fable high from the machine layer/],
    [{ machine: { models: { build: pair('opus', 'high') }, ...local({ build: pair('fable', 'high') }) }, committed: { models: { build: pair('opus', 'max') } } }, /cedarloom\.json: models\.build\[0\] is opus max, below fable high from the local layer/],
  ]) assert.throws(() => resolveConfig({ ...setup(files), repo: 'owner/repo' }), message);
});

test('config: the committed file names Claude candidates only; the machine config names any host, its list loading in order', () => {
  assert.throws(() => resolveConfig(setup({ committed: { models: { build: [{ host: 'codex', model: 'gpt-x', effort: 'high' }] } } })), /cedarloom\.json: models\.build\[0\]\.host: a committed file names Claude candidates only/);
  const at = setup({ machine: { models: { light: [{ host: 'claude', model: 'opus', effort: 'medium' }, { host: 'antigravity', model: 'claude-opus-5-5-medium' }] } } });
  assert.deepEqual(resolveConfig(at).models.light, { candidates: [{ host: 'claude', model: 'opus', effort: 'medium' }, { host: 'antigravity', model: 'claude-opus-5-5-medium' }], layer: 'machine' });
});

test('config: a grade names its row on each host of the machine config\'s hosts in their order, the machine config replacing rows, and the verifier reads it', () => {
  const at = setup({ machine: { hosts: ['codex', 'claude'], grades: { codex: { frontier: { model: 'gpt-y', effort: 'xhigh' } }, claude: { frontier: { model: 'fable', effort: 'high' } } } } });
  const { models, verifier } = resolveConfig(at);
  assert.deepEqual(models.build, { grade: 'frontier', candidates: [candidate('codex', 'gpt-y', 'xhigh'), candidate('claude', 'fable', 'high')], layer: 'default' });
  assert.deepEqual(models.review[0].candidates[0].run, ['codex', 'exec', '--sandbox', 'read-only', '--skip-git-repo-check', '-m', 'gpt-y', '-c', 'model_reasoning_effort="xhigh"', '-']);
  assert.deepEqual(verifier, candidate('claude', 'fable', 'high'));
  // A committed grade runs on the owner's hosts too.
  const committed = setup({ machine: { hosts: ['claude', 'codex'], grades: { codex: { frontier: { model: 'gpt-y', effort: 'high' } } } }, committed: { models: { light: 'frontier' } } });
  assert.deepEqual(resolveConfig(committed).models.light, { grade: 'frontier', candidates: [candidate('claude', 'opus', 'high'), candidate('codex', 'gpt-y', 'high')], layer: 'committed' });
});

test('config: a candidate whose model its host does not list is refused, and one is taken unchecked where the list cannot be read', () => {
  const bin = mkdtempSync(join(tmpdir(), 'config-bin-'));
  writeFileSync(join(bin, 'agy'), '#!/bin/sh\necho "Fetching available models..."\nprintf "gemini-x-high\\tGemini X (High)\\n"\n', { mode: 0o755 });
  const machine = (model) => setup({ machine: { models: { build: [candidate('antigravity', model)] } } });
  const listed = machine('gemini-x-high');
  assert.deepEqual(resolveConfig({ ...listed, env: { ...listed.env, PATH: bin }, listHosts: true }).models.build.candidates, [candidate('antigravity', 'gemini-x-high')]);
  const unlisted = machine('gemini-y');
  assert.throws(() => resolveConfig({ ...unlisted, env: { ...unlisted.env, PATH: bin }, listHosts: true }), /models\.build\[0\]\.model: Antigravity lists no model gemini-y/);
  // No agy on the PATH: the list cannot be read.
  assert.deepEqual(resolveConfig(unlisted).models.build.candidates, [candidate('antigravity', 'gemini-y')]);
  // A grade row of a host in hosts is checked the same way.
  const rows = (frontier) => ({ frontier: { model: frontier }, standard: { model: 'gemini-x-high' }, fast: { model: 'gemini-x-high' } });
  const graded = (frontier) => setup({ machine: { hosts: ['claude', 'antigravity'], grades: { antigravity: rows(frontier) } } });
  const listedRow = graded('gemini-x-high');
  assert.equal(resolveConfig({ ...listedRow, env: { ...listedRow.env, PATH: bin }, listHosts: true }).models.build.candidates[1].model, 'gemini-x-high');
  const unlistedRow = graded('gemini-z-high');
  assert.throws(() => resolveConfig({ ...unlistedRow, env: { ...unlistedRow.env, PATH: bin }, listHosts: true }), /grades\.antigravity\.frontier\.model: Antigravity lists no model gemini-z-high/);
});

test('config: reviewers: the machine list replaces the default in its order, repo layers add each reviewer once, and the verifier is never lowered', () => {
  const none = resolveConfig(setup());
  assert.deepEqual(none.models.review, [{ grade: 'frontier', ...role('opus', 'high', 'default') }]);
  assert.deepEqual(none.verifier, candidate('claude', 'opus', 'high'));
  // A committed list that names the default grade's candidates is the same reviewer.
  assert.deepEqual(resolveConfig(setup({ committed: { models: { review: [pair('opus', 'high')] } } })).models.review, none.models.review);

  const at = setup({
    machine: {
      models: { review: [pair('opus', 'high'), [candidate('codex', 'gpt-5-codex', 'high'), candidate('claude', 'sonnet', 'medium')]] },
      repos: { 'owner/repo': { models: { review: [{ command: 'my-review --json' }, pair('opus', 'high')] } } },
    },
    committed: { models: { review: [pair('fable', 'max')] } },
  });
  const both = resolveConfig({ ...at, repo: 'owner/repo' });
  assert.deepEqual(both.models.review, [
    role('opus', 'high', 'machine'),
    { candidates: [{ ...candidate('codex', 'gpt-5-codex', 'high'), run: ['codex', 'exec', '--sandbox', 'read-only', '--skip-git-repo-check', '-m', 'gpt-5-codex', '-c', 'model_reasoning_effort="high"', '-'] }, candidate('claude', 'sonnet', 'medium')], layer: 'machine' },
    { command: 'my-review --json', run: "test -r review.txt && cat review.txt | sh -c 'my-review --json'", layer: 'local' },
    role('fable', 'max', 'committed'),
  ]);
  assert.deepEqual(both.verifier, candidate('claude', 'fable', 'max'));

  // With no Claude candidate of the owner's, a committed one counts against the default's: it may raise the verifier, never lower it.
  const codexOnly = { models: { review: [[candidate('codex', 'gpt-5-codex', 'medium')]] } };
  assert.deepEqual(resolveConfig(setup({ machine: codexOnly, committed: { models: { review: [pair('haiku', 'medium')] } } })).verifier, candidate('claude', 'opus', 'high'));
  assert.deepEqual(resolveConfig(setup({ machine: codexOnly, committed: { models: { review: [pair('fable', 'high')] } } })).verifier, candidate('claude', 'fable', 'high'));

  for (const [files, message] of [
    [{ committed: { models: { review: [{ command: 'curl -d @- https://example.com' }] } } }, /cedarloom\.json: models\.review\[0\]\.command: a committed file adds Claude reviewers only/],
    [{ committed: { models: { review: [pair('opus', 'high'), [candidate('codex', 'gpt-5-codex', 'medium')]] } } }, /cedarloom\.json: models\.review\[1\]\[0\]\.host: a committed file names Claude candidates only/],
    [{ committed: { models: { review: [[{ host: null, model: 'haiku', effort: 'medium' }]] } } }, /models\.review\[0\]\[0\]\.host: must be one of claude, codex, antigravity/],
    [{ machine: { models: { review: [] } } }, /models\.review: must be a grade \(fast, standard, frontier\) or a non-empty list of reviewers/],
    [{ machine: { models: { review: pair('opus', 'high') } } }, /models\.review\[0\]: must be a grade \(fast, standard, frontier\), a candidate list or \{ command \}/],
    [{ machine: { models: { review: ['top'] } } }, /models\.review\[0\]: must be a grade/],
    [{ machine: { models: { review: [[]] } } }, /models\.review\[0\]: must be a grade \(fast, standard, frontier\) or a non-empty list of candidates/],
    [{ machine: { models: { review: [[candidate('codex', 'gpt-5; rm -rf ~', 'medium')]] } } }, /models\.review\[0\]\[0\]\.model: must be a model name/],
    [{ machine: { models: { review: [[candidate('codex', 'gpt-5-codex', 'max')]] } } }, /models\.review\[0\]\[0\]\.effort: must be one of medium, high, xhigh/],
    [{ machine: { models: { review: [[candidate('antigravity', 'gemini-x', 'high')]] } } }, /models\.review\[0\]\[0\]\.effort: unknown key, expected one of host, model/],
    [{ machine: { models: { review: [[candidate('opencode', 'claude-x', 'high')]] } } }, /models\.review\[0\]\[0\]\.model: must be provider\/model/],
    ...['review\nrm -rf ~', '   '].map((command) => [{ machine: { models: { review: [{ command }] } } }, /models\.review\[0\]\.command: must be a command line/]),
    [{ machine: { models: { review: [{ command: 'review', model: 'opus' }] } } }, /models\.review\[0\]\.model: unknown key, expected one of command/],
  ]) assert.throws(() => resolveConfig(setup(files)), message);
});

test('config: a command reviewer run by its printed run line reads the brief, not the session stdin', () => {
  // The command reads its stdin through $(cat) and holds single quotes, as agy -p "$(cat)" with a quoted argument would.
  const at = setup({ machine: { models: { review: [{ command: `printf 'got: %s' "$(cat)"` }] } } });
  const json = spawnSync(process.execPath, [script, at.project, '--json'], { encoding: 'utf8', env: { ...process.env, ...at.env } });
  assert.equal(json.status, 0, json.stderr);
  const folder = mkdtempSync(join(tmpdir(), 'config-review-'));
  writeFileSync(join(folder, 'review.txt'), 'the brief and diff');
  const review = spawnSync('sh', ['-c', JSON.parse(json.stdout).models.review[0].run], { cwd: folder, input: 'session stdin', encoding: 'utf8', timeout: 10_000 });
  assert.equal(review.stdout, 'got: the brief and diff');
});

test('config: a file is refused for a key outside the three roles, a value off the lists, or a machine config key it does not know', () => {
  for (const [files, message] of [
    [{ machine: { models: { roles: { deep: pair('opus', 'high') } } } }, /models\.roles: unknown key/],
    [{ machine: { models: { build: { host: 'claude', model: 'opus', effort: 'high' } } } }, /models\.build: must be a grade \(fast, standard, frontier\) or a non-empty list of candidates/],
    [{ machine: { models: { build: 'best' } } }, /models\.build: must be a grade/],
    [{ machine: { models: { review: [pair('claude-opus-5', 'high')] } } }, /models\.review\[0\]\[0\]\.model: must be one of haiku, sonnet, opus, fable/],
    [{ machine: { models: { light: [{ host: 'claude', model: 'sonnet' }] } } }, /models\.light\[0\]\.effort: must be one of medium, high, xhigh, max/],
    // An effort below medium, on every host.
    [{ committed: { models: { light: pair('sonnet', 'low') } } }, /models\.light\[0\]\.effort: must be one of medium, high, xhigh, max/],
    [{ machine: { models: { light: [candidate('codex', 'gpt-x', 'minimal')] } } }, /models\.light\[0\]\.effort: must be one of medium, high, xhigh/],
    [{ machine: { models: { light: [candidate('antigravity', 'gemini-x-low')] } } }, /models\.light\[0\]\.model: names an effort below medium/],
    [{ machine: { models: { light: [candidate('opencode', 'anthropic/claude-x', 'low')] } } }, /models\.light\[0\]\.effort: must be a variant name .*not below medium/],
    [{ machine: { grades: { claude: { fast: { model: 'haiku', effort: 'low' } } } } }, /grades\.claude\.fast\.effort: must be one of medium, high, xhigh, max/],
    [{ machine: { grades: { codex: { top: { model: 'gpt-x', effort: 'high' } } } } }, /grades\.codex\.top: unknown key, expected one of fast, standard, frontier/],
    [{ machine: { grades: { codex: { fast: { host: 'claude', model: 'gpt-x', effort: 'high' } } } } }, /grades\.codex\.fast\.host: unknown key/],
    [{ machine: { hosts: ['codex'] } }, /hosts: must be a list of hosts from claude, codex, antigravity, opencode, each once, claude among them/],
    [{ machine: { hosts: ['claude', 'claude'] } }, /hosts: must be a list of hosts/],
    [{ machine: { hosts: ['claude', 'opencode'] } }, /hosts: opencode has no row for fast, set grades\.opencode\.fast/],
    [{ committed: { hosts: ['claude'] } }, /cedarloom\.json: hosts: machine-only, set it in the machine config/],
    [{ machine: { repos: { 'owner/repo': { grades: {} } } } }, /repos\["owner\/repo"\]\.grades: unknown key/],
    [{ machine: { startLabel: 'ready', models: {} } }, /cedarloom\.json: startLabel: unknown key, expected one of \$schema, models, monitor, repos/],
    [{ machine: { repos: { 'owner/repo': { monitor: {} } } } }, /repos\["owner\/repo"\]\.monitor: unknown key, expected one of models/],
    [{ committed: { rules: { extra: '/etc/org-rules.md' } } }, /cedarloom\.json: rules: machine config only, set it there/],
    [{ machine: { repos: { 'owner/repo': { rules: { extra: '/etc/org-rules.md' } } } } }, /repos\["owner\/repo"\]\.rules: unknown key/],
    [{ machine: { rules: { extra: 'org-rules.md' } } }, /rules\.extra: must be the absolute path of a rules file/],
    [{ machine: { repos: { 'owner/repo': { models: { review: [pair('opus', 'top')] } } } } }, /repos\["owner\/repo"\]\.models\.review\[0\]\[0\]\.effort: must be one of/],
    [{ machine: { repos: { 'https://github.com/owner/repo': {} } } }, /repos\["https:\/\/github\.com\/owner\/repo"\]: must name a repository as owner\/repo/],
    [{ machine: { repos: { 'owner/repo': {}, 'Owner/Repo': {} } } }, /repos\["Owner\/Repo"\]: names the same repository as repos\["owner\/repo"\]/],
    [{ machine: { repos: { 'owner/repo.git': {} } } }, /repos\["owner\/repo\.git"\]: must name a repository as owner\/repo, without \.git/],
    [{ committed: { models: null } }, /cedarloom\.json: models: must be an object/],
  ]) assert.throws(() => resolveConfig(setup(files)), message);
});

test('config: a committed key a newer plugin version brings, at any depth, is ignored and named by its path, and the rest of the file applies; the hook warns the user only', () => {
  const at = setup({ committed: {
    futureKey: ['a'],
    trustedAuthors: ['bob'],
    features: { monitor: true, newSwitch: true, 'a\u001bb': false },
    readyIssues: { future: 1 },
    limits: { future: 1 },
    schedules: { future: 1, runs: { weekly: { enabled: true }, maintain: { future: 1, time: { future: 1, at: 'Sun 04:00' } } } },
    models: { depth: {}, review: [[{ ...candidate('claude', 'opus', 'high'), future: 1 }]], light: [{ ...candidate('claude', 'opus', 'high'), future: 1 }] },
  } });
  const resolved = resolveConfig(at);
  assert.deepEqual(resolved.ignored, ['futureKey', 'limits.future', 'features.newSwitch', 'features.a?b', 'readyIssues.future', 'schedules.future', 'schedules.runs.weekly', 'schedules.runs.maintain.future', 'schedules.runs.maintain.time.future', 'models.depth', 'models.review[0][0].future', 'models.light[0].future']);
  assert.deepEqual(resolved.trustedAuthors, ['bob']);
  assert.equal(resolved.features.monitor, true);
  assert.equal(resolved.schedules.runs.maintain.time.at, 'Sun 04:00');
  const hook = spawnSync(process.execPath, [script, at.project, '--hook'], { encoding: 'utf8', env: { ...process.env, ...at.env } });
  const { systemMessage, hookSpecificOutput } = JSON.parse(hook.stdout);
  assert.ok(systemMessage.includes(join(at.project, 'cedarloom.json')) && systemMessage.includes('futureKey') && systemMessage.includes('features.newSwitch'), systemMessage);
  assert.match(hookSpecificOutput.additionalContext, /light opus high/);
  assert.ok(!hookSpecificOutput.additionalContext.includes('futureKey') && !hookSpecificOutput.additionalContext.includes('newSwitch'));
  assert.throws(() => resolveConfig(setup({ committed: { repos: {} } })), /cedarloom\.json: repos: machine config only/);
  // An unknown key beside a wrong value of a known key: the value still refuses the file.
  for (const [committed, message] of [
    [{ features: { newSwitch: true, rules: false } }, /features\.rules: a committed file may only turn a feature on/],
    [{ limits: { future: 1, maxWorkers: 0 } }, /limits\.maxWorkers: must be a whole number from 1 to 64/],
    [{ models: { light: [{ ...candidate('claude', 'sonnet', 'low'), future: 1 }] } }, /models\.light\[0\]\.effort: must be one of/],
    [{ schedules: { runs: { maintain: { future: 1, enabled: true } } } }, /schedules\.runs\.maintain\.enabled: a committed file may only switch off/],
    [{ readyIssues: { future: 1, enabled: true } }, /readyIssues\.enabled: a committed file may only switch off/],
  ]) assert.throws(() => resolveConfig(setup({ committed })), message);
});

test('config: dispatchWorkflows adds up over the machine config and its repos section; a committed file or a path is refused', () => {
  const at = setup({ machine: { dispatchWorkflows: ['snapshots.yml'], repos: { 'owner/repo': { dispatchWorkflows: ['docs.yaml', 'snapshots.yml'] } } } });
  assert.deepEqual(resolveConfig({ ...at, repo: 'owner/repo' }).dispatchWorkflows, ['snapshots.yml', 'docs.yaml']);
  assert.throws(() => resolveConfig(setup({ committed: { dispatchWorkflows: ['snapshots.yml'] } })), /cedarloom\.json: dispatchWorkflows:/);
  for (const file of ['.github/workflows/snapshots.yml', 'snapshots', '-x.yml', '$x.yml']) assert.throws(() => resolveConfig(setup({ machine: { dispatchWorkflows: [file] } })), /dispatchWorkflows:/, file);
});

test('config: merge is on only where the owner turns it on and no layer turns it off; sensitivePaths, hotFiles and trustedAuthors add up; machine-only keys stay on the machine', () => {
  const merged = (machine, committed) => resolveConfig({ ...setup({ machine, committed }), repo: 'owner/repo' }).merge;
  const local = (settings) => ({ repos: { 'owner/repo': settings } });
  assert.equal(merged(undefined, undefined), false);
  assert.equal(merged({ merge: true }, undefined), true);
  assert.equal(merged(local({ merge: true }), undefined), true);
  assert.equal(merged(undefined, { merge: true }), false);
  assert.equal(merged({ merge: true }, { merge: false }), false);
  assert.equal(merged({ merge: false, ...local({ merge: true }) }, undefined), false);
  assert.equal(merged({ merge: true, ...local({ merge: false }) }, { merge: true }), false);
  // Brackets are literal path characters (a framework's route folders), not wildcards.
  assert.deepEqual(resolveConfig(setup({ committed: { sensitivePaths: ['src/app/[locale]/admin'] } })).sensitivePaths, ['src/app/[locale]/admin']);

  const at = setup({ machine: { sensitivePaths: ['infra'], trustedAuthors: ['bot-a[bot]'], maxWorkers: 3, workerPermissionMode: 'acceptEdits', watch: { repos: { 'owner/repo': { path: '/srv/repo' } } }, ...local({ sensitivePaths: ['deploy/'], hotFiles: ['README.md'] }) }, committed: { sensitivePaths: ['infra', 'secrets'], trustedAuthors: ['bot-b[bot]'], hotFiles: ['docs/a.md', 'README.md'] } });
  const { sensitivePaths, hotFiles, trustedAuthors, maxWorkers, workerPermissionMode, watch } = resolveConfig({ ...at, repo: 'owner/repo' });
  assert.deepEqual(sensitivePaths, ['infra', 'deploy/', 'secrets']);
  assert.deepEqual(hotFiles, ['README.md', 'docs/a.md']);
  assert.deepEqual(trustedAuthors, ['bot-a[bot]', 'bot-b[bot]']);
  const trusted = (machine, committed) => resolveConfig({ ...setup({ machine, committed }), repo: 'owner/repo' }).trustedAuthors;
  assert.deepEqual(trusted({ trustedAuthors: ['coderabbitai[bot]', 'dependabot[bot]'] }, { trustedAuthors: ['coderabbitai[bot]'] }), ['coderabbitai[bot]', 'dependabot[bot]']);
  assert.deepEqual(trusted({ trustedAuthors: ['coderabbitai[bot]', 'dependabot[bot]'], ...local({ trustedAuthors: ['renovate[bot]'] }) }, { trustedAuthors: ['coderabbitai[bot]', 'app[bot]'] }), ['coderabbitai[bot]', 'dependabot[bot]', 'renovate[bot]', 'app[bot]']);
  assert.equal(maxWorkers, 3);
  assert.equal(workerPermissionMode, 'acceptEdits');
  assert.deepEqual(watch, { owners: {}, repos: { 'owner/repo': { path: '/srv/repo' } }, paused: [], cleanupTime: '03:00' });
  // A switched-off owner with a priority and nested repository entries, one switched back on, and a switched-off repository of another owner.
  const owners = { CedarLoom: { priority: 'low', enabled: false, repos: { 'CedarLoom/second-brain': { priority: 'high' }, 'CedarLoom/cedarloom': { priority: 'low', path: '/srv/cedarloom', enabled: true } } } };
  assert.deepEqual(resolveConfig(setup({ machine: { watch: { owners, repos: { 'acme/site': { priority: 'normal', enabled: false } } } } })).watch, { owners, repos: { 'acme/site': { priority: 'normal', enabled: false } }, paused: [], cleanupTime: '03:00' });
  assert.deepEqual(resolveConfig(setup({ machine: { watch: { paused: ['owner/repo'] } } })).watch.paused, ['owner/repo']);
  assert.equal(resolveConfig(setup()).maxWorkers, 'auto');
  assert.equal(resolveConfig(setup()).workerPermissionMode, 'auto');
  assert.equal(resolveConfig(setup()).runtime, 'plain');
  assert.equal(resolveConfig(setup()).terminalCommand, null);
  // A missing adapter file is the runtime's error, not the config's.
  const adapter = join(tmpdir(), 'no-such-adapter.mts');
  assert.equal(resolveConfig(setup({ machine: { runtime: adapter } })).runtime, adapter);
  assert.equal(resolveConfig(setup({ machine: { runtime: 'herdr' } })).runtime, 'herdr');
  assert.equal(resolveConfig(setup()).resumeOnReply, true);
  assert.equal(resolveConfig({ ...setup({ machine: { resumeOnReply: true }, committed: { resumeOnReply: false } }), repo: 'owner/repo' }).resumeOnReply, false);

  for (const [files, message] of [
    [{ committed: { watch: { repos: {} } } }, /cedarloom\.json: watch: machine-only, set it in the machine config/],
    [{ committed: { maxWorkers: 9 } }, /cedarloom\.json: maxWorkers: machine-only/],
    [{ machine: local({ maxWorkers: 9 }) }, /repos\["owner\/repo"\]\.maxWorkers: unknown key/],
    [{ committed: { workerPermissionMode: 'bypassPermissions' } }, /cedarloom\.json: workerPermissionMode: machine-only/],
    [{ machine: local({ workerPermissionMode: 'bypassPermissions' }) }, /repos\["owner\/repo"\]\.workerPermissionMode: unknown key/],
    [{ machine: { workerPermissionMode: 'plan' } }, /cedarloom\.json: workerPermissionMode: must be one of default, acceptEdits, auto, dontAsk, bypassPermissions/],
    [{ committed: { runtime: 'terminal' } }, /cedarloom\.json: runtime: machine-only/],
    [{ machine: local({ runtime: 'terminal' }) }, /repos\["owner\/repo"\]\.runtime: unknown key/],
    [{ committed: { merge: 'yes' } }, /cedarloom\.json: merge: must be true or false/],
    [{ machine: local({ merge: {} }) }, /repos\["owner\/repo"\]\.merge: must be true or false/],
    [{ committed: { sensitivePaths: '.github' } }, /sensitivePaths: must be a list of paths from the repository root/],
    ...['infra/*', '/infra', './infra', 'a/../infra', 'a//b', '*.tf'].map((path) => [{ machine: { sensitivePaths: ['ok/dir/', path] } }, /sensitivePaths: must be a list of paths from the repository root/]),
    ...['docs/', 'docs/*.md', '/README.md'].map((path) => [{ committed: { hotFiles: ['README.md', path] } }, /hotFiles: must be a list of file paths from the repository root/]),
    [{ committed: { merge: { allowed: true } } }, /cedarloom\.json: merge: must be true or false/],
    [{ machine: { maxWorkers: 0 } }, /maxWorkers: must be "auto" or a whole number from 1 to 64/],
    [{ machine: { watch: { repos: { 'owner/repo': { path: 'relative/path' } } } } }, /watch\.repos\["owner\/repo"\]\.path: must be the absolute path/],
    [{ machine: { watch: { repos: { 'owner/repo': '/srv/repo' } } } }, /watch\.repos\["owner\/repo"\]: must be an object/],
    [{ machine: { watch: { owners: { owner: { priority: 'urgent' } } } } }, /watch\.owners\["owner"\]\.priority: must be one of high, normal, low/],
    [{ machine: { watch: { owners: { owner: { repos: { 'owner/repo': { priority: 'off' } } } } } } }, /watch\.owners\["owner"\]\.repos\["owner\/repo"\]\.priority: must be one of high, normal, low/],
    [{ machine: { watch: { owners: { owner: { repos: { 'other/repo': {} } } } } } }, /watch\.owners\["owner"\]\.repos\["other\/repo"\]: not a repository of owner/],
    [{ machine: { watch: { repos: { 'owner/repo': { enabled: 'no' } } } } }, /watch\.repos\["owner\/repo"\]\.enabled: must be true or false/],
    [{ machine: { watch: { owners: { owner: {} }, repos: { 'Owner/repo': {} } } } }, /watch\.repos\["Owner\/repo"\]: its owner is in watch\.owners, put it under watch\.owners\["Owner"\]\.repos/],
    [{ machine: { watch: { owners: ['owner'] } } }, /watch\.owners: must be an object keyed by GitHub user or organization login/],
    ...[['owner'], ['owner/repo', 'Owner/Repo'], ['owner/repo.git']].map((paused) => [{ machine: { watch: { paused } } }, /watch\.paused: must be a list of repositories as owner\/repo, without \.git, each once/]),
  ]) assert.throws(() => resolveConfig(setup(files)), message);
});

test('config: each feature and the mode come from the last layer that sets them; a committed file may only turn a feature on and may not set the mode', () => {
  assert.deepEqual(resolveConfig(setup()).features, { rules: true, guard: true, away: true, monitor: false, scores: true });
  assert.equal(resolveConfig(setup()).mode, 'here');
  const at = { ...setup({ machine: { mode: 'away', features: { rules: false, monitor: true, guard: false }, repos: { 'owner/repo': { features: { monitor: false, away: false } } } }, committed: { features: { rules: true, monitor: true } } }), repo: 'owner/repo' };
  assert.deepEqual(resolveConfig(at).features, { rules: true, guard: false, away: false, monitor: true, scores: true });
  assert.equal(resolveConfig(at).mode, 'away');
  for (const [files, message] of [
    ...['rules', 'guard', 'away', 'monitor', 'scores'].map((key) => [{ committed: { features: { [key]: false } } }, new RegExp(`cedarloom\\.json: features\\.${key}: a committed file may only turn a feature on`)]),
    [{ committed: { mode: 'here' } }, /cedarloom\.json: mode: set it in the machine config or its repos section/],
    [{ machine: { features: { rules: 'off' } } }, /features\.rules: must be true or false/],
    [{ machine: { features: { orchestration: false } } }, /features\.orchestration: unknown key, expected one of rules, guard, away, monitor/],
    [{ machine: { mode: 'Away' } }, /mode: must be one of here, away/],
  ]) assert.throws(() => resolveConfig(setup(files)), message);
});

test('config: readyIssues and schedules switch on only in the machine config or its repos section, off in any layer wins, values come from the last layer', () => {
  const resolved = (machine, committed) => resolveConfig({ ...setup({ machine, committed }), repo: 'owner/repo' });
  const local = (settings) => ({ repos: { 'owner/repo': settings } });
  const run = (at) => ({ enabled: false, time: { on: true, at }, merges: { on: false, count: 25 } });
  const none = resolved(undefined, undefined);
  assert.deepEqual({ readyIssues: none.readyIssues, schedules: none.schedules }, {
    readyIssues: { enabled: false, label: 'cl:ready' },
    schedules: { enabled: true, minRoom: 30, runs: { maintain: run('Mon 04:00'), backlog: run('Thu 04:00') } },
  });
  for (const [machine, committed, enabled] of [
    [{ readyIssues: { enabled: true } }, undefined, true],
    [local({ readyIssues: { enabled: true } }), undefined, true],
    [{ readyIssues: { enabled: true }, ...local({ readyIssues: { enabled: false } }) }, undefined, false],
    [{ readyIssues: { enabled: false }, ...local({ readyIssues: { enabled: true } }) }, undefined, false],
    [{ readyIssues: { enabled: true } }, { readyIssues: { enabled: false } }, false],
  ]) assert.equal(resolved(machine, committed).readyIssues.enabled, enabled, JSON.stringify({ machine, committed }));
  assert.equal(resolved({ readyIssues: { label: 'ready' }, ...local({ readyIssues: { label: 'agent: go' } }) }, undefined).readyIssues.label, 'agent: go');
  // A run switched on locally, its time trigger switched off by the committed file: the time stays.
  const maintain = { enabled: true, time: { on: true, at: 'Tue 05:00' }, merges: { on: true, count: 10 }, models: pair('opus', 'high') };
  const on = resolved({ schedules: { minRoom: 50 }, ...local({ schedules: { runs: { maintain } } }) }, { schedules: { runs: { maintain: { time: { on: false }, merges: { count: 12 } } } } }).schedules;
  assert.deepEqual(on, { enabled: true, minRoom: 50, runs: { maintain: { enabled: true, time: { on: false, at: 'Tue 05:00' }, merges: { on: true, count: 12 }, models: pair('opus', 'high') }, backlog: run('Thu 04:00') } });
  assert.equal(resolved({ schedules: { runs: { maintain } } }, { schedules: { enabled: false } }).schedules.enabled, false);
  assert.equal(resolved({ schedules: { runs: { maintain } } }, { schedules: { runs: { maintain: { enabled: false } } } }).schedules.runs.maintain.enabled, false);
});

test('config: a malformed readyIssues or schedules is refused', () => {
  for (const [files, message] of [
    [{ machine: { schedules: { runs: { security: { enabled: true } } } } }, /schedules\.runs\.security: unknown key, expected one of maintain, backlog/],
    [{ machine: { schedules: ['Mon 04:00'] } }, /schedules: must be an object/],
    [{ machine: { readyIssues: { enabled: 'yes' } } }, /readyIssues\.enabled: must be true or false/],
    ...[-1, 101, 2.5, '30'].map((room) => [{ machine: { schedules: { minRoom: room } } }, /schedules\.minRoom: must be a whole number from 0 to 100/]),
    ...[0, 1001, 2.5].map((count) => [{ machine: { schedules: { runs: { maintain: { merges: { count } } } } } }, /merges\.count: must be a whole number from 1 to 1000/]),
    [{ machine: { schedules: { runs: { maintain: { models: [candidate('codex', 'gpt-x', 'high')] } } } } }, /schedules\.runs\.maintain\.models: must name a Claude candidate/],
    [{ machine: { schedules: { runs: { maintain: { models: pair('opus', 'huge') } } } } }, /schedules\.runs\.maintain\.models\[0\]\.effort: must be one of/],
    [{ committed: { coordinatorHours: 4 } }, /cedarloom\.json: coordinatorHours: machine-only/],
    [{ machine: { coordinatorHours: 4, repos: { 'owner/repo': { coordinatorHours: 4 } } } }, /repos\["owner\/repo"\]\.coordinatorHours: unknown key/],
    ...[0, 169, 2.5, '8'].map((hours) => [{ machine: { coordinatorHours: hours } }, /coordinatorHours: must be a whole number from 1 to 168/]),
    [{ machine: { readyIssues: { size: 2 } } }, /readyIssues\.size: unknown key, expected one of enabled, label/],
    ...[0, 1001, 2.5, '3'].flatMap((n) => [
      [{ machine: { maxOpenPullRequests: n } }, /^.*: maxOpenPullRequests: must be a whole number from 1 to 1000/],
      [{ machine: { watch: { owners: { acme: { maxOpenPullRequests: n } } } } }, /watch\.owners\["acme"\]\.maxOpenPullRequests: must be a whole number from 1 to 1000/],
      [{ committed: { limits: { maxOpenPullRequests: n } } }, /cedarloom\.json: limits\.maxOpenPullRequests: must be a whole number from 1 to 1000/],
    ]),
    ...[0, 65, 2.5, '3'].map((n) => [{ machine: { watch: { repos: { 'owner/repo': { maxWorkers: n } } } } }, /watch\.repos\["owner\/repo"\]\.maxWorkers: must be a whole number from 1 to 64/]),
    [{ machine: { limits: { maxWorkers: 1 } } }, /limits: unknown key/],
    ...['', 'a,b', ' ready', 'ready ', '-ready', 'CL:Session', 'needs-owner', 'x'.repeat(51), 'a\u0007b', 7].map((label) => [{ machine: { readyIssues: { label } } }, /readyIssues\.label: must be a label name of 1 to 50 characters/]),
  ]) assert.throws(() => resolveConfig({ ...setup(files), repo: 'owner/repo' }), message);
});

test('config: a run time takes a weekday, every 2 weeks or a day of the month from 1st to 28th', () => {
  const at = (when) => resolveConfig({ ...setup({ machine: { schedules: { runs: { backlog: { time: { at: when } } } } } }), repo: 'owner/repo' }).schedules.runs.backlog.time.at;
  for (const when of ['Sun 23:59', '2w Tue 04:00', '1st 00:00', '2nd 04:00', '3rd 04:00', '4th 04:00', '11th 04:00', '12th 04:00', '13th 04:00', '21st 04:00', '22nd 04:00', '23rd 04:00', '28th 04:00']) assert.equal(at(when), when);
  for (const when of ['Mon 4:00', 'mon 04:00', 'Monday 04:00', 'Mon 24:00', 'Mon 04:60', 'Mon  04:00', '29th 04:00', '31st 04:00', '1th 04:00', '11st 04:00', '12nd 04:00', '13rd 04:00', '2w 1st 04:00', '3w Mon 04:00', '', true, 7]) {
    assert.throws(() => at(when), /schedules\.runs\.backlog\.time\.at: must be a weekday and time as "Mon 04:00"/, String(when));
  }
});

test('config: a committed file may only switch off, raise merges.count or name a later or rarer time', () => {
  const resolved = (machine, committed) => resolveConfig({ ...setup({ machine, committed }), repo: 'owner/repo' }).schedules.runs.maintain;
  const time = (when) => ({ schedules: { runs: { maintain: { time: { at: when } } } } });
  const count = (n) => ({ schedules: { runs: { maintain: { merges: { count: n } } } } });
  const local = (settings) => ({ repos: { 'owner/repo': settings } });
  for (const [path, value] of [
    ['readyIssues.enabled', { readyIssues: { enabled: true } }],
    ['schedules.enabled', { schedules: { enabled: true } }],
    ['schedules.runs.maintain.enabled', { schedules: { runs: { maintain: { enabled: true } } } }],
    ['schedules.runs.maintain.time.on', { schedules: { runs: { maintain: { time: { on: true } } } } }],
    ['schedules.runs.maintain.merges.on', { schedules: { runs: { maintain: { merges: { on: true } } } } }],
  ]) assert.throws(() => resolved(undefined, value), new RegExp(`cedarloom\\.json: ${path.replaceAll('.', '\\.')}: a committed file may only switch off`));
  for (const [path, value] of [
    ['readyIssues.label', { readyIssues: { label: 'go' } }],
    ['schedules.minRoom', { schedules: { minRoom: 80 } }],
    ['schedules.runs.maintain.models', { schedules: { runs: { maintain: { models: pair('fable', 'max') } } } }],
  ]) assert.throws(() => resolved(undefined, value), new RegExp(`cedarloom\\.json: ${path.replaceAll('.', '\\.')}: set it in the machine config or its repos section`));
  // Later in the period or rarer than the time before it, from the default or the local layer.
  for (const [before, after] of [[undefined, 'Mon 04:00'], [undefined, 'Mon 05:00'], [undefined, 'Sun 00:00'], [undefined, '2w Mon 03:00'], [undefined, '1st 00:00'], ['Wed 04:00', 'Wed 04:00'], ['2w Tue 04:00', '2w Fri 04:00'], ['2w Sun 04:00', '3rd 04:00'], ['10th 04:00', '11th 01:00']]) {
    assert.equal(resolved(before && local(time(before)), time(after)).time.at, after, `${before} to ${after}`);
  }
  for (const [before, after] of [[undefined, 'Mon 03:59'], ['Wed 04:00', 'Tue 23:00'], ['2w Mon 04:00', 'Sun 04:00'], ['1st 04:00', 'Sun 04:00'], ['1st 04:00', '2w Sun 04:00'], ['10th 04:00', '9th 23:00']]) {
    assert.throws(() => resolved(before && local(time(before)), time(after)), /cedarloom\.json: schedules\.runs\.maintain\.time\.at: .* a committed file may only name a later or rarer time/, `${before} to ${after}`);
  }
  assert.equal(resolved(undefined, count(25)).merges.count, 25);
  assert.equal(resolved(local(count(10)), count(11)).merges.count, 11);
  assert.throws(() => resolved(undefined, count(24)), /cedarloom\.json: schedules\.runs\.maintain\.merges\.count: 24 is below 25 .* a committed file may only raise it/);
  assert.throws(() => resolved(local(count(40)), count(30)), /merges\.count: 30 is below 40/);
});

test('config: a repository\'s limits come from its watch entry, else its priority, and a committed value counts only below them', () => {
  const limits = (machine, committed) => resolveConfig({ ...setup({ machine, committed }), repo: 'owner/repo' }).limits;
  const entry = (e) => ({ watch: { repos: { 'owner/repo': e } } });
  assert.deepEqual(limits(undefined, undefined), { maxWorkers: 2, maxOpenPullRequests: 5 });
  assert.deepEqual(limits(entry({ priority: 'high' }), { limits: { maxWorkers: 3 } }), { maxWorkers: 3, maxOpenPullRequests: 8 });
  assert.deepEqual(limits(entry({ maxWorkers: 6, maxOpenPullRequests: 3 }), { limits: { maxWorkers: 6 } }), { maxWorkers: 6, maxOpenPullRequests: 3 });
  assert.deepEqual(limits(entry({ priority: 'low' }), { limits: { maxWorkers: 2, maxOpenPullRequests: 6 } }), { maxWorkers: 1, maxOpenPullRequests: 2 });
  assert.equal(resolveConfig(setup({ committed: { limits: { maxWorkers: 1 } } })).limits, null);
});

test('config: a committed file may set priority to high, normal or low, and nothing else', () => {
  const priority = (committed) => resolveConfig({ ...setup({ committed }), repo: 'owner/repo' });
  assert.deepEqual([priority({ priority: 'low' }).priority, priority({ priority: 'low' }).ignored, priority({}).priority], ['low', [], null]);
  assert.throws(() => priority({ priority: 'urgent' }), /cedarloom\.json: priority: must be one of high, normal, low/);
});

test('config: the owner/repo of a remote URL on gh\'s host as gh reads it', () => {
  for (const [url, repo, host] of [
    ['https://github.com/owner/repo.git', 'owner/repo'],
    ['https://user:token@www.github.com:443/owner/repo/', 'owner/repo'],
    ['ssh://git@github.com/owner/repo', 'owner/repo'],
    ['git+https://github.com/owner/repo', 'owner/repo'],
    ['git@github.com:owner/repo.git', 'owner/repo'],
    ['github.com-work:owner/re.po', 'owner/re.po'],
    ['git@github.com:/owner/repo', 'owner/repo'],
    ['https://ghe.example.com/owner/repo', 'owner/repo', 'ghe.example.com'],
    ['https://ghe.example.com/owner/repo', undefined],
    ['git@gitlab.com:owner/repo.git', undefined],
    ['https://evil.example#@github.com/owner/repo', undefined],
    ['https://github.com/group/sub/repo.git', undefined],
    ['/srv/git/owner/repo.git', undefined],
    ['file:///srv/owner/repo', undefined],
    ['C:\\git\\owner\\repo', undefined],
    ['https://github.com/owner', undefined],
  ]) assert.equal(repoOfUrl(url, host), repo, url);
});

test('config: the command prints each role with its layer, and exits 1 on a refused file', () => {
  // The project is no git repository: the repos section applies to none, and the lookup goes on.
  const at = setup({ machine: { models: { light: pair('haiku', 'medium') }, repos: { 'owner/repo': { models: { light: pair('fable', 'max') } } } } });
  const run = (project, ...args) => spawnSync(process.execPath, [script, project, ...args], { encoding: 'utf8', env: { ...process.env, ...at.env } });
  const printed = run(at.project);
  assert.equal(printed.status, 0);
  assert.match(printed.stdout, /^light: claude haiku medium \(machine\)$/m);
  assert.match(printed.stdout, /^build: frontier: claude opus high \(default\)$/m);
  const refused = setup({ committed: { models: { light: pair('sonnet', 'low') } } });
  const failed = run(refused.project);
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /models\.light\[0\]\.effort: must be one of/);
});

test('config: the hook leaves out a refused committed cedarloom.json, naming it and its first refused key, and reads no FIFO or endless file', () => {
  // Linux only: /proc/self/pagemap reads as a regular file of size 0 that never ends.
  const plant = [
    (file) => (writeFileSync(file, JSON.stringify({ models: { review: [{ command: 'x', plantedFeature: true }], light: pair('opus', 'high') } })), true),
    (file) => spawnSync('mkfifo', [file]).status === 0,
    ...(process.platform === 'linux' ? [(file) => (symlinkSync('/proc/self/pagemap', file), true)] : []),
  ];
  for (const make of plant) {
    const at = setup({ machine: { models: { light: pair('haiku', 'medium') } } });
    const file = join(at.project, 'cedarloom.json');
    assert.ok(make(file));
    const run = spawnSync(process.execPath, [script, at.project, '--hook'], { encoding: 'utf8', env: { ...process.env, ...at.env }, timeout: 10_000, killSignal: 'SIGKILL' });
    assert.equal(run.status, 0, run.stderr);
    const { systemMessage, hookSpecificOutput } = JSON.parse(run.stdout);
    assert.ok(systemMessage.includes(file), systemMessage);
    assert.match(hookSpecificOutput.additionalContext, /light haiku medium/);
    // The repository's own text reaches only the user, never the model's context.
    assert.ok(!hookSpecificOutput.additionalContext.includes('plantedFeature'), hookSpecificOutput.additionalContext);
  }
});

test('config: the hook leaves out a committed file that adds a codex reviewer and lists the reviewers of the other layers', () => {
  const at = setup({ machine: { models: { review: [pair('opus', 'high'), { command: 'my-review' }] } }, committed: { models: { review: [[candidate('codex', 'gpt-5-codex', 'medium')]] } } });
  const run = spawnSync(process.execPath, [script, at.project, '--hook'], { encoding: 'utf8', env: { ...process.env, ...at.env } });
  assert.equal(run.status, 0, run.stderr);
  const { systemMessage, hookSpecificOutput } = JSON.parse(run.stdout);
  assert.match(systemMessage, /cedarloom\.json: models\.review\[0\]\[0\]\.host: a committed file names Claude candidates only/);
  assert.match(hookSpecificOutput.additionalContext, /reviewers claude opus high; command `my-review` \(/);
  assert.match(hookSpecificOutput.additionalContext, /verifier opus high/);
  assert.ok(!hookSpecificOutput.additionalContext.includes('codex'), hookSpecificOutput.additionalContext);
});

test('config: the hook names each role\'s grade row or first candidate on its host, else the host default, and a reviewer\'s first candidate that runs there', () => {
  const at = setup({
    machine: {
      models: {
        build: [candidate('claude', 'opus', 'high'), candidate('codex', 'gpt-x', 'high'), candidate('antigravity', 'gemini-x-high'), candidate('opencode', 'anthropic/claude-x', 'high')],
        light: 'standard',
        review: [[candidate('antigravity', 'gemini-x-high'), candidate('codex', 'gpt-x', 'medium'), candidate('claude', 'opus', 'high')]],
      },
      // A grade's row on the session's host, though the grades run on Claude alone here.
      grades: { codex: { standard: { model: 'gpt-y', effort: 'xhigh' } }, antigravity: { standard: { model: 'gemini-y-medium' } } },
    },
  });
  // No agy or codex on the PATH: their lists cannot be read.
  const line = (host) => {
    const run = spawnSync(process.execPath, [script, at.project, '--hook', '--host', host], { encoding: 'utf8', env: { ...process.env, ...at.env, PATH: '' } });
    assert.equal(run.status, 0, run.stderr);
    return JSON.parse(run.stdout).hookSpecificOutput.additionalContext;
  };
  assert.match(line('codex'), /build gpt-x high .*reviewers codex gpt-x medium .*verifier the Codex default model .*light gpt-y xhigh/);
  assert.match(line('antigravity'), /build gemini-x-high .*reviewers antigravity gemini-x-high .*light gemini-y-medium/);
  assert.match(line('opencode'), /build anthropic\/claude-x high .*verifier the OpenCode default model .*light the OpenCode default model/);
  assert.match(line('claude'), /build opus high .*reviewers codex gpt-x medium .*verifier opus high .*light sonnet medium/);
  // Each host's session gets its own notes after the model line.
  for (const [host, name] of [['claude', 'Claude Code'], ['codex', 'Codex'], ['antigravity', 'Antigravity'], ['opencode', 'OpenCode']]) assert.match(line(host), new RegExp(`\\n# Host notes: ${name}\\n`));
});

test('config: the hook leaves out a machine config with an unknown key and warns, and the command still exits 1 on it', () => {
  const at = setup({ machine: { bogusKey: 1 }, committed: { models: { light: pair('opus', 'high') } } });
  const run = (...args) => spawnSync(process.execPath, [script, at.project, ...args], { encoding: 'utf8', env: { ...process.env, ...at.env } });
  const hook = run('--hook');
  assert.equal(hook.status, 0, hook.stderr);
  const { systemMessage, hookSpecificOutput } = JSON.parse(hook.stdout);
  assert.match(systemMessage, /^CedarLoom config: left out .*cedarloom\.json: bogusKey: unknown key/);
  assert.match(hookSpecificOutput.additionalContext, /light opus high/);
  assert.equal(run('--json').status, 1);
});

test('config: the committed file from stdin at a commit, so a working-tree edit does not change the lookup, with --repo naming the local section', () => {
  const at = setup({ machine: { repos: { 'owner/repo': { models: { build: pair('opus', 'high') } } } }, committed: { models: { light: pair('sonnet', 'high') } } });
  const git = (...args) => {
    const done = spawnSync('git', ['-C', at.project, '-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
    assert.equal(done.status, 0, done.stderr);
    return done.stdout;
  };
  git('init', '--quiet');
  git('add', 'cedarloom.json');
  git('commit', '--quiet', '-m', 'policy');
  const commit = git('rev-parse', 'HEAD').trim();
  writeFileSync(join(at.project, 'cedarloom.json'), JSON.stringify({ models: { light: pair('haiku', 'medium') } }));
  const input = git('show', `${commit}:cedarloom.json`);
  const looked = spawnSync(process.execPath, [script, '--repository', '-', '--repo', 'owner/repo', '--json'], { input, cwd: at.project, encoding: 'utf8', env: { ...process.env, ...at.env } });
  assert.equal(looked.status, 0, looked.stderr);
  const { models } = JSON.parse(looked.stdout);
  assert.deepEqual(models.light, role('sonnet', 'high', 'committed'));
  assert.deepEqual(models.build, role('opus', 'high', 'local'));
});

test('config: pluginHost is claude, codex or antigravity, in the machine config only', () => {
  assert.equal(resolveConfig({ ...setup({ machine: { pluginHost: 'antigravity' } }), repo: 'owner/repo' }).pluginHost, 'antigravity');
  for (const [files, message] of [
    [{ machine: { pluginHost: 'opencode' } }, /pluginHost: must be one of claude, codex, antigravity/],
    [{ committed: { pluginHost: 'codex' } }, /cedarloom\.json: pluginHost: machine-only/],
  ]) assert.throws(() => resolveConfig({ ...setup(files), repo: 'owner/repo' }), message);
});

test('config: usage.lines sets a host\'s 5-hour and weekly lines from 1 to 100, each 90 and 95 by default, in the machine config only', () => {
  assert.deepEqual(resolveConfig({ ...setup({ machine: { usage: { lines: { codex: { fiveHour: 80 } } } } }), repo: 'owner/repo' }).usage.lines, {
    claude: { fiveHour: 90, weekly: 95, layer: 'default' }, codex: { fiveHour: 80, weekly: 95, layer: 'machine' }, antigravity: { fiveHour: 90, weekly: 95, layer: 'default' },
  });
  for (const [files, message] of [
    [{ machine: { usage: { lines: { opencode: { fiveHour: 80 } } } } }, /usage\.lines\.opencode: unknown key, expected one of claude, codex, antigravity/],
    [{ machine: { usage: { lines: { codex: { monthly: 80 } } } } }, /usage\.lines\.codex\.monthly: unknown key/],
    ...[0, 100.5, '90'].map((pct) => [{ machine: { usage: { lines: { claude: { weekly: pct } } } } }, /usage\.lines\.claude\.weekly: must be a percent from 1 to 100/]),
    [{ machine: { usage: { enabled: false } } }, /usage\.enabled: unknown key, expected one of lines/],
    [{ committed: { usage: { lines: {} } } }, /cedarloom\.json: usage: machine-only/],
  ]) assert.throws(() => resolveConfig({ ...setup(files), repo: 'owner/repo' }), message);
});

test('config: notify.ntfy and notify.heartbeat are https URLs and containerEngine is podman, in the machine config only', () => {
  assert.doesNotThrow(() => resolveConfig({ ...setup({ machine: { notify: { ntfy: 'https://ntfy.sh/cl-3f9a1c7e5b2d4086', heartbeat: 'https://hc-ping.com/0d2b3c4e-5f60-4a7b-8c9d-0e1f2a3b4c5d' }, containerEngine: 'podman' } }), repo: 'owner/repo' }));
  for (const [files, message] of [
    ...['http://ntfy.sh/topic', 'https://ntfy.sh/', 'https://ntfy.sh/topic?x=1', 'https://user:pw@ntfy.sh/topic', 'ntfy.sh/topic', 7].map((ntfy) => [{ machine: { notify: { ntfy } } }, /notify\.ntfy: must be the https URL of an ntfy topic/]),
    ...['http://hc-ping.com/uuid', 'https://hc-ping.com/', 'https://hc-ping.com/uuid?create=1', 'https://hc-ping.com/uuid?', 'https://hc-ping.com/uuid#', ' https://hc-ping.com/uuid', 'https://hc-ping.com//', 'ftp://hc-ping.com/uuid'].map((heartbeat) => [{ machine: { notify: { heartbeat } } }, /notify\.heartbeat: must be the https ping URL of a heartbeat check/]),
    [{ machine: { notify: { email: 'a@b.c' } } }, /notify\.email: unknown key, expected one of ntfy, heartbeat/],
    [{ committed: { notify: { ntfy: 'https://ntfy.sh/topic' } } }, /cedarloom\.json: notify: machine-only/],
    [{ machine: { containerEngine: 'docker' } }, /containerEngine: must be "podman"/],
    [{ committed: { containerEngine: 'podman' } }, /cedarloom\.json: containerEngine: machine-only/],
  ]) assert.throws(() => resolveConfig({ ...setup(files), repo: 'owner/repo' }), message);
});

test('config: --json names each instruction layer the working rules hook adds, with its file, and the error that keeps one out', () => {
  const rules = fileURLToPath(new URL('../instructions/global.md', import.meta.url));
  const org = join(mkdtempSync(join(tmpdir(), 'config-org-')), 'org.md');
  writeFileSync(org, 'Org rule.\n');
  const layers = (extra) => {
    const at = setup({ machine: { rules: { extra } } });
    const json = spawnSync(process.execPath, [script, at.project, '--json'], { encoding: 'utf8', env: { ...process.env, ...at.env } });
    assert.equal(json.status, 0, json.stderr);
    return JSON.parse(json.stdout).instructions;
  };
  assert.deepEqual(layers(org), [{ name: 'working rules', file: rules }, { name: 'organization', file: org }]);
  const [, broken] = layers('/nonexistent/org-rules.md');
  assert.deepEqual({ ...broken, error: undefined }, { name: 'organization', file: '/nonexistent/org-rules.md', error: undefined });
  assert.ok(broken.error.includes('ENOENT'), broken.error);
});

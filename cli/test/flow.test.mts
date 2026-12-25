import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { CLI, parses, PLUGINS, VERSION } from './fixtures.mts';
import { testFolder } from '../../packages/shared/test/temp.mts';

// planHashOf of template() and of it with the description below, fixed so a change of the hash fails here.
const HASH = '05eeab234551ba0819c0d3cf0904b82031187414e0707f3f905cbf1b2a994ad0';
const HASH2 = 'bbe9f7b46290a71b2bdeb35fd6ef86a75758e8d9010e4eadce56d6057a104b19';
const GIT = ['/usr/bin/git', '/usr/local/bin/git', '/opt/homebrew/bin/git'].find((p) => existsSync(p)) ?? 'git';

// A read-only template whose one skill step runs the core workflow skill.
const template = (over = {}) => ({
  schemaVersion: 1,
  id: 'triage-proposals',
  name: 'Read-only triage',
  description: 'Analyze backlog and emit local proposals only.',
  entry: 'list',
  steps: [
    { id: 'list', kind: 'script', writeAccess: 'read-only', script: 'proposals-list', transitions: { ok: 'triage', fail: 'failed' } },
    { id: 'triage', kind: 'skill', writeAccess: 'read-only', role: 'triage', skill: 'workflow', transitions: { ok: 'done', fail: 'failed' } },
    { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'proposals-only' },
    { id: 'failed', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
  ],
  ...over,
});

test('cli flow: parses each subcommand, a file as an absolute path, and refuses anything else', async () => {
  await parses([
    [['flow', 'list', '--json'], { name: 'flow', args: ['list', '--json'] }],
    [['flow', 'catalog', '--json'], { name: 'flow', args: ['catalog', '--json'] }],
    [['flow', 'show', 'builtin/implement-review'], { name: 'flow', args: ['show', 'builtin/implement-review'] }],
    [['flow', 'validate', 't.flow.json', '--scope', 'user'], { name: 'flow', args: ['validate', resolve('t.flow.json'), '--scope', 'user'] }],
    [['flow', 'validate', '-', '--scope', 'user'], { name: 'flow', args: ['validate', '-', '--scope', 'user'] }],
    [['flow', 'save', 't.flow.json', '--expect', 'none', '--json'], { name: 'flow', args: ['save', resolve('t.flow.json'), '--expect', 'none', '--json'] }],
    [['flow', 'save', '-', '--expect', 'none', '--json'], { name: 'flow', args: ['save', '-', '--expect', 'none', '--json'] }],
    [['flow', 'delete', 'triage', '--expect', HASH, '--scope', 'user', '--json'], { name: 'flow', args: ['delete', 'triage', '--expect', HASH, '--scope', 'user', '--json'] }],
    [['flow', '--help'], { name: 'help' }],
  ], [['flow'], ['flow', 'list', 'x'], ['flow', 'list', '-'], ['flow', 'catalog', 'x'], ['flow', 'catalog', '--scope', 'user'], ['flow', 'show'], ['flow', 'show', '-'], ['flow', 'resolve', '-'], ['flow', 'save', 't.json'], ['flow', 'save', 't.json', '--expect', '-'], ['flow', 'preview', 't.json', '--expect', 'none'], ['flow', 'show', 'a', '--scope', 'user'], ['flow', 'list', '--yaml'], ['flow', 'run'], ['flow', 'validate', ''], ['flow', 'validate', '-', '-'], ['flow', 'delete', 'triage'], ['flow', 'delete', '-', '--expect', HASH], ['flow', 'delete', '../x', '--expect', HASH]]);
});

test('cli flow: saves, previews, lists, shows and resolves templates in the project and user folders; a stale planHash or an invalid template fails', () => {
  const home = realpathSync(testFolder('cli-flow-'));
  mkdirSync(join(home, 'claude', 'plugins'), { recursive: true });
  writeFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: join(PLUGINS, 'cedarloom'), version: VERSION }] } }));
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: join(home, 'claude'), XDG_CONFIG_HOME: join(home, 'config'), XDG_STATE_HOME: join(home, 'state'), XDG_DATA_HOME: join(home, 'data') };
  delete env['CLAUDE_CODE_PLUGIN_CACHE_DIR'];
  const repo = join(home, 'repo');
  mkdirSync(repo);
  execFileSync(GIT, ['-C', repo, 'init', '-q']);
  const cli = (...args: string[]) => spawnSync(process.execPath, [CLI, 'flow', ...args], { cwd: repo, env, encoding: 'utf8' });
  const json = (...args: string[]) => {
    const out = cli(...args, '--json');
    assert.equal(out.status, 0, `${args.join(' ')}: ${out.stderr}`);
    return JSON.parse(out.stdout);
  };
  const file = join(home, 't.flow.json');
  writeFileSync(file, JSON.stringify(template()));

  assert.deepEqual(json('validate', file), { valid: true, id: 'triage-proposals', scope: 'project', planHash: HASH });
  // A stale or invalid save leaves no folder behind.
  assert.equal(cli('save', file, '--expect', HASH2).status, 1);
  writeFileSync(file, JSON.stringify(template({ entry: 'missing' })));
  assert.equal(cli('save', file, '--expect', 'none').status, 1);
  assert.equal(existsSync(join(repo, '.cedarloom')), false);
  writeFileSync(file, JSON.stringify(template()));
  const first = json('save', file, '--expect', 'none');
  assert.deepEqual([first.file, first.previousPlanHash, first.planHash], [join(repo, '.cedarloom', 'flows', 'triage-proposals.flow.json'), null, HASH]);
  // A second save from the same start is stale.
  assert.equal(cli('save', file, '--expect', 'none').status, 1);

  writeFileSync(file, JSON.stringify(template({ description: 'Triage the backlog into local proposals.' })));
  const preview = json('preview', file);
  assert.deepEqual([preview.previousPlanHash, preview.nextPlanHash, preview.changed, preview.stepsChanged], [HASH, HASH2, true, []]);
  assert.equal(json('save', file, '--expect', HASH).previousPlanHash, HASH);
  assert.equal(json('save', file, '--expect', 'none', '--scope', 'user').file, join(home, 'config', 'cedarloom', 'flows', 'triage-proposals.flow.json'));

  const listed = json('list').templates.filter((t: { id: string }) => t.id === 'triage-proposals');
  assert.deepEqual(listed.map((t: { layer: unknown }) => t.layer), ['user', 'project']);
  const shown = json('show', 'triage-proposals');
  assert.deepEqual([shown.layer, shown.template.description, shown.planHash], ['user', 'Triage the backlog into local proposals.', HASH2]);
  const resolved = json('resolve', 'triage-proposals');
  assert.deepEqual(resolved.steps.map((s: { step: unknown; skill: unknown; layer: unknown }) => [s.step, s.skill, s.layer]), [['triage', 'workflow', 'core']]);

  const failure = (...args: string[]) => { const out = cli(...args, '--json'); return [out.status, JSON.parse(out.stdout)]; };
  assert.deepEqual(failure('show', 'nothing-here'), [1, { error: { code: 'flow.unknown', params: { id: 'nothing-here' } } }]);
  // A saved template broken by hand is replaced by the planHash preview gives for its bytes.
  const saved = join(repo, '.cedarloom', 'flows', 'triage-proposals.flow.json');
  writeFileSync(saved, '{"broken":');
  const broken = json('preview', file).previousPlanHash;
  assert.match(broken, /^[0-9a-f]{64}$/);
  assert.equal(json('save', file, '--expect', broken).previousPlanHash, broken);
  // Template text reaches the terminal escaped, as text and as JSON.
  writeFileSync(file, JSON.stringify(template({ id: 'loud', name: 'x\u001b[2Ky', description: 'z\u009b\u202e' })));
  json('save', file, '--expect', 'none');
  for (const out of [cli('show', 'loud').stdout, cli('show', 'loud', '--json').stdout, cli('list').stdout]) assert.doesNotMatch(out, /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202e]/);
  assert.equal(json('show', 'loud').template.description, 'z\u009b\u202e');
  // validate needs no repository; a repository config git runs refused fails the project's commands instead of hiding its templates.
  assert.equal(spawnSync(process.execPath, [CLI, 'flow', 'validate', file, '--scope', 'user'], { cwd: home, env, encoding: 'utf8' }).status, 0);
  const refused = join(home, 'refused');
  mkdirSync(refused);
  execFileSync(GIT, ['-C', refused, 'init', '-q']);
  execFileSync(GIT, ['-C', refused, 'config', 'core.pager', 'cat']);
  const inRefused = (...args: string[]) => spawnSync(process.execPath, [CLI, 'flow', ...args], { cwd: refused, env, encoding: 'utf8' }).status;
  assert.deepEqual([inRefused('validate', file, '--scope', 'user'), inRefused('list')], [0, 1]);
  const [list, triage, ...ends] = template().steps;
  writeFileSync(file, JSON.stringify(template({ steps: [list, { ...triage, role: 'nobody' }, ...ends] })));
  const [status, { error }] = failure('validate', file) as [number, { error: { code: string; params: { step?: string } } }];
  assert.deepEqual([status, error.code, error.params.step], [1, 'flow.invalid', 'triage']);
  writeFileSync(file, JSON.stringify(template({ steps: [list, triage, triage, ...ends] })));
  assert.equal((failure('validate', file)[1] as { error: { params: { step?: string } } }).error.params.step, 'triage');

  // `-` reads bounded JSON from stdin without touching a draft file, rejecting invalid JSON and inputs past MAX_FLOW_BYTES.
  const stdinCli = (input: string, ...args: string[]) => spawnSync(process.execPath, [CLI, 'flow', ...args], { cwd: repo, env, encoding: 'utf8', input });
  const stdinDoc = JSON.stringify(template({ id: 'from-stdin' }));
  const vIn = stdinCli(stdinDoc, 'validate', '-', '--scope', 'user', '--json');
  assert.equal(vIn.status, 0, vIn.stderr);
  assert.equal(JSON.parse(vIn.stdout).id, 'from-stdin');
  const pIn = stdinCli(stdinDoc, 'preview', '-', '--scope', 'user', '--json');
  assert.equal(pIn.status, 0, pIn.stderr);
  assert.equal(JSON.parse(pIn.stdout).previousPlanHash, null);
  const sIn = stdinCli(stdinDoc, 'save', '-', '--expect', 'none', '--scope', 'user', '--json');
  assert.equal(sIn.status, 0, sIn.stderr);
  assert.equal(JSON.parse(sIn.stdout).id, 'from-stdin');
  const badJson = stdinCli('{', 'validate', '-', '--scope', 'user');
  assert.equal(badJson.status, 1);
  assert.match(badJson.stderr, /<stdin>: invalid JSON/);
  const tooBig = stdinCli(' '.repeat(262_145), 'validate', '-', '--scope', 'user');
  assert.equal(tooBig.status, 1);
  assert.match(tooBig.stderr, /<stdin>: exceeds 262144 byte limit/);
  writeFileSync(file, JSON.stringify(template({ id: 'builtin/mine' })));
  assert.equal(cli('save', file, '--expect', 'none').status, 1);
  assert.equal(cli('save', file, '--expect', 'abc').status, 2);

  // A cloned repository's .cedarloom linked out of it: reads and saves refuse, and save makes nothing there.
  const other = join(home, 'other');
  mkdirSync(other);
  execFileSync(GIT, ['-C', other, 'init', '-q']);
  const outside = join(home, 'outside');
  mkdirSync(outside);
  symlinkSync(outside, join(other, '.cedarloom'));
  writeFileSync(file, JSON.stringify(template()));
  assert.equal(spawnSync(process.execPath, [CLI, 'flow', 'save', file, '--expect', 'none'], { cwd: other, env, encoding: 'utf8' }).status, 1);
  assert.deepEqual(readdirSync(outside), []);
  // --scope user never looks at the project's .cedarloom.
  assert.equal(spawnSync(process.execPath, [CLI, 'flow', 'preview', file, '--scope', 'user'], { cwd: other, env, encoding: 'utf8' }).status, 0);
  mkdirSync(join(outside, 'flows'), { mode: 0o700 });
  writeFileSync(join(outside, 'flows', 'triage-proposals.flow.json'), JSON.stringify(template()), { mode: 0o600 });
  // A user template of the id is found first, and the project's folder is not read.
  assert.equal(spawnSync(process.execPath, [CLI, 'flow', 'show', 'triage-proposals'], { cwd: other, env, encoding: 'utf8' }).status, 0);
  for (const args of [['list'], ['show', 'only-the-repository-has']]) assert.equal(spawnSync(process.execPath, [CLI, 'flow', ...args], { cwd: other, env, encoding: 'utf8' }).status, 1, args.join(' '));
});

test('cli flow catalog: lists each skill that resolves with its layer and each readable instruction file; a linked skill fails it', () => {
  const home = realpathSync(testFolder('cli-flow-catalog-'));
  mkdirSync(join(home, 'claude', 'plugins'), { recursive: true });
  writeFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: join(PLUGINS, 'cedarloom'), version: VERSION }] } }));
  // The external package holds spec and a skill the pin does not name, and none of the other pinned skills.
  const external = join(home, 'skills-package');
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: join(home, 'claude'), XDG_CONFIG_HOME: join(home, 'config'), XDG_STATE_HOME: join(home, 'state'), XDG_DATA_HOME: join(home, 'data'), CEDARLOOM_SKILLS_DIR: external };
  delete env['CLAUDE_CODE_PLUGIN_CACHE_DIR'];
  const skill = (dir: string) => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'SKILL.md'), '# skill\n'); };
  mkdirSync(external);
  writeFileSync(join(external, 'package.json'), '{}');
  skill(join(external, 'skills', 'spec'));
  skill(join(external, 'skills', 'triage-x'));
  skill(join(home, 'config', 'cedarloom', 'skills', 'mine'));
  // A folder without SKILL.md and a name no step can take are left out.
  mkdirSync(join(home, 'config', 'cedarloom', 'skills', 'empty'));
  skill(join(home, 'config', 'cedarloom', 'skills', 'Not_A_Name'));
  const repo = join(home, 'repo');
  mkdirSync(repo);
  execFileSync(GIT, ['-C', repo, 'init', '-q']);
  // The project's workflow wins over the core one.
  skill(join(repo, '.cedarloom', 'skills', 'workflow'));
  const catalog = () => spawnSync(process.execPath, [CLI, 'flow', 'catalog', '--json'], { cwd: repo, env, encoding: 'utf8' });
  const out = catalog();
  assert.equal(out.status, 0, out.stderr);
  const { skills, scripts } = JSON.parse(out.stdout);
  // A script that reads an agent's output is left out: a run refuses it.
  assert.deepEqual(scripts.map((s: { id: string }) => s.id), ['risk-classes', 'ready-check', 'stale-check', 'behavior-free', 'wait-checks', 'threads-list', 'backlog-fetch', 'triage', 'write-ticket', 'proposals-list']);
  assert.deepEqual(skills.filter((s: { layer: string }) => s.layer !== 'core'), [{ name: 'mine', layer: 'user' }, { name: 'spec', layer: 'external' }, { name: 'triage-x', layer: 'external' }, { name: 'workflow', layer: 'project' }]);
  assert.deepEqual(skills.find((s: { name: string }) => s.name === 'setup'), { name: 'setup', layer: 'core' });
  // Each instruction file a step could read is listed with its layer and sha256, and resolve gives a step's: a blank file and another
  // name are left out.
  const instructions = join(home, 'config', 'cedarloom', 'flows', 'instructions');
  mkdirSync(instructions, { recursive: true });
  writeFileSync(join(instructions, 'triage.md'), 'Sort the backlog.\n');
  writeFileSync(join(instructions, 'blank.md'), '\n');
  writeFileSync(join(instructions, 'notes.txt'), 'x\n');
  const SORTED = '833237b221026293b2a26624ddf3bba33268abe5ff991ae855b9f60f5ef39b8b';
  assert.deepEqual(JSON.parse(catalog().stdout).instructions, [{ file: 'triage.md', layer: 'user', sha256: SORTED }]);
  writeFileSync(join(home, 'config', 'cedarloom', 'flows', 'brief-me.flow.json'), JSON.stringify({ schemaVersion: 1, id: 'brief-me', name: 'Brief me', description: 'One instruction step.', entry: 'look', steps: [{ id: 'look', kind: 'instruction', writeAccess: 'read-only', file: 'triage.md', transitions: { ok: 'done', fail: 'done' } }, { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'proposals-only' }] }));
  const resolved = spawnSync(process.execPath, [CLI, 'flow', 'resolve', 'brief-me', '--json'], { cwd: repo, env, encoding: 'utf8' });
  assert.equal(resolved.status, 0, resolved.stderr);
  assert.deepEqual(JSON.parse(resolved.stdout).instructions, [{ step: 'look', file: 'triage.md', layer: 'user', path: join(instructions, 'triage.md'), sha256: SORTED }]);
  // A linked skill folder is refused, as a step naming it would be: the catalog fails rather than leave it out.
  skill(join(home, 'elsewhere'));
  symlinkSync(join(home, 'elsewhere'), join(home, 'config', 'cedarloom', 'skills', 'linked'));
  const linked = catalog();
  assert.equal(linked.status, 1);
  assert.match(linked.stderr, /linked/);
});

test('cli flow: a template may not loosen flow.gates: a user template the user config\'s, a project template the project config\'s too', () => {
  const home = realpathSync(testFolder('cli-flow-gates-'));
  mkdirSync(join(home, 'claude', 'plugins'), { recursive: true });
  writeFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: join(PLUGINS, 'cedarloom'), version: VERSION }] } }));
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: join(home, 'claude'), XDG_CONFIG_HOME: join(home, 'config'), XDG_STATE_HOME: join(home, 'state'), XDG_DATA_HOME: join(home, 'data') };
  delete env['CLAUDE_CODE_PLUGIN_CACHE_DIR'];
  mkdirSync(join(home, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(home, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ flow: { gates: { routine: { recheck: 'always' } } } }));
  const repo = join(home, 'repo');
  mkdirSync(repo);
  execFileSync(GIT, ['-C', repo, 'init', '-q']);
  writeFileSync(join(repo, 'cedarloom.json'), JSON.stringify({ flow: { gates: { elevated: { securityReview: true } } } }));
  const file = join(home, 't.flow.json');
  const validate = (gates: object, scope: string) => {
    writeFileSync(file, JSON.stringify(template({ gates })));
    const out = spawnSync(process.execPath, [CLI, 'flow', 'validate', file, '--scope', scope], { cwd: repo, env, encoding: 'utf8' });
    return [out.status, out.stderr] as const;
  };
  for (const scope of ['user', 'project']) {
    const [status, stderr] = validate({ routine: { recheck: 'blocking' } }, scope);
    assert.equal(status, 1, scope);
    assert.match(stderr, /gates\.routine\.recheck: blocking is looser than always/, scope);
    assert.equal(validate({ routine: { recheck: 'always' } }, scope)[0], 0, scope);
  }
  // The project config's own tightening holds a project template, not a user one.
  assert.equal(validate({ routine: { recheck: 'always' }, elevated: { securityReview: false } }, 'user')[0], 0);
  assert.match(validate({ routine: { recheck: 'always' }, elevated: { securityReview: false } }, 'project')[1], /gates\.elevated\.securityReview: false is looser than true/);
});

test('cli flow: a project template runs no step below the config\'s model of its role; a user template may', () => {
  const home = realpathSync(testFolder('cli-flow-models-'));
  mkdirSync(join(home, 'claude', 'plugins'), { recursive: true });
  writeFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: join(PLUGINS, 'cedarloom'), version: VERSION }] } }));
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: join(home, 'claude'), XDG_CONFIG_HOME: join(home, 'config'), XDG_STATE_HOME: join(home, 'state'), XDG_DATA_HOME: join(home, 'data') };
  delete env['CLAUDE_CODE_PLUGIN_CACHE_DIR'];
  const repo = join(home, 'repo');
  mkdirSync(repo);
  execFileSync(GIT, ['-C', repo, 'init', '-q']);
  const file = join(home, 't.flow.json');
  const validate = (over: object, scope: string) => {
    const t = template();
    writeFileSync(file, JSON.stringify({ ...t, steps: t.steps.map((step, i) => (i === 1 ? { ...step, ...over } : step)) }));
    const out = spawnSync(process.execPath, [CLI, 'flow', 'validate', file, '--scope', scope], { cwd: repo, env, encoding: 'utf8' });
    return [out.status, out.stderr] as const;
  };
  const haikuReview = { role: 'review', agent: 'claude', model: 'haiku', effort: 'medium' };
  assert.equal(validate(haikuReview, 'user')[0], 0);
  assert.deepEqual(validate(haikuReview, 'project'), [1, "step triage: a project template runs a step on claude haiku medium, below the owner's review role\n"]);
  assert.equal(validate({ role: 'review', agent: 'claude', model: 'fable', effort: 'max' }, 'project')[0], 0);
});

test('cli flow: merge step resolve: show prints what a merge step runs on, and resolve gives its skill', () => {
  const home = realpathSync(testFolder('cli-flow-merge-'));
  mkdirSync(join(home, 'claude', 'plugins'), { recursive: true });
  writeFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: join(PLUGINS, 'cedarloom'), version: VERSION }] } }));
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: join(home, 'claude'), XDG_CONFIG_HOME: join(home, 'config'), XDG_STATE_HOME: join(home, 'state'), XDG_DATA_HOME: join(home, 'data') };
  delete env['CLAUDE_CODE_PLUGIN_CACHE_DIR'];
  const file = join(home, 't.flow.json');
  writeFileSync(file, JSON.stringify(template({
    id: 'merge-model',
    entry: 'fan',
    steps: [
      { id: 'fan', kind: 'fanOut', writeAccess: 'read-only', role: 'review', targets: [{ agent: 'claude', model: 'opus', effort: 'high' }, { agent: 'claude', model: 'opus', effort: 'max' }], transitions: { ok: 'm', fail: 'failed' } },
      { id: 'm', kind: 'merge', writeAccess: 'read-only', role: 'review', from: 'fan', strategy: 'combine', skill: 'workflow', agent: 'claude', model: 'opus', effort: 'max', transitions: { ok: 'done', fail: 'failed' } },
      { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'proposals-only' },
      { id: 'failed', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
    ],
  })));
  const run = (...args: string[]) => spawnSync(process.execPath, [CLI, 'flow', ...args], { cwd: home, env, encoding: 'utf8' });
  assert.equal(run('save', file, '--expect', 'none', '--scope', 'user').status, 0);
  assert.match(run('show', 'merge-model').stdout, /^- m: merge, review, on claude opus max -> fail failed, ok done$/m);
  const resolved = JSON.parse(run('resolve', 'merge-model', '--json').stdout);
  assert.deepEqual(resolved.steps.map((s: { step: unknown; skill: unknown }) => [s.step, s.skill]), [['m', 'workflow']]);
});

test('cli flow delete: deletes a user template at its planHash; a stale or missing one exits 1, none or a bad id exits 2, a builtin one stays', () => {
  const home = realpathSync(testFolder('cli-flow-delete-'));
  mkdirSync(join(home, 'claude', 'plugins'), { recursive: true });
  writeFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: join(PLUGINS, 'cedarloom'), version: VERSION }] } }));
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: join(home, 'claude'), XDG_CONFIG_HOME: join(home, 'config'), XDG_STATE_HOME: join(home, 'state'), XDG_DATA_HOME: join(home, 'data') };
  delete env['CLAUDE_CODE_PLUGIN_CACHE_DIR'];
  const file = join(home, 't.flow.json');
  writeFileSync(file, JSON.stringify(template()));
  const run = (...args: string[]) => spawnSync(process.execPath, [CLI, 'flow', ...args], { cwd: home, env, encoding: 'utf8' });
  const saved = join(home, 'config', 'cedarloom', 'flows', 'triage-proposals.flow.json');
  assert.equal(run('save', file, '--expect', 'none', '--scope', 'user').status, 0);

  for (const args of [['delete', 'triage-proposals'], ['save', file]]) {
    const stale = run(...args, '--expect', HASH2, '--scope', 'user', '--json');
    assert.deepEqual([stale.status, JSON.parse(stale.stdout)], [1, { error: { code: 'flow.conflict', params: { id: 'triage-proposals', expected: HASH2, actual: HASH } } }]);
  }
  const wrong = run('delete', 'triage-proposals', '--expect', 'none', '--scope', 'user', '--json');
  assert.deepEqual([wrong.status, JSON.parse(wrong.stdout).error.code], [2, 'usage']);
  assert.equal(run('delete', 'Triage', '--expect', HASH, '--scope', 'user').status, 2);
  assert.equal(run('delete', 'builtin/implement-review', '--expect', HASH, '--scope', 'user').status, 1);
  assert.ok(existsSync(saved));
  const out = run('delete', 'triage-proposals', '--expect', HASH, '--scope', 'user', '--json');
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), { id: 'triage-proposals', scope: 'user', file: saved, deletedPlanHash: HASH, usedBy: { chains: [], triggers: [], defaults: [], unread: [] } });
  assert.ok(!existsSync(saved));
  assert.equal(run('delete', 'triage-proposals', '--expect', HASH, '--scope', 'user').status, 1);
});

test('cli flow chain: saves, shows and deletes a chain of the user folder, refuses a broken one, and names what uses a flow', () => {
  const home = realpathSync(testFolder('cli-flow-chain-'));
  mkdirSync(join(home, 'claude', 'plugins'), { recursive: true });
  writeFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: join(PLUGINS, 'cedarloom'), version: VERSION }] } }));
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: join(home, 'claude'), XDG_CONFIG_HOME: join(home, 'config'), XDG_STATE_HOME: join(home, 'state'), XDG_DATA_HOME: join(home, 'data') };
  delete env['CLAUDE_CODE_PLUGIN_CACHE_DIR'];
  mkdirSync(join(home, 'config', 'cedarloom'), { recursive: true });
  const trigger = (flow: string, filter: object) => ({ trigger: 'issue.labeled', filter, flow, enabled: true });
  writeFileSync(join(home, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({
    flow: { triggers: { nightly: trigger('mine', { labels: ['x'] }), after: { trigger: 'run.ended', filter: { templates: ['triage-proposals'] }, flow: 'builtin/implement', enabled: true } } },
    repos: { 'acme/app': { flow: { select: [{ when: {}, template: 'mine' }] } } },
    owners: { other: { flow: { batch: { flow: 'mine' } } } },
  }));
  const file = join(home, 'c.json');
  const run = (doc: object, ...args: string[]) => { writeFileSync(file, JSON.stringify(doc)); return spawnSync(process.execPath, [CLI, 'flow', ...args, '--json'], { cwd: home, env, encoding: 'utf8' }); };
  const chain = (over = {}) => ({ schemaVersion: 1, id: 'mine', name: 'Mine', description: 'Two flows.', chain: ['triage-proposals', 'builtin/implement'], ...over });
  const user = ['--scope', 'user'];
  const flows = join(home, 'config', 'cedarloom', 'flows');

  // A link that is no flow yet, one that is a chain, one flow alone and the project folder are refused, and a refused save makes no folder.
  for (const [doc, scope, reason] of [
    [chain(), user, /triage-proposals: not found/],
    [chain({ chain: ['builtin/full', 'builtin/implement'] }), user, /builtin\/full is a chain/],
    [chain({ chain: ['builtin/implement'] }), user, /must list 2 or 3/],
    [chain({ chain: ['builtin/shape', 'builtin/implement'] }), ['--scope', 'project'], /only the user folder/],
  ] as const) {
    for (const args of [['validate', file], ['save', file, '--expect', 'none']]) {
      const out = run(doc, ...args, ...scope);
      const { error } = JSON.parse(out.stdout);
      assert.deepEqual([out.status, error.code], [1, 'flow.invalid']);
      assert.match(error.params.reason, reason);
    }
  }
  assert.ok(!existsSync(flows));

  assert.equal(run(template(), 'save', file, '--expect', 'none', ...user).status, 0);
  const saved = JSON.parse(run(chain(), 'save', file, '--expect', 'none', ...user).stdout);
  assert.deepEqual([saved.file, saved.previousPlanHash], [join(flows, 'mine.chain.json'), null]);
  assert.equal(JSON.parse(run(chain(), 'validate', file, ...user).stdout).planHash, saved.planHash);
  // No template takes the chain's id, and a second save from the same start is stale.
  assert.match(JSON.parse(run(template({ id: 'mine' }), 'validate', file, ...user).stdout).error.params.reason, /a flow chain has this id/);
  assert.deepEqual(JSON.parse(run(chain(), 'save', file, '--expect', 'none', ...user).stdout).error, { code: 'flow.conflict', params: { id: 'mine', expected: 'none', actual: saved.planHash } });

  const usedBy = { chains: [], triggers: ['nightly'], defaults: ['other: flow.batch.flow', 'acme/app: flow.select'], unread: [] };
  const shown = JSON.parse(run({}, 'show', 'mine').stdout);
  assert.deepEqual([shown.layer, shown.chain, shown.error, shown.planHash, shown.usedBy], ['user', chain(), null, saved.planHash, usedBy]);
  assert.deepEqual(JSON.parse(run({}, 'show', 'triage-proposals').stdout).usedBy, { chains: ['mine'], triggers: ['after'], defaults: [], unread: [] });

  // A chain whose flow is gone still shows, with why, so it can be repaired.
  assert.deepEqual(JSON.parse(run({}, 'delete', 'triage-proposals', '--expect', HASH, ...user).stdout).usedBy.chains, ['mine']);
  assert.match(JSON.parse(run({}, 'show', 'mine').stdout).error, /triage-proposals: not found/);
  assert.equal(run({}, 'delete', 'mine', '--expect', HASH, ...user).status, 1);
  assert.equal(spawnSync('git', ['init', '-q', home], { env }).status, 0);
  for (const args of [['delete', 'mine', '--expect', saved.planHash, '--scope', 'project'], ['preview', file, ...user]]) assert.match(JSON.parse(run(chain(), ...args).stdout).error.params.reason, /only the user folder|no preview/);
  assert.deepEqual(JSON.parse(run({}, 'delete', 'mine', '--expect', saved.planHash, ...user).stdout), { id: 'mine', scope: 'user', file: join(flows, 'mine.chain.json'), deletedPlanHash: saved.planHash, usedBy });
  assert.ok(!existsSync(join(flows, 'mine.chain.json')));
});

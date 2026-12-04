import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { resolveMap } from '../skills/workflow/models.mjs';

const script = fileURLToPath(new URL('../skills/workflow/models.mjs', import.meta.url));

// A project folder and a config home, each with its file when given; returns the arguments of a lookup.
function setup({ user, repository } = {}) {
  const project = mkdtempSync(join(tmpdir(), 'models-project-'));
  const config = mkdtempSync(join(tmpdir(), 'models-config-'));
  if (repository !== undefined) writeFileSync(join(project, 'cedarloom.json'), JSON.stringify(repository));
  if (user !== undefined) {
    mkdirSync(join(config, 'cedarloom'));
    writeFileSync(join(config, 'cedarloom', 'cedarloom.json'), JSON.stringify(user));
  }
  return { project, env: { XDG_CONFIG_HOME: config, HOME: config } };
}
const pick = ({ model, effort }) => `${model} ${effort}`;

test('models: the user file overrides the defaults and the repository file overrides both, each value naming its row and file', () => {
  const at = setup({
    user: { models: { roles: { deep: { model: 'fable', effort: 'high' } }, tasks: { test: 'deep' } } },
    repository: { startLabel: 'ready', models: { tasks: { test: { model: 'haiku', effort: 'medium' } } } },
  });
  const { tasks } = resolveMap(at);
  assert.deepEqual(tasks.plan, { model: 'fable', effort: 'high', row: 'tasks.plan', file: 'default', role: 'roles.deep', roleFile: 'user' });
  assert.deepEqual(tasks.test, { model: 'haiku', effort: 'medium', row: 'tasks.test', file: 'repository' });
  assert.deepEqual(tasks.gather, { model: 'sonnet', effort: 'medium', row: 'tasks.gather', file: 'default', role: 'roles.read', roleFile: 'default' });
});

test('models: a depth row lowers a task, and the risk row after it only raises', () => {
  const at = setup({ user: { models: { depth: { quick: { plan: { model: 'sonnet', effort: 'medium' }, review: { model: 'haiku', effort: 'low' } } }, risk: { critical: { plan: { model: 'sonnet', effort: 'low' } } } } } });
  assert.equal(pick(resolveMap({ ...at, depth: 'quick' }).tasks.review), 'haiku low');
  const plan = resolveMap({ ...at, depth: 'quick', risk: 'critical' }).tasks.plan;
  assert.deepEqual([pick(plan), plan.row], ['sonnet medium', 'depth.quick.plan']);
});

test('models: a repository tasks value holds at deep depth over the defaults depth row', () => {
  const review = resolveMap({ ...setup({ repository: { models: { tasks: { review: { model: 'fable', effort: 'high' } } } } }), depth: 'deep' }).tasks.review;
  assert.deepEqual([pick(review), review.row, review.file], ['fable high', 'tasks.review', 'repository']);
});

test('models: a repository tasks value holds at quick depth over the defaults depth row', () => {
  const plan = resolveMap({ ...setup({ repository: { models: { tasks: { plan: { model: 'fable', effort: 'high' } } } } }), depth: 'quick' }).tasks.plan;
  assert.deepEqual([pick(plan), plan.row, plan.file], ['fable high', 'tasks.plan', 'repository']);
});

test('models: rank compares the model first, then the effort', () => {
  const at = setup({
    user: {
      models: {
        tasks: { test: { model: 'sonnet', effort: 'high' }, audit: { model: 'opus', effort: 'xhigh' }, docs: { model: 'opus', effort: 'low' } },
        risk: { critical: { test: { model: 'opus', effort: 'medium' }, audit: { model: 'fable', effort: 'high' }, docs: { model: 'sonnet', effort: 'max' } } },
      },
    },
  });
  const { tasks } = resolveMap({ ...at, risk: 'critical' });
  assert.deepEqual([pick(tasks.test), pick(tasks.audit), pick(tasks.docs)], ['opus medium', 'fable high', 'opus low']);
});

test('models: only a critical lookup applies the risk row', () => {
  const at = setup({ user: { models: { risk: { critical: { audit: { model: 'fable', effort: 'high' } } } } } });
  const { tasks } = resolveMap({ ...at, risk: 'critical' });
  assert.deepEqual([pick(tasks.audit), tasks.audit.row], ['fable high', 'risk.critical.audit']);
  assert.equal(pick(resolveMap({ ...at, risk: 'elevated' }).tasks.audit), 'opus medium');
});

test('models: a repository file that lowers a risk row below the defaults and the user file is refused, naming the file and the row', () => {
  for (const [files, message] of [
    // No user file: the floor is the defaults.
    [{ repository: { models: { risk: { critical: { review: { model: 'sonnet', effort: 'high' } } } } } }, /cedarloom\.json: risk\.critical\.review is sonnet high from risk\.critical\.review \(repository\), below opus high from risk\.critical\.review \(default\), roles\.deep \(default\): a repository file cannot lower a risk row/],
    [{ user: { models: { risk: { critical: { review: { model: 'fable', effort: 'high' } } } } }, repository: { models: { risk: { critical: { review: { model: 'opus', effort: 'max' } } } } } }, /cedarloom\.json: risk\.critical\.review is opus max from risk\.critical\.review \(repository\), below fable high from risk\.critical\.review \(user\)/],
    [{ repository: { models: { roles: { deep: { model: 'sonnet', effort: 'high' } } } } }, /cedarloom\.json: risk\.critical\.plan is sonnet high from risk\.critical\.plan \(default\), roles\.deep \(repository\), below opus high/],
    [{ user: { models: { risk: { critical: { audit: 'strict' } } } }, repository: { models: { roles: { strict: { model: 'haiku', effort: 'low' } } } } }, /risk\.critical\.audit in the user file names the role strict, which only the repository file defines/],
  ]) assert.throws(() => resolveMap(setup(files)), message);
});

test('models: a repository file raises a risk row over the defaults and the user file', () => {
  const raised = resolveMap({ ...setup({ repository: { models: { risk: { critical: { review: { model: 'fable', effort: 'high' } } } } } }), risk: 'critical' }).tasks.review;
  assert.deepEqual([pick(raised), raised.row, raised.file], ['fable high', 'risk.critical.review', 'repository']);
  // The user file lowered the row, so the floor is the user's value.
  const at = setup({ user: { models: { risk: { critical: { plan: { model: 'sonnet', effort: 'low' } } } } }, repository: { models: { risk: { critical: { plan: { model: 'sonnet', effort: 'xhigh' } } } } } });
  const plan = resolveMap({ ...at, depth: 'quick', risk: 'critical' }).tasks.plan;
  assert.deepEqual([pick(plan), plan.file], ['sonnet xhigh', 'repository']);
});

test('models: at elevated and critical risk, a repository file that lowers a task below the defaults and the user file is refused, naming the file and the row', () => {
  for (const [files, risk, message] of [
    [{ repository: { models: { tasks: { audit: 'lookup' } } } }, 'critical', /cedarloom\.json: audit at standard depth and critical risk is haiku low from tasks\.audit \(repository\), roles\.lookup \(default\), below opus medium from tasks\.audit \(default\)/],
    [{ repository: { models: { tasks: { implement: { model: 'opus', effort: 'low' } } } } }, 'elevated', /cedarloom\.json: implement at standard depth and elevated risk is opus low from tasks\.implement \(repository\), below opus medium/],
    [{ user: { models: { tasks: { audit: { model: 'fable', effort: 'high' } } } }, repository: { models: { tasks: { audit: { model: 'opus', effort: 'max' } } } } }, 'critical', /cedarloom\.json: audit .* from tasks\.audit \(repository\), below fable high from tasks\.audit \(user\)/],
    [{ user: { models: { tasks: { audit: 'strict' } } }, repository: { models: { roles: { strict: { model: 'haiku', effort: 'low' } } } } }, 'elevated', /tasks\.audit in the user file names the role strict, which only the repository file defines/],
  ]) assert.throws(() => resolveMap({ ...setup(files), risk }), message);
});

test('models: implement and fix run only on opus, whatever row or role would move them', () => {
  for (const [user, message] of [
    [{ models: { tasks: { implement: 'light' } } }, /tasks\.implement \(user\), roles\.light \(default\) puts implement on sonnet: implement runs only on opus/],
    [{ models: { depth: { quick: { fix: { model: 'sonnet', effort: 'high' } } } } }, /depth\.quick\.fix \(user\) puts fix on sonnet/],
    [{ models: { risk: { critical: { fix: { model: 'fable', effort: 'high' } } } } }, /risk\.critical\.fix \(user\) puts fix on fable/],
    [{ models: { roles: { build: { model: 'haiku', effort: 'high' } } } }, /tasks\.fix \(default\), roles\.build \(user\) puts fix on haiku/],
    // A risk value below the tasks row would never be taken; the row is refused all the same.
    [{ models: { risk: { critical: { fix: { model: 'sonnet', effort: 'high' } } } } }, /risk\.critical\.fix \(user\) puts fix on sonnet/],
  ]) assert.throws(() => resolveMap(setup({ user })), message);
});

test('models: a file is refused for an unknown task, key or value, a role nobody defines, or a user file with other keys', () => {
  for (const [files, message] of [
    [{ repository: { models: { tasks: { deploy: 'deep' } } } }, /models\.tasks\.deploy: unknown key/],
    [{ user: { models: { risk: { high: {} } } } }, /models\.risk\.high: unknown key/],
    [{ user: { models: { roles: { deep: { model: 'claude-opus-5', effort: 'high' } } } } }, /models\.roles\.deep\.model: must be one of haiku, sonnet, opus, fable/],
    [{ user: { models: { tasks: { review: 'strongest' } } } }, /tasks\.review in the user file names the role strongest, which no file defines/],
    [{ user: { models: { tasks: { review: 'constructor' } } } }, /tasks\.review in the user file names the role constructor, which no file defines/],
    [{ repository: { models: { depth: { deep: { test: 'typo' } } } } }, /depth\.deep\.test in the repository file names the role typo/],
    [{ user: { startLabel: 'ready', models: {} } }, /startLabel: the user file holds models only/],
  ]) assert.throws(() => resolveMap(setup(files)), message);
});

test('models: the command prints each task with its row and file, and exits 1 on a refused file', () => {
  const at = setup({ user: { models: { tasks: { docs: 'deep' } } } });
  const run = (project, ...args) => spawnSync(process.execPath, [script, project, ...args], { encoding: 'utf8', env: { ...process.env, ...at.env } });
  const printed = run(at.project, '--risk', 'critical');
  assert.equal(printed.status, 0);
  assert.match(printed.stdout, /^docs: opus high from tasks\.docs \(user\), roles\.deep \(default\)$/m);
  const refused = setup({ repository: { models: { tasks: { fix: { model: 'sonnet', effort: 'high' } } } } });
  const failed = run(refused.project);
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /puts fix on sonnet/);
});

test('models: the hook refuses a repository cedarloom.json that is a FIFO or an endless file instead of reading it', () => {
  // Linux only: /proc/self/pagemap reads as a regular file of size 0 that never ends.
  const plant = [(file) => spawnSync('mkfifo', [file]).status === 0, ...(process.platform === 'linux' ? [(file) => (symlinkSync('/proc/self/pagemap', file), true)] : [])];
  for (const make of plant) {
    const at = setup();
    const file = join(at.project, 'cedarloom.json');
    assert.ok(make(file));
    const run = spawnSync(process.execPath, [script, at.project, '--hook'], { encoding: 'utf8', env: { ...process.env, ...at.env }, timeout: 10_000, killSignal: 'SIGKILL' });
    assert.equal(run.status, 1);
    assert.ok(run.stderr.includes(file), run.stderr);
  }
});

test('models: a user file sets the fresh-read task', () => {
  const at = setup({ user: { models: { tasks: { 'fresh-read': { model: 'fable', effort: 'high' } } } } });
  assert.deepEqual(resolveMap(at).tasks['fresh-read'], { model: 'fable', effort: 'high', row: 'tasks.fresh-read', file: 'user' });
});

test('models: the repository file from stdin at a commit, so a working-tree edit does not change the lookup', () => {
  const at = setup({ repository: { models: { tasks: { review: 'light' } } } });
  const git = (...args) => {
    const done = spawnSync('git', ['-C', at.project, '-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
    assert.equal(done.status, 0, done.stderr);
    return done.stdout;
  };
  git('init', '--quiet');
  git('add', 'cedarloom.json');
  git('commit', '--quiet', '-m', 'policy');
  const commit = git('rev-parse', 'HEAD').trim();
  writeFileSync(join(at.project, 'cedarloom.json'), JSON.stringify({ models: { tasks: { review: 'lookup' } } }));
  const input = git('show', `${commit}:cedarloom.json`);
  const looked = spawnSync(process.execPath, [script, '--repository', '-', '--json'], { input, cwd: at.project, encoding: 'utf8', env: { ...process.env, ...at.env } });
  assert.equal(looked.status, 0, looked.stderr);
  const { review } = JSON.parse(looked.stdout).tasks;
  assert.deepEqual([pick(review), review.file], ['sonnet high', 'repository']);
});

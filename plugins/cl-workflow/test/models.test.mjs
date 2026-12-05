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

test('models: the user file overrides the defaults and the repository file overrides both, each role naming its file', () => {
  const at = setup({
    user: { models: { review: { model: 'fable', effort: 'high' }, light: { model: 'haiku', effort: 'low' } } },
    repository: { startLabel: 'ready', models: { light: { model: 'sonnet', effort: 'low' } } },
  });
  assert.deepEqual(resolveMap(at).roles, {
    build: { model: 'opus', effort: 'medium', file: 'default' },
    review: { model: 'fable', effort: 'high', file: 'user' },
    light: { model: 'sonnet', effort: 'low', file: 'repository' },
  });
});

test('models: a repository file may raise a role but not lower one below the defaults and the user file', () => {
  assert.deepEqual(resolveMap(setup({ repository: { models: { review: { model: 'opus', effort: 'high' } } } })).roles.review, { model: 'opus', effort: 'high', file: 'repository' });
  for (const [files, message] of [
    [{ repository: { models: { review: { model: 'sonnet', effort: 'max' } } } }, /cedarloom\.json: models\.review is sonnet max, below opus medium from the default file: a repository file cannot lower a role/],
    [{ user: { models: { review: { model: 'fable', effort: 'low' } } }, repository: { models: { review: { model: 'opus', effort: 'max' } } } }, /models\.review is opus max, below fable low from the user file/],
    [{ repository: { models: { light: { model: 'haiku', effort: 'low' }, build: { model: 'sonnet', effort: 'high' } } } }, /models\.build is sonnet high, below opus medium from the default file; models\.light is haiku low, below sonnet medium/],
  ]) assert.throws(() => resolveMap(setup(files)), message);
});

test('models: a file is refused for a key outside the three roles, a value off the lists, or a user file with other keys', () => {
  for (const [files, message] of [
    [{ repository: { models: { tasks: { review: 'light' } } } }, /models\.tasks: unknown key, expected one of build, review, light/],
    [{ user: { models: { roles: { deep: { model: 'opus', effort: 'high' } } } } }, /models\.roles: unknown key/],
    [{ user: { models: { review: { model: 'claude-opus-5', effort: 'high' } } } }, /models\.review\.model: must be one of haiku, sonnet, opus, fable/],
    [{ user: { models: { light: { model: 'sonnet' } } } }, /models\.light\.effort: must be one of low, medium, high, xhigh, max/],
    [{ user: { startLabel: 'ready', models: {} } }, /startLabel: the user file holds models only/],
  ]) assert.throws(() => resolveMap(setup(files)), message);
});

test('models: the command prints each role with its file, and exits 1 on a refused file', () => {
  const at = setup({ user: { models: { light: { model: 'haiku', effort: 'low' } } } });
  const run = (project, ...args) => spawnSync(process.execPath, [script, project, ...args], { encoding: 'utf8', env: { ...process.env, ...at.env } });
  const printed = run(at.project);
  assert.equal(printed.status, 0);
  assert.match(printed.stdout, /^light: haiku low \(user\)$/m);
  const refused = setup({ repository: { models: { depth: {} } } });
  const failed = run(refused.project);
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /models\.depth: unknown key/);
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

test('models: the repository file from stdin at a commit, so a working-tree edit does not change the lookup', () => {
  const at = setup({ repository: { models: { light: { model: 'sonnet', effort: 'high' } } } });
  const git = (...args) => {
    const done = spawnSync('git', ['-C', at.project, '-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
    assert.equal(done.status, 0, done.stderr);
    return done.stdout;
  };
  git('init', '--quiet');
  git('add', 'cedarloom.json');
  git('commit', '--quiet', '-m', 'policy');
  const commit = git('rev-parse', 'HEAD').trim();
  writeFileSync(join(at.project, 'cedarloom.json'), JSON.stringify({ models: { light: { model: 'haiku', effort: 'low' } } }));
  const input = git('show', `${commit}:cedarloom.json`);
  const looked = spawnSync(process.execPath, [script, '--repository', '-', '--json'], { input, cwd: at.project, encoding: 'utf8', env: { ...process.env, ...at.env } });
  assert.equal(looked.status, 0, looked.stderr);
  assert.deepEqual(JSON.parse(looked.stdout).roles.light, { model: 'sonnet', effort: 'high', file: 'repository' });
});

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../skills/coordinate/bot-settings.mjs', import.meta.url));
const run = (args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
const folder = () => realpathSync(mkdtempSync(join(tmpdir(), 'cl-bot-settings-')));

test('bot settings: the cleanup bot denies each other home and the lock folder, and --check passes only for the same arguments', () => {
  const dir = folder(), home = join(dir, 'cleanup'), args = ['cleanup', home, '--other', join(dir, 'p'), '--other', join(dir, 'b'), '--lock', join(dir, 'lock')];
  assert.equal(run(args).status, 0);
  const deny = JSON.parse(readFileSync(join(home, '.claude', 'settings.json'), 'utf8')).permissions.deny;
  assert.deepEqual(deny.slice(-3), [`Edit(/${dir}/p/**)`, `Edit(/${dir}/b/**)`, `Edit(/${dir}/lock/**)`]);
  assert.ok(deny.includes(`Edit(/${home}/skills/**)`));
  assert.equal(run(['--check', ...args]).status, 0);
  const other = run(['--check', ...args.slice(0, 4), '--lock', join(dir, 'lock')]);
  assert.equal(other.status, 1);
  assert.match(other.stderr, /is not the settings file this script writes for those arguments/);
});

test('bot settings: cl-workflow, cl-orchestration and each kept plugin are on, each other named plugin off, in any argument order', () => {
  const dir = folder(), home = join(dir, 'p'), other = ['--other', join(dir, 'r')];
  assert.equal(run(['project', home, ...other, '--lock', join(dir, 'l'), '--off', 'zeta@market', '--keep', 'kept@market', '--off', 'cedarloom@cedarloom']).status, 0);
  const file = join(home, '.claude', 'settings.json'), settings = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual(Object.entries(settings.enabledPlugins), [['cedarloom@cedarloom', false], ['cl-orchestration@cedarloom', true], ['cl-skills@cedarloom', true], ['cl-workflow@cedarloom', true], ['kept@market', true], ['zeta@market', false]]);
  assert.equal(run(['--check', 'project', home, ...other, '--lock', join(dir, 'l'), '--off', 'cedarloom@cedarloom', '--keep', 'kept@market', '--off', 'zeta@market']).status, 0);
  assert.equal(run(['--check', 'project', home, ...other, '--lock', join(dir, 'l'), '--keep', 'kept@market', '--off', 'zeta@market']).status, 1);
});

test('bot settings: an --off for cl-workflow or a kept plugin, or a plugin without a marketplace, writes nothing', () => {
  const dir = folder(), home = join(dir, 'p');
  for (const args of [['--off', 'cl-workflow@cedarloom'], ['--off', 'cl-skills@cedarloom'], ['--keep', 'kept@market', '--off', 'kept@market'], ['--off', 'zeta']]) {
    assert.equal(run(['project', home, '--other', join(dir, 'r'), '--lock', join(dir, 'l'), ...args]).status, 1);
  }
  assert.equal(existsSync(home), false);
});

test('bot settings: the project bot\'s file tools read no other home\'s settings', () => {
  const dir = folder(), cleanup = join(dir, 'cleanup'), project = join(dir, 'p');
  assert.equal(run(['project', project, '--other', cleanup, '--other', join(dir, 'm'), '--lock', join(dir, 'lock')]).status, 0);
  const deny = JSON.parse(readFileSync(join(project, '.claude', 'settings.json'), 'utf8')).permissions.deny;
  assert.deepEqual(deny.slice(-2), [`Read(/${cleanup}/.claude/**)`, `Read(/${dir}/m/.claude/**)`]);
});

test('bot settings: a dollar sequence in a path goes into its rules as it is', () => {
  const dir = folder(), home = join(dir, '$&r'), other = join(dir, "$'p"), lock = join(dir, '$`l');
  assert.equal(run(['cleanup', home, '--other', other, '--lock', lock]).status, 0);
  const deny = JSON.parse(readFileSync(join(home, '.claude', 'settings.json'), 'utf8')).permissions.deny;
  assert.deepEqual(deny.slice(-2), [`Edit(/${dir}/$'p/**)`, `Edit(/${dir}/$\`l/**)`]);
  assert.ok(deny.includes(`Edit(/${dir}/$&r/skills/**)`));
});

test('bot settings: a path with a pattern character, a cleanup bot without other homes and a project bot without a lock or without other homes write nothing', () => {
  const dir = folder();
  for (const args of [['cleanup', join(dir, 'b*'), '--other', join(dir, 'p'), '--lock', join(dir, 'l')], ['cleanup', join(dir, 'b'), '--lock', join(dir, 'l')], ['project', join(dir, 'p'), '--other', join(dir, 'r')], ['project', join(dir, 'p'), '--lock', join(dir, 'l')]]) {
    assert.equal(run(args).status, 1);
  }
  assert.equal(existsSync(join(dir, 'b')) || existsSync(join(dir, 'p')) || existsSync(join(dir, 'b*')), false);
});

test('bot settings: a relative home, a home with a . or .. segment and a home through a link write nothing', () => {
  const dir = folder(), target = join(dir, 'real'), link = join(dir, 'link');
  mkdirSync(target);
  symlinkSync(target, link);
  for (const [home, reason] of [['p', /not an absolute path/], [`${dir}/./p`, /\. or \.\. segment/], [`${dir}/../${basename(dir)}/p`, /\. or \.\. segment/], [link, /resolves through a link/], [join(link, 'p'), /resolves through a link/]]) {
    const result = run(['cleanup', home, '--other', join(dir, 'o'), '--lock', join(dir, 'l')]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, reason);
    const check = run(['--check', 'cleanup', home, '--other', join(dir, 'o'), '--lock', join(dir, 'l')]);
    assert.equal(check.status, 1);
    assert.match(check.stderr, reason);
  }
  assert.deepEqual(readdirSync(target), []);
  assert.equal(existsSync(join(dir, 'p')), false);
});

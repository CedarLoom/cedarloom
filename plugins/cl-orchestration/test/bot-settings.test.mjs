import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../skills/coordinate/bot-settings.mjs', import.meta.url));
const run = (args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
const folder = () => realpathSync(mkdtempSync(join(tmpdir(), 'cl-bot-settings-')));

test('bot settings: a role bot denies each other home and the lock folder, and --check passes only for the same arguments', () => {
  const dir = folder(), home = join(dir, 'reviewer'), args = ['reviewer', home, '--other', join(dir, 'p'), '--other', join(dir, 'b'), '--lock', join(dir, 'lock')];
  assert.equal(run(args).status, 0);
  const deny = JSON.parse(readFileSync(join(home, '.claude', 'settings.json'), 'utf8')).permissions.deny;
  assert.deepEqual(deny.slice(-3), [`Edit(/${dir}/p/**)`, `Edit(/${dir}/b/**)`, `Edit(/${dir}/lock/**)`]);
  assert.ok(deny.includes(`Edit(/${home}/state/**)`));
  assert.equal(run(['--check', ...args]).status, 0);
  const other = run(['--check', ...args.slice(0, 4), '--lock', join(dir, 'lock')]);
  assert.equal(other.status, 1);
  assert.match(other.stderr, /is not the settings file this script writes for those arguments/);
});

test('bot settings: cl-workflow, cl-orchestration and each kept plugin are on, each other named plugin off, in any argument order', () => {
  const dir = folder(), home = join(dir, 'p');
  assert.equal(run(['project', home, '--off', 'zeta@market', '--keep', 'kept@market', '--off', 'cedarloom@cedarloom']).status, 0);
  const file = join(home, '.claude', 'settings.json'), settings = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual(Object.entries(settings.enabledPlugins), [['cedarloom@cedarloom', false], ['cl-orchestration@cedarloom', true], ['cl-workflow@cedarloom', true], ['kept@market', true], ['zeta@market', false]]);
  assert.deepEqual(settings.permissions.deny, ['Bash(gh pr merge *)', `Edit(/${home}/SOUL.md)`, `Edit(/${home}/MEMORY.md)`, `Edit(/${home}/.claude/**)`, `Edit(/${home}/pre-merge.json)`, `Edit(/${home}/repositories.json)`,
    `Edit(/${home}/CLAUDE.md)`, `Edit(/${home}/CLAUDE.local.md)`, `Edit(/${home}/AGENTS.md)`, `Edit(/${home}/.mcp.json)`,
    `Edit(/${home}/clones/CLAUDE.md)`, `Edit(/${home}/clones/CLAUDE.local.md)`, `Edit(/${home}/clones/.claude/**)`,
    `Edit(/${home}/results/CLAUDE.md)`, `Edit(/${home}/results/CLAUDE.local.md)`, `Edit(/${home}/results/.claude/**)`]);
  assert.equal(run(['--check', 'project', home, '--off', 'cedarloom@cedarloom', '--keep', 'kept@market', '--off', 'zeta@market']).status, 0);
  assert.equal(run(['--check', 'project', home, '--keep', 'kept@market', '--off', 'zeta@market']).status, 1);
});

test('bot settings: an --off for cl-workflow or a kept plugin, or a plugin without a marketplace, writes nothing', () => {
  const dir = folder(), home = join(dir, 'p');
  for (const args of [['--off', 'cl-workflow@cedarloom'], ['--keep', 'kept@market', '--off', 'kept@market'], ['--off', 'zeta']]) {
    assert.equal(run(['project', home, ...args]).status, 1);
  }
  assert.equal(existsSync(home), false);
});

test('bot settings: a dollar sequence in a path goes into its rules as it is', () => {
  const dir = folder(), home = join(dir, '$&r'), other = join(dir, "$'p"), lock = join(dir, '$`l');
  assert.equal(run(['reviewer', home, '--other', other, '--lock', lock]).status, 0);
  const deny = JSON.parse(readFileSync(join(home, '.claude', 'settings.json'), 'utf8')).permissions.deny;
  assert.deepEqual(deny.slice(-2), [`Edit(/${dir}/$'p/**)`, `Edit(/${dir}/$\`l/**)`]);
  assert.ok(deny.includes(`Edit(/${dir}/$&r/state/**)`));
});

test('bot settings: a path with a pattern character, a role bot without other homes, a project bot with a lock and a builder role write nothing', () => {
  const dir = folder();
  for (const args of [['reviewer', join(dir, 'b*'), '--other', join(dir, 'p'), '--lock', join(dir, 'l')], ['reviewer', join(dir, 'b'), '--lock', join(dir, 'l')], ['builder', join(dir, 'b'), '--other', join(dir, 'p'), '--lock', join(dir, 'l')], ['project', join(dir, 'p'), '--lock', join(dir, 'l')]]) {
    assert.equal(run(args).status, 1);
  }
  assert.equal(existsSync(join(dir, 'b')) || existsSync(join(dir, 'p')) || existsSync(join(dir, 'b*')), false);
});

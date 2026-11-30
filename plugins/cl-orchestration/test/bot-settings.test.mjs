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

test('bot settings: the planner bot takes its home alone with the model and effort its settings set, and its settings ask before approval.mjs apply and deny a start label edit', () => {
  const dir = folder(), home = join(dir, 'planner');
  for (const args of [['--other', join(dir, 'p'), '--lock', join(dir, 'l'), '--model', 'opus', '--effort', 'high'], [], ['--model', 'opus'], ['--model', 'opus', '--effort', '']]) assert.equal(run(['planner', home, ...args]).status, 1, args.join(' '));
  assert.equal(run(['project', join(dir, 'p'), '--model', 'opus', '--effort', 'high']).status, 1);
  assert.equal(run(['planner', home, '--model', 'opus', '--effort', 'high']).status, 0);
  const { permissions, model, effortLevel } = JSON.parse(readFileSync(join(home, '.claude', 'settings.json'), 'utf8'));
  assert.deepEqual([model, effortLevel], ['opus', 'high']);
  assert.deepEqual(permissions.ask, ['Bash(node *approval.mjs apply *)']);
  assert.ok(permissions.deny.includes('Bash(gh issue edit *cl:ready-for-agent*)'));
  assert.ok(permissions.deny.includes(`Edit(/${home}/*.md)`));
});

test('bot settings: the planner bot keeps cl-workflow and cl-orchestration on and its whole deny list with --keep and --off', () => {
  const dir = folder(), home = join(dir, 'planner'), session = ['--model', 'opus', '--effort', 'high'];
  assert.equal(run(['planner', home, ...session, '--off', 'cl-workflow@cedarloom']).status, 1);
  assert.equal(run(['planner', home, ...session, '--off', 'zeta@market', '--keep', 'kept@market']).status, 0);
  const settings = JSON.parse(readFileSync(join(home, '.claude', 'settings.json'), 'utf8'));
  assert.deepEqual(Object.entries(settings.enabledPlugins), [['cl-orchestration@cedarloom', true], ['cl-workflow@cedarloom', true], ['kept@market', true], ['zeta@market', false]]);
  assert.deepEqual([settings.model, settings.effortLevel, settings.env.CEDARLOOM_ROLE], ['opus', 'high', 'planner-bot']);
  assert.deepEqual(settings.permissions.deny, [
    'Bash(git push *)', 'Bash(gh label *)', 'Bash(gh pr create *)', 'Bash(gh pr edit *)', 'Bash(gh pr comment *)', 'Bash(gh pr review *)', 'Bash(gh pr merge *)', 'Bash(gh pr close *)', 'Bash(gh pr reopen *)', 'Bash(gh pr ready *)', 'Bash(gh pr revert *)', 'Bash(gh pr update-branch *)', 'Bash(gh pr lock *)', 'Bash(gh pr unlock *)',
    'Bash(gh api * -X*)', 'Bash(gh api *--method*)', 'Bash(gh api * -f*)', 'Bash(gh api * -F*)', 'Bash(gh api *--field*)', 'Bash(gh api *--raw-field*)', 'Bash(gh api *--input*)',
    'Bash(gh issue create *cl:ready-for-agent*)', 'Bash(gh issue create *cl:in-progress*)', 'Bash(gh issue create *cl:plan*)', 'Bash(gh issue edit *cl:ready-for-agent*)', 'Bash(gh issue edit *cl:in-progress*)', 'Bash(gh issue edit *cl:plan*)',
    'mcp__*', `Edit(/${home}/*.md)`, `Edit(/${home}/.mcp.json)`, `Edit(/${home}/.claude/**)`,
  ]);
  assert.equal(run(['--check', 'planner', home, ...session, '--keep', 'kept@market', '--off', 'zeta@market']).status, 0);
});

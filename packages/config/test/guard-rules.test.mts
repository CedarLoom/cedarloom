import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { lockedSettings } from '../src/guard-lock.mts';
import { held, holding } from '../src/guard-names.mts';
import { hookSettings } from '../src/hook-settings.mts';
import { resolveConfig } from '../src/resolve.mts';

const root = mkdtempSync(join(tmpdir(), 'guard-rules-config-'));
test.after(() => { rmSync(root, { recursive: true, force: true }); });
let made = 0;
const set = (id: string, enabled: unknown) => ({ guard: { rules: { [id]: { enabled } } } });
function machine(user: object, project: object = {}) {
  const folder = join(root, String(++made)), env = { XDG_CONFIG_HOME: join(folder, 'home'), HOME: folder };
  mkdirSync(join(folder, 'home', 'cedarloom'), { recursive: true });
  writeFileSync(join(folder, 'home', 'cedarloom', 'cedarloom.json'), JSON.stringify(user));
  writeFileSync(join(folder, 'cedarloom.json'), JSON.stringify(project));
  return { hook: () => hookSettings(folder, env), config: () => resolveConfig({ project: folder, repo: 'o/r', env }) };
}
const rules = (user: object, project?: object) => machine(user, project).config().guard.rules;

void test('guard rules: the user config switches a rule off, and a stricter layer after it switches it on again', () => {
  const off = set('github-admin', false), on = set('github-admin', true);
  assert.deepEqual(rules({}), {});
  assert.deepEqual(rules(off), { 'github-admin': { enabled: false, layer: 'user' } });
  assert.deepEqual(rules({ ...off, owners: { o: on } }), { 'github-admin': { enabled: true, layer: 'owner' } });
  assert.deepEqual(rules({ ...off, repos: { 'o/r': on } }), { 'github-admin': { enabled: true, layer: 'local' } });
  assert.deepEqual(rules({ ...off, repos: { 'o/other': on } }), { 'github-admin': { enabled: false, layer: 'user' } });
  assert.deepEqual(rules(off, on), { 'github-admin': { enabled: true, layer: 'project' } });
});

void test('guard rules: no other layer switches a rule off, a locked rule takes no entry, and an unknown id is refused with the closest', () => {
  const off = set('github-admin', false);
  assert.throws(() => rules({ owners: { o: off } }), /owners\["o"\]\.guard\.rules\.github-admin\.enabled: /);
  assert.throws(() => rules({ repos: { 'o/r': off } }), /repos\["o\/r"\]\.guard\.rules\.github-admin\.enabled: /);
  assert.throws(() => rules({}, off), /cedarloom\.json: guard\.rules\.github-admin\.enabled: /);
  for (const enabled of [true, false]) assert.throws(() => rules(set('guard-settings', enabled)), /guard\.rules\.guard-settings: /);
  assert.throws(() => rules({}, set('guard-files', true)), /guard\.rules\.guard-files: /);
  assert.throws(() => rules(set('cedarloom-modle', false)), /guard\.rules\.cedarloom-modle: .*closest are cedarloom-model, /);
  assert.throws(() => rules(set('github-admin', 'no')), /guard\.rules\.github-admin\.enabled: must be true or false/);
  // A rule of a newer version does not leave the whole project config out.
  for (const entry of [{ enabled: true }, { action: 'ask' }, 'off', null]) assert.deepEqual(machine({}, { guard: { rules: { 'github-new': entry } } }).config().ignored, ['guard.rules.github-new']);
});

void test('guard rules: a locked rule holds whatever the guard is told of the others', () => {
  holding(() => false);
  assert.deepEqual([held('guard-settings'), held('github-merge')], [true, false]);
  holding(() => true);
});

void test('guard rules: with locked settings they alone say which rules are off, for every load', () => {
  const lock = join(root, 'guard.json'), off = set('github-admin', false), env = { HOME: root, XDG_CONFIG_HOME: join(root, 'locked') };
  mkdirSync(join(root, 'locked', 'cedarloom'), { recursive: true });
  writeFileSync(join(root, 'locked', 'cedarloom', 'cedarloom.json'), JSON.stringify(off));
  const locked = (settings: object) => { writeFileSync(lock, JSON.stringify(settings)); return resolveConfig({ project: null, env, lock }).guard.rules; };
  assert.deepEqual(locked({}), {});
  assert.deepEqual(locked(set('github-merge', false)), { 'github-merge': { enabled: false, layer: 'lock' } });
  assert.deepEqual(locked({ ...set('github-merge', false), mode: 'here' }), {});
  assert.deepEqual(hookSettings(root, env, lock).rules, {});
  // Also while a config file is refused.
  locked(set('github-merge', false));
  writeFileSync(join(root, 'locked', 'cedarloom', 'cedarloom.json'), JSON.stringify({ ...off, mode: 'nowhere' }));
  assert.deepEqual(hookSettings(root, env, lock).rules, { 'github-merge': { enabled: false, layer: 'lock' } });
});

void test('guard rules: locked settings the session\'s own user can change loosen nothing', { skip: !process.getuid?.() }, () => {
  const file = join(root, 'guard.json');
  writeFileSync(file, JSON.stringify(set('github-merge', false)));
  assert.equal(lockedSettings(file).problem, null);
  const { settings, problem } = lockedSettings(file, root);
  assert.deepEqual(settings, {});
  assert.match(problem ?? '', /can change it/);
  // Nor does a link, whatever it leads to.
  const link = join(root, 'linked');
  mkdirSync(link);
  symlinkSync(file, join(link, 'guard.json'));
  assert.match(lockedSettings(join(link, 'guard.json'), link).problem ?? '', /guard\.json: is a link/);
});

void test('guard rules: a hook has every rule on while a config file is refused', () => {
  const off = set('github-admin', false);
  assert.deepEqual(machine(off).hook().rules, { 'github-admin': { enabled: false, layer: 'user' } });
  assert.deepEqual(machine(off, { mode: 'here' }).hook().rules, {});
  assert.deepEqual(machine({ ...off, mode: 'nowhere' }).hook().rules, {});
});

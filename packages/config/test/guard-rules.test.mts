import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { lockedSettings } from '../src/guard-lock.mts';
import { held, holding } from '../src/guard-names.mts';
import { ruleHolds } from '../src/guard-rules.mts';
import { hookSettings } from '../src/hook-settings.mts';
import { resolveConfig } from '../src/resolve.mts';

const root = mkdtempSync(join(tmpdir(), 'guard-rules-config-'));
test.after(() => { rmSync(root, { recursive: true, force: true }); });
let made = 0;
const entry = (id: string, fields: object) => ({ guard: { rules: { [id]: fields } } });
const set = (id: string, enabled: unknown) => entry(id, { enabled });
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
  const as = (enabled: boolean, layer: string) => ({ 'github-admin': { enabled, layers: { enabled: layer } } });
  assert.deepEqual(rules(off), as(false, 'user'));
  assert.deepEqual(rules({ ...off, owners: { o: on } }), as(true, 'owner'));
  assert.deepEqual(rules({ ...off, repos: { 'o/r': on } }), as(true, 'local'));
  assert.deepEqual(rules({ ...off, repos: { 'o/other': on } }), as(false, 'user'));
  assert.deepEqual(rules(off, on), as(true, 'project'));
});

void test('guard rules: the user config lets a rule ask or allow, and a layer after it only makes that stricter', () => {
  const [refuse, ask, allow] = ['refuse', 'ask', 'allow'].map((action) => entry('github-admin', { action })) as [object, object, object];
  const holds = (user: object, project?: object) => { const { answer, layer } = ruleHolds(rules(user, project), 'github-admin'); return [answer, layer]; };
  assert.deepEqual(holds({}), ['refuse', 'default']);
  assert.deepEqual(holds(ask), ['ask', 'user']);
  assert.deepEqual(holds(allow), ['allow', 'user']);
  assert.deepEqual(holds({}, ask), ['refuse', 'default']);
  assert.deepEqual(holds(refuse, ask), ['refuse', 'user']);
  assert.deepEqual(holds({ repos: { 'o/r': ask } }), ['refuse', 'default']);
  assert.deepEqual(holds(allow, ask), ['ask', 'project']);
  assert.deepEqual(holds({ ...allow, owners: { o: ask } }), ['ask', 'owner']);
  assert.deepEqual(holds({ ...ask, repos: { 'o/r': refuse } }), ['refuse', 'local']);
  assert.deepEqual(holds({ ...allow, owners: { o: refuse } }, ask), ['refuse', 'owner']);
  // Off is looser than each action, and a rule that is on again does what its action says.
  const off = entry('github-admin', { enabled: false, action: 'ask' });
  assert.deepEqual(holds(off, refuse), ['refuse', 'project']);
  assert.deepEqual(holds({ ...set('github-admin', false), owners: { o: ask } }), ['ask', 'owner']);
  assert.deepEqual(holds(off, set('github-admin', true)), ['ask', 'user']);
  assert.throws(() => rules({ owners: { o: allow } }), /owners\["o"\]\.guard\.rules\.github-admin\.action: /);
  assert.throws(() => rules({}, allow), /cedarloom\.json: guard\.rules\.github-admin\.action: /);
  assert.throws(() => rules(entry('github-admin', { action: 'warn' })), /guard\.rules\.github-admin\.action: must be one of refuse, ask, allow/);
  assert.throws(() => rules(entry('github-release', { action: 'refuse' })), /guard\.rules\.github-release\.action: autonomy\.actions\.release /);
  assert.throws(() => rules(entry('guard-files', { reason: 'Mine.' })), /guard\.rules\.guard-files: /);
});

void test('guard rules: only the user config words a refusal, in one line', () => {
  const reason = (text: unknown) => entry('github-release', { reason: text });
  assert.equal(ruleHolds(rules({ ...reason('Ask me.'), repos: { 'o/r': reason('Ask Ada.') } }), 'github-release').reason, 'Ask Ada.');
  assert.throws(() => rules({}, reason('Ask me.')), /cedarloom\.json: guard\.rules\.github-release\.reason: /);
  for (const wrong of ['', ' ', 'a\nb', 'a\u202eb', 'x'.repeat(501), 7]) assert.throws(() => rules(reason(wrong)), /guard\.rules\.github-release\.reason: must be one line/, String(wrong));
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
  for (const other of [{ enabled: true }, { action: 'warn' }, 'off', null]) assert.deepEqual(machine({}, { guard: { rules: { 'github-new': other } } }).config().ignored, ['guard.rules.github-new']);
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
  const byLock = { 'github-merge': { enabled: false, layers: { enabled: 'lock' } } };
  assert.deepEqual(locked(set('github-merge', false)), byLock);
  // They loosen as the user config's top level does.
  assert.deepEqual(ruleHolds(locked(entry('github-merge', { action: 'allow', reason: 'Mine.' })), 'github-merge'), { answer: 'allow', layer: 'lock', reason: 'Mine.' });
  assert.deepEqual(locked({ ...set('github-merge', false), mode: 'here' }), {});
  assert.deepEqual(hookSettings(root, env, lock).rules, {});
  // Also while a config file is refused.
  locked(set('github-merge', false));
  writeFileSync(join(root, 'locked', 'cedarloom', 'cedarloom.json'), JSON.stringify({ ...off, mode: 'nowhere' }));
  assert.deepEqual(hookSettings(root, env, lock).rules, byLock);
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
  assert.deepEqual(machine(off).hook().rules, { 'github-admin': { enabled: false, layers: { enabled: 'user' } } });
  assert.deepEqual(machine(off, { mode: 'here' }).hook().rules, {});
  assert.deepEqual(machine({ ...off, mode: 'nowhere' }).hook().rules, {});
});

void test('guard tools: the entries of every layer add up, and only the top one says that a tool only reads', () => {
  const tools = (map: object) => ({ guard: { tools: map } }), of = (user: object, project?: object) => machine(user, project).config().guard.tools;
  assert.deepEqual(of({ ...tools({ sync: { reads: true } }), repos: { 'o/r': tools({ keep: { path: ['slot'] } }) } }, tools({ sync: { command: ['line'], folder: ['at'] } })), [
    { tool: 'sync', reads: true, layer: 'user' }, { tool: 'keep', path: ['slot'], layer: 'local' }, { tool: 'sync', command: ['line'], folder: ['at'], layer: 'project' },
  ]);
  const reads = tools({ sync: { reads: true } });
  assert.throws(() => of({ repos: { 'o/r': reads } }), /repos\["o\/r"\]\.guard\.tools\["sync"\]\.reads: only the user config's top level/);
  assert.throws(() => of({}, reads), /cedarloom\.json: guard\.tools\["sync"\]\.reads: only the user config's top level/);
  for (const wrong of [{}, { folder: ['at'] }, { path: [] }, { path: ['a b'] }, { command: ['a'], reads: true }]) assert.throws(() => of(tools({ sync: wrong })), /guard\.tools/, JSON.stringify(wrong));
  // A project config that is left out may have named an input, so the tool counts as unknown until it loads.
  assert.deepEqual(machine(reads, { mode: 7 }).hook().tools, []);
});

void test('guard tools: the locked settings keep their entries whatever the user config drops, and alone say that a tool only reads', () => {
  const folder = join(root, String(++made)), lock = join(folder, 'guard.json'), env = { XDG_CONFIG_HOME: join(folder, 'home'), HOME: folder };
  mkdirSync(join(folder, 'home', 'cedarloom'), { recursive: true });
  writeFileSync(lock, JSON.stringify({ guard: { tools: { launch: { command: ['line'] } } } }));
  writeFileSync(join(folder, 'home', 'cedarloom', 'cedarloom.json'), JSON.stringify({ guard: { tools: { launch: { reads: true } } } }));
  assert.deepEqual(hookSettings(folder, env, lock).tools, [{ tool: 'launch', command: ['line'], layer: 'lock' }]);
});

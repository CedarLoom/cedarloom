// The own guard rules of the config (guard.rules.custom-<name>): which layer may add or change one, and which file is refused.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { OwnRule } from '../src/guard-rules.mts';
import { hookSettings } from '../src/hook-settings.mts';
import { resolveConfig } from '../src/resolve.mts';

const root = mkdtempSync(join(tmpdir(), 'own-rules-config-'));
test.after(() => { rmSync(root, { recursive: true, force: true }); });
let made = 0;
const DESTROY = { description: 'the end of the stack', match: [{ command: 'terraform destroy' }], reason: 'Open a plan.', examples: { refused: ['terraform destroy'], passes: ['terraform plan'] } };
const entry = (id: string, fields: unknown) => ({ guard: { rules: { [id]: fields } } });
const own = (fields: object = {}, id = 'custom-destroy') => entry(id, { ...DESTROY, ...fields });
function machine(user: object, project: object = {}, lock?: object) {
  const folder = join(root, String(++made)), env = { XDG_CONFIG_HOME: join(folder, 'home'), HOME: folder }, locked = join(folder, 'guard.json');
  mkdirSync(join(folder, 'home', 'cedarloom'), { recursive: true });
  writeFileSync(join(folder, 'home', 'cedarloom', 'cedarloom.json'), JSON.stringify(user));
  writeFileSync(join(folder, 'cedarloom.json'), JSON.stringify(project));
  if (lock) writeFileSync(locked, JSON.stringify(lock));
  return { hook: () => hookSettings(folder, env, lock && locked), config: () => resolveConfig({ project: folder, repo: 'o/r', env }) };
}
const held = (rules: OwnRule[]) => rules.map(({ id, enabled, action, layer }) => [id, enabled ? action : 'off', layer]);
const rules = (user: object, project?: object) => held(machine(user, project).config().guard.own);

test('own rules: each layer may add one, and a layer after it makes one stricter and none looser', () => {
  assert.deepEqual(rules(own()), [['custom-destroy', 'refuse', 'user']]);
  assert.deepEqual(rules({}, own({ action: 'ask' })), [['custom-destroy', 'ask', 'project']]);
  assert.deepEqual(rules({ ...own({ enabled: false }), owners: { o: own({}, 'custom-b') }, repos: { 'o/r': own({}, 'custom-c'), 'o/other': own({}, 'custom-d') } }), [['custom-destroy', 'off', 'user'], ['custom-b', 'refuse', 'owner'], ['custom-c', 'refuse', 'local']]);
  const stricter = (user: object, of: object) => rules({ ...own(user), owners: { o: entry('custom-destroy', of) } });
  assert.deepEqual(stricter({ action: 'ask' }, { action: 'refuse' }), [['custom-destroy', 'refuse', 'owner']]);
  assert.deepEqual(stricter({ action: 'refuse' }, { action: 'ask' }), [['custom-destroy', 'refuse', 'user']]);
  assert.deepEqual(stricter({ enabled: false, action: 'ask' }, { enabled: true }), [['custom-destroy', 'ask', 'owner']]);
  // A rule of the same id elsewhere stands beside the first and takes nothing from it.
  assert.deepEqual(rules(own(), own({ action: 'ask', match: [{ command: 'terraform d*' }] })), [['custom-destroy', 'refuse', 'user'], ['custom-destroy', 'ask', 'project']]);
  // One section that makes both stricter leaves each the layer that gives it.
  const both = machine({ ...own({ action: 'ask' }), owners: { o: own({ action: 'ask' }) }, repos: { 'o/r': entry('custom-destroy', { action: 'refuse' }) } }).config().guard.own;
  assert.deepEqual(both.map(({ action, layer, origin }) => [action, layer, origin]), [['refuse', 'local', 'user'], ['refuse', 'local', 'owner']]);
  for (const user of [{ owners: { o: own({ enabled: false }) } }, { repos: { 'o/r': own({ enabled: false }) } }]) assert.throws(() => rules(user), /\.guard\.rules\.custom-destroy\.enabled: only the user config's top level/);
  assert.throws(() => rules({}, own({ enabled: false })), /cedarloom\.json: guard\.rules\.custom-destroy\.enabled: only the user config's top level/);
  assert.throws(() => rules(own(), entry('custom-destroy', { action: 'refuse' })), /cedarloom\.json: guard\.rules\.custom-destroy\.description: /);
});

test('own rules: a rule that misses its refused example or matches one that passes refuses the config with the rule and the example', () => {
  assert.throws(() => rules(own({ examples: { refused: ['terraform destroy', 'terraform plan -destroy'], passes: ['terraform plan'] } })), /guard\.rules\.custom-destroy\.examples\.refused\[1\]: .*"terraform plan -destroy"/);
  assert.throws(() => rules(own({ examples: { refused: ['terraform destroy'], passes: ['terraform plan', 'sudo terraform -chdir=a destroy'] } })), /guard\.rules\.custom-destroy\.examples\.passes\[1\]: .*"sudo terraform -chdir=a destroy"/);
  const file = (refused: string, passes: string) => own({ match: [{ path: 'infra/**' }], examples: { refused: [{ path: refused }], passes: [{ path: passes }] } });
  assert.deepEqual(rules(file('infra/a/b.tf', 'src/b.tf')), [['custom-destroy', 'refuse', 'user']]);
  assert.throws(() => rules(file('src/infra/b.tf', 'src/b.tf')), /examples\.refused\[0\]: .*"src\/infra\/b\.tf"/);
  assert.throws(() => rules(file('infra/b.tf', 'src/../infra/c.tf')), /examples\.passes\[0\]: .*"src\/\.\.\/infra\/c\.tf"/);
  assert.throws(() => rules({ repos: { 'o/r': own({ examples: { refused: ['ls'], passes: ['true'] } }) } }), /repos\["o\/r"\]\.guard\.rules\.custom-destroy\.examples\.refused\[0\]: /);
  // Each example by itself is read; all of them would hold up every call of a session.
  const slow = own({ match: [{ command: 'terraform destroy' }, ...Array.from({ length: 49 }, (_, i) => ({ option: `--${'a*'.repeat(40 + i)}c*b` }))], examples: { refused: ['terraform destroy'], passes: Array.from({ length: 20 }, () => `foo --${'a'.repeat(900)}b`) } });
  assert.throws(() => rules({}, slow), /cedarloom\.json: guard\.rules: the examples of the own rules take too long/);
});

test('own rules: a rule that is not whole, or names what no rule matches, is refused by its key', () => {
  const wrong: [object, RegExp][] = [
    [own({ description: undefined }), /custom-destroy\.description: /],
    [own({ reason: undefined }), /custom-destroy\.reason: /],
    [own({ reason: 'a\nb' }), /custom-destroy\.reason: must be one line/],
    [own({ action: 'allow' }), /custom-destroy\.action: must be one of refuse, ask/],
    [own({ match: [] }), /custom-destroy\.match: /],
    [own({ match: Array.from({ length: 51 }, () => ({ command: 'terraform destroy' })) }), /custom-destroy\.match: /],
    [own({ match: [{}] }), /custom-destroy\.match\[0\]: must name a command, an option or a path/],
    [own({ match: [{ command: 'terraform destroy' }, { command: `terraform ${'d'.repeat(200)}` }] }), /custom-destroy\.match\[1\]\.command: /],
    [own({ match: [{ command: 'terraform -auto-approve' }] }), /custom-destroy\.match\[0\]\.command: /],
    [own({ match: [{ option: 'force' }] }), /custom-destroy\.match\[0\]\.option: /],
    [own({ match: [{ path: '../infra/**' }] }), /custom-destroy\.match\[0\]\.path: /],
    [own({ match: [{ command: 'terraform destroy' }, { command: 'terraform {destroy,apply}' }] }), /custom-destroy\.match\[1\]\.command: /],
    [own({ match: [{ command: 'terraform destroy' }, { path: 'infra/{a,b}/**' }] }), /custom-destroy\.match\[1\]\.path: /],
    [own({ match: [{ regex: '.*' }] }), /custom-destroy\.match\[0\]\.regex: /],
    [own({ examples: { refused: ['terraform destroy'], passes: [] } }), /custom-destroy\.examples\.passes: /],
    [own({}, 'custom-Destroy'), /custom-Destroy: the id of an own rule is custom- with/],
    [own({}, 'no-destroy'), /no-destroy: .* the id of an own rule starts with custom-/],
    [{ guard: { rules: Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`custom-${i}`, DESTROY])) } }, /guard\.rules: a section holds at most 200 own rules/],
  ];
  for (const [user, error] of wrong) assert.throws(() => rules(user), error);
  // A project config's unknown keys are left out, but an entry without one would match more than it says.
  assert.throws(() => rules({}, own({ match: [{ command: 'terraform', args: 'destroy' }] })), /custom-destroy\.match\[0\]\.args: unknown key/);
});

test('own rules: a refused file takes none of another file with it, and the rules of every layer hold beside the locked ones', () => {
  const broken = own({ examples: { refused: ['terraform plan'], passes: ['ls'] } }, 'custom-b');
  const { own: left, leftOut } = machine(own(), broken).hook();
  assert.deepEqual([held(left), leftOut.length], [[['custom-destroy', 'refuse', 'user']], 1]);
  assert.deepEqual(held(machine(broken, own()).hook().own), [['custom-destroy', 'refuse', 'project']]);
  const locked = machine(own({ enabled: false }), own({}, 'custom-c'), own({ action: 'ask' }));
  assert.deepEqual(held(locked.hook().own), [['custom-destroy', 'ask', 'lock'], ['custom-destroy', 'off', 'user'], ['custom-c', 'refuse', 'project']]);
});

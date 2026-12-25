import assert from 'node:assert/strict';
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { claude } from '@cedarloom/hosts/claude';
import { codex } from '@cedarloom/hosts/codex';
import { copyPlugin } from '../../shared/test/bundled.mts';
import { lockStates, runOf, scriptOf } from '../src/lock.mts';

// A lock as cedarloom guard lock prints it, below a temporary root whose administrator is the user of this test.
const root = realpathSync(mkdtempSync(join(tmpdir(), 'guard-lock-')));
const folder = join(root, 'etc/cedarloom'), config = join(root, 'config');
const env = { PATH: process.env['PATH'], XDG_CONFIG_HOME: config, XDG_STATE_HOME: join(root, 'state') };
const SET: [string, string][] = [['XDG_CONFIG_HOME', config], ['XDG_STATE_HOME', join(root, 'state')]];
const place = { root, admin: process.getuid!() };
const CLAUDE = join(root, claude.lock.file(process.platform)), CODEX = join(root, codex.lock.file());
const put = (path: string, text: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); chmodSync(path, 0o644); };
const plugin = copyPlugin(join(root, 'installed')), copy = copyPlugin(join(root, 'copied'));
const node = join(root, 'node');
put(node, `#!/bin/sh\nexec '${process.execPath}' "$@"\n`);
chmodSync(node, 0o755);
mkdirSync(folder, { recursive: true });
symlinkSync(copy, join(folder, 'plugin'));
put(join(folder, 'guard.json'), '{"features":{"guard":true}}');
put(join(folder, 'guard.sh'), scriptOf(folder, node, SET));
put(CLAUDE, claude.lock.text(runOf('claude', folder)));
put(CODEX, codex.lock.text(runOf('codex', folder)));
put(join(config, 'cedarloom/cedarloom.json'), '{"features":{"guard":false}}');
const states = (probed = false, over: NodeJS.ProcessEnv = {}) => lockStates({ env: { ...env, ...over }, probed, plugin, place });
// Runs change on the file at path and look, then puts the file back.
function changed(path: string, change: () => void, look: () => void) {
  const text = readFileSync(path);
  try { change(); look(); } finally { rmSync(path, { force: true }); writeFileSync(path, text, { mode: 0o644 }); }
}

test('lock: set up as printed it holds for both agents, and its hook refuses with the guard off in the user config', () => {
  assert.deepEqual(states(true), [{ agent: 'claude', state: 'locked', problems: [] }, { agent: 'codex', state: 'locked', problems: [] }]);
  // The planted call is in no log.
  assert.deepEqual(readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((path) => /^state.*\.(?:jsonl|log)$/.test(path)), []);
});

test('lock: each fault is named', () => {
  const settings = join(folder, 'guard.json'), script = join(folder, 'guard.sh'), core = join(copy, '../../packages/guard/src/guard-core.mts');
  const faults: [path: string, change: () => void, problem: RegExp, probed?: boolean][] = [
    [settings, () => rmSync(settings), /guard\.json: cannot be read: ENOENT/],
    [settings, () => writeFileSync(settings, '{'), /guard\.json: not valid JSON/],
    [settings, () => writeFileSync(settings, '{"features":{"guard":true},"x":1}'), /guard\.json: x: unknown key/],
    [settings, () => writeFileSync(settings, '{"guard":{"rules":{"github-merge":{"enabled":false},"guard-files":{"enabled":false}}}}'), /guard\.json: guard\.rules\.guard-files: /],
    [settings, () => chmodSync(settings, 0o666), /guard\.json can be written by other users/],
    [script, () => writeFileSync(script, ''), /guard\.sh is not as cedarloom guard lock prints it/],
    [script, () => writeFileSync(script, scriptOf(folder, node, [...SET, ['NODE_OPTIONS', '--require=/x.cjs']])), /guard\.sh is not as cedarloom guard lock prints it/],
    [script, () => appendFileSync(script, 'exit 0\n'), /guard\.sh is not as cedarloom guard lock prints it/],
    [CLAUDE, () => writeFileSync(CLAUDE, '{}'), /50-cedarloom\.json is not as cedarloom guard lock prints it/],
    [CLAUDE, () => chmodSync(CLAUDE, 0o666), /50-cedarloom\.json can be written by other users/],
    [core, () => chmodSync(core, 0o666), /guard-core\.mts can be written by other users/],
    [core, () => writeFileSync(core, 'export const runGuard = async () => ({ stdout: "", stderr: "" });'), /did not refuse a planted change/, true],
  ];
  for (const [path, change, problem, probed] of faults) changed(path, change, () => {
    const [found] = states(probed);
    assert.equal(found!.state, 'faulty', String(problem));
    assert.match(found!.problems.join('; '), problem);
  });
  const link = join(copy, 'instructions/link.md');
  symlinkSync(node, link);
  try { assert.match(states()[0]!.problems.join('; '), /link\.md is a link/); } finally { rmSync(link); }
  chmodSync(dirname(CLAUDE), 0o1777);
  try { assert.match(states()[0]!.problems.join('; '), /managed-settings\.d can be written by other users/); } finally { chmodSync(dirname(CLAUDE), 0o755); }
  const bin = join(root, 'open');
  mkdirSync(bin);
  chmodSync(bin, 0o777);
  symlinkSync(node, join(bin, 'node'));
  changed(script, () => writeFileSync(script, scriptOf(folder, join(bin, 'node'), SET)), () => assert.match(states()[0]!.problems.join('; '), /its Node\.js: .*open can be written by other users/));
  assert.match(states(false, { XDG_CONFIG_HOME: '/elsewhere' })[0]!.problems.join('; '), /leads the guard to .*config\/cedarloom, where this user has \/elsewhere\/cedarloom/);
  assert.match(lockStates({ env, plugin, place: { root, admin: place.admin + 1 } })[0]!.problems.join('; '), /belongs to the user/);
});

test('lock: an agent without its settings is not locked, also beside other settings of the administrator; a folder no agent runs is a fault', () => {
  changed(CODEX, () => writeFileSync(CODEX, 'allowed_approval_policies = ["on-request"]\n'), () => assert.deepEqual(states().map((s) => s.state), ['locked', 'none']));
  changed(CODEX, () => writeFileSync(CODEX, `allowed_approval_policies = ["on-request"]\n${codex.lock.text(runOf('codex', folder)).replace(/managed_dir = .*/, 'managed_dir = "/opt/hooks"')}`), () => assert.equal(states()[1]!.state, 'locked'));
  const block = codex.lock.text(runOf('codex', folder));
  changed(CODEX, () => writeFileSync(CODEX, block.replace('[features]', '[features]# the hooks').replace('hooks = true', 'hooks = true # don\'t change, see #1')), () => assert.equal(states()[1]!.state, 'locked'));
  for (const text of [block.replace('[features]\nhooks = true', '[features]\n[notes]\nhooks = true'), `note = """\n${block}"""\n`, `[features]\nx = true\n${block}`, block.replace('"^apply_patch$"', '"^other$"'), block.replace(/onFailure = "block"\n$/, '')]) {
    changed(CODEX, () => writeFileSync(CODEX, text), () => assert.equal(states()[1]!.state, 'faulty', text));
  }
  changed(CODEX, () => rmSync(CODEX), () => changed(CLAUDE, () => rmSync(CLAUDE), () => {
    assert.deepEqual(states().map((s) => s.state), ['faulty', 'faulty']);
    const settings = join(folder, 'guard.json');
    changed(settings, () => writeFileSync(settings, '{'), () => assert.match(states()[0]!.problems.join('; '), /guard\.json: not valid JSON/));
    renameSync(folder, `${folder}.away`);
    try { assert.deepEqual(states().map((s) => s.state), ['none', 'none']); } finally { renameSync(`${folder}.away`, folder); }
  }));
});

test('lock: settings that let the user config switch the guard off do not lock it', () => {
  const settings = join(folder, 'guard.json');
  changed(settings, () => writeFileSync(settings, '{"features":{"guard":false}}'), () => assert.deepEqual(states(true).map((s) => s.state), ['open', 'open']));
});

test('lock: a change of a module the guard loads asks for an update, another change does not', () => {
  const lazy = join(plugin, '../../packages/tracker-gitlab/src/guard.mts'), other = join(plugin, 'hooks/monitor.mts');
  changed(other, () => appendFileSync(other, '\n// x\n'), () => assert.equal(states()[0]!.state, 'locked'));
  changed(lazy, () => appendFileSync(lazy, '\n// x\n'), () => assert.equal(states()[0]!.state, 'outdated'));
});

test('lock: its hook runs in an empty environment, whatever the session sets', () => {
  const [state] = states(true, { NODE_OPTIONS: '--require=/missing.cjs', NODE_PATH: '/missing', SHELLOPTS: 'noexec', BASH_ENV: '/missing', NODE_COMPILE_CACHE: join(root, 'cache') });
  assert.deepEqual(state, { agent: 'claude', state: 'locked', problems: [] });
});

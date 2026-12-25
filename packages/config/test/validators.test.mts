import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { copyPlugin } from '../../shared/test/bundled.mts';

const HASH = /form: '[0-9a-f]{64}'/;
// Each way validators.mts can be unfit: its text made from the checked one, null for no file, and what the failure names.
const UNFIT: Record<string, [(text: string) => string | null, RegExp]> = {
  missing: [() => null, /validators\.mts/],
  // Cut inside the list of checks: a cut between two statements leaves a file that parses.
  truncated: [(text) => text.slice(0, text.indexOf('check: ', text.indexOf('export const validators'))), /SyntaxError|Unexpected|Invalid/],
  empty: [() => 'export const validators = {};\n', /validators\.mts has no current check of/],
  outdated: [(text) => text.replaceAll(new RegExp(HASH, 'g'), `form: '${'0'.repeat(64)}'`), /validators\.mts has no current check of/],
};

void test('a missing, broken or outdated validators.mts reads no config, and the guard passes nothing the user config allows', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-validators-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const plugin = copyPlugin(root), file = join(root, 'packages/config/src/validators.mts'), whole = readFileSync(file, 'utf8');
  const project = join(root, 'project');
  mkdirSync(project);
  mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ autonomy: { level: 'full', actions: { release: 'allow' } } }));
  const env = { ...process.env, HOME: root, XDG_CONFIG_HOME: join(root, 'config'), XDG_STATE_HOME: join(root, 'state') };
  const load = () => spawnSync(process.execPath, [join(root, 'packages/config/src/config.mts'), project, '--get', 'mode'], { encoding: 'utf8', env });
  const refused = () => {
    const input = { hook_event_name: 'PreToolUse', session_id: 's', cwd: project, tool_name: 'Bash', tool_input: { command: 'gh release create v1.0.0' } };
    const out = spawnSync(process.execPath, [join(plugin, 'hooks/guard/guard.mts')], { input: JSON.stringify(input), encoding: 'utf8', env });
    assert.equal(out.status, 0, out.stderr);
    return out.stdout === '' ? false : (JSON.parse(out.stdout) as { hookSpecificOutput: { permissionDecision?: string } }).hookSpecificOutput.permissionDecision === 'deny';
  };
  assert.deepEqual([load().status, refused()], [0, false]);
  for (const [how, [made, cause]] of Object.entries(UNFIT)) {
    const text = made(whole);
    if (text === null) rmSync(file);
    else writeFileSync(file, text);
    const out = load();
    assert.notEqual(out.status, 0, how);
    assert.match(out.stderr, cause, how);
    assert.equal(refused(), true, how);
  }
});

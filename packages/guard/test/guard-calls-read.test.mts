// What the guard reads of a hooked call: its command or its files, and the program behind a wrapper. The commands are judged, never run.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { decideHook } from './guard-helper.mts';

const folder = mkdtempSync(join(tmpdir(), 'guard-calls-read-')), config = mkdtempSync(join(tmpdir(), 'guard-calls-read-config-'));
const ask = (tool_name: string, tool_input: unknown) => decideHook(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name, cwd: folder, tool_input }), { env: { XDG_CONFIG_HOME: config, XDG_STATE_HOME: config } });

test('guard: a hooked call that names neither a command nor a file is refused', async () => {
  const unread = /could not check this command \(the call names no command and no file\), so it is refused/;
  for (const [tool, input] of [['Bash', { script: 'gh pr merge 5' }], ['Bash', { command: ['gh', 'pr', 'merge', '5'] }], ['Bash', {}], ['Bash', null], ['Write', { target: join(folder, 'a.txt'), content: 'x' }], ['Bash', { command: ['ls'], file_path: join(folder, 'a.txt') }], ['shell', { path: folder }], ['run_command', { file_path: join(folder, 'a.txt') }], ['Monitor', { description: 'x' }], ['Monitor', { command: 5, ws: { url: 'wss://example.com' } }]] as [string, unknown][]) assert.match(await ask(tool, input) ?? '', unread, `${tool} ${JSON.stringify(input)}`);
  for (const [tool, input] of [['Bash', { command: 'ls' }], ['Write', { file_path: join(folder, 'a.txt'), content: 'x' }], ['NotebookEdit', { notebook_path: join(folder, 'a.ipynb'), new_source: 'x' }], ['write', { path: join(folder, 'a.txt'), content: 'x' }], ['patch', { patchText: '*** Begin Patch\n*** End Patch\n' }], ['apply_patch', { command: '*** Begin Patch\n*** End Patch\n' }], ['Monitor', { description: 'x', ws: { url: 'wss://example.com' } }]] as [string, unknown][]) assert.equal(await ask(tool, input), null, `${tool} ${JSON.stringify(input)}`);
});

test('guard: a program behind noglob, nocorrect or the g-prefixed form of a wrapper is judged as behind the wrapper itself', async () => {
  for (const wrapper of ['noglob', 'nocorrect', 'gtimeout 5', 'gtimeout -s KILL 5', 'gnice -n 5', 'genv -u X', 'gnohup', 'gstdbuf -o L', 'gtime -o t.txt', 'noglob gtimeout 5']) {
    assert.match(await ask('Bash', { command: `${wrapper} gh pr merge 5` }) ?? '', /refused a merge/, wrapper);
    assert.equal(await ask('Bash', { command: `${wrapper} gh pr view 5` }), null, wrapper);
  }
  for (const command of ['echo 5 | gxargs -n 1 gh pr merge', 'gfind . -name x -exec gh pr merge 5 ;', 'gparallel gh pr merge ::: 5']) assert.match(await ask('Bash', { command }) ?? '', /refused a merge/, command);
});

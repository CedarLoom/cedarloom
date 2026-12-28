import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { tail } from '../src/log-tail.mts';

const file = (content: string) => {
  const path = join(mkdtempSync(join(tmpdir(), 'log-tail-')), 'output.jsonl');
  writeFileSync(path, content);
  return path;
};
const lines = (...events: object[]) => events.map((e) => `${JSON.stringify(e)}\n`).join('');
const claude = (...content: object[]) => ({ type: 'assistant', message: { content }, parent_tool_use_id: null });
const step = (step_index: number, state: string, more: object) => ({ event: 'step_update', step_update: { conversation_id: 'c', step_index, state, ...more } });
const part = (index: number, state: string, text_delta: string) => step(index, state, { step_type: 'agent_response', text_delta });

test('log tail: each agent\'s output gives one line per message and tool call, and the error it ended with', () => {
  const said = (agent: Parameters<typeof tail>[2], ...events: object[]) => tail(file(lines(...events)), 0, agent).text;
  assert.equal(said('claude',
    { type: 'system', subtype: 'init', session_id: 's', tools: ['Bash'] },
    claude({ type: 'thinking', thinking: 'hm' }),
    claude({ type: 'text', text: 'I read\nthe file.' }),
    claude({ type: 'tool_use', name: 'Bash', input: { description: 'Runs the tests', command: 'pnpm test' } }),
    { type: 'user', message: { content: [{ type: 'tool_result', content: 'ok 1' }] } },
    claude({ type: 'tool_use', name: 'TodoWrite', input: { todos: [] } }),
    { type: 'result', is_error: false, result: 'Done.' },
    { type: 'result', is_error: true, result: 'API Error: 500' },
  ), 'I read the file.\nBash: pnpm test\nTodoWrite: {"todos":[]}\nAPI Error: 500\n');
  assert.equal(said('antigravity',
    { event: 'init', conversation_id: 'c', init: { tools: ['run_command'] } },
    step(0, 'DONE', { step_type: 'user_input' }),
    step(1, 'ACTIVE', { step_type: 'tool', tool_name: 'run_command', tool_info: { name: 'run_command', parameters: { CommandLine: 'pnpm test' } } }),
    step(1, 'DONE', { step_type: 'tool', tool_name: 'run_command', tool_info: { name: 'run_command', parameters: { CommandLine: 'pnpm test' }, output: 'ok 1' } }),
    part(2, 'ACTIVE', 'The tests'), part(2, 'DONE', ' pass.'),
    { event: 'result', result: { status: 'ERROR', response: 'The tests pass.', error: 'interrupted' } },
  ), 'run_command: pnpm test\nThe tests pass.\ninterrupted\n');
  assert.equal(said('codex',
    { type: 'thread.started', thread_id: 't' },
    { type: 'item.started', item: { type: 'command_execution', command: 'pnpm test', aggregated_output: '' } },
    { type: 'item.completed', item: { type: 'command_execution', command: 'pnpm test', aggregated_output: 'ok 1' } },
    { type: 'item.started', item: { type: 'mcp_tool_call', server: 'docs', tool: 'search', arguments: { query: 'tail' } } },
    { type: 'item.completed', item: { type: 'file_change', changes: [{ path: 'a.ts', kind: 'add' }, { path: 'b.ts', kind: 'update' }] } },
    { type: 'item.completed', item: { type: 'agent_message', text: 'Done.' } },
    { type: 'turn.failed', error: { message: 'stream disconnected' } },
  ), 'command: pnpm test\ndocs.search: tail\nfile_change: a.ts, b.ts\nDone.\nstream disconnected\n');
  assert.equal(said('opencode',
    { type: 'step_start', sessionID: 'ses_1', part: { type: 'step-start' } },
    { type: 'tool_use', sessionID: 'ses_1', part: { type: 'tool', tool: 'read', state: { status: 'completed', input: { filePath: 'a.ts' }, output: 'x' } } },
    { type: 'text', sessionID: 'ses_1', part: { type: 'text', text: 'Done.' } },
    { type: 'error', error: { type: 'provider.auth', message: 'Invalid API key' } },
  ), 'read: a.ts\nDone.\nInvalid API key\n');
  assert.equal(said('copilot',
    { type: 'session.start', data: { sessionId: 's' } },
    { type: 'tool.execution_start', data: { toolCallId: '1', toolName: 'bash', arguments: { command: 'ls' } } },
    { type: 'tool.execution_complete', data: { toolCallId: '1', success: true, result: { content: 'a.ts' } } },
    { type: 'assistant.message', data: { content: 'Done.' } },
    { type: 'session.error', data: { errorType: 'quota', message: 'No quota left' } },
  ), 'bash: ls\nDone.\nNo quota left\n');
});

test('log tail: a secret is masked in a message, a tool call, one an ANSI escape splits, one the cut would shorten and a private key over several lines', () => {
  const path = file(lines(
    claude({ type: 'text', text: 'x\nghp_0123456789abcdefghijkl g\u001b[2mhp_0123456789abcdefghijkl' }),
    claude({ type: 'tool_use', name: 'mcp__x__login', input: { user: 'ada', password: 'hunter2hunter2' } }),
    claude({ type: 'text', text: `${'a '.repeat(95)}ghp_0123456789abcdefghijkl and more` }),
  ) + 'plain \u001b[31mred\u001b[0m\n-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBg\n-----END PRIVATE KEY-----\n');
  assert.equal(tail(path, 0, 'claude').text, [
    'x [redacted] [redacted]',
    'mcp__x__login: {"user":"ada","password":"[redacted]"}',
    `${'a '.repeat(95)}[redacted…`,
    'plain red',
    '[redacted]',
    '',
  ].join('\n'));
});

test('log tail: a message in parts waits until it ends, also behind another one, so no read shows the parts of a secret', () => {
  const other = { event: 'step_update', step_update: { conversation_id: 'd', step_index: 1, state: 'ACTIVE', step_type: 'agent_response', text_delta: 'Other' } };
  const before = lines(part(1, 'DONE', 'First.')), open = lines(part(2, 'ACTIVE', 'token ghp_01234567'), other);
  assert.deepEqual(tail(file(before + open), 0, 'antigravity'), { text: 'First.\n', next: before.length });
  // The first message ended and the one inside it did not: both wait.
  const ended = open + lines(part(2, 'DONE', '89abcdefghijkl'));
  assert.deepEqual(tail(file(before + ended), before.length, 'antigravity'), { text: '', next: before.length });
  // The run's end ends every message.
  const all = before + ended + lines({ event: 'result', result: { status: 'SUCCESS', response: '' } });
  assert.deepEqual(tail(file(all), before.length, 'antigravity'), { text: 'token [redacted]\nOther\n', next: all.length });
});

test('log tail: gives the lines after an offset with the next offset, and holds a last line that has no newline yet', () => {
  const path = file('one\ntwo\nth');
  assert.deepEqual(tail(path, 4, 'claude'), { text: 'two\n', next: 8 });
  assert.deepEqual(tail(path, 8, 'claude'), { text: '', next: 8 });
});

test('log tail: refuses an offset inside a line or past the end', () => {
  const path = file('one\ntwo\n');
  assert.throws(() => tail(path, 2, 'claude'), /not the start of a line/);
  assert.throws(() => tail(path, 9, 'claude'), /past the end/);
});

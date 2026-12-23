// The collector's config (packages/monitor/src/otel.mts): where it listens, and what it stores of an event.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { executable } from '@cedarloom/shared/git';
import { receiving, writeCollectorConfig } from '../src/otel.mts';

test('otel collector: it listens on 127.0.0.1 alone and stores the listed attributes of the listed events, nothing else', () => {
  const file = writeCollectorConfig(30);
  const { receivers, processors, exporters, service } = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual(receivers, { otlp: { protocols: { http: { endpoint: '127.0.0.1:14318' } } } });
  assert.deepEqual(processors, {
    filter: { error_mode: 'propagate', logs: { log_record: ['log.attributes["event.name"] != "api_request" and log.attributes["event.name"] != "plugin_loaded" and log.attributes["event.name"] != "skill_activated" and log.attributes["event.name"] != "hook_execution_complete" and log.attributes["event.name"] != "codex.api_request" and log.attributes["event.name"] != "codex.websocket_request" and log.attributes["event.name"] != "codex.turn_cost"'] } },
    transform: { error_mode: 'propagate', log_statements: [
      'keep_keys(resource.attributes, [])', 'keep_keys(scope.attributes, [])',
      'keep_keys(log.attributes, ["event.name", "event.sequence", "event.timestamp", "session.id", "conversation.id", "model", "cost_usd", "usage.estimated_usd", "duration_ms", "total_duration_ms", "input_tokens", "output_tokens", "cache_read_tokens", "cache_creation_tokens", "agent_id", "agent.name", "skill.name", "plugin.name", "mcp_server.name", "mcp_tool.name"])',
      'set(log.body, "")',
    ] },
  });
  assert.deepEqual(exporters, { file: { path: join(dirname(file), 'events.jsonl'), rotation: { max_megabytes: 10, max_days: 30, max_backups: 100 } }, nop: {} });
  assert.deepEqual(service.pipelines, { logs: { receivers: ['otlp'], processors: ['filter', 'transform'], exporters: ['file'] }, metrics: { receivers: ['otlp'], exporters: ['nop'] } });
});

const collector = executable('otelcol-contrib');
test('otel collector: an event with prompt, response, tool, command and body text is stored without them', { skip: !collector ? 'otelcol-contrib is not on PATH' : await receiving() ? 'another collector runs on this machine' : false }, async (t) => {
  const file = writeCollectorConfig(30);
  const child = spawn(collector!, ['--config', file], { stdio: ['ignore', 'ignore', 'pipe'] });
  t.after(() => child.kill('SIGKILL'));
  const attributes = (values: Record<string, string>) => Object.entries(values).map(([key, stringValue]) => ({ key, value: { stringValue } }));
  const text = Object.fromEntries(['prompt', 'prompt_text', 'response', 'tool_input', 'tool_parameters', 'tool_output', 'command', 'full_command', 'command_name', 'body', 'body_ref', 'error', 'error.message', 'user.email', 'arguments', 'output'].map((key) => [key, 'PRIVATE']));
  const record = (name: string) => ({ body: { stringValue: 'PRIVATE' }, attributes: attributes({ 'event.name': name, 'session.id': 's1', model: 'm', ...text }) });
  const body = JSON.stringify({ resourceLogs: [{ resource: { attributes: attributes(text) }, scopeLogs: [{ scope: { attributes: attributes(text) }, logRecords: ['api_request', 'skill_activated', 'user_prompt', 'tool_result', 'api_request_body', 'codex.api_request', 'codex.tool_result'].map(record) }] }] });
  for (let i = 0, sent = false; !sent; i++) {
    assert.ok(i < 100, 'the collector did not start');
    sent = await fetch('http://127.0.0.1:14318/v1/logs', { method: 'POST', headers: { 'content-type': 'application/json' }, body }).then((r) => r.ok, () => false);
    if (!sent) await sleep(100);
  }
  child.kill('SIGTERM');
  await new Promise((done) => { child.on('exit', done); });
  const stored = readFileSync(join(dirname(file), 'events.jsonl'), 'utf8');
  assert.deepEqual([...stored.matchAll(/"stringValue":"([^"]+)"/g)].map((m) => m[1]), ['api_request', 's1', 'm', 'skill_activated', 's1', 'm', 'codex.api_request', 's1', 'm']);
  assert.doesNotMatch(stored, /PRIVATE/);
});

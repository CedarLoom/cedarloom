import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { refuseOldCli } from '../../providers/src/session/settings.mts';
import { hooksOff, opencode } from '../src/agent/opencode.mts';

test('opencode worker: it runs on a private server, headless and in a terminal window', () => {
  for (const how of ['print', 'session'] as const) assert.ok(opencode.args({ agent: 'opencode', mode: 'auto' }, how, 'x').includes('--standalone'), how);
});

test('opencode worker: a version below 2.3.0 is refused with the version it needs', () => {
  const root = mkdtempSync(join(tmpdir(), 'agent-opencode-')), cli = join(root, 'opencode');
  const start = (version: string) => { writeFileSync(cli, `#!/bin/sh\necho '${version}'\n`, { mode: 0o755 }); refuseOldCli(cli, { agent: 'opencode', mode: 'auto' }, root); };
  for (const version of ['1.19.6', '2.2.7']) assert.throws(() => start(version), /^Error: refused start: .*needs OpenCode 2\.3\.0 or later.*@opencode\/cli/, version);
  start('2.3.0');
  start('2.10.0');
});

test('opencode worker: each usage limit OpenCode names ends the run at its limit, no other error', () => {
  const ended = (type: string) => opencode.limitOf(JSON.stringify({ type: 'error', error: { type, message: 'x', retryAfterMs: 5 } }), 100);
  for (const type of ['rate-limit', 'quota', 'free-limit', 'go-active', 'go-limit', 'budget-limit', 'model-budget-limit', 'chatgpt-limit', 'chatgpt-workspace-limit']) assert.deepEqual(ended(`provider.${type}`), { resetsAt: 105 }, type);
  for (const type of ['provider.auth', 'provider.go-access', 'unknown']) assert.equal(ended(type), null, type);
});

test('opencode worker: the plugin counts from opencode.json and opencode.jsonc, whose entries come last', () => {
  const root = mkdtempSync(join(tmpdir(), 'agent-opencode-')), plugin = join(root, 'plugin'), env = { OPENCODE_CONFIG_DIR: root };
  mkdirSync(join(plugin, 'hooks'), { recursive: true });
  writeFileSync(join(plugin, 'package.json'), '{ "name": "cedarloom" }');
  writeFileSync(join(plugin, 'hooks', 'opencode.mts'), '');
  const config = (name: string, ...plugins: string[]) => writeFileSync(join(root, name), `// mine\n${JSON.stringify({ plugins })}\n`);
  assert.match(hooksOff(env) ?? '', /opencode\.json:/);
  config('opencode.jsonc', './plugin');
  assert.equal(hooksOff(env), null);
  config('opencode.json', '-cedarloom');
  assert.equal(hooksOff(env), null);
  config('opencode.json', './plugin');
  config('opencode.jsonc', 'other');
  assert.equal(hooksOff(env), null);
  config('opencode.jsonc', '-cedarloom');
  assert.match(hooksOff(env) ?? '', /at the end of plugins in .*opencode\.jsonc$/);
});

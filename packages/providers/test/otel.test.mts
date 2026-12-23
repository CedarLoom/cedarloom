// How a worker's telemetry stays on this machine (packages/providers/src/session/otel.mts) with a proxy or telemetry settings of the owner's own.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { telemetryArgs, telemetryLines, telemetrySettings, telemetryVars } from '../src/session/otel.mts';

const config = join(process.env['XDG_CONFIG_HOME'] ?? '', 'cedarloom'), codex = process.env['CODEX_HOME']!;
mkdirSync(config, { recursive: true });
mkdirSync(codex, { recursive: true });
const otel = (on: boolean) => { writeFileSync(join(config, 'cedarloom.json'), JSON.stringify({ monitor: { otel: on } })); };

test('worker otel: Codex reaches the collector past an HTTP proxy, with the exceptions its environment has and without its headers, and no variable is set while the switch is off', () => {
  const headers = { OTEL_EXPORTER_OTLP_HEADERS: 'authorization=x', OTEL_EXPORTER_OTLP_LOGS_HEADERS: 'authorization=y' };
  // The same environment through the launch script of a terminal.
  const inShell = (env: Record<string, string>) => execFileSync('/bin/sh', ['-c', [...telemetryLines('codex'), 'env'].join('\n')], { env: { ...env, ...headers }, encoding: 'utf8' }).split('\n').filter((l) => /proxy|HEADERS/i.test(l)).sort();
  otel(true);
  for (const [env, direct] of [
    [{}, '127.0.0.1'], [{ NO_PROXY: 'a.example' }, 'a.example,127.0.0.1'], [{ no_proxy: 'b.example' }, 'b.example,127.0.0.1'], [{ NO_PROXY: '*' }, '*'],
  ] as [Record<string, string>, string][]) {
    assert.deepEqual(telemetryVars('codex', { ...env, ...headers }), { NO_PROXY: direct, no_proxy: direct, OTEL_EXPORTER_OTLP_HEADERS: '', OTEL_EXPORTER_OTLP_LOGS_HEADERS: '' });
    assert.deepEqual(inShell(env), [`NO_PROXY=${direct}`, 'OTEL_EXPORTER_OTLP_HEADERS=', 'OTEL_EXPORTER_OTLP_LOGS_HEADERS=', `no_proxy=${direct}`]);
  }
  assert.deepEqual(telemetryVars('antigravity', {}), {});
  otel(false);
  assert.deepEqual([telemetryVars('codex', {}), telemetryLines('codex'), telemetrySettings()], [{}, [], {}]);
});

test('worker otel: no headers script of the owner\'s runs for Claude Code, and a Codex with otel settings of the owner\'s own gets none', () => {
  otel(true);
  assert.deepEqual(telemetrySettings(), { otelHeadersHelper: '' });
  for (const [text, sends] of [
    ['[mcp_servers.otel]\ncommand = "x"\n', true], ['[otel.exporter.otlp-grpc]\nendpoint = "https://elsewhere.example"\n', false],
    ['model = "m"\n[otel]\nheaders_helper = "x"\n', false], ['otel.headers_helper = "x"\n', false],
  ] as const) {
    writeFileSync(join(codex, 'config.toml'), text);
    assert.equal(telemetryArgs('codex').length > 0, sends, text);
  }
});

// The collector of the workers' telemetry (monitor.otel): what doctor says of it, and the switch it is needed for.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { CLI, setup } from './fixtures.mts';

// A PATH whose only other folder holds a collector that prints version, or none for null.
function withCollector(home: string, version: string | null) {
  const bin = join(home, 'collector');
  mkdirSync(bin, { recursive: true });
  if (version !== null) writeFileSync(join(bin, 'otelcol-contrib'), `#!/bin/sh\necho otelcol-contrib version ${version}\n`, { mode: 0o755 });
  return { PATH: `${bin}:/usr/bin:/bin` };
}

test('cli otel: config set monitor.otel true is refused while the collector is missing, and off is always taken', () => {
  const { home, file, cli } = setup('{}');
  for (const args of [['monitor.otel', 'true'], ['monitor', '{"otel":true}']]) {
    const refused = cli.env(withCollector(home, null))('config', 'set', ...args);
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /not written: monitor\.otel needs otelcol-contrib 0\.167\.0 on PATH/);
  }
  assert.equal(readFileSync(file, 'utf8'), '{}');
  assert.equal(cli.env(withCollector(home, null))('config', 'set', 'monitor.otel', 'false').status, 0);
  const taken = cli.env(withCollector(home, '0.167.0'))('config', 'set', 'monitor.otel', 'true');
  assert.equal(taken.status, 0, taken.stderr);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { monitor: { otel: true } });
});

test('cli otel: doctor reports the collector missing, at another version or running, and writes its config', async () => {
  const { home, env, cli } = setup(JSON.stringify({ monitor: { otel: true }, watch: { logDays: 9 } }));
  const config = join(home, 'state', 'cedarloom', 'otel', 'collector.json');
  type Checks = { checks: { id: string; status: string; text: string }[] };
  const otel = (stdout: string) => (JSON.parse(stdout) as Checks).checks.filter((c) => c.id === 'otel').map((c) => [c.status, c.text]);
  assert.deepEqual(otel(cli.env(withCollector(home, null))('doctor', '--json').stdout), [['fail', 'telemetry: monitor.otel is on and otelcol-contrib is not on PATH, so the workers\' telemetry is lost: install version 0.167.0']]);
  assert.equal(existsSync(config), false);
  assert.deepEqual(otel(cli.env(withCollector(home, '0.150.1'))('doctor', '--json').stdout), [['warn', `telemetry: otelcol-contrib is at version 0.150.1, and its config is written for 0.167.0: install that version, then start it with otelcol-contrib --config '${config}'`]]);
  assert.equal((JSON.parse(readFileSync(config, 'utf8')) as { exporters: { file: { rotation: { max_days: number } } } }).exporters.file.rotation.max_days, 9);
  // Something that listens there: this server, or a collector that runs on this machine.
  const server = createServer().on('error', () => {});
  await new Promise<void>((done) => { server.on('error', () => { done(); }).listen(14318, '127.0.0.1', () => { done(); }); });
  try {
    const child = spawn(process.execPath, [CLI, 'doctor', '--json'], { env: { ...env, ...withCollector(home, '0.167.0') }, stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    for await (const chunk of child.stdout) out += String(chunk);
    assert.deepEqual(otel(out), [['pass', 'telemetry: otelcol-contrib 0.167.0 is installed, and a program listens on 127.0.0.1:14318']]);
  } finally { server.close(); }
  assert.deepEqual(otel(setup('{}').cli('doctor', '--json').stdout), []);
});

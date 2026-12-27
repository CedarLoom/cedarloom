// The collector of the workers' telemetry (monitor.otel): what doctor says of it, and the switch it is needed for.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setup } from './fixtures.mts';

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

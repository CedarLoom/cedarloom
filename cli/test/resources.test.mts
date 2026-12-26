import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { attribute } from '../../packages/watcher/src/resources.mts';
import { setup } from './fixtures.mts';

test('cli: resources --since 24h --json adds the watcher\'s readings of the last 24 hours as past, oldest first', () => {
  const { home, cli } = setup('{}');
  const dir = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(dir, { recursive: true });
  const hours = (n: number) => new Date(Date.now() - n * 3_600_000).toISOString();
  const reading = (at: string, usedBytes: number) => ({ at, machine: { usedBytes, pressure: 'normal' }, components: { workers: { rssBytes: 100, cpuPercent: 1.5 }, watcher: { rssBytes: 50, cpuPercent: 0.2 } } });
  const fixture = [reading(hours(30), 1), reading(hours(20), 2), reading(hours(1), 3)];
  writeFileSync(join(dir, 'resources.jsonl'), fixture.map((r) => `${JSON.stringify(r)}\n`).join(''));
  const out = cli('resources', '--since', '24h', '--json');
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout).past, fixture.slice(1));
  assert.equal(cli('resources', '--since', '24h').status, 2);
});

// ps is read from the system folders alone, so the process table is given to the watcher's attribution itself.
test('resources: a Podman machine in which no container of CedarLoom runs is not its use', () => {
  const rows = [{ pid: 300, ppid: 1, bytes: 1000, cpu: 0, command: '/opt/homebrew/libexec/podman/vfkit --cpus 6 --memory 12288' }];
  const used = (ids: string[] | null) => attribute(rows, { jobs: [], supervisor: null, run: null, plugin: '/p/', self: [], cwd: new Map(), containers: ids === null ? null : { ids, shared: true } }).find((c) => c.id === 'sandbox')!.processes;
  assert.deepEqual([used([]), used(['aaa']), used(null)], [0, 1, 1]);
});

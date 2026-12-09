import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { test } from 'node:test';

test('watcher machine check: with containerEngine podman, a Podman that does not answer gets one machine start and a notification at the incident\'s start and end', async () => {
  const root = mkdtempSync(join(tmpdir(), 'watcher-machine-'));
  process.env.XDG_STATE_HOME = join(root, 'state');
  process.env.XDG_CONFIG_HOME = join(root, 'config');
  const bin = join(root, 'bin');
  mkdirSync(bin);
  const calls = join(root, 'calls');
  const notes = join(root, 'notes');
  const up = join(root, 'up');
  // podman info fails until `podman machine start` has run.
  const script = (name, body) => { writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`); chmodSync(join(bin, name), 0o755); };
  script('podman', `echo "$*" >> '${calls}'\ncase "$1 $2" in\n  "machine list") printf 'dev\\ttrue\\n' ;;\n  "machine start") touch '${up}' ;;\n  "machine ssh") echo ' 10%' ;;\n  *) [ -f '${up}' ] || exit 125 ;;\nesac`);
  // The desktop notifiers record the text, their last argument.
  for (const name of ['osascript', 'notify-send']) script(name, `for a; do last="$a"; done\necho "$last" >> '${notes}'`);
  process.env.PATH = `${bin}:${process.env.PATH}`;
  const { checkMachine } = await import('../watcher/cedarloom.mts');
  const machine = { incident: null };
  // Without containerEngine the failing Podman is not this machine's engine: nothing is checked.
  await checkMachine(machine);
  assert.equal(machine.incident, null);
  assert.equal(existsSync(calls), false);
  mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ containerEngine: 'podman' }));
  await checkMachine(machine);
  assert.equal(machine.incident?.reading.check, 'Podman answers');
  for (let i = 0; i < 100 && !existsSync(up); i++) await sleep(50);
  await checkMachine(machine);
  assert.equal(machine.incident, null);
  assert.equal(readFileSync(calls, 'utf8').split('\n').filter((c) => c === 'machine start').length, 1);
  assert.deepEqual(readFileSync(notes, 'utf8').trim().split('\n'), [
    'Machine incident: Podman answers failed (exit 125). Look further: podman info',
    'Machine incident over: Podman answers passes (answers). Look further: podman info',
  ]);
});

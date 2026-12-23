import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { groupStates, othersInGroup, signalGroup, stopGroup } from '../src/process-group.mts';
import { killGroup } from './leftovers.mts';

// Linux reads /proc, not ps.
test('process group: a group whose processes are exiting or zombies counts as gone, one with a sleeping process does not', { skip: process.platform === 'linux' }, (t) => {
  const bin = mkdtempSync(join(tmpdir(), 'process-group-'));
  const path = process.env['PATH'];
  t.after(() => { process.env['PATH'] = path; });
  process.env['PATH'] = bin;
  const shows = (...states: string[]) => {
    writeFileSync(join(bin, 'ps'), `#!/bin/sh\nprintf '%s\\n' ${states.map((state, i) => `'${900001 + i} 900000 ${state}'`).join(' ')}\n`, { mode: 0o755 });
    return othersInGroup(900000);
  };
  assert.equal(shows('?Es', 'Z'), false);
  assert.equal(shows('?Es', 'Ss'), true);
});

const started = (t: TestContext) => {
  const { pid } = spawn('sleep', ['60'], { detached: true, stdio: 'ignore' });
  t.after(() => killGroup(pid));
  return pid!;
};

test('process group: a process that missed the first SIGSTOP gets another one', (t) => {
  const pid = started(t);
  let missed = false;
  // The first read wakes the process again, as one the first signal missed.
  const read = (group: number) => {
    if (missed) return groupStates(group);
    missed = true;
    signalGroup(group, 'SIGCONT');
    return ['S'];
  };
  assert.equal(stopGroup(pid, read), true);
  assert.deepEqual(groupStates(pid).map((state) => state[0]), ['T']);
});

test('process group: a group with a process that never stops is refused and goes on', (t) => {
  const pid = started(t);
  assert.throws(() => stopGroup(pid, () => ['T', 'S']), /a process still runs after 10 SIGSTOP signals, so the group goes on/);
  assert.deepEqual(groupStates(pid).filter((state) => state.startsWith('T')), []);
});

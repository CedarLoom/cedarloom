import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { othersInGroup } from '../core/process-group.mts';

// Linux reads /proc, not ps.
test('process group: a group whose processes are exiting or zombies counts as gone, one with a sleeping process does not', { skip: process.platform === 'linux' }, (t) => {
  const bin = mkdtempSync(join(tmpdir(), 'process-group-'));
  const path = process.env.PATH;
  t.after(() => { process.env.PATH = path; });
  process.env.PATH = bin;
  const shows = (...states) => {
    writeFileSync(join(bin, 'ps'), `#!/bin/sh\nprintf '%s\\n' ${states.map((state, i) => `'${900001 + i} 900000 ${state}'`).join(' ')}\n`, { mode: 0o755 });
    return othersInGroup(900000);
  };
  assert.equal(shows('?Es', 'Z'), false);
  assert.equal(shows('?Es', 'Ss'), true);
});

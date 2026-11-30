import assert from 'node:assert/strict';
import { test } from 'node:test';
import { provenance } from './version-pins.mjs';

test('an Orca file cites a version or an open check only in the pin lines', () => {
  const text = [
    '# Orca commands',
    'Checked with Orca 1.4.254 to 1.4.274.',
    'Checked with Claude Code 2.1.330.',
    'The app runs at [1.4.259](https://example.com) or later, and `claude --version` prints v2.1.330 or later.',
    'Orca refuses it (Orca 1.4.259).',
    'A row shows it (unverified: the state).',
    'It stays open (observed in a live run).',
    'Claude Code v2.1.330 shows the status bar.',
  ].join('\n');
  assert.deepEqual(provenance(text, true), [5, 6, 7, 8]);
});

test('a pin line counts as a version cite outside the head of orca.md', () => {
  assert.deepEqual(provenance('# Orca watch\n\nChecked with Orca 1.4.274.', false), [3]);
  assert.deepEqual(provenance('# Orca commands\n\nChecked with Orca 1.4.274.\n\nText.\nChecked with Claude Code 2.1.330.', true), [6]);
});

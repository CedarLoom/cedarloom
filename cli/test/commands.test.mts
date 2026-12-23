// The command line itself: help, no command and an unknown one.
import { test } from 'node:test';
import { parses } from './fixtures.mts';

test('cedarloom: its arguments, and the wrong ones refused', async () => {
  await parses([
    [['--help'], { name: 'help' }],
  ], [
    [], ['begin']
  ]);
});

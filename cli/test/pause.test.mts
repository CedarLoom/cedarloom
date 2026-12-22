import { test } from 'node:test';
import { parses } from './fixtures.mts';

test('pause: its arguments, and the wrong ones refused', async () => {
  await parses([
    [['pause', 'o/r'], { name: 'pause', repo: 'o/r' }],
  ], [
    ['pause'], ['pause', 'acme'], ['pause', 'o/r.git']
  ]);
});

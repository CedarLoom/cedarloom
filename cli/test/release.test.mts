import { test } from 'node:test';
import { parses } from './fixtures.mts';

test('release: its arguments, and the wrong ones refused', async () => {
  await parses([
    [['release', 'o/r#5'], { name: 'release', issue: 'o/r#5', json: false }],
  ], [
    ['release']
  ]);
});

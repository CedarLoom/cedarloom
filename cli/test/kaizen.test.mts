import { test } from 'node:test';
import { parses } from './fixtures.mts';

test('kaizen: its arguments, and the wrong ones refused', async () => {
  await parses([
    [['kaizen', 'improve', '--help'], { name: 'kaizen improve', args: ['--help'] }],
    [['kaizen', 'improve', 'read', '--since', '7d'], { name: 'kaizen improve', args: ['read', '--since', '7d'] }],
  ], [
    ['kaizen'], ['kaizen', 'measures'], ['kaizen', 'improve'], ['kaizen', 'improve', 'unknown']
  ]);
});

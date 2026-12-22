import { test } from 'node:test';
import { parses } from './fixtures.mts';

test('batch: its arguments, and the wrong ones refused', async () => {
  await parses([
    [['batch'], { name: 'batch', json: false }],
    [['batch', '--json'], { name: 'batch', json: true }],
    [['batch', 'start', 'o/r#1', 'o/r#2'], { name: 'batch start', issues: ['o/r#1', 'o/r#2'] }],
    [['batch', 'drop', 'o/r#1'], { name: 'batch drop', issue: 'o/r#1' }],
  ], [
   
  ]);
});

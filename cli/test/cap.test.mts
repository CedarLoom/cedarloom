import { test } from 'node:test';
import { parses } from './fixtures.mts';

test('cap: its arguments, and the wrong ones refused', async () => {
  await parses([
    [['cap', 'o/r#5', 'x2'], { name: 'cap', task: 'o/r#5', value: 'x2' }],
    [['cap', 'o/r#5', '250000'], { name: 'cap', task: 'o/r#5', value: '250000' }],
    [['cap', 'PROJ-42', 'x2'], { name: 'cap', task: 'PROJ-42', value: 'x2' }],
  ], [
    ['cap', 'o/r#5'], ['cap', 'o/r', '1000'], ['cap', 'o/r#5', 'x3'], ['cap', 'o/r#5', '0']
  ]);
});

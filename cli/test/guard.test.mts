import { test } from 'node:test';
import { parses } from './fixtures.mts';

test('guard test: - passes on, for the script to read the command from stdin', async () => {
  await parses([[['guard', 'test', '--json', '-'], { name: 'guard test', args: ['test', '--json', '--', '-'] }]], [['guard', 'test', '-', 'two'], ['guard', 'test', '-x']]);
});

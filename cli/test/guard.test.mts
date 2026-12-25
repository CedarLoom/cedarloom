import { test } from 'node:test';
import { parses } from './fixtures.mts';

test('guard test: a text after -- is read as text, also one that starts with -', async () => {
  await parses([
    [['guard', 'test', '--json', '--', '-x "$(id)"'], { name: 'guard test', args: ['test', '--json', '--', '-x "$(id)"'] }],
  ], [['guard', 'test', '--json', '-x'], ['guard', 'test', '--', 'one', 'two']]);
});

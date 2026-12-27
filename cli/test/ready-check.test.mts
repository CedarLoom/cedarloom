import { resolve } from 'node:path';
import { test } from 'node:test';
import { parses } from './fixtures.mts';

test('ready-check: its arguments, and the wrong ones refused', async () => {
  await parses([
    [['ready-check', 'body.md'], { name: 'ready-check', file: resolve('body.md'), redFirst: false }],
    [['ready-check', 'body.md', '--red-first'], { name: 'ready-check', file: resolve('body.md'), redFirst: true }],
    [['ready-check', '--red-first', 'body.md'], { name: 'ready-check', file: resolve('body.md'), redFirst: true }],
    [['ready-check', '--help'], { name: 'ready-check help' }],
  ], [
    ['ready-check'], ['ready-check', '--red-first'], ['ready-check', 'a.md', 'b.md'], ['ready-check', 'a.md', '--red-first', '--red-first']
  ]);
});

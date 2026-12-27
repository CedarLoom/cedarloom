import assert from 'node:assert/strict';
import { test } from 'node:test';
import { filing, parses } from './fixtures.mts';

test('ready: its arguments, and the wrong ones refused', async () => {
  await parses([
    [['ready', 'o/r#5'], { name: 'ready', issue: 'o/r#5', refine: false, json: false }],
    [['ready', 'o/r#5', '--refine', '--json'], { name: 'ready', issue: 'o/r#5', refine: true, json: true }],
  ], [
    ['ready'], ['ready', 'o/r'], ['ready', 'o/r#5', 'x']
  ]);
});

test('cli: ready command labels a ready issue, and one with the needs-human label, in an unwatched repository or without write access gets no label and its reason', () => {
  const { cli, writes } = filing();
  const labelled = cli('ready', 'acme/site#5');
  assert.equal(labelled.status, 0, labelled.stderr);
  const added = [['addLabel', ['acme/site', 5, 'cl:ready-for-agent']]];
  assert.deepEqual(writes(), added);
  for (const [issue, reason] of [['acme/site#6', 'cl:needs-human'], ['acme/other#7', 'acme/other is not watched'], ['me/dots#8', 'not write']] as [string, string][]) {
    const refused = cli('ready', issue);
    assert.equal(refused.status, 1, issue);
    assert.match(refused.stderr, new RegExp(reason), issue);
  }
  assert.deepEqual(writes(), added);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { filing, parses } from './fixtures.mts';

test('ready: its arguments, and the wrong ones refused', async () => {
  await parses([
    [['ready', 'o/r#5'], { name: 'ready', issue: 'o/r#5', refine: false, json: false, undo: [] }],
    [['ready', 'o/r#5', '--refine', '--json'], { name: 'ready', issue: 'o/r#5', refine: true, json: true, undo: [] }],
    [['ready', 'o/r#5', '--undo', 'a;b', '--undo', 'c'], { name: 'ready', issue: 'o/r#5', refine: false, json: false, undo: ['a;b', 'c'] }],
  ], [
    ['ready'], ['ready', 'o/r'], ['ready', 'o/r#5', 'x'], ['ready', 'o/r#5', '--undo'], ['ready', 'o/r#5', '--undo', 'a', '--refine']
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

test('cli: ready --undo takes off only the ready and refine labels, and none once a session works on the issue', () => {
  const { cli, writes } = filing();
  assert.equal(cli('ready', 'acme/site#11', '--undo', 'cl:refine', '--undo', 'cl:ready-for-agent').status, 0);
  const removed = [['removeLabel', ['acme/site', 11, 'cl:ready-for-agent']], ['removeLabel', ['acme/site', 11, 'cl:refine']]];
  assert.deepEqual(writes(), removed);
  assert.match(cli('ready', 'acme/site#9', '--undo', 'cl:deferred').stderr, /cl:deferred is neither/);
  assert.match(cli('ready', 'acme/site#12', '--undo', 'cl:ready-for-agent').stderr, /work on it runs/);
  assert.deepEqual(writes(), removed);
});

test('cli: ready --refine whose ready label is refused takes the refine label off again', () => {
  const { cli, writes } = filing();
  const refused = cli('ready', 'acme/site#13', '--refine', '--json');
  assert.equal(refused.status, 1);
  assert.deepEqual(writes(), [
    ['addLabel', ['acme/site', 13, 'cl:refine']], ['addLabel', ['acme/site', 13, 'cl:ready-for-agent']], ['removeLabel', ['acme/site', 13, 'cl:refine']],
  ]);
});

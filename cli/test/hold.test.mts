import assert from 'node:assert/strict';
import { test } from 'node:test';
import { filing } from './fixtures.mts';

test('cli: hold labels an open issue cl:deferred and release removes it; an issue already in that state, and a closed one to hold, change nothing', () => {
  const { cli, writes } = filing();
  assert.equal(cli('hold', 'acme/site#5').status, 0);
  assert.equal(cli('release', 'acme/site#9').status, 0);
  const done = [['addLabel', ['acme/site', 5, 'cl:deferred']], ['removeLabel', ['acme/site', 9, 'cl:deferred']]];
  assert.deepEqual(writes(), done);
  assert.deepEqual(JSON.parse(cli('hold', 'acme/site#9', '--json').stdout), { changed: false, output: 'acme/site#9: already holds cl:deferred' });
  assert.match(cli('release', 'acme/site#5').stdout, /holds no cl:deferred/);
  const closed = cli('hold', 'acme/site#10');
  assert.equal(closed.status, 1);
  assert.match(closed.stderr, /not open/);
  assert.deepEqual(writes(), done);
  // An outside tracker's issue gets the label in its tracker.
  assert.equal(cli('hold', 'ACME-5').status, 0);
  assert.equal(cli('release', 'ACME-5').status, 0);
  assert.deepEqual(writes(), [...done, ['addLabel', ['ACME', 5, 'cl:deferred']]]);
});

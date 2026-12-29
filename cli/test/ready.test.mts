import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { filing } from './fixtures.mts';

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

test('cli: ready queues an open issue of an outside tracker, whose ready label the watcher does not read, and labels nothing', () => {
  const { home, cli, writes } = filing();
  const queued = cli('ready', 'ACME-5', '--json');
  assert.equal(queued.status, 0, queued.stderr);
  assert.deepEqual(JSON.parse(queued.stdout), { added: [], queued: 'ACME-5' });
  for (const [args, reason] of [[['ACME-6'], /cl:needs-human/], [['ACME-5', '--refine'], /--refine/], [['ACME-5', '--undo', 'cl:ready-for-agent'], /cedarloom queue remove ACME-5/], [['ELSE-5'], /not in providers\.issueMap/]] as [string[], RegExp][]) {
    const refused = cli('ready', ...args);
    assert.equal(refused.status, 1, args.join(' '));
    assert.match(refused.stderr, reason);
  }
  assert.deepEqual(JSON.parse(readFileSync(join(home, 'state', 'cedarloom', 'watcher', 'queue.json'), 'utf8')), ['ACME-5']);
  assert.deepEqual(writes(), []);
});

test('cli: ready labels an issue the watcher will not take by whoseWork, and warns that it does not', () => {
  // #5 is assigned to nobody, #16 to kim, #15 to kim and the login.
  for (const [whoseWork, left] of [['all', []], ['mine', [5, 16]], ['mine-and-shared', [16]]] as const) {
    const { cli, writes } = filing({ entry: { whoseWork } });
    const warned = [5, 16, 15].filter((n) => {
      const out = cli('ready', `acme/site#${n}`, '--json');
      assert.equal(out.status, 0, out.stderr);
      return /your watcher does not take it/.test(out.stderr);
    });
    assert.deepEqual(warned, left, whoseWork);
    assert.deepEqual(writes().map(([, args]) => (args as unknown[])[1]), [5, 16, 15]);
  }
});

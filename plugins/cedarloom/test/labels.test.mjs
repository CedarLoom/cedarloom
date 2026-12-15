import assert from 'node:assert/strict';
import { test } from 'node:test';
import { create } from '../skills/setup/labels.mjs';
import { githubIssues } from '../providers/issues/github.mts';

test('labels: create runs gh for each approved label and returns the commands that failed', () => {
  const ran = [];
  const gh = (args) => {
    ran.push(args.slice(0, 6));
    if (args[2] === 'cl:deferred') throw new Error('HTTP 403');
    return '';
  };
  const failed = create('acme/app', ['cl:deferred', 'cl:plan'], githubIssues(gh));
  assert.deepEqual(ran, [
    ['label', 'create', 'cl:plan', '-R', 'acme/app', '--description'],
    ['label', 'create', 'cl:deferred', '-R', 'acme/app', '--description'],
  ]);
  assert.equal(failed.length, 1);
  assert.match(failed[0], /^gh label create cl:deferred -R acme\/app --description "[^"]+"$/);
});

test('labels: create refuses a label outside the set before running gh', () => {
  const gh = () => assert.fail('gh ran');
  assert.throws(() => create('acme/app', ['cl:plan', 'cl:ready-for-agent'], githubIssues(gh)), /not a CedarLoom label: cl:ready-for-agent/);
});

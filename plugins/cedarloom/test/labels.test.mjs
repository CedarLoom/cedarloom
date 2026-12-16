import assert from 'node:assert/strict';
import { test } from 'node:test';
import { create } from '../skills/setup/scripts/labels.mts';

test('labels: create returns the commands that failed', () => {
  const gh = (args) => {
    if (args[2] === 'cl:deferred') throw new Error('HTTP 403');
    return '';
  };
  const failed = create('acme/app', ['cl:deferred', 'cl:plan'], gh);
  assert.equal(failed.length, 1);
  assert.match(failed[0], /^gh label create cl:deferred -R acme\/app --description "[^"]+"$/);
});

test('labels: create refuses a label outside the set before running gh', () => {
  const gh = () => assert.fail('gh ran');
  assert.throws(() => create('acme/app', ['cl:plan', 'cl:ready-for-agent'], gh), /not a CedarLoom label: cl:ready-for-agent/);
});

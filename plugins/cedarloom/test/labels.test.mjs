import assert from 'node:assert/strict';
import { test } from 'node:test';
import { create } from '../skills/setup/labels.mjs';

test('labels: create runs gh for each approved label and returns the commands that failed', () => {
  const ran = [];
  const gh = (args) => {
    ran.push([...args.slice(0, 5), ...args.slice(6)]);
    if (args.at(-1) === 'cl:deferred') throw new Error('HTTP 403');
  };
  const failed = create('acme/app', ['cl:deferred', 'cl:plan'], gh);
  assert.deepEqual(ran, [
    ['label', 'create', '-R', 'acme/app', '--description', '--', 'cl:plan'],
    ['label', 'create', '-R', 'acme/app', '--description', '--', 'cl:deferred'],
  ]);
  assert.equal(failed.length, 1);
  assert.match(failed[0], /^gh label create -R acme\/app --description "[^"]+" -- cl:deferred$/);
});

test('labels: create refuses a label outside the set before running gh', () => {
  const gh = () => assert.fail('gh ran');
  assert.throws(() => create('acme/app', ['cl:plan', 'cl:ready-for-agent'], gh), /not a CedarLoom label: cl:ready-for-agent/);
});

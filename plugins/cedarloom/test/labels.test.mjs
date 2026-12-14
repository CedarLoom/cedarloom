import assert from 'node:assert/strict';
import { test } from 'node:test';
import { create, missing } from '../skills/setup/labels.mjs';

const names = (labels) => labels.map((label) => label.name);

test('labels: missing lists the labels of the set the repository lacks', () => {
  const existing = JSON.stringify([{ name: 'bug' }, { name: 'cl:triage' }]);
  assert.deepEqual(names(missing(existing)), ['cl:plan', 'cl:needs-human', 'cl:deferred', 'cl:follow-up', 'cl:removal-ok', 'cl:from-backlog', 'cl:plan-accepted', 'needs-owner']);
});

test('labels: an existing label in another case counts as present', () => {
  const existing = JSON.stringify([{ name: 'CL:Plan' }, { name: 'Cl:Triage' }]);
  assert.deepEqual(names(missing(existing)), ['cl:needs-human', 'cl:deferred', 'cl:follow-up', 'cl:removal-ok', 'cl:from-backlog', 'cl:plan-accepted', 'needs-owner']);
});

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

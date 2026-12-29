import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { create, missing } from '../skills/setup/scripts/labels.mts';

test('labels: create returns the commands that failed', () => {
  const gh = (args: string[]) => {
    if (args[2] === 'cl:deferred') throw new Error('HTTP 403');
    return '';
  };
  const failed = create('acme/app', ['cl:deferred', 'cl:plan'], gh);
  assert.equal(failed.length, 1);
  assert.match(failed[0]!, /^gh label create cl:deferred -R acme\/app --description "[^"]+"$/);
});

test('labels: create refuses a label outside the set before running gh', () => {
  const gh = () => assert.fail('gh ran');
  assert.throws(() => create('acme/app', ['cl:plan', 'cl:session'], gh), /not a CedarLoom label: cl:session/);
});

test('labels: missing lists none on a tracker that makes a label once an item carries it, which lists its labels all the same', () => {
  mkdirSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom'), { recursive: true });
  writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ repos: { 'acme/jira': { providers: { issues: 'jira' } } } }));
  assert.deepEqual(missing('acme/jira', JSON.stringify(['bug'])), []);
  // The ready label among them: the first ticket needs it.
  assert.ok(missing('acme/app', JSON.stringify(['bug'])).some((l) => l.name === 'cl:ready-for-agent'));
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AppRights } from '@cedarloom/contracts/session';
import { offerApproval, tooMany } from '../src/approving-app.mts';

const rule = { names: ['main: one approval by a code owner, which a push drops'], change: { method: 'POST', path: 'repos/o/r/rulesets', body: { name: 'approval' } } };
const app = { client: 'Iv1', key: { file: '/k.pem' } };
const RIGHTS = { contents: 'write', metadata: 'read', pull_requests: 'write' };
// offerApproval with the answers given in turn: the config edits and rule changes it made, in order, and what it said.
async function run(step: Partial<Parameters<typeof offerApproval>[0]>, answers: string[], repos: AppRights['repos'] = { 'o/r': { permissions: RIGHTS, all: false } }) {
  const made: unknown[] = [], said: string[] = [];
  await offerApproval({ repo: 'o/r', app: undefined, token: false, sandboxed: true, rule, ...step }, {
    say: (text) => { said.push(text); },
    ask: async (question) => { said.push(question); const answer = answers.shift(); if (answer === undefined) throw new Error('asked once too often'); return answer; },
    send: async (change) => { made.push(change.path); },
    rights: async () => ({ login: 'loom[bot]', permissions: RIGHTS, repos }),
    set: (edit) => { made.push([edit.key.join('.'), edit.value]); },
  });
  assert.deepEqual(answers, []);
  return { made, said };
}

test('setup approval: neither the config nor a rule changes without a yes of its own, and the cost comes before the first question', async () => {
  const no = await run({}, ['']);
  assert.deepEqual(no.made, []);
  const first = no.said.findIndex((s) => s.includes('[y/N]'));
  assert.ok(no.said.slice(0, first).some((s) => s.includes('gain:') && s.includes('cost:')), no.said.join('\n'));
  assert.deepEqual((await run({}, ['y', 'Iv1', '/k.pem', 'n'])).made, []);
  const set = ['workers.tokens.github', { app: { ...app, approve: true } }];
  assert.deepEqual((await run({}, ['y', 'Iv1', '/k.pem', 'y', 'n'])).made, [set]);
  assert.deepEqual((await run({}, ['y', 'Iv1', '/k.pem', 'y', 'y'])).made, [set, 'repos/o/r/rulesets']);
  assert.deepEqual((await run({ app }, ['y', 'y', ''])).made, [['workers.tokens.github.app.approve', true]]);
});

test('setup approval: an App that is not installed on the repository, or lacks a right, changes nothing', async () => {
  assert.deepEqual((await run({ app }, ['y'], {})).made, []);
  assert.deepEqual((await run({ app }, ['y'], { 'o/r': { permissions: { ...RIGHTS, contents: 'read' }, all: false } })).made, []);
});

test('setup approval: each right past those of a worker\'s token is one too many', () => {
  assert.deepEqual(tooMany(RIGHTS), []);
  assert.deepEqual(tooMany({ ...RIGHTS, administration: 'write', workflows: 'write' }), ['administration write', 'workflows write']);
});

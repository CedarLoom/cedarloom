import assert from 'node:assert/strict';
import { test } from 'node:test';
import { offerRules } from '../src/host-offers.mts';

const change = (name: string) => ({ method: 'POST', path: 'repos/o/r/rulesets', body: { name } });
// offerRules with the answers given in turn: what it sent, showed and returned.
async function run(offers: Parameters<typeof offerRules>[0], answers: string[], refuse = '') {
  const sent: unknown[] = [], said: string[] = [];
  const done = await offerRules(offers, {
    say: (text) => { said.push(text); },
    ask: async () => { const answer = answers.shift(); if (answer === undefined) throw new Error('asked once too often'); return answer; },
    send: async (c) => { if (c.body['name'] === refuse) throw new Error('HTTP 422'); sent.push(c); },
  });
  assert.deepEqual(answers, []);
  return { sent, said: said.join('\n'), done };
}

test('setup offers: without a yes to it, no change is sent', async () => {
  const offers = [{ names: ['a'], change: change('a') }, { names: ['b'], change: change('b') }, { names: ['c'], change: change('c') }, { names: ['d'], why: 'by hand' }];
  const none = await run(offers, ['', 'n', 'yes please']);
  assert.deepEqual([none.sent, none.done], [[], { sent: 0, failed: 0 }]);
  assert.match(none.said, /POST repos\/o\/r\/rulesets/);
  assert.match(none.said, /not offered: d: by hand/);
  // Each yes is for its own rule alone, and a refused change ends no other offer.
  const some = await run(offers, ['y', 'n', 'yes'], 'a');
  assert.deepEqual([some.sent, some.done], [[change('c')], { sent: 1, failed: 1 }]);
});

test('setup offers: the user picks the check to require, and none is required without a pick and a yes', async () => {
  const checks = ['test', 'lint'].map((check) => ({ names: ['Require status checks'], check, change: change(check) }));
  assert.deepEqual((await run(checks, ['2', 'y'])).sent, [change('lint')]);
  for (const answers of [[''], ['0'], ['3'], ['y'], ['1', '']]) assert.deepEqual((await run(checks, answers)).sent, []);
});

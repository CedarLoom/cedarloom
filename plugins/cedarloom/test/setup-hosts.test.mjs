import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cswapRoom, propose } from '../skills/setup/hosts.mts';

const opus = { host: 'claude', model: 'opus', effort: 'medium' };
const sonnet = { host: 'claude', model: 'sonnet', effort: 'medium' };
const command = { command: 'agy -p "$(cat)" --model gemini-4-neon-high' };
const current = { build: [opus], review: [[opus], command, [sonnet]], light: [sonnet] };

test('setup hosts: build and the first reviewer gain an Opus on Antigravity, light a Gemini model, other reviewers stay', () => {
  const antigravity = ['gemini-4-neon-high', 'gemini-4-neon-medium', 'claude-opus-5-5-low', 'claude-opus-5-5-medium'];
  const agyOpus = { host: 'antigravity', model: 'claude-opus-5-5-medium' };
  assert.deepEqual(propose(current, { antigravity, codex: ['gpt-6.2-sol'] }), {
    build: [opus, agyOpus],
    review: [[opus, agyOpus], command, [sonnet]],
    light: [sonnet, { host: 'antigravity', model: 'gemini-4-neon-medium' }],
  });
});

test('setup hosts: without Antigravity Codex is the fallback, without a readable host or family nothing is added, a list with a fallback stays, Fable max takes the highest Opus', () => {
  assert.deepEqual(propose(current, { codex: ['gpt-6.2-sol'] }).build, [opus, { host: 'codex', model: 'gpt-6.2-sol', effort: 'medium' }]);
  assert.deepEqual(propose(current, {}), current);
  const agy = ['claude-opus-5-5-low', 'claude-opus-5-5-medium', 'claude-opus-5-5-high', 'gemini-pro-orchestrator'];
  const fable = { host: 'claude', model: 'fable', effort: 'max' };
  assert.deepEqual(propose({ ...current, build: [fable] }, { antigravity: agy }).build, [fable, { host: 'antigravity', model: 'claude-opus-5-5-high' }]);
  assert.deepEqual(propose(current, { antigravity: agy }).light, [sonnet]);
  const kept = [opus, { host: 'codex', model: 'gpt-6.1-sol', effort: 'high' }];
  assert.deepEqual(propose({ ...current, build: kept }, { antigravity: ['claude-opus-5-5-medium'], codex: ['gpt-6.2-sol'] }).build, kept);
  const pair = [opus, { host: 'antigravity', model: 'claude-opus-5-5-medium' }];
  assert.deepEqual(propose({ ...current, review: [[opus], pair] }, { antigravity: ['claude-opus-5-5-medium'] }).review, [[opus], pair]);
});

test('setup hosts: room counts the accounts under both switch lines and per model group, leaving out disabled accounts and stale readings, without reading an address', () => {
  const account = (number, five, seven, fable, extra = {}) => ({ number, active: number === 1, usageStatus: 'ok', usageAgeSeconds: 10, ...extra, email: `a${number}@example.com`, usage: { fiveHour: { pct: five }, sevenDay: { pct: seven }, scoped: [{ name: 'Fable', pct: fable }] } });
  const text = JSON.stringify({ schemaVersion: 1, accounts: [account(1, 10, 20, 0), account(2, 90, 20, 96), account(3, 0, 95, 3), account(5, 0, 0, 0, { disabled: true }), account(6, 0, 0, 0, { usageAgeSeconds: 3600 }), { number: 4, active: false, usageStatus: 'no_credentials' }] });
  assert.deepEqual(cswapRoom(text), { accounts: 6, room: ['1 of 6 under the lines', 'fable 2 of 6 under the line'] });
});

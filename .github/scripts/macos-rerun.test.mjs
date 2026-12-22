import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lacksMac, stillReady } from './macos-rerun.mjs';

const job = (name, conclusion, steps = 1) => ({ name, conclusion, steps: Array(steps).fill({}) });
const green = [job('static', 'success'), job('site', 'skipped', 0), job('plugin-tests-macos (1)', 'success')];
const noMac = job('plugin-tests-macos (2)', 'cancelled', 0);
const gate = job('check', 'failure');

test('macos-rerun: only a run that failed for lack of a Mac alone runs again', () => {
  assert.equal(lacksMac([...green, noMac, gate]), true);
  assert.equal(lacksMac([...green, gate]), false);
  assert.equal(lacksMac([...green, noMac, job('cli', 'failure'), gate]), false);
  assert.equal(lacksMac([...green, noMac, job('plugin-tests-macos (3)', 'failure'), gate]), false);
  // A job that ran on a Mac and was cancelled there, by its time limit for one.
  assert.equal(lacksMac([...green, job('plugin-tests-macos (3)', 'cancelled', 4), gate]), false);
});

test('macos-rerun: a draft, a closed pull request and an older commit take no Mac', () => {
  const pull = (draft, sha) => ({ draft, head: { sha } });
  assert.equal(stillReady([pull(false, 'a')], 'a'), true);
  assert.equal(stillReady([pull(true, 'a')], 'a'), false);
  assert.equal(stillReady([pull(false, 'b')], 'a'), false);
  assert.equal(stillReady([], 'a'), false);
});

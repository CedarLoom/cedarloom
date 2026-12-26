import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lacksMac, stillDecides } from './macos-rerun.mjs';

const job = (name, conclusion, steps = 1) => ({ name, conclusion, steps: Array.from({ length: steps }, () => ({})) });
const green = [job('static', 'success'), job('site', 'skipped', 0), job('plugin-tests-macos (1)', 'success')];
const noMac = job('plugin-tests-macos (2)', 'cancelled', 0);
const gate = job('check', 'failure');

test('macos-rerun: only a run that failed for lack of a Mac alone runs again', () => {
  assert.equal(lacksMac([...green, noMac, gate]), true);
  // A run of base-change.yml.
  assert.equal(lacksMac([...[...green, noMac, gate].map((j) => ({ ...j, name: `ci / ${j.name}` })), gate]), true);
  assert.equal(lacksMac([...green, gate]), false);
  assert.equal(lacksMac([...green, noMac, job('cli', 'failure'), gate]), false);
  assert.equal(lacksMac([...green, noMac, job('plugin-tests-macos (3)', 'failure'), gate]), false);
  // A job that ran on a Mac and was cancelled there, by its time limit for one.
  assert.equal(lacksMac([...green, job('plugin-tests-macos (3)', 'cancelled', 4), gate]), false);
});

test('macos-rerun: a draft, a closed pull request, an older commit and a run with a newer one take no Mac', () => {
  const run = { id: 7, attempt: 1, sha: 'a' }, newest = { id: 7, run_attempt: 1, conclusion: 'failure' };
  const textEdit = { id: 9, run_attempt: 1, conclusion: 'skipped' };
  const pull = (draft, sha) => ({ draft, head: { sha } });
  assert.equal(stillDecides(run, [pull(false, 'a')], [newest]), true);
  assert.equal(stillDecides(run, [pull(false, 'a')], [textEdit, newest]), true);
  assert.equal(stillDecides(run, [pull(true, 'a')], [newest]), false);
  assert.equal(stillDecides(run, [pull(false, 'b')], [newest]), false);
  assert.equal(stillDecides(run, [], [newest]), false);
  assert.equal(stillDecides(run, [pull(false, 'a')], [{ id: 8, run_attempt: 1, conclusion: null }, newest]), false);
  assert.equal(stillDecides(run, [pull(false, 'a')], [{ id: 7, run_attempt: 2, conclusion: null }]), false);
});

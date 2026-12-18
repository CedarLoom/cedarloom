import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  emptyColabPool,
  planColabRoutine,
  provisionColabRoutine,
  reapIdleColabSession,
  syncColabPool,
} from '../watcher/colab-routing.mts';

const COLAB_MODEL = { agent: 'opencode', model: 'colab/Qwen/Qwen3.8-27B-FP8' };
const SONNET = { agent: 'claude', model: 'sonnet', effort: 'medium' };
const NOW = Date.parse('2026-12-18T12:00:00Z');

const plan = (pool, more = {}) => planColabRoutine({ risk: 'routine', candidates: [COLAB_MODEL, SONNET], pool, hasRunningColabJob: false, now: NOW, ...more });

test('colab routing: a routine job plans for the model server, and other work never does', () => {
  assert.deepEqual(plan(emptyColabPool()), { eligible: true, candidate: COLAB_MODEL, session: 'cedarloom-colab-model', fallbackCandidates: [SONNET] });
  for (const risk of ['elevated', 'critical']) assert.deepEqual(plan(emptyColabPool(), { risk }), { eligible: false, fallbackCandidates: [SONNET], reason: `${risk} work never runs on Colab` });
  assert.equal(plan(emptyColabPool(), { disallowColab: true }).eligible, false);
  assert.deepEqual(plan(emptyColabPool(), { candidates: [SONNET] }), { eligible: false, fallbackCandidates: [SONNET], reason: 'routine level lists no Colab model' });
  assert.deepEqual(plan(emptyColabPool(), { hasRunningColabJob: true }), { eligible: false, fallbackCandidates: [SONNET], reason: 'Colab model server is busy with another routine job' });
});

test('colab routing: a starting server holds the job, a failed start falls back for 30 minutes, and a ready one takes the job', () => {
  const pool = emptyColabPool();
  const asked = [];
  const ensure = (answer) => (model) => { asked.push(model); return answer; };
  const p = plan(pool);
  assert.deepEqual(provisionColabRoutine({ plan: p, pool, ensureSession: ensure({ ok: 'wait', reason: 'the Colab model server is starting' }), now: NOW }), { ok: 'wait', reason: 'the Colab model server is starting' });
  assert.equal(pool.unavailableUntil, 0);
  assert.deepEqual(provisionColabRoutine({ plan: p, pool, ensureSession: ensure({ ok: false, reason: 'no session started (A100: HTTP 503; H100: HTTP 503)' }), now: NOW }), { ok: false, fallbackCandidates: [SONNET], reason: 'no session started (A100: HTTP 503; H100: HTTP 503)' });
  assert.equal(pool.unavailableUntil, NOW + 30 * 60_000);
  assert.deepEqual(plan(pool, { now: NOW + 29 * 60_000 }), { eligible: false, fallbackCandidates: [SONNET], reason: 'no session started (A100: HTTP 503; H100: HTTP 503)' });
  assert.equal(plan(pool, { now: NOW + 31 * 60_000 }).eligible, true);
  assert.deepEqual(provisionColabRoutine({ plan: p, pool, ensureSession: ensure({ ok: true, session: 'cedarloom-colab-model', reused: true }), now: NOW + 31 * 60_000 }), { ok: true, candidate: COLAB_MODEL, session: 'cedarloom-colab-model', reused: true });
  assert.deepEqual([pool.session, pool.unavailableUntil, pool.lastError], ['cedarloom-colab-model', 0, null]);
  assert.deepEqual(asked, ['Qwen/Qwen3.8-27B-FP8', 'Qwen/Qwen3.8-27B-FP8', 'Qwen/Qwen3.8-27B-FP8']);
});

test('colab routing: a server on disk joins the pool, and it stops on the first poll with no routine job on it or waiting', () => {
  const pool = emptyColabPool();
  syncColabPool(pool, [{ job: 'job-1', colabSession: 'cedarloom-colab-model' }], () => true, true);
  assert.deepEqual([pool.session, pool.activeJob], ['cedarloom-colab-model', 'job-1']);
  const stops = [];
  const stopSession = (name) => { stops.push(name); return { ok: true }; };
  assert.deepEqual(reapIdleColabSession({ pool, runningColabJobs: 1, waitingRoutineJobs: 0, stopSession }), { action: 'kept', session: 'cedarloom-colab-model', reason: 'routine job running on Colab' });
  syncColabPool(pool, [{ job: 'job-1', colabSession: 'cedarloom-colab-model', handled: true }], () => true, true);
  assert.equal(pool.activeJob, null);
  assert.deepEqual(reapIdleColabSession({ pool, runningColabJobs: 0, waitingRoutineJobs: 1, stopSession }), { action: 'kept', session: 'cedarloom-colab-model', reason: 'routine job waiting for Colab' });
  assert.deepEqual(reapIdleColabSession({ pool, runningColabJobs: 0, waitingRoutineJobs: 0, stopSession }), { action: 'stopped', session: 'cedarloom-colab-model' });
  assert.deepEqual(stops, ['cedarloom-colab-model']);
  assert.equal(pool.session, null);
});

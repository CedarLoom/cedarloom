import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { installSessionProvider } from './ext-provider.mjs';
import { emptyPool, planRoutine, provisionRoutine, reapIdle, syncPools } from '../watcher/model-servers.mts';

const COLAB_MODEL = { agent: 'opencode', model: 'colab/Qwen/Qwen3.8-27B-FP8' };
const GPU_MODEL = { agent: 'opencode', model: 'gpu/Qwen/Qwen3.8-27B-FP8' };
const HOSTED = { agent: 'opencode', model: 'openrouter/qwen/qwen3.8' };
const SONNET = { agent: 'claude', model: 'sonnet', effort: 'medium' };
const SERVERS = { gpu: 'gpu-ext/vllm' };
const NOW = Date.parse('2026-12-18T12:00:00Z');

const pools = () => ({ colab: emptyPool(), gpu: emptyPool() });
const plan = (p, more = {}) => planRoutine({ risk: 'routine', candidates: [GPU_MODEL, COLAB_MODEL, HOSTED, SONNET], servers: SERVERS, pools: p, busy: new Set(), now: NOW, ...more });

test('model-server routing: a routine job plans for the first free server, and other work never runs on one', () => {
  assert.deepEqual(plan(pools()), { eligible: true, candidate: GPU_MODEL, server: 'gpu', fallbackCandidates: [HOSTED, SONNET] });
  assert.deepEqual(plan(pools(), { busy: new Set(['gpu']) }), { eligible: true, candidate: COLAB_MODEL, server: 'colab', fallbackCandidates: [HOSTED, SONNET] });
  for (const risk of ['elevated', 'critical']) assert.deepEqual(plan(pools(), { risk }), { eligible: false, fallbackCandidates: [HOSTED, SONNET], reason: `${risk} work never runs on a model server` });
  assert.equal(plan(pools(), { noModelServer: true }).eligible, false);
  // An OpenCode provider id that modelServers does not name is a hosted model.
  assert.deepEqual(plan(pools(), { servers: {} }), { eligible: true, candidate: COLAB_MODEL, server: 'colab', fallbackCandidates: [GPU_MODEL, HOSTED, SONNET] });
  assert.deepEqual(plan(pools(), { candidates: [HOSTED, SONNET] }), { eligible: false, fallbackCandidates: [HOSTED, SONNET], reason: 'routine level lists no model server\'s model' });
  assert.deepEqual(plan(pools(), { busy: new Set(['gpu', 'colab']) }), { eligible: false, fallbackCandidates: [HOSTED, SONNET], reason: 'the colab model server is busy with another routine job' });
});

test('model-server routing: a starting server holds the job, a failed start falls back for 30 minutes, and a ready one takes the job', () => {
  const p = pools();
  const asked = [];
  const ensure = (answer) => (model) => { asked.push(model); return answer; };
  const planned = plan(p);
  assert.deepEqual(provisionRoutine({ plan: planned, pool: p.gpu, ensure: ensure({ ok: 'wait', reason: 'the gpu model server is starting' }), now: NOW }), { ok: 'wait', reason: 'the gpu model server is starting' });
  assert.deepEqual(provisionRoutine({ plan: planned, pool: p.gpu, ensure: ensure({ ok: false, reason: 'no GPU free' }), now: NOW }), { ok: false, fallbackCandidates: [HOSTED, SONNET], reason: 'no GPU free' });
  assert.equal(plan(p, { now: NOW + 29 * 60_000 }).server, 'colab');
  assert.deepEqual(plan(p, { now: NOW + 29 * 60_000, candidates: [GPU_MODEL, SONNET] }), { eligible: false, fallbackCandidates: [SONNET], reason: 'no GPU free' });
  assert.equal(plan(p, { now: NOW + 31 * 60_000 }).server, 'gpu');
  assert.deepEqual(provisionRoutine({ plan: planned, pool: p.gpu, ensure: ensure({ ok: true }), now: NOW + 31 * 60_000 }), { ok: true, candidate: GPU_MODEL, server: 'gpu' });
  assert.deepEqual([p.gpu.up, p.gpu.unavailableUntil, p.gpu.lastError], [true, 0, null]);
  assert.deepEqual(asked, ['Qwen/Qwen3.8-27B-FP8', 'Qwen/Qwen3.8-27B-FP8', 'Qwen/Qwen3.8-27B-FP8']);
});

test('model-server routing: each server stops on the first poll with no routine job on it or waiting, and an extension\'s server is stopped once after a restart', () => {
  const p = {};
  syncPools(p, SERVERS, [{ job: 'job-1', modelServer: 'colab' }], () => true, true);
  assert.deepEqual([p.colab.up, p.colab.activeJob, p.gpu.up, p.gpu.activeJob], [true, 'job-1', true, null]);
  const stops = [];
  const stop = (id) => () => { stops.push(id); return { ok: true }; };
  assert.deepEqual(reapIdle({ pool: p.colab, running: 1, stop: stop('colab') }), { action: 'kept', reason: 'a routine job runs on it' });
  assert.deepEqual(reapIdle({ pool: p.gpu, running: 0, stop: stop('gpu') }), { action: 'stopped' });
  syncPools(p, SERVERS, [{ job: 'job-1', modelServer: 'colab', handled: true }], () => true, true);
  assert.equal(p.colab.activeJob, null);
  p.colab.waiting = 1;
  assert.deepEqual(reapIdle({ pool: p.colab, running: 0, stop: stop('colab') }), { action: 'kept', reason: 'a routine job waits for it' });
  p.colab.waiting = 0;
  assert.deepEqual(reapIdle({ pool: p.colab, running: 0, stop: stop('colab') }), { action: 'stopped' });
  assert.deepEqual(reapIdle({ pool: p.gpu, running: 0, stop: stop('gpu') }), { action: 'none' });
  assert.deepEqual(stops, ['gpu', 'colab']);
  syncPools(p, {}, [], () => true, false);
  assert.deepEqual(Object.keys(p), ['colab']);
});

// A model server that keeps its state in a file: up answers at once and leaves it starting, as a detached start would.
const server = (state) => `import { readFileSync, writeFileSync } from 'node:fs';
const [sub, arg] = process.argv.slice(2);
const file = ${JSON.stringify(state)};
const now = JSON.parse(readFileSync(file, 'utf8'));
if (sub === 'up') {
  if (JSON.parse(arg).model === 'no/gpu') { console.log(JSON.stringify({ started: false, reason: 'no GPU free' })); process.exit(0); }
  writeFileSync(file, JSON.stringify({ state: 'starting', model: JSON.parse(arg).model }));
  console.log(JSON.stringify({ started: true }));
} else if (sub === 'status') console.log(JSON.stringify(now.state === 'up' ? { state: 'up', model: now.model } : now.state === 'bad' ? { state: 'up' } : { state: now.state }));
else { writeFileSync(file, JSON.stringify({ state: 'down' })); console.log(JSON.stringify({ stopped: true })); }
`;

test('an extension\'s model server starts through up, holds the job while status answers starting, takes it once up, and stops through down', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'model-ext-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const before = process.env.XDG_STATE_HOME;
  t.after(() => { if (before === undefined) delete process.env.XDG_STATE_HOME; else process.env.XDG_STATE_HOME = before; });
  process.env.XDG_STATE_HOME = join(root, 'state');
  const state = join(root, 'server.json');
  writeFileSync(state, JSON.stringify({ state: 'down' }));
  installSessionProvider(server(state), { id: 'gpu-ext', provider: 'vllm', capability: 'model', env: { ...process.env } });
  const { ensureServer, stopServer } = await import('../watcher/model-servers.mts');

  const pool = emptyPool();
  assert.deepEqual(ensureServer(pool, 'gpu', SERVERS, 'Qwen/Qwen3.8-27B-FP8'), { ok: 'wait', reason: 'the gpu model server is starting' });
  assert.deepEqual(JSON.parse(readFileSync(state, 'utf8')), { state: 'starting', model: 'Qwen/Qwen3.8-27B-FP8' });
  assert.equal(pool.up, true);
  assert.deepEqual(ensureServer(pool, 'gpu', SERVERS, 'Qwen/Qwen3.8-27B-FP8'), { ok: 'wait', reason: 'the gpu model server is starting' });
  writeFileSync(state, JSON.stringify({ state: 'up', model: 'Qwen/Qwen3.8-27B-FP8' }));
  assert.deepEqual(ensureServer(pool, 'gpu', SERVERS, 'Qwen/Qwen3.8-27B-FP8'), { ok: true });
  assert.equal(pool.starting, null);
  assert.deepEqual(stopServer('gpu', SERVERS), { ok: true });
  assert.deepEqual(JSON.parse(readFileSync(state, 'utf8')), { state: 'down' });

  // A start that ends without a server, an up that refuses, and a status past core's schema are failures.
  assert.deepEqual(ensureServer(pool, 'gpu', SERVERS, 'Qwen/Qwen3.8-27B-FP8'), { ok: 'wait', reason: 'the gpu model server is starting' });
  writeFileSync(state, JSON.stringify({ state: 'down' }));
  assert.deepEqual(ensureServer(pool, 'gpu', SERVERS, 'Qwen/Qwen3.8-27B-FP8'), { ok: false, reason: 'the gpu model server did not start: its start ended' });
  assert.deepEqual(ensureServer(pool, 'gpu', SERVERS, 'no/gpu'), { ok: false, reason: 'the gpu model server did not start: no GPU free' });
  writeFileSync(state, JSON.stringify({ state: 'bad' }));
  assert.match(ensureServer(pool, 'gpu', SERVERS, 'Qwen/Qwen3.8-27B-FP8').reason, /^the gpu model server's status not read: .*output failed schema/);
});

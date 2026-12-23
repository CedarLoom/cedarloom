import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { installSessionProvider } from '../../shared/test/ext-provider.mts';
import { type AnyCandidate, emptyPool, noPools, planRoutine, provisionRoutine, reapIdle, type ServerPool, type ServerPools, syncPools } from '../src/model-servers.mts';

const LAB_MODEL: AnyCandidate = { agent: 'opencode', model: 'lab/Qwen/Qwen3.8-27B-FP8' };
const GPU_MODEL: AnyCandidate = { agent: 'opencode', model: 'gpu/Qwen/Qwen3.8-27B-FP8' };
const HOSTED: AnyCandidate = { agent: 'opencode', model: 'openrouter/qwen/qwen3.8' };
const SONNET: AnyCandidate = { agent: 'claude', model: 'sonnet', effort: 'medium' };
const SERVERS = { gpu: 'gpu-ext/vllm', lab: 'lab-ext/vllm' };
const NOW = Date.parse('2026-12-18T12:00:00Z');

const pools = () => Object.assign(noPools(), { lab: emptyPool('lab-ext/vllm'), gpu: emptyPool('gpu-ext/vllm') });
const plan = (p: ServerPools, more: Partial<Parameters<typeof planRoutine>[0]> = {}) => planRoutine({ risk: 'routine', candidates: [GPU_MODEL, LAB_MODEL, HOSTED, SONNET], servers: SERVERS, pools: p, busy: new Set(), now: NOW, ...more });

test('model-server routing: a routine job plans for the first free server, and other work never runs on one', () => {
  assert.deepEqual(plan(pools()), { eligible: true, candidate: GPU_MODEL, server: 'gpu', fallbackCandidates: [HOSTED, SONNET] });
  assert.deepEqual(plan(pools(), { busy: new Set(['gpu']) }), { eligible: true, candidate: LAB_MODEL, server: 'lab', fallbackCandidates: [HOSTED, SONNET] });
  for (const risk of ['elevated', 'critical'] as const) assert.deepEqual(plan(pools(), { risk }), { eligible: false, fallbackCandidates: [HOSTED, SONNET], reason: `${risk} work never runs on a model server` });
  assert.equal(plan(pools(), { noModelServer: true }).eligible, false);
  // An OpenCode provider id that modelServers does not name is a hosted model.
  assert.deepEqual(plan(pools(), { servers: { lab: 'lab-ext/vllm' } }), { eligible: true, candidate: LAB_MODEL, server: 'lab', fallbackCandidates: [GPU_MODEL, HOSTED, SONNET] });
  assert.deepEqual(plan(pools(), { candidates: [HOSTED, SONNET] }), { eligible: false, fallbackCandidates: [HOSTED, SONNET], reason: 'routine level lists no model server\'s model' });
  assert.deepEqual(plan(pools(), { busy: new Set(['gpu', 'lab']) }), { eligible: false, fallbackCandidates: [HOSTED, SONNET], reason: 'the lab model server is busy with another routine job' });
  // A job held this poll for a starting server sends the next one to the next server.
  const held = pools();
  held['gpu']!.waiting = 1;
  const second = plan(held);
  assert.equal(second.eligible && second.server, 'lab');
});

test('model-server routing: a starting server holds the job, a failed start falls back for 30 minutes, and a ready one takes the job', () => {
  const p = pools();
  const asked: string[] = [];
  const ensure = (answer: ReturnType<Parameters<typeof provisionRoutine>[0]['ensure']>) => (model: string) => { asked.push(model); return answer; };
  const planned = plan(p);
  assert.ok(planned.eligible);
  assert.deepEqual(provisionRoutine({ plan: planned, pool: p['gpu']!, ensure: ensure({ ok: 'wait', reason: 'the gpu model server is starting' }), now: NOW }), { ok: 'wait', reason: 'the gpu model server is starting' });
  assert.deepEqual(provisionRoutine({ plan: planned, pool: p['gpu']!, ensure: ensure({ ok: false, reason: 'no GPU free' }), now: NOW }), { ok: false, fallbackCandidates: [HOSTED, SONNET], reason: 'no GPU free' });
  const cooling = plan(p, { now: NOW + 29 * 60_000 });
  assert.equal(cooling.eligible && cooling.server, 'lab');
  assert.deepEqual(plan(p, { now: NOW + 29 * 60_000, candidates: [GPU_MODEL, SONNET] }), { eligible: false, fallbackCandidates: [SONNET], reason: 'no GPU free' });
  const cooled = plan(p, { now: NOW + 31 * 60_000 });
  assert.equal(cooled.eligible && cooled.server, 'gpu');
  assert.deepEqual(provisionRoutine({ plan: planned, pool: p['gpu']!, ensure: ensure({ ok: true }), now: NOW + 31 * 60_000 }), { ok: true, candidate: GPU_MODEL, server: 'gpu' });
  assert.deepEqual([p['gpu']!.up, p['gpu']!.unavailableUntil, p['gpu']!.lastError], [true, 0, null]);
  assert.deepEqual(asked, ['Qwen/Qwen3.8-27B-FP8', 'Qwen/Qwen3.8-27B-FP8', 'Qwen/Qwen3.8-27B-FP8']);
});

test('model-server routing: each server stops on the first poll with no routine job on it or waiting, a failed down waits 5 minutes, and a server left out of the config or re-pointed stops too', () => {
  const p = noPools();
  syncPools(p, SERVERS, [{ job: 'job-1', ...LAB_MODEL }], () => true, [{ id: 'gpu', ref: 'gpu-ext/vllm' }, { id: 'lab', ref: 'lab-ext/vllm' }, { id: 'old', ref: 'old-ext/vllm' }]);
  assert.deepEqual(Object.keys(p).sort(), ['gpu', 'lab', 'old@old-ext/vllm']);
  assert.deepEqual([p['lab']!.up, p['lab']!.activeJob, p['gpu']!.up, p['gpu']!.ref, p['old@old-ext/vllm']!.up], [true, 'job-1', true, 'gpu-ext/vllm', true]);
  // After a restart, a server the config no longer names keeps the live job on its id.
  const restarted = noPools();
  syncPools(restarted, {}, [{ job: 'job-4', agent: 'opencode', model: 'old/Qwen/Qwen3.8-27B-FP8' }], () => true, [{ id: 'old', ref: 'old-ext/vllm' }]);
  assert.equal(restarted['old@old-ext/vllm']!.activeJob, 'job-4');
  const stops: string[] = [];
  const stop = (id: string, ok = true) => (): ReturnType<Parameters<typeof reapIdle>[0]['stop']> => { stops.push(id); return ok ? { ok: true } : { ok: false, reason: 'no answer' }; };
  assert.deepEqual(reapIdle({ pool: p['lab']!, running: 1, stop: stop('lab') }), { action: 'kept', reason: 'a routine job runs on it' });
  assert.deepEqual(reapIdle({ pool: p['gpu']!, running: 0, stop: stop('gpu', false), now: NOW }), { action: 'stop-failed', reason: 'no answer' });
  assert.deepEqual(reapIdle({ pool: p['gpu']!, running: 0, stop: stop('gpu'), now: NOW + 4 * 60_000 }), { action: 'none' });
  assert.deepEqual(reapIdle({ pool: p['gpu']!, running: 0, stop: stop('gpu'), now: NOW + 5 * 60_000 }), { action: 'stopped' });
  syncPools(p, SERVERS, [{ job: 'job-1', ...LAB_MODEL, handled: true }], () => true, []);
  assert.equal(p['lab']!.activeJob, null);
  p['lab']!.waiting = 1;
  assert.deepEqual(reapIdle({ pool: p['lab']!, running: 0, stop: stop('lab') }), { action: 'kept', reason: 'a routine job waits for it' });
  p['lab']!.waiting = 0;
  assert.deepEqual(reapIdle({ pool: p['lab']!, running: 0, stop: stop('lab') }), { action: 'stopped' });
  assert.deepEqual(reapIdle({ pool: p['gpu']!, running: 0, stop: stop('gpu') }), { action: 'none' });
  assert.deepEqual(stops, ['gpu', 'gpu', 'lab']);
  // A server re-pointed while up keeps its pool, by id and its old ref, and the job it had, until it stops; the id's new server gets a
  // pool of its own, and an id pointed back takes up its old pool.
  p['gpu']!.up = true;
  p['gpu']!.activeJob = 'job-2';
  const jobs = [{ job: 'job-3', ...GPU_MODEL }, { job: 'job-2', ...GPU_MODEL }];
  syncPools(p, { ...SERVERS, gpu: 'new-ext/vllm' }, jobs, () => true, []);
  assert.deepEqual(Object.keys(p).sort(), ['gpu', 'gpu@gpu-ext/vllm', 'lab', 'old@old-ext/vllm']);
  assert.deepEqual([p['gpu']!.ref, p['gpu']!.up, p['gpu@gpu-ext/vllm']!.ref, p['gpu@gpu-ext/vllm']!.activeJob], ['new-ext/vllm', false, 'gpu-ext/vllm', 'job-2']);
  syncPools(p, { ...SERVERS, gpu: 'new-ext/vllm' }, [jobs[0]!], () => true, []);
  assert.equal(p['gpu@gpu-ext/vllm']!.activeJob, null);
  const retired = p['gpu@gpu-ext/vllm'];
  syncPools(p, SERVERS, [], () => true, []);
  assert.equal(p['gpu']!, retired);
  assert.equal(Object.hasOwn(p, 'gpu@gpu-ext/vllm'), false);
  // A provider id that is one of Object's own keys is a server like any other.
  syncPools(p, { constructor: 'ctor-ext/vllm' }, [], () => true, []);
  assert.deepEqual([p['constructor']!.ref, serverOfPlan(p)], ['ctor-ext/vllm', 'constructor']);
});

const serverOfPlan = (p: ServerPools) => {
  const planned = planRoutine({ risk: 'routine', candidates: [{ agent: 'opencode', model: 'constructor/Qwen/Qwen3.8-27B-FP8' }], servers: { constructor: 'ctor-ext/vllm' }, pools: p, busy: new Set(), now: NOW });
  return planned.eligible && planned.server;
};

// A model server that keeps its state in a file: up answers at once and leaves it starting, as a detached start would.
const server = (state: string) => `import { readFileSync, writeFileSync } from 'node:fs';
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
  const before = process.env['XDG_STATE_HOME'];
  t.after(() => { if (before === undefined) delete process.env['XDG_STATE_HOME']; else process.env['XDG_STATE_HOME'] = before; });
  process.env['XDG_STATE_HOME'] = join(root, 'state');
  const state = join(root, 'server.json');
  writeFileSync(state, JSON.stringify({ state: 'down' }));
  installSessionProvider(server(state), { id: 'gpu-ext', provider: 'vllm', capability: 'model', env: { ...process.env } });
  const { ensureServer, serversUp, stopServer } = await import('../src/model-servers.mts');

  const ensure = (pool: ServerPool, model = 'Qwen/Qwen3.8-27B-FP8') => ensureServer(pool, 'gpu', model);
  const pool = emptyPool('gpu-ext/vllm');
  assert.deepEqual(ensure(pool), { ok: 'wait', reason: 'the gpu model server is starting' });
  assert.deepEqual(JSON.parse(readFileSync(state, 'utf8')), { state: 'starting', model: 'Qwen/Qwen3.8-27B-FP8' });
  assert.equal(pool.up, true);
  assert.deepEqual(serversUp(), [{ id: 'gpu', ref: 'gpu-ext/vllm' }]);
  assert.deepEqual(ensure(pool), { ok: 'wait', reason: 'the gpu model server is starting' });
  // A watcher that restarts while the server starts adopts the start rather than asking for another.
  const restarted = emptyPool('gpu-ext/vllm', true);
  assert.deepEqual(ensure(restarted), { ok: 'wait', reason: 'the gpu model server is starting' });
  assert.notEqual(restarted.starting, null);
  writeFileSync(state, JSON.stringify({ state: 'up', model: 'Qwen/Qwen3.8-27B-FP8' }));
  assert.deepEqual(ensure(pool), { ok: true });
  assert.equal(pool.starting, null);
  assert.deepEqual(stopServer('gpu', 'gpu-ext/vllm'), { ok: true });
  assert.deepEqual(JSON.parse(readFileSync(state, 'utf8')), { state: 'down' });
  assert.deepEqual(serversUp(), []);

  // A start that ends without a server, an up that refuses, and a status past core's schema are failures.
  assert.deepEqual(ensure(pool), { ok: 'wait', reason: 'the gpu model server is starting' });
  writeFileSync(state, JSON.stringify({ state: 'down' }));
  assert.deepEqual(ensure(pool), { ok: false, reason: 'the gpu model server did not start: its start ended' });
  // An up that refuses still leaves the server for the first idle poll to stop.
  pool.up = false;
  assert.deepEqual(ensure(pool, 'no/gpu'), { ok: false, reason: 'the gpu model server did not start: no GPU free' });
  assert.deepEqual([pool.up, serversUp()], [true, [{ id: 'gpu', ref: 'gpu-ext/vllm' }]]);
  writeFileSync(state, JSON.stringify({ state: 'bad' }));
  const unread = ensure(pool);
  assert.ok('reason' in unread);
  assert.match(unread.reason, /^the gpu model server's status not read: .*output failed schema/);
});

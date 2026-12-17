import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  COLAB_POOL_SESSION,
  emptyColabPool,
  isColabCandidate,
  nonColabCandidates,
  planColabRoutine,
  provisionColabRoutine,
  reapIdleColabSession,
  routeColabRoutine,
  sessionProviderForJob,
  syncColabPool,
} from '../watcher/colab-routing.mts';
import { pickModel } from '../watcher/model-pick.mts';

const COLAB_SCRIPT = fileURLToPath(new URL('../providers/session/colab.mts', import.meta.url));
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PEM = privateKey.export({ type: 'pkcs1', format: 'pem' }).toString();

const COLAB_MODEL = { agent: 'opencode', model: 'colab/Qwen/Qwen3.6-27B-FP8' };
const SONNET = { agent: 'claude', model: 'sonnet', effort: 'medium' };
const HAIKU = { agent: 'claude', model: 'haiku', effort: 'medium' };
const OPUS = { agent: 'claude', model: 'opus', effort: 'high' };
const LINES = { claude: { fiveHour: 90, weekly: 95 }, codex: { fiveHour: 90, weekly: 95 }, antigravity: { fiveHour: 90, weekly: 95 } };
const NOW = Date.parse('2026-12-16T12:00:00Z');
const H = 3_600_000;

function fakeColabEnv(extraEnv = {}) {
  const root = mkdtempSync(join(tmpdir(), 'colab-routing-test-'));
  const bin = join(root, 'bin');
  const home = join(root, 'home');
  const configHome = join(root, 'config');
  const stateHome = join(root, 'state');
  mkdirSync(bin, { recursive: true });
  mkdirSync(join(configHome, 'cedarloom'), { recursive: true });
  mkdirSync(stateHome, { recursive: true });

  const keyFile = join(root, 'app.pem');
  writeFileSync(keyFile, PEM, { mode: 0o600 });
  writeFileSync(join(configHome, 'cedarloom', 'cedarloom.json'), JSON.stringify({
    session: 'colab',
    workers: { tokens: { github: { app: { client: 'Iv1.1234567890abcdef', key: { file: keyFile } } } } },
  }));

  const logFile = join(root, 'colab-calls.jsonl');
  const stateFile = join(root, 'live-sessions.json');
  writeFileSync(stateFile, JSON.stringify([]));
  const fakeColab = join(bin, 'colab');
  writeFileSync(fakeColab, `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
let i = 0;
let cfgPath = '';
while (args[i] === '--config') { cfgPath = args[i + 1]; i += 2; }
const cmd = args[i];
const sIdx = args.indexOf('-s');
const session = sIdx >= 0 ? args[sIdx + 1] : '';
fs.appendFileSync(${JSON.stringify(logFile)}, JSON.stringify({ cmd, session, args: args.slice(i) }) + '\\n');
const readSessions = () => JSON.parse(fs.readFileSync(${JSON.stringify(stateFile)}, 'utf8'));
const writeSessions = (list) => fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify(list));

if (cmd === 'sessions') {
  if (process.env.FAKE_SESSIONS_FAIL) {
    process.stderr.write('transient API error\\n');
    process.exit(1);
  }
  const extra = process.env.FAKE_EXTRA_SESSION ? [process.env.FAKE_EXTRA_SESSION] : [];
  const list = [...readSessions(), ...extra];
  process.stdout.write(list.join('\\n') + (list.length ? '\\n' : ''));
  process.exit(0);
}
if (cmd === 'new') {
  if (process.env.FAKE_NO_GPU) {
    process.stderr.write('No GPU available\\n');
    process.exit(1);
  }
  const cur = readSessions();
  if (!cur.includes(session)) { cur.push(session); writeSessions(cur); }
  if (cfgPath) {
    fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
    fs.writeFileSync(cfgPath, JSON.stringify({ sessions: { [session]: { gpu: 'H100' } } }));
  }
  process.exit(0);
}
if (cmd === 'stop') {
  writeSessions(readSessions().filter((s) => s !== session));
  process.exit(0);
}
process.exit(0);
`, { mode: 0o755 });
  chmodSync(fakeColab, 0o755);

  const env = { ...process.env, HOME: home, XDG_CONFIG_HOME: configHome, XDG_STATE_HOME: stateHome, PATH: `${bin}:${process.env['PATH'] ?? ''}`, ...extraEnv };
  const calls = () => existsSync(logFile) ? readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  return { root, env, stateHome, calls };
}

test('colab routing: routine job plans side-effect-free, starts on Colab while a session can start, and falls back to routine level next model when colab new fails or no GPU is free', () => {
  const routineCandidates = [COLAB_MODEL, SONNET, HAIKU];
  const pool = emptyColabPool();

  // Phase 1 planning is pure and side-effect-free.
  const plan = planColabRoutine({
    risk: 'routine',
    candidates: routineCandidates,
    sessionProvider: 'plain',
    pool,
    hasRunningColabJob: false,
    now: NOW,
  });
  assert.equal(plan.eligible, true);
  assert.equal(pool.session, null, 'planColabRoutine must not mutate pool or start a VM');

  // Phase 2 provisioning starts Colab and returns the routine candidate.
  const prov = provisionColabRoutine({
    plan,
    pool,
    ensureSession: (name) => ({ ok: true, session: name, reused: false }),
    now: NOW,
  });
  assert.equal(prov.ok, true);
  assert.deepEqual(prov.candidate, COLAB_MODEL);
  assert.equal(prov.session, COLAB_POOL_SESSION);
  assert.equal(pool.session, COLAB_POOL_SESSION);
  assert.equal(sessionProviderForJob('plain', prov.session), 'colab');

  // Case 2: `colab new` fails / no GPU free -> falls back immediately to the routine level's next non-Colab model (Sonnet/Haiku via pickModel),
  // and sessionProviderForJob never sends a fallback job back to `colab` even when `session: "colab"` is configured!
  const failPool = emptyColabPool();
  const failDecision = routeColabRoutine({
    risk: 'routine',
    candidates: routineCandidates,
    sessionProvider: 'colab',
    pool: failPool,
    hasRunningColabJob: false,
    ensureSession: () => ({ ok: false, reason: 'No GPU available' }),
    now: NOW,
  });
  assert.equal(failDecision.useColab, false);
  assert.deepEqual(failDecision.fallbackCandidates, [SONNET, HAIKU]);
  assert.match(failDecision.reason, /No GPU available/);
  assert.ok(failPool.unavailableUntil > NOW);
  assert.equal(sessionProviderForJob('colab', undefined), 'plain', 'fallback job must NOT route back to colab when session: "colab" is set');

  const usage = {
    state: 'on',
    agents: [{
      agent: 'claude', reader: 'test', state: 'read',
      accounts: [{ agent: 'claude', id: 'acct1', active: true, disabled: false, status: 'ok', age: 10, five: { pct: 20, resetsAt: NOW + 4 * H }, seven: { pct: 10, resetsAt: NOW + 24 * H }, models: {} }],
    }],
  };
  const picked = pickModel({
    risk: 'routine',
    levels: { routine: failDecision.fallbackCandidates, elevated: [OPUS], critical: [OPUS] },
    usage,
    lines: LINES,
    paused: {},
    fableFallback: 'wait',
    started: {},
    now: NOW,
  });
  assert.equal(picked.picked?.candidate.model, 'sonnet');
});

test('colab routing: one Colab session serves routine jobs in turn, preserves warm session across restarts/result.reason, and stops on the very first idle poll', () => {
  const routineCandidates = [COLAB_MODEL, SONNET];
  const pool = emptyColabPool();
  let ensures = 0;

  // Poll 1: routine job 1 starts on Colab.
  const d1 = routeColabRoutine({
    risk: 'routine',
    candidates: routineCandidates,
    sessionProvider: 'plain',
    pool,
    hasRunningColabJob: false,
    ensureSession: (name) => { ensures += 1; return { ok: true, session: name, reused: false }; },
    now: NOW,
  });
  assert.equal(d1.useColab, true);
  pool.activeJob = 'job-1';

  // Same poll: routine job 2 sees Colab is busy -> falls back immediately to Sonnet instead of waiting on Colab.
  const d2 = routeColabRoutine({
    risk: 'routine',
    candidates: routineCandidates,
    sessionProvider: 'plain',
    pool,
    hasRunningColabJob: true,
    ensureSession: () => { throw new Error('must not start second Colab session while busy'); },
    now: NOW,
  });
  assert.equal(d2.useColab, false);
  assert.deepEqual(d2.fallbackCandidates, [SONNET]);

  // End of Poll 1: job-1 still running -> warm session stays alive.
  const stops = [];
  const reap1 = reapIdleColabSession({
    pool,
    runningColabJobs: 1,
    waitingRoutineJobs: 0,
    stopSession: (name) => { stops.push(name); return { ok: true }; },
  });
  assert.equal(reap1.action, 'kept');
  assert.equal(stops.length, 0);

  // Poll 2: job-1 finished; job-3 reuses the warm session in turn.
  syncColabPool(pool, [{ job: 'job-1', sessionProvider: 'colab', colabSession: COLAB_POOL_SESSION, handled: true }], () => false, [COLAB_POOL_SESSION]);
  assert.equal(pool.activeJob, null);
  assert.equal(pool.session, COLAB_POOL_SESSION);

  const d3 = routeColabRoutine({
    risk: 'routine',
    candidates: routineCandidates,
    sessionProvider: 'plain',
    pool,
    hasRunningColabJob: false,
    ensureSession: (name) => { ensures += 1; return { ok: true, session: name, reused: true }; },
    now: NOW + 60_000,
  });
  assert.equal(d3.useColab, true);
  assert.equal(d3.reused, true);
  assert.equal(ensures, 2);
  pool.activeJob = 'job-3';

  // Poll 3: job-3 finished and no routine job runs or waits -> session stops immediately on the very first idle poll!
  syncColabPool(pool, [{ job: 'job-3', sessionProvider: 'colab', colabSession: COLAB_POOL_SESSION, handled: true }], () => false, [COLAB_POOL_SESSION]);
  const reapIdle = reapIdleColabSession({
    pool,
    runningColabJobs: 0,
    waitingRoutineJobs: 0,
    stopSession: (name) => { stops.push(name); return { ok: true }; },
  });
  assert.deepEqual(reapIdle, { action: 'stopped', session: COLAB_POOL_SESSION });
  assert.deepEqual(stops, [COLAB_POOL_SESSION]);
  assert.equal(pool.session, null);
  assert.equal(pool.activeJob, null);

  // Across watcher restart (fresh pool with shared session file on disk) -> syncColabPool recovers session so idle poll stops it.
  const restartedPool = emptyColabPool();
  syncColabPool(restartedPool, [], () => false, [], true);
  assert.equal(restartedPool.session, COLAB_POOL_SESSION);
  const reapRestart = reapIdleColabSession({
    pool: restartedPool,
    runningColabJobs: 0,
    waitingRoutineJobs: 0,
    stopSession: (name) => { stops.push(name); return { ok: true }; },
  });
  assert.deepEqual(reapRestart, { action: 'stopped', session: COLAB_POOL_SESSION });
});

test('colab routing: elevated and critical jobs NEVER start on Colab even when Colab is listed or session is colab', () => {
  const pool = emptyColabPool();
  for (const risk of ['elevated', 'critical']) {
    let called = false;
    const decision = routeColabRoutine({
      risk,
      candidates: [COLAB_MODEL, OPUS],
      sessionProvider: 'colab',
      pool,
      hasRunningColabJob: false,
      ensureSession: () => { called = true; return { ok: true, session: COLAB_POOL_SESSION, reused: false }; },
      now: NOW,
    });
    assert.equal(decision.useColab, false, `${risk} must never use Colab`);
    assert.equal(called, false, `${risk} must never call ensureSession`);
    assert.deepEqual(decision.fallbackCandidates, [OPUS]);
    assert.equal(sessionProviderForJob('colab', undefined), 'plain', `${risk} must never use session: "colab"`);
  }
  assert.equal(sessionProviderForJob('colab', COLAB_POOL_SESSION), 'colab');
  assert.equal(sessionProviderForJob('orca', undefined), 'orca');
  assert.equal(isColabCandidate(COLAB_MODEL), true);
  assert.equal(isColabCandidate(OPUS), false);
  assert.deepEqual(nonColabCandidates([COLAB_MODEL, OPUS]), [OPUS]);

  // Special roles (disallowColab: true, e.g. continueLimited, retries, capped worktrees) never start on Colab even with risk: 'routine'.
  const special = routeColabRoutine({
    risk: 'routine',
    candidates: [COLAB_MODEL, SONNET],
    sessionProvider: 'colab',
    pool,
    hasRunningColabJob: false,
    disallowColab: true,
    ensureSession: () => { throw new Error('must not run'); },
    now: NOW,
  });
  assert.equal(special.useColab, false);
});

test('colab routing: end-to-end integration with colab.mts ensure-session (GPU fail fallback, exact session matching, transient error safety, warm reuse, cleanup safety, and stop-session)', () => {
  const f = fakeColabEnv();
  const pool = emptyColabPool();
  const ensure = (env) => (name) => {
    const r = spawnSync(process.execPath, [COLAB_SCRIPT, 'ensure-session', name], { env, encoding: 'utf8' });
    if (r.status !== 0) return { ok: false, reason: r.stderr.trim() };
    const out = JSON.parse(r.stdout);
    return { ok: true, session: out.session, reused: Boolean(out.reused) };
  };
  const stop = (env) => (name) => {
    const r = spawnSync(process.execPath, [COLAB_SCRIPT, 'stop-session', name], { env, encoding: 'utf8' });
    return r.status === 0 ? { ok: true } : { ok: false, reason: r.stderr.trim() };
  };
  try {
    // 1. When no GPU is free, ensure-session exits 2 and routing falls back to Sonnet immediately.
    const noGpu = routeColabRoutine({
      risk: 'routine',
      candidates: [COLAB_MODEL, SONNET],
      sessionProvider: 'plain',
      pool,
      hasRunningColabJob: false,
      ensureSession: ensure({ ...f.env, FAKE_NO_GPU: '1' }),
      now: NOW,
    });
    assert.equal(noGpu.useColab, false);
    assert.deepEqual(noGpu.fallbackCandidates, [SONNET]);
    assert.match(noGpu.reason, /no session started/);

    // 2. After cooldown expires and GPU is available, ensure-session starts one session and the next routine job reuses it.
    const first = routeColabRoutine({
      risk: 'routine',
      candidates: [COLAB_MODEL, SONNET],
      sessionProvider: 'plain',
      pool,
      hasRunningColabJob: false,
      ensureSession: ensure(f.env),
      now: NOW + 10 * 60_000,
    });
    assert.equal(first.useColab, true);
    assert.equal(first.reused, false);
    const sharedCfg = join(f.stateHome, 'cedarloom', 'session', 'colab', 'sessions', `${COLAB_POOL_SESSION}.json`);
    assert.equal(existsSync(sharedCfg), true);

    // Transient `colab sessions` failure must NOT delete sharedCfg!
    const transient = ensure({ ...f.env, FAKE_SESSIONS_FAIL: '1' })(COLAB_POOL_SESSION);
    assert.equal(transient.ok, false);
    assert.equal(existsSync(sharedCfg), true, 'transient sessions error must preserve sharedCfg');

    // Exact match: reuse succeeds when session is present.
    const second = routeColabRoutine({
      risk: 'routine',
      candidates: [COLAB_MODEL, SONNET],
      sessionProvider: 'plain',
      pool,
      hasRunningColabJob: false,
      ensureSession: ensure(f.env),
      now: NOW + 11 * 60_000,
    });
    assert.equal(second.useColab, true);
    assert.equal(second.reused, true);

    // Cleanup of an old failed pooled job MUST NOT stop the active shared session!
    const oldJobId = '66666666-6666-4666-8666-666666666666';
    const oldJobDir = join(f.stateHome, 'cedarloom', 'session', 'colab', oldJobId);
    mkdirSync(oldJobDir, { recursive: true, mode: 0o700 });
    writeFileSync(join(oldJobDir, 'job.json'), JSON.stringify({
      job: oldJobId, session: COLAB_POOL_SESSION, colabConfig: sharedCfg,
      repo: f.root, ownerRepo: 'acme/demo', originUrl: 'https://github.com/acme/demo.git', host: 'github.com',
      branch: 'feat/old', model: 'Qwen/Qwen3.6-27B-FP8', agent: 'opencode',
      gitUserName: 'Test', gitUserEmail: 'test@example.com',
      pid: 999999, started: 'dead', startedAt: new Date().toISOString(), status: 'failed', keepSession: true,
    }));
    const cleanOld = spawnSync(process.execPath, [COLAB_SCRIPT, 'cleanup', oldJobId], { env: f.env, encoding: 'utf8' });
    assert.equal(cleanOld.status, 0);
    assert.equal(existsSync(oldJobDir), false);
    assert.equal(existsSync(sharedCfg), true, 'cleaning up an old failed pooled job must preserve the live shared session');
    assert.equal(f.calls().some((c) => c.cmd === 'stop'), false);

    // 3. First idle poll stops the session via `colab.mts stop-session` and deletes shared session config.
    const reaped = reapIdleColabSession({
      pool,
      runningColabJobs: 0,
      waitingRoutineJobs: 0,
      stopSession: stop(f.env),
    });
    assert.deepEqual(reaped, { action: 'stopped', session: COLAB_POOL_SESSION });
    assert.ok(f.calls().some((c) => c.cmd === 'stop' && c.session === COLAB_POOL_SESSION));
    assert.equal(existsSync(sharedCfg), false);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { appendEvent, readJournal, reduceRun, runsRoot } from '@cedarloom/flow/journal';
import { advanceCursor, startTriggered, triggerCursor, triggerStateFile } from '../src/trigger-state.mts';

const STATE_URL = fileURLToPath(new URL('../src/trigger-state.mts', import.meta.url));
const JOURNAL_URL = fileURLToPath(new URL('../../flow/src/journal.mts', import.meta.url));

function makeEnv(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-triggers-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { ...process.env, XDG_STATE_HOME: join(root, 'state') };
}

const event = (over: { repo?: string; trigger?: string; dedupKey?: string; cursor?: string } = {}) => ({ repo: 'acme/app', trigger: 'labelled', event: 'issue.labeled', dedupKey: 'acme/app#7', cursor: 'c1', ...over });
// The run.started a triggered start writes.
const started = (env: NodeJS.ProcessEnv, key = event()) => (runId: string) => appendEvent(runId, { event: 'run.started', repo: key.repo, template: 'builtin/implement-review', risk: 'routine', trigger: key.trigger, dedupKey: key.dedupKey }, { env });

test('trigger dedup: one (repo, trigger, dedupKey) starts one run, and the cursor moves with it in one write', (t) => {
  const env = makeEnv(t);
  assert.equal(triggerCursor('acme/app', 'labelled', 'issue.labeled', { env }), null);
  assert.deepEqual(startTriggered({ ...event(), runId: 'r1' }, started(env), { env }), { started: true, runId: 'r1' });
  assert.equal(triggerCursor('acme/app', 'labelled', 'issue.labeled', { env }), 'c1');
  // The same event again, in another case of the repository's name: no start, the first run's id.
  let called = false;
  assert.deepEqual(startTriggered({ ...event({ repo: 'Acme/App', cursor: 'c2' }), runId: 'r2' }, () => { called = true; }, { env }), { started: false, runId: 'r1' });
  assert.equal(called, false);
  assert.equal(triggerCursor('acme/app', 'labelled', 'issue.labeled', { env }), 'c1');
  // Another key, another trigger and another repository each start.
  assert.equal(startTriggered({ ...event({ dedupKey: 'acme/app#8', cursor: 'c2' }), runId: 'r3' }, started(env, event({ dedupKey: 'acme/app#8' })), { env }).started, true);
  assert.equal(startTriggered({ ...event({ trigger: 'nightly' }), runId: 'r4' }, started(env, event({ trigger: 'nightly' })), { env }).started, true);
  assert.equal(startTriggered({ ...event({ repo: 'acme/web' }), runId: 'r5' }, started(env, event({ repo: 'acme/web' })), { env }).started, true);
  assert.deepEqual(['labelled', 'nightly'].map((trigger) => triggerCursor('acme/app', trigger, 'issue.labeled', { env })), ['c2', 'c1']);
  advanceCursor('acme/app', 'labelled', 'issue.labeled', 'c9', { env });
  assert.equal(triggerCursor('acme/app', 'labelled', 'issue.labeled', { env }), 'c9');
  assert.deepEqual(readdirSync(join(runsRoot(env))).sort(), ['r1', 'r3', 'r4', 'r5']);
  assert.deepEqual(readdirSync(join(runsRoot(env), '..')).filter((f) => f.startsWith('triggers.json')), ['triggers.json']);
});

test('trigger dedup: a crash between the marks never starts the event twice, and a start that never wrote run.started starts anew', (t) => {
  const env = makeEnv(t);
  // run.started written, then the start fails: the key counts as started with that run, and the cursor stays.
  assert.throws(() => startTriggered({ ...event(), runId: 'r1' }, (runId) => { started(env)(runId); throw new Error('session failed'); }, { env }), /session failed/);
  assert.deepEqual(startTriggered({ ...event({ cursor: 'c2' }), runId: 'r2' }, started(env), { env }), { started: false, runId: 'r1' });
  assert.equal(triggerCursor('acme/app', 'labelled', 'issue.labeled', { env }), null);
  // The start fails before run.started: the next one starts the event under its own run id.
  const key = event({ dedupKey: 'acme/app#8' });
  assert.throws(() => startTriggered({ ...key, runId: 'r3' }, () => { throw new Error('no worktree'); }, { env }), /no worktree/);
  assert.deepEqual(startTriggered({ ...key, runId: 'r4' }, started(env, key), { env }), { started: true, runId: 'r4' });
  // A start that writes no run.started, or one for another event, fails and leaves the key to start again.
  const other = event({ dedupKey: 'acme/app#9' });
  assert.throws(() => startTriggered({ ...other, runId: 'r5' }, () => {}, { env }), /holds no run\.started/);
  // Until that event starts, the cursor stays before it: another event's start fails.
  const later = event({ dedupKey: 'acme/app#11', cursor: 'c3' });
  assert.throws(() => startTriggered({ ...later, runId: 'r8' }, started(env, later), { env }), /has not started yet/);
  assert.equal(triggerCursor('acme/app', 'labelled', 'issue.labeled', { env }), 'c1');
  assert.throws(() => startTriggered({ ...other, runId: 'r6' }, started(env, event({ dedupKey: 'acme/app#10' })), { env }), /holds no run\.started/);
  assert.equal(startTriggered({ ...other, runId: 'r7' }, started(env, other), { env }).started, true);
  assert.equal(reduceRun('r7', readJournal('r7', { env }).events).dedupKey, 'acme/app#9');
  // The caller moves past an event that never started by naming its key: the key goes, and the next event starts. Moving past
  // another event keeps it.
  const stuck = event({ dedupKey: 'acme/app#12' });
  assert.throws(() => startTriggered({ ...stuck, runId: 'r11' }, () => { throw new Error('no worktree'); }, { env }), /no worktree/);
  assert.throws(() => advanceCursor('acme/app', 'labelled', 'issue.labeled', 'c4', { env }), /has not started yet/);
  assert.throws(() => advanceCursor('acme/app', 'labelled', 'issue.labeled', 'c4', { env, drop: 'acme/app#13' }), /has not started yet/);
  advanceCursor('acme/app', 'labelled', 'issue.labeled', 'c4', { env, drop: 'acme/app#12' });
  assert.equal(triggerCursor('acme/app', 'labelled', 'issue.labeled', { env }), 'c4');
  assert.equal(startTriggered({ ...later, runId: 'r12' }, started(env, later), { env }).started, true);
  // A key that names a property every object has is a key like any other.
  const proto = event({ dedupKey: '__proto__' });
  assert.equal(startTriggered({ ...proto, runId: 'r9' }, started(env, proto), { env }).started, true);
  assert.deepEqual(startTriggered({ ...proto, runId: 'r10' }, started(env, proto), { env }), { started: false, runId: 'r9' });
});

test('trigger dedup: processes racing on one event start one run', async (t) => {
  const env = makeEnv(t);
  const racer = (runId: string) => new Promise<ReturnType<typeof startTriggered>>((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', `
      import { startTriggered } from ${JSON.stringify(STATE_URL)};
      import { appendEvent } from ${JSON.stringify(JOURNAL_URL)};
      const r = startTriggered({ repo: 'acme/app', trigger: 'labelled', dedupKey: 'acme/app#7', cursor: 'c1', runId: ${JSON.stringify(runId)} },
        (id) => appendEvent(id, { event: 'run.started', repo: 'acme/app', template: 'builtin/implement-review', risk: 'routine', trigger: 'labelled', dedupKey: 'acme/app#7' }));
      process.stdout.write(JSON.stringify(r));`], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', (code) => (code === 0 ? resolve(JSON.parse(out)) : reject(new Error(err))));
  });
  const results = await Promise.all(['a1', 'a2', 'a3', 'a4'].map(racer));
  const winners = results.filter((r) => r.started);
  assert.equal(winners.length, 1);
  assert.deepEqual(new Set(results.map((r) => r.runId)), new Set([winners[0]!.runId]));
  assert.deepEqual(readdirSync(runsRoot(env)), [winners[0]!.runId]);
});

test('trigger dedup: bad input and a state file that is not one fail closed', (t) => {
  const env = makeEnv(t);
  const run = { ...event(), runId: 'r1' };
  for (const bad of [{ repo: 'ac me' }, { trigger: 'Ready' }, { dedupKey: 'a key' }, { cursor: '' }, { runId: '../x' }]) {
    assert.throws(() => startTriggered({ ...run, ...bad }, started(env), { env }), () => true, JSON.stringify(bad));
  }
  assert.throws(() => advanceCursor('acme/app', 'labelled', 'issue.labeled', 'a b', { env }), /cursor/);
  mkdirSync(join(runsRoot(env), '..'), { recursive: true });
  for (const text of ['{', '[]', '{"repos":{"Acme/App":{}}}', '{"repos":{"acme/app":{"ready":{"cursor":null,"seen":{"k":{"runId":"r","at":"t","state":"done"}}}}}}']) {
    writeFileSync(triggerStateFile(env), text);
    assert.throws(() => startTriggered(run, started(env), { env }), () => true, text);
  }
  rmSync(triggerStateFile(env));
  const elsewhere = join(runsRoot(env), '..', 'elsewhere.json');
  writeFileSync(elsewhere, '{"repos":{}}');
  symlinkSync(elsewhere, triggerStateFile(env));
  assert.throws(() => triggerCursor('acme/app', 'labelled', 'issue.labeled', { env }));
  assert.throws(() => readdirSync(runsRoot(env)), { code: 'ENOENT' });
});

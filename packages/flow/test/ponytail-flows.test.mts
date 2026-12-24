import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { FLOW } from '@cedarloom/config/flow';
import { advanceFlow } from '../src/flow-exec.mts';
import { compileFlow } from '../src/flow-plan.mts';
import { FlowNotFoundError, loadFlowById } from '../src/flows.mts';

test('the flows of the ponytail extension: none loads until it is on; its review ends after 3 rounds that find something, reviews security at critical and merges a change without findings', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'ponytail-flows-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { ...process.env, HOME: root, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config') };
  const load = (id: string) => loadFlowById(id, { project: null, env, owner: true }).template;
  for (const id of ['ponytail/review', 'ponytail/audit']) assert.throws(() => load(id), FlowNotFoundError);
  mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), '{"features": {"ponytail": true}}');
  assert.equal(load('ponytail/audit').steps.every((s) => s.writeAccess === 'read-only'), true);

  // The steps a run takes whose reviews find something, or nothing, and how it ends.
  const run = async (risk: 'routine' | 'critical', found: boolean) => {
    const started: string[] = [];
    const out = await advanceFlow(compileFlow(load('ponytail/review'), FLOW, risk), { completed: [], onComplete: () => {}, runStep: ({ step }) => { started.push(step.id); return { outcome: step.id.startsWith('security') || step.id === 'review' ? (found ? 'findings' : 'approved') : step.kind === 'gate' ? 'approved' : 'ok' }; } });
    return [started.join(' '), out.status === 'done' && out.terminalOutcome];
  };
  assert.deepEqual(await run('routine', true), ['ready classify build stale review fix review fix review', 'escalated']);
  assert.deepEqual(await run('critical', true), ['ready classify build stale review security-findings fix review security-findings fix review security-findings', 'escalated']);
  assert.deepEqual(await run('routine', false), ['ready classify build stale review checks merge', 'merged']);
  assert.deepEqual(await run('critical', false), ['ready classify build stale review security checks merge', 'merged']);
});

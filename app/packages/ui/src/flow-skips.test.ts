import { describe, expect, it } from 'vitest';
import { type Gate, skippedAt } from './flow-skips.ts';

const step = (id: string, transitions: Record<string, string>, more: object = {}) => ({
  id,
  kind: 'skill' as const,
  writeAccess: 'read-only' as const,
  transitions,
  ...more,
});
const flow = {
  entry: 'build',
  steps: [
    step('build', { ok: 'spec' }),
    step('spec', { ok: 'review' }, { role: 'spec' }),
    step('review', { ok: 'security', findings: 'fix' }, { role: 'review' }),
    step('fix', { ok: 'recheck' }, { role: 'fix' }),
    step('recheck', { ok: 'security' }, { role: 'recheck' }),
    step('security', { ok: 'done' }, { role: 'securityReview' }),
    { id: 'done', kind: 'end' as const, writeAccess: 'read-only' as const },
  ],
};
const gate: Gate = { review: 1, fixRounds: 1, recheck: 'blocking', spec: false, securityReview: false };

describe('the steps a risk level skips', () => {
  it('are those its gates switch off', () => {
    expect([...skippedAt(flow, 'high', gate)]).toEqual(['spec', 'security']);
    expect([...skippedAt(flow, 'critical', { ...gate, spec: true, securityReview: true })]).toEqual([]);
  });

  it('are not the review where a behavior-free change may not skip it', () => {
    const behavior = step(
      'behavior',
      { approved: 'done', ok: 'review' },
      { kind: 'script' as const, script: 'behavior-free' },
    );
    const steps = [behavior, step('review', { ok: 'done' }, { role: 'review' }), ...flow.steps.slice(-1)];
    expect([...skippedAt({ entry: 'behavior', steps }, 'high', gate)]).toEqual(['behavior']);
  });

  it('are the whole review without one', () => {
    expect([...skippedAt(flow, 'low', { ...gate, review: 0, securityReview: true })]).toEqual([
      'spec',
      'review',
      'fix',
      'recheck',
      'security',
    ]);
  });
});

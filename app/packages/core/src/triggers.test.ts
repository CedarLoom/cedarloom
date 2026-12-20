import { describe, expect, it } from 'vitest';
import { TriggerPreviewBody } from './triggers.ts';

const draft = { enabled: true, trigger: 'schedule', flow: 'builtin/maintain', at: 'Mon 04:00' } as const;

describe('trigger precheck', () => {
  it('takes a program on PATH first, and refuses a path or an empty name in its place', () => {
    expect(TriggerPreviewBody.safeParse({ ...draft, precheck: ['make', 'check'] }).success).toBe(true);
    for (const program of ['./check.sh', '/usr/bin/make', '']) {
      expect(TriggerPreviewBody.safeParse({ ...draft, precheck: [program] }).success, program).toBe(false);
    }
  });
});

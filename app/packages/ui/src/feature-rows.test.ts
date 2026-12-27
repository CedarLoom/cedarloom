import { describe, expect, it } from 'vitest';
import { needsSecurityConfirm } from './feature-rows.ts';

describe('features security confirm', () => {
  it('asks for confirmation only when turning off a feature marked as affecting security', () => {
    expect(needsSecurityConfirm({ effects: ['security'] }, false)).toBe(true);
    expect(needsSecurityConfirm({ effects: ['merging', 'security'] }, false)).toBe(true);
    expect(needsSecurityConfirm({ effects: ['security'] }, true)).toBe(false);
    expect(needsSecurityConfirm({ effects: ['merging'] }, false)).toBe(false);
    expect(needsSecurityConfirm({ effects: [] }, false)).toBe(false);
    expect(needsSecurityConfirm({ effects: [] }, true)).toBe(false);
  });
});

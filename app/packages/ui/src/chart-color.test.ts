import { expect, it } from 'vitest';
import { hostColor } from './chart-color.ts';

it('gives a host the same series color whatever other hosts a window holds', () => {
  expect(['claude', 'Claude-Code', 'codex', 'antigravity', 'opencode', 'kiro', 'KIRO'].map(hostColor)).toEqual([
    'var(--cl-chart-1)',
    'var(--cl-chart-2)',
    'var(--cl-chart-3)',
    'var(--cl-chart-4)',
    'var(--cl-chart-5)',
    'var(--cl-chart-1)',
    'var(--cl-chart-1)',
  ]);
});

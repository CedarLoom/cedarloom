import { expect, it } from 'vitest';
import { agentColor } from './chart-color.ts';

it('gives an agent the same series color whatever other agents a window holds', () => {
  expect(
    ['claude', 'Claude-Code', 'codex', 'antigravity', 'opencode', 'copilot', 'kiro', 'KIRO'].map(agentColor),
  ).toEqual([
    'var(--cl-chart-1)',
    'var(--cl-chart-2)',
    'var(--cl-chart-3)',
    'var(--cl-chart-4)',
    'var(--cl-chart-5)',
    'var(--cl-chart-6)',
    'var(--cl-chart-1)',
    'var(--cl-chart-1)',
  ]);
});

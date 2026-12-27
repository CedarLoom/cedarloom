import { describe, expect, it } from 'vitest';
import { queueRows } from './queue-table.ts';
import type { Start } from './starts.tsx';

const NOW = Date.parse('2026-12-16T12:00:00.000Z');
const ago = (minutes: number): string => new Date(NOW - minutes * 60_000).toISOString();

const start = (overrides: Partial<Start> = {}): Start => ({
  class: 'ready',
  source: 'queue',
  repo: 'acme/app',
  number: 1,
  issue: 'acme/app#1',
  title: 'Default title',
  priority: 'normal',
  held: null,
  ...overrides,
});
// Starts of a poll that read the queue `queue`.
const polled = (starts: readonly Start[], queue: string[] = [], unreached: string[] = []) => ({
  starts: [...starts],
  queue,
  unreached,
});

describe('repo name azure in the queue', () => {
  it('times a held Azure DevOps task by its own three-part reference', () => {
    const azure = start({
      repo: 'contoso/fabrikam/web',
      number: 12,
      issue: 'contoso/fabrikam/web#12',
      held: 'not picked: it waits for the owner (cl:needs-human)',
    });
    const held = [
      { at: 'contoso/fabrikam/web#12', time: ago(30), reason: 'not picked: it waits for the owner (cl:needs-human)' },
    ];
    const [row] = queueRows(polled([azure]), { overview: { held, inProgress: [], ready: [] } }, NOW);
    expect(row?.since).toBe(ago(30));
  });
});

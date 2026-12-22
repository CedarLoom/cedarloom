import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Accounts } from './accounts.tsx';
import { api } from './api.ts';
import { okAnswer, renderView } from './render-view.ts';

const account = {
  id: '1',
  name: null,
  active: true,
  disabled: false,
  status: 'ok',
  readAt: '2026-12-10T11:58:00.000Z',
  fiveHour: { pct: 62, resetsAt: null },
  sevenDay: null,
  models: {},
  lines: { fiveHour: 90, weekly: 95, from: 'account' },
};
const agent = { agent: 'claude', provider: 'cswap', reader: 'cswap', vendor: null, state: 'read', accounts: [account] };

const shown = (stored: string | null): Promise<string> => {
  vi.stubGlobal('localStorage', { getItem: () => stored });
  return renderView('/', () => createElement(Accounts, { client: api() }), [
    [['accounts'], okAnswer({ agents: [agent] })],
    [['thresholds'], okAnswer({ usageNearPoints: 5 })],
    [['extensions'], okAnswer([])],
  ]);
};

afterEach(() => vi.unstubAllGlobals());

describe('the Accounts page', () => {
  it('accounts usage: the text, the bar and its line follow the chosen part, used by default', async () => {
    const used = await shown(null);
    expect(used).toContain('>62% used<');
    expect(used).toContain('aria-valuenow="62"');
    expect(used).toContain('aria-valuetext="62% used, new work stops at 90% used"');
    expect(used).toContain('left:90%');
    expect(used).toContain('>unknown<');

    const left = await shown('left');
    expect(left).toContain('>38% left<');
    expect(left).toContain('aria-valuenow="38"');
    expect(left).toContain('aria-valuetext="38% left, new work stops at 10% left"');
    expect(left).toContain('left:10%');
    expect(left).not.toContain('% used');
  });
});

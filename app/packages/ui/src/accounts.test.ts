import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccountsToolbar, sectionParts } from './accounts-slot.tsx';
import { Accounts } from './accounts.tsx';
import { api } from './api.ts';
import type { components } from './openapi.d.ts';
import { okAnswer, renderView } from './render-view.ts';

const account: components['schemas']['Accounts']['agents'][number]['accounts'][number] = {
  id: '1',
  name: null,
  active: true,
  disabled: false,
  kind: 'subscription',
  status: 'ok',
  readAt: '2026-12-10T11:58:00.000Z',
  fiveHour: { pct: 62, resetsAt: null },
  sevenDay: null,
  others: [],
  models: {},
  lines: { fiveHour: 90, weekly: 95, from: 'account' },
};
const agent: components['schemas']['Accounts']['agents'][number] = {
  agent: 'claude',
  provider: 'cswap/cswap',
  reader: 'cswap/cswap',
  vendor: null,
  listed: true,
  state: 'read',
  signIn: null,
  accounts: [account],
};

const shown = (stored: string | null): Promise<string> => {
  vi.stubGlobal('localStorage', { getItem: () => stored });
  return renderView('/', () => createElement(Accounts, { client: api() }), [
    [['accounts'], okAnswer({ agents: [agent], past: [] })],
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

type Listed = components['schemas']['ExtensionList'];

const provided = (name: string) => ({
  name,
  description: name,
  slot: 'accounts.header' as const,
  when: { provider: 'cswap/cswap' },
});

const extensions: Listed = [
  {
    id: 'cswap',
    version: '1.0.0',
    approved: true,
    views: [],
    actions: [provided('apply-limits'), provided('add-key')],
    settings: [{ name: 'limit', description: 'limit', slot: 'accounts.header' as const, schema: { type: 'number' } }],
  },
  {
    id: 'pulse',
    version: '1.0.0',
    approved: true,
    views: [],
    actions: [{ name: 'read-again', description: 'read', slot: 'accounts.header' as const }],
    settings: [],
  },
  // Its provider reads no section here, so nothing of it shows.
  {
    id: 'other',
    version: '1.0.0',
    approved: true,
    views: [],
    actions: [{ ...provided('sign-out'), when: { provider: 'other' } }],
    settings: [{ name: 'days', description: 'days', slot: 'accounts.header' as const, schema: { type: 'number' } }],
  },
];
// Two sections read by cswap and one that is not.
const agents: components['schemas']['Accounts']['agents'] = [
  agent,
  { ...agent, agent: 'codex', provider: 'codex' },
  { ...agent, agent: 'opencode' },
];

// The extension controls in `html`, each as its buttons' labels.
const controls = (html: string): string[][] =>
  html
    .split('aria-label="Extension controls"')
    .slice(1)
    .map((group) =>
      [...(group.split('<h2')[0] ?? '').matchAll(/mantine-Button-label">([^<]+)</g)].map(([, label]) => label ?? ''),
    );

describe('the Accounts page’s extension controls', () => {
  it('accounts header: a provider’s actions and settings stand once, in its first section, not beside the title', async () => {
    vi.stubGlobal('localStorage', { getItem: () => null });
    const client = api();
    const html = await renderView(
      '/',
      () => createElement('div', null, createElement(AccountsToolbar, { client }), createElement(Accounts, { client })),
      [
        [['accounts'], okAnswer({ agents })],
        [['thresholds'], okAnswer({ usageNearPoints: 5 })],
        [['extensions'], okAnswer(extensions)],
      ],
    );
    const [title, cswap, ...more] = controls(html);
    expect(title).toEqual(['Read again']);
    expect(cswap).toEqual(['cswap actions', 'cswap settings']);
    expect(more).toEqual([]);
    expect(html.indexOf('>claude</h2>')).toBeLessThan(html.indexOf('cswap actions'));
    expect(html.indexOf('cswap settings')).toBeLessThan(html.indexOf('>codex</h2>'));
    expect(
      sectionParts(extensions, agents)
        .get('claude')?.[0]
        ?.actions.map(({ name }) => name),
    ).toEqual(['apply-limits', 'add-key']);
  });
});

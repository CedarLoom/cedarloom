import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { api } from './api.ts';
import { canInstallFromUrl, shortCommit } from './plugins-state.ts';
import { isPluginsTab } from './plugins-tab.ts';
import { Plugins } from './plugins.tsx';
import { renderView } from './render-view.ts';

const INSTALLED = [
  {
    id: 'cswap',
    version: '1.0.0',
    source: 'https://github.com/CedarLoom/cedarloom',
    commit: '4f1c2a9e8b7d6c5f4e3d2c1b0a9f8e7d6c5b4a39',
    approved: true,
    builtIn: true,
    views: [{ name: 'accounts', kind: 'table', command: 'accounts' }],
    actions: [],
    settings: [],
  },
  {
    id: 'standup',
    version: '0.2.0',
    source: 'https://github.com/acme/cedarloom-standup.git',
    commit: '9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b',
    approved: false,
    views: [{ name: 'notes', kind: 'list', command: 'notes' }],
    actions: [],
    settings: [],
  },
];

const ok = (data: unknown) => ({ answer: { response: new Response(null, { status: 200 }), data }, kept: null });

describe('plugins page installed', () => {
  it('lists the built-in and the installed extensions, and offers no install step for a built-in one', async () => {
    const html = await renderView('/plugins', () => createElement(Plugins, { client: api(), tab: undefined }), [
      [['extensions'], ok(INSTALLED)],
    ]);
    expect(html).toContain('cswap');
    expect(html).toContain('1.0.0');
    expect(html).toContain('role="switch"');
    expect(html).not.toContain('4f1c2a9e8b7d');
    expect(html).toContain('9a8b7c6d5e4f');
    expect(html).toContain('standup');
    expect(html).toContain('0.2.0');
    expect(shortCommit('4f1c2a9e8b7d6c5f4e3d2c1b0a9f8e7d6c5b4a39')).toBe('4f1c2a9e8b7d');
    expect(shortCommit(undefined)).toBeNull();
  });
});

describe('plugins page add from url', () => {
  it('warns about unreviewed code and enables install only after a valid git URL and typed extension id', async () => {
    const html = await renderView('/plugins', () => createElement(Plugins, { client: api(), tab: 'url' }), []);
    expect(isPluginsTab('url')).toBe(true);
    expect(isPluginsTab('installed')).toBe(false);
    expect(html).toContain('role="note"');
    expect(html).toContain('disabled=""');
    expect(canInstallFromUrl('https://github.com/acme/cedarloom-notes.git', '')).toBe(false);
    expect(canInstallFromUrl('https://github.com/acme/cedarloom-notes.git', 'INVALID')).toBe(false);
    expect(canInstallFromUrl('http://github.com/acme/cedarloom-notes.git', 'notes')).toBe(false);
    expect(canInstallFromUrl('--flag', 'notes')).toBe(false);
    expect(canInstallFromUrl('https://github.com/acme/cedarloom-notes.git', 'notes')).toBe(true);
  });
});

import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { api } from './api.ts';
import { canApproveInstalled, canInstallFromUrl, shortCommit } from './plugins-state.ts';
import { isPluginsTab } from './plugins-tab.ts';
import { Plugins } from './plugins.tsx';
import { renderView } from './render-view.ts';

const INSTALLED = [
  {
    id: 'cswap',
    version: '1.0.0',
    source: 'https://github.com/CedarLoom/cedarloom-cswap.git',
    commit: '4f1c2a9e8b7d6c5f4e3d2c1b0a9f8e7d6c5b4a39',
    approved: true,
    catalog: 'match',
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
    catalog: 'unlisted',
    views: [{ name: 'notes', kind: 'list', command: 'notes' }],
    actions: [],
    settings: [],
  },
];

const CATALOG = [
  {
    id: 'cswap',
    repository: 'https://github.com/CedarLoom/cedarloom-cswap.git',
    commit: '4f1c2a9e8b7d6c5f4e3d2c1b0a9f8e7d6c5b4a39',
    description: 'Switch accounts and track usage limits across providers.',
  },
  {
    id: 'changelog',
    repository: 'https://github.com/CedarLoom/cedarloom-changelog.git',
    commit: '1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b',
    description: 'Summarize merged pull requests into release notes.',
  },
];

const ok = (data: unknown) => ({ answer: { response: new Response(null, { status: 200 }), data }, kept: null });

describe('plugins page installed', () => {
  it('lists installed extensions, marks unapproved ones, and enforces typed id for unlisted approval', async () => {
    const html = await renderView('/plugins', () => createElement(Plugins, { client: api(), tab: undefined }), [
      [['extensions'], ok(INSTALLED)],
    ]);
    expect(html).toContain('cswap');
    expect(html).toContain('1.0.0');
    expect(html).toContain('4f1c2a9e8b7d');
    expect(html).toContain('standup');
    expect(html).toContain('0.2.0');
    expect(canApproveInstalled('match', 'cswap', '')).toBe(true);
    expect(canApproveInstalled('unlisted', 'standup', '')).toBe(false);
    expect(canApproveInstalled('unlisted', 'standup', 'wrong')).toBe(false);
    expect(canApproveInstalled('unlisted', 'standup', 'standup')).toBe(true);
    expect(canApproveInstalled('different-commit', 'cswap', 'cswap')).toBe(true);
    expect(shortCommit('4f1c2a9e8b7d6c5f4e3d2c1b0a9f8e7d6c5b4a39')).toBe('4f1c2a9e8b7d');
    expect(shortCommit(undefined)).toBeNull();
  });
});

describe('plugins page approved', () => {
  it('lists catalog extensions from ext list --catalog --json and marks already installed ones', async () => {
    const html = await renderView('/plugins', () => createElement(Plugins, { client: api(), tab: 'approved' }), [
      [['extensions'], ok(INSTALLED)],
      [['extensions-catalog'], ok(CATALOG)],
    ]);
    expect(html).toContain('cswap');
    expect(html).toContain('changelog');
    expect(html).toContain('1a2b3c4d5e6f');
    expect(isPluginsTab('approved')).toBe(true);
    expect(isPluginsTab('url')).toBe(true);
    expect(isPluginsTab('installed')).toBe(false);
  });
});

describe('plugins page add from url', () => {
  it('warns about unreviewed code and enables install only after a valid git URL and typed extension id', async () => {
    const html = await renderView('/plugins', () => createElement(Plugins, { client: api(), tab: 'url' }), []);
    expect(html).toContain('role="note"');
    expect(html).toContain('disabled=""');
    expect(canInstallFromUrl('https://github.com/acme/cedarloom-notes.git', '')).toBe(false);
    expect(canInstallFromUrl('https://github.com/acme/cedarloom-notes.git', 'INVALID')).toBe(false);
    expect(canInstallFromUrl('http://github.com/acme/cedarloom-notes.git', 'notes')).toBe(false);
    expect(canInstallFromUrl('--flag', 'notes')).toBe(false);
    expect(canInstallFromUrl('https://github.com/acme/cedarloom-notes.git', 'notes')).toBe(true);
  });
});

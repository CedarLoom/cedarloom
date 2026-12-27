import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { api } from './api.ts';
import { canInstallFromUrl } from './plugins-state.ts';
import { isPluginsTab } from './plugins-tab.ts';
import { Plugins } from './plugins.tsx';
import { renderView } from './render-view.ts';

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

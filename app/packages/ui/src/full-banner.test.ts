import { createElement } from 'react';
import { expect, it } from 'vitest';
import { api } from './api.ts';
import { FullBanner } from './full-banner.tsx';
import { renderView } from './render-view.ts';

const renderBanner = (full: boolean): Promise<string> =>
  renderView('/', () => createElement(FullBanner, { client: api() }), [
    [['autonomyFull'], { answer: { response: new Response(null, { status: 200 }), data: { full } }, kept: null }],
  ]);

it('full chip: links to the setting while CedarLoom asks nothing, and shows nothing when it asks', async () => {
  expect(await renderBanner(true)).toContain('href="/settings?key=autonomy.level"');
  expect(await renderBanner(false)).not.toContain('<a');
});

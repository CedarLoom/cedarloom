import { createElement } from 'react';
import { expect, it } from 'vitest';
import { api } from './api.ts';
import { NeverBanner } from './never-banner.tsx';
import { renderView } from './render-view.ts';

const renderBanner = (never: boolean): Promise<string> =>
  renderView('/', () => createElement(NeverBanner, { client: api() }), [
    [['needsHumanNever'], { answer: { response: new Response(null, { status: 200 }), data: { never } }, kept: null }],
  ]);

it('never chip: links to the setting while CedarLoom asks nothing, and shows nothing when it asks', async () => {
  expect(await renderBanner(true)).toContain('href="/settings?key=autonomy.level"');
  expect(await renderBanner(false)).not.toContain('<a');
});

import { createElement } from 'react';
import { expect, it } from 'vitest';
import { api } from './api.ts';
import { BypassBanner } from './bypass-banner.tsx';
import { renderView } from './render-view.ts';

const renderBanner = (bypass: boolean): Promise<string> =>
  renderView('/', () => createElement(BypassBanner, { client: api() }), [
    [['bypass'], { answer: { response: new Response(null, { status: 200 }), data: { bypass } }, kept: null }],
  ]);

it('banner choices link: links to the choices made for you while ownerAsk is bypass, and shows nothing when off', async () => {
  expect(await renderBanner(true)).toContain('href="/kaizen?tab=choices"');
  expect(await renderBanner(false)).not.toContain('<a');
});

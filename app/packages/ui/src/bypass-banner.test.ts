import { createElement } from 'react';
import { expect, it } from 'vitest';
import { api } from './api.ts';
import { BypassBanner } from './bypass-banner.tsx';
import { renderView } from './render-view.ts';

const renderBanner = (bypass: boolean): Promise<string> =>
  renderView('/', () => createElement(BypassBanner, { client: api() }), [
    [['bypass'], { answer: { response: new Response(null, { status: 200 }), data: { bypass } }, kept: null }],
  ]);

it('banner compact badge: renders a compact warn badge naming ownerAsk bypass, and nothing when off', async () => {
  const on = await renderBanner(true);
  expect(on).toContain('class="badge bypass-badge"');
  expect(on).toContain('data-tone="warn"');
  expect(on).toContain('ownerAsk: bypass');
  expect(on).not.toContain('mantine-Alert-root');
  const off = await renderBanner(false);
  expect(off).not.toContain('ownerAsk');
  expect(off).not.toContain('<a');
});

it('banner choices link: links the badge to the choices made for you page with its explanation', async () => {
  const html = await renderBanner(true);
  expect(html).toContain('href="/kaizen?tab=choices"');
  expect(html).toContain('See the choices made for you.');
});

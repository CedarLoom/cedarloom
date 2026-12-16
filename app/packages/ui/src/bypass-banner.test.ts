import { expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { api } from './api.ts';
import { BypassBanner } from './bypass-banner.tsx';

const renderBanner = async (bypass: boolean): Promise<string> => {
  const queries = new QueryClient({ defaultOptions: { queries: { staleTime: Number.POSITIVE_INFINITY } } });
  queries.setQueryData(['bypass'], {
    answer: { response: new Response(null, { status: 200 }), data: { bypass } },
    kept: null,
  });
  const root = createRootRoute();
  const page = createRoute({
    getParentRoute: () => root,
    path: '/',
    component: () => createElement(BypassBanner, { client: api() }),
  });
  const router = createRouter({
    routeTree: root.addChildren([page]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });
  await router.load();
  return renderToStaticMarkup(
    createElement(QueryClientProvider, { client: queries }, createElement(RouterProvider, { router })),
  );
};

it('banner compact badge: renders a compact warn badge naming ownerAsk bypass, and nothing when off', async () => {
  const on = await renderBanner(true);
  expect(on).toContain('class="badge bypass-badge"');
  expect(on).toContain('data-tone="warn"');
  expect(on).toContain('ownerAsk: bypass');
  expect(on).not.toContain('mantine-Alert-root');
  expect(await renderBanner(false)).toBe('');
});

it('banner choices link: links the badge to the choices made for you page with its explanation', async () => {
  const html = await renderBanner(true);
  expect(html).toContain('href="/kaizen?tab=choices"');
  expect(html).toContain('See the choices made for you.');
});

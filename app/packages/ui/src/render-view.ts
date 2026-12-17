import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider, type QueryKey } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Clock } from './when.tsx';

/** Renders `view` at `path` against pre-loaded TanStack Query entries, without network reads. */
export const renderView = async (
  path: string,
  view: () => ReactNode,
  entries: readonly (readonly [QueryKey, unknown])[],
  now = 0,
): Promise<string> => {
  const queries = new QueryClient({ defaultOptions: { queries: { staleTime: Number.POSITIVE_INFINITY } } });
  for (const [key, value] of entries) queries.setQueryData(key, value);
  const root = createRootRoute();
  const route = createRoute({ getParentRoute: () => root, path, component: view });
  const router = createRouter({
    routeTree: root.addChildren([route]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  await router.load();
  return renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(
        QueryClientProvider,
        { client: queries },
        createElement(Clock, { now: () => now, children: createElement(RouterProvider, { router }) }),
      ),
    ),
  );
};

/** An answer of `data` that arrived with status 200, as a view's query holds it. */
export const okAnswer = <T>(data: T) => ({
  answer: { response: new Response(null, { status: 200 }), data },
  kept: null,
});

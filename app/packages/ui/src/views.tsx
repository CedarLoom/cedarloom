import './views.css';
import { createLazyRoute, createRoute, createRouter, redirect, useSearch } from '@tanstack/react-router';
import { useClient } from './client-context.ts';
import { Failed } from './load.tsx';
import { text } from './message.ts';
import { isPluginsTab, type PluginsTab } from './plugins-tab.ts';
import { isSettingsTab, type SettingsTab } from './settings-tab.ts';
import {
  benchSearch,
  type ChangesSearch,
  type ChoicesSearch,
  changesSearch,
  choicesSearch,
  costSearch,
  flowSearch,
  flowsSearch,
  heldSearch,
  inboxSearch,
  scoredTaskSearch,
  tasksSearch,
  toolCallSearch,
  triggersSearch,
} from './view-search.ts';
import type { BoardTab } from './board-tabs.tsx';
import { type Session, useWatched, root } from './shell.tsx';

// Each view's module loads as its own chunk the first time its route matches.
const routeTree = root.addChildren([
  createRoute({ getParentRoute: () => root, path: '/' }).lazy(() =>
    import('./home.tsx').then(({ Home }) => createLazyRoute('/')({ component: () => <Home client={useClient()} /> })),
  ),
  createRoute({ getParentRoute: () => root, path: '/accounts' }).lazy(() =>
    import('./accounts.tsx').then(({ Accounts }) =>
      createLazyRoute('/accounts')({ component: () => <Accounts client={useClient()} /> }),
    ),
  ),
  createRoute({
    getParentRoute: () => root,
    path: '/health',
    validateSearch: (search: Record<string, unknown>): { tab?: 'resources' | 'logs' | undefined } => ({
      tab: search['tab'] === 'resources' || search['tab'] === 'logs' ? search['tab'] : undefined,
    }),
  }).lazy(() =>
    import('./health-tabs.tsx').then(({ HealthTabs }) =>
      createLazyRoute('/health')({ component: () => <HealthTabs client={useClient()} /> }),
    ),
  ),
  // The tabs other than the first, as ?tab=mishaps, ?tab=proposals or ?tab=choices, the last with its window, risk and level.
  createRoute({
    getParentRoute: () => root,
    path: '/kaizen',
    validateSearch: (
      search: Record<string, unknown>,
    ): { tab?: 'mishaps' | 'proposals' | 'choices' | undefined } & ChoicesSearch => ({
      tab:
        search['tab'] === 'mishaps' || search['tab'] === 'proposals' || search['tab'] === 'choices'
          ? search['tab']
          : undefined,
      ...choicesSearch(search),
    }),
  }).lazy(() =>
    import('./kaizen.tsx').then(({ Kaizen }) =>
      createLazyRoute('/kaizen')({ component: () => <Kaizen client={useClient()} watched={useWatched()} /> }),
    ),
  ),
  createRoute({ getParentRoute: () => root, path: '/projects' }).lazy(() =>
    import('./projects.tsx').then(({ Projects }) =>
      createLazyRoute('/projects')({ component: () => <Projects client={useClient()} watched={useWatched()} /> }),
    ),
  ),
  createRoute({ getParentRoute: () => root, path: '/changes', validateSearch: changesSearch }).lazy(() =>
    import('./changes.tsx').then(({ Changes }) => {
      const route = createLazyRoute('/changes')({
        component: () => {
          const { clone } = route.useSearch();
          return <Changes key={clone} client={useClient()} watched={useWatched()} clone={clone} />;
        },
      });
      return route;
    }),
  ),
  // A change keeps the clone it was picked from, so its way back returns to that clone's list; without one, the clones.
  createRoute({
    getParentRoute: () => root,
    path: '/changes/$id',
    validateSearch: changesSearch,
    beforeLoad: ({ search }) => {
      if (search.clone === undefined) throw redirect({ to: '/changes', replace: true });
    },
  }).lazy(() =>
    import('./changes.tsx').then(({ Change }) => {
      const route = createLazyRoute('/changes/$id')({
        component: () => {
          const { id } = route.useParams();
          const { clone = '' } = route.useSearch();
          return <Change key={`${clone}/${id}`} client={useClient()} id={id} clone={clone} />;
        },
      });
      return route;
    }),
  ),
  createRoute({
    getParentRoute: () => root,
    path: '/plugins',
    validateSearch: (search: Record<string, unknown>): { tab?: PluginsTab } => ({
      tab: isPluginsTab(search['tab']) ? search['tab'] : undefined,
    }),
  }).lazy(() =>
    import('./plugins.tsx').then(({ Plugins }) => {
      const route = createLazyRoute('/plugins')({
        component: () => <Plugins client={useClient()} tab={route.useSearch({ select: ({ tab }) => tab })} />,
      });
      return route;
    }),
  ),
  // Its tabs but the first as ?tab=features, agents, config or shortcuts, where /features, /agents, /config and /shortcuts
  // lead; the watched repository whose clone's configs it shows as ?clone=owner/repo.
  createRoute({
    getParentRoute: () => root,
    path: '/settings',
    // ?key=<path> opens All settings filtered to that key, as the command palette does.
    validateSearch: (
      search: Record<string, unknown>,
    ): { tab?: SettingsTab; key?: string | undefined } & ChangesSearch => ({
      tab: isSettingsTab(search['tab']) ? search['tab'] : undefined,
      key: typeof search['key'] === 'string' && search['key'] !== '' ? search['key'] : undefined,
      ...changesSearch(search),
    }),
  }).lazy(() =>
    import('./settings.tsx').then(({ Settings }) => {
      const route = createLazyRoute('/settings')({
        component: () => {
          const { tab, clone, key } = route.useSearch();
          return (
            <Settings key={clone} client={useClient()} watched={useWatched()} tab={tab} clone={clone} field={key} />
          );
        },
      });
      return route;
    }),
  ),
  ...(['features', 'agents', 'config', 'shortcuts'] as const).map((tab) =>
    createRoute({
      getParentRoute: () => root,
      path: `/${tab}`,
      beforeLoad: ({ search }) => {
        throw redirect({ to: '/settings', search: { ...search, tab }, hash: true, replace: true });
      },
    }),
  ),
  // Queue and Owner steps are tabs of Board, as ?tab=queue and ?tab=steps.
  ...(['queue', 'steps'] as const).map((tab) =>
    createRoute({
      getParentRoute: () => root,
      path: `/${tab}`,
      beforeLoad: ({ search }) => {
        throw redirect({ to: '/board', search: { ...search, tab }, hash: true, replace: true });
      },
    }),
  ),
  createRoute({
    getParentRoute: () => root,
    path: '/usage',
    beforeLoad: ({ search }) => {
      throw redirect({ to: '/cost', search: { ...search, tab: 'usage' }, hash: true, replace: true });
    },
  }),
  // A link to Choices made for you keeps its window, risk and level.
  createRoute({
    getParentRoute: () => root,
    path: '/choices',
    validateSearch: choicesSearch,
    beforeLoad: ({ search }) => {
      throw redirect({ to: '/kaizen', search: { ...search, tab: 'choices' }, hash: true, replace: true });
    },
  }),
  // Other addresses, in bookmarks and shared links, lead to the view that holds them now.
  ...(
    [
      ['/overview', '/'],
      ['/doctor', '/health'],
      ['/setup', '/health'],
      ['/scores', '/kaizen'],
    ] as const
  ).map(([path, to]) =>
    createRoute({
      getParentRoute: () => root,
      path,
      beforeLoad: ({ search }) => {
        throw redirect({ to, search, hash: true, replace: true });
      },
    }),
  ),
  createRoute({
    getParentRoute: () => root,
    path: '/mishaps',
    beforeLoad: ({ search }) => {
      throw redirect({ to: '/kaizen', search: { ...search, tab: 'mishaps' }, hash: true, replace: true });
    },
  }),
  createRoute({
    getParentRoute: () => root,
    path: '/logs',
    beforeLoad: ({ search }) => {
      throw redirect({ to: '/health', search: { ...search, tab: 'logs' }, hash: true, replace: true });
    },
  }),
  createRoute({ getParentRoute: () => root, path: '/inbox', validateSearch: inboxSearch }).lazy(() =>
    import('./inbox.tsx').then(({ InboxView }) =>
      createLazyRoute('/inbox')({
        component: () => {
          const picked = useSearch({ from: '/inbox', select: ({ group }) => group });
          // Each pick opens anew, so the items marked in one leave it once another opens.
          return <InboxView key={picked ?? 'all'} client={useClient()} picked={picked} />;
        },
      }),
    ),
  ),
  createRoute({
    getParentRoute: () => root,
    path: '/board',
    validateSearch: (search: Record<string, unknown>): { tab?: BoardTab } => ({
      tab: search['tab'] === 'queue' || search['tab'] === 'steps' ? search['tab'] : undefined,
    }),
  }).lazy(() =>
    import('./board-tabs.tsx').then(({ BoardTabs }) =>
      createLazyRoute('/board')({ component: () => <BoardTabs client={useClient()} /> }),
    ),
  ),
  createRoute({ getParentRoute: () => root, path: '/tasks', validateSearch: tasksSearch }).lazy(() =>
    import('./tasks.tsx').then(({ Tasks }) =>
      createLazyRoute('/tasks')({ component: () => <Tasks client={useClient()} /> }),
    ),
  ),
  createRoute({ getParentRoute: () => root, path: '/health/held', validateSearch: heldSearch }).lazy(() =>
    import('./held-detail.tsx').then(({ HeldDetailView }) =>
      createLazyRoute('/health/held')({ component: () => <HeldDetailView client={useClient()} /> }),
    ),
  ),
  createRoute({ getParentRoute: () => root, path: '/kaizen/mishaps/$slug' }).lazy(() =>
    import('./mishap-detail.tsx').then(({ MishapDetailView }) =>
      createLazyRoute('/kaizen/mishaps/$slug')({
        component: () => <MishapDetailView client={useClient()} watched={useWatched()} />,
      }),
    ),
  ),
  createRoute({ getParentRoute: () => root, path: '/tasks/scored', validateSearch: scoredTaskSearch }).lazy(() =>
    import('./scored-task-detail.tsx').then(({ ScoredTaskDetail }) =>
      createLazyRoute('/tasks/scored')({ component: () => <ScoredTaskDetail client={useClient()} /> }),
    ),
  ),
  // A task's detail keeps the list's filters, so its way back returns to the list as it was.
  createRoute({ getParentRoute: () => root, path: '/tasks/$taskId', validateSearch: tasksSearch }).lazy(() =>
    import('./tasks.tsx').then(({ TaskView }) =>
      createLazyRoute('/tasks/$taskId')({ component: () => <TaskView client={useClient()} /> }),
    ),
  ),
  createRoute({ getParentRoute: () => root, path: '/cost', validateSearch: costSearch }).lazy(() =>
    import('./cost-tabs.tsx').then(({ CostTabs }) =>
      createLazyRoute('/cost')({ component: () => <CostTabs client={useClient()} /> }),
    ),
  ),
  createRoute({ getParentRoute: () => root, path: '/cost/usage/call', validateSearch: toolCallSearch }).lazy(() =>
    import('./tool-detail.tsx').then(({ ToolDetailView }) =>
      createLazyRoute('/cost/usage/call')({ component: () => <ToolDetailView client={useClient()} /> }),
    ),
  ),
  createRoute({ getParentRoute: () => root, path: '/flows', validateSearch: flowsSearch }).lazy(() =>
    import('./flows.tsx').then(({ FlowsView }) =>
      createLazyRoute('/flows')({
        component: () => (
          <FlowsView client={useClient()} watched={useWatched()} search={useSearch({ from: '/flows' })} />
        ),
      }),
    ),
  ),
  createRoute({ getParentRoute: () => root, path: '/triggers', validateSearch: triggersSearch }).lazy(() =>
    import('./triggers.tsx').then(({ TriggersView }) =>
      createLazyRoute('/triggers')({
        component: () => (
          <TriggersView client={useClient()} watched={useWatched()} search={useSearch({ from: '/triggers' })} />
        ),
      }),
    ),
  ),
  createRoute({ getParentRoute: () => root, path: '/metrics', validateSearch: flowSearch }).lazy(() =>
    import('./flow.tsx').then(({ FlowView }) =>
      createLazyRoute('/metrics')({ component: () => <FlowView client={useClient()} /> }),
    ),
  ),
  createRoute({ getParentRoute: () => root, path: '/x/$id/$view' }).lazy(() =>
    import('./extension-view.tsx').then(({ ExtensionView }) => {
      const route = createLazyRoute('/x/$id/$view')({
        component: () => {
          const { id, view } = route.useParams();
          return <ExtensionView key={`${id}/${view}`} client={useClient()} id={id} view={view} />;
        },
      });
      return route;
    }),
  ),
  createRoute({ getParentRoute: () => root, path: '/bench', validateSearch: benchSearch }).lazy(() =>
    import('./bench.tsx').then(({ Bench }) =>
      createLazyRoute('/bench')({ component: () => <Bench client={useClient()} watched={useWatched()} /> }),
    ),
  ),
]);

/** The views by URL, in the browser's history, once `session` opens; `cedarloom-app` answers each path with the UI. */
export const routerFor = (session: Session) =>
  createRouter({
    routeTree,
    context: { session },
    // A view whose script does not load, or that fails to render, shows an alert in the shell.
    defaultErrorComponent: () => <Failed message={text('ui.view.failed')} focus />,
  });

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof routerFor>;
  }
}

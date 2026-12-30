import './views.css';
import {
  createLazyRoute,
  createRoute,
  createRouter,
  type ErrorComponentProps,
  useSearch,
} from '@tanstack/react-router';
import { useEffect } from 'react';
import { useClient } from './client-context.ts';
import { Failed } from './load.tsx';
import { text } from './message.ts';
import { NotFound } from './not-found.tsx';
import { isPluginsTab, type PluginsTab } from './plugins-tab.ts';
import { isTopic } from './settings-topics.ts';
import {
  benchRunSearch,
  benchSearch,
  type ChoicesSearch,
  choicesSearch,
  costSearch,
  flowSearch,
  flowsSearch,
  heldSearch,
  historySearch,
  inboxSearch,
  projectSearch,
  scoredTaskSearch,
  oldSettingsSearch,
  topicSearch,
  tasksSearch,
  toolCallSearch,
  triggersSearch,
  boardSearch,
} from './view-search.ts';
import { type Session, useWatched, root } from './shell.tsx';

// Each view's module loads as its own chunk the first time its route matches.
// A run's page, and below its address a try, which opens in the side column over it.
const benchRun = createRoute({ getParentRoute: () => root, path: '/bench/$run', validateSearch: benchRunSearch }).lazy(
  () =>
    import('./bench-show.tsx').then(({ BenchRunPage }) => {
      const route = createLazyRoute('/bench/$run')({
        component: () => {
          const { run } = route.useParams();
          return <BenchRunPage key={run} client={useClient()} run={run} />;
        },
      });
      return route;
    }),
);
const benchTry = createRoute({ getParentRoute: () => benchRun, path: '$try' }).lazy(() =>
  import('./bench-try.tsx').then(({ BenchTryPane }) => {
    const route = createLazyRoute('/bench/$run/$try')({
      component: () => {
        const { run, try: number } = route.useParams();
        return <BenchTryPane client={useClient()} run={run} number={number} />;
      },
    });
    return route;
  }),
);

const routeTree = root.addChildren([
  createRoute({ getParentRoute: () => root, path: '/' }).lazy(() =>
    import('./home.tsx').then(({ Home }) =>
      createLazyRoute('/')({ component: () => <Home client={useClient()} watched={useWatched()} /> }),
    ),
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
  // The tabs other than the first, as ?tab=checks, ?tab=mishaps, ?tab=proposals, ?tab=triage or ?tab=choices, the last with its window, risk and level.
  createRoute({
    getParentRoute: () => root,
    path: '/kaizen',
    validateSearch: (
      search: Record<string, unknown>,
    ): { tab?: 'checks' | 'mishaps' | 'proposals' | 'choices' | 'triage' | undefined } & ChoicesSearch => ({
      tab:
        search['tab'] === 'checks' ||
        search['tab'] === 'mishaps' ||
        search['tab'] === 'proposals' ||
        search['tab'] === 'choices' ||
        search['tab'] === 'triage'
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
  createRoute({ getParentRoute: () => root, path: '/projects/$owner', validateSearch: projectSearch }).lazy(() =>
    import('./organization.tsx').then(({ OrganizationPage }) => {
      const route = createLazyRoute('/projects/$owner')({
        component: () => {
          const { owner } = route.useParams();
          const { tab, key, ...guards } = route.useSearch();
          return (
            <OrganizationPage
              key={owner}
              client={useClient()}
              watched={useWatched()}
              owner={owner}
              tab={tab}
              field={key}
              guards={guards}
            />
          );
        },
      });
      return route;
    }),
  ),
  createRoute({ getParentRoute: () => root, path: '/projects/$owner/$repo', validateSearch: projectSearch }).lazy(() =>
    import('./project.tsx').then(({ ProjectPage }) => {
      const route = createLazyRoute('/projects/$owner/$repo')({
        component: () => {
          const { owner, repo } = route.useParams();
          const { tab, key, ...guards } = route.useSearch();
          const name = `${owner}/${repo}`;
          return (
            <ProjectPage
              key={name}
              client={useClient()}
              watched={useWatched()}
              repo={name}
              tab={tab}
              field={key}
              guards={guards}
            />
          );
        },
      });
      return route;
    }),
  ),
  createRoute({ getParentRoute: () => root, path: '/history', validateSearch: historySearch }).lazy(() =>
    import('./history.tsx').then(({ History }) =>
      createLazyRoute('/history')({ component: () => <History client={useClient()} /> }),
    ),
  ),
  // The addresses from before Settings had a page per topic lead to the new ones.
  createRoute({
    getParentRoute: () => root,
    path: '/plugins',
    validateSearch: (search: Record<string, unknown>): { tab?: PluginsTab } => ({
      tab: isPluginsTab(search['tab']) ? search['tab'] : undefined,
    }),
  }).lazy(() =>
    import('./settings-moved.tsx').then(({ PluginsMoved }) => {
      const route = createLazyRoute('/plugins')({
        component: () => <PluginsMoved tab={route.useSearch({ select: ({ tab }) => tab })} />,
      });
      return route;
    }),
  ),
  createRoute({ getParentRoute: () => root, path: '/settings', validateSearch: oldSettingsSearch }).lazy(() =>
    Promise.all([import('./settings.tsx'), import('./settings-moved.tsx')]).then(([{ Settings }, { Moved }]) => {
      const route = createLazyRoute('/settings')({
        component: () => (
          <Moved search={route.useSearch()}>
            <Settings client={useClient()} watched={useWatched()} page={undefined} search={{}} />
          </Moved>
        ),
      });
      return route;
    }),
  ),
  createRoute({ getParentRoute: () => root, path: '/settings/$topic', validateSearch: topicSearch }).lazy(() =>
    import('./settings.tsx').then(({ Settings }) => {
      const route = createLazyRoute('/settings/$topic')({
        component: () => {
          const { topic } = route.useParams();
          const page = isTopic(topic) || topic === 'changed' ? topic : undefined;
          return <Settings client={useClient()} watched={useWatched()} page={page} search={route.useSearch()} />;
        },
      });
      return route;
    }),
  ),
  createRoute({ getParentRoute: () => root, path: '/inbox', validateSearch: inboxSearch }).lazy(() =>
    import('./inbox.tsx').then(({ InboxView }) =>
      createLazyRoute('/inbox')({
        component: () => {
          const picked = useSearch({ from: '/inbox', select: ({ group }) => group });
          // Each pick opens anew, so the items marked in one leave it once another opens.
          return <InboxView key={picked ?? 'all'} client={useClient()} watched={useWatched()} picked={picked} />;
        },
      }),
    ),
  ),
  createRoute({
    getParentRoute: () => root,
    path: '/board',
    validateSearch: boardSearch,
  }).lazy(() =>
    import('./board-tabs.tsx').then(({ BoardTabs }) =>
      createLazyRoute('/board')({ component: () => <BoardTabs client={useClient()} watched={useWatched()} /> }),
    ),
  ),
  createRoute({ getParentRoute: () => root, path: '/pulls' }).lazy(() =>
    import('./pulls.tsx').then(({ Pulls }) =>
      createLazyRoute('/pulls')({ component: () => <Pulls client={useClient()} /> }),
    ),
  ),
  createRoute({ getParentRoute: () => root, path: '/pulls/$owner/$repo/$number' }).lazy(() =>
    import('./pull.tsx').then(({ PullPage }) => {
      const route = createLazyRoute('/pulls/$owner/$repo/$number')({
        component: () => {
          const { owner, repo, number } = route.useParams();
          const reference = `${owner}/${repo}#${number}`;
          return <PullPage key={reference} client={useClient()} reference={reference} />;
        },
      });
      return route;
    }),
  ),
  createRoute({ getParentRoute: () => root, path: '/tasks', validateSearch: tasksSearch }).lazy(() =>
    import('./tasks.tsx').then(({ Tasks }) =>
      createLazyRoute('/tasks')({ component: () => <Tasks client={useClient()} watched={useWatched()} /> }),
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
  createRoute({ getParentRoute: () => root, path: '/flows/runs' }).lazy(() =>
    import('./template-runs.tsx').then(({ TemplateRuns }) =>
      createLazyRoute('/flows/runs')({ component: () => <TemplateRuns client={useClient()} /> }),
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
    import('./bench.tsx').then(({ Bench }) => {
      const route = createLazyRoute('/bench')({
        component: () => {
          const { with: picked, before, after } = route.useSearch();
          return <Bench client={useClient()} picked={picked} before={before} after={after} />;
        },
      });
      return route;
    }),
  ),
  createRoute({ getParentRoute: () => root, path: '/bench/start' }).lazy(() =>
    import('./bench-start.tsx').then(({ BenchStart }) =>
      createLazyRoute('/bench/start')({
        component: () => <BenchStart client={useClient()} watched={useWatched()} />,
      }),
    ),
  ),
  benchRun.addChildren([benchTry]),
]);

// A view that fails to render shows an alert in the shell. React logs a render error the router caught to the console, not to
// the window, so the page's error report, which listens there, is told here.
const ViewFailed = ({ error }: ErrorComponentProps) => {
  useEffect(() => {
    // After the effects of this commit, so the report's listener, which a parent installs, is there for a view that fails at once.
    const later = setTimeout(
      () => dispatchEvent(new ErrorEvent('error', { message: error instanceof Error ? error.message : String(error) })),
      0,
    );
    return () => clearTimeout(later);
  }, [error]);
  return <Failed message={text('ui.view.failed')} focus />;
};

/** The views by URL, in the browser's history, once `session` opens; `cedarloom-app` answers each path outside its API with the UI. */
export const routerFor = (session: Session) =>
  createRouter({
    routeTree,
    context: { session },
    defaultErrorComponent: ViewFailed,
    defaultNotFoundComponent: NotFound,
  });

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof routerFor>;
  }
}

import './views.css';
import { Text, Title } from '@mantine/core';
import {
  createLazyRoute,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Link,
  Outlet,
  redirect,
  retainSearchParams,
  useLocation,
  useNavigate,
  useSearch,
} from '@tanstack/react-router';
import {
  ChartColumn,
  ChartPie,
  Cog,
  Coins,
  FlaskConical,
  Gauge,
  HeartPulse,
  Hand,
  History,
  House,
  SquareKanban,
  ListOrdered,
  ListTodo,
  TrendingUp,
  Zap,
} from 'lucide-react';
import { createContext, type ReactNode, use, useEffect, useMemo, useRef, useState } from 'react';
import { type Api, api } from './api.ts';
import { type Answer, dataOf, Failed, Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { type Offer, type ScopeSearch, scopeOf, searchOf } from './repo-filter.ts';
import { OfferContext, RepoFilter } from './repo-scope.tsx';
import { isSettingsTab, type SettingsTab } from './settings-tab.ts';
import { ThemeSwitch } from './theme-switch.tsx';
import { BypassBanner } from './bypass-banner.tsx';
import { benchSearch, changesSearch, choicesSearch, costSearch, flowSearch, tasksSearch } from './view-search.ts';
import { useWatchedRepos, type WatchedRepos } from './watched-repos.ts';
import { Clock } from './when.tsx';

// Each view's path, in its group of the navigation; a change's path falls under its view. The filter applies to a view
// marked filtered, or to its one tab named so.
const VIEWS = [
  { to: '/', view: 'home', group: 'work', filtered: true, icon: <House size={16} aria-hidden /> },
  { to: '/board', view: 'board', group: 'work', filtered: true, icon: <SquareKanban size={16} aria-hidden /> },
  { to: '/queue', view: 'queue', group: 'work', filtered: true, icon: <ListOrdered size={16} aria-hidden /> },
  { to: '/changes', view: 'changes', group: 'work', filtered: true, icon: <History size={16} aria-hidden /> },
  { to: '/tasks', view: 'tasks', group: 'work', filtered: true, icon: <Gauge size={16} aria-hidden /> },
  { to: '/cost', view: 'cost', group: 'work', filtered: true, icon: <Coins size={16} aria-hidden /> },
  { to: '/usage', view: 'usage', group: 'work', filtered: true, icon: <ChartPie size={16} aria-hidden /> },
  { to: '/flow', view: 'flow', group: 'work', filtered: true, icon: <ChartColumn size={16} aria-hidden /> },
  { to: '/bench', view: 'bench', group: 'work', filtered: true, icon: <FlaskConical size={16} aria-hidden /> },
  { to: '/steps', view: 'steps', group: 'work', filtered: true, icon: <ListTodo size={16} aria-hidden /> },
  { to: '/health', view: 'health', group: 'monitor', filtered: 'logs', icon: <HeartPulse size={16} aria-hidden /> },
  { to: '/kaizen', view: 'kaizen', group: 'monitor', filtered: 'mishaps', icon: <TrendingUp size={16} aria-hidden /> },
  { to: '/choices', view: 'choices', group: 'monitor', filtered: true, icon: <Hand size={16} aria-hidden /> },
  { to: '/settings', view: 'settings', group: 'setup', icon: <Cog size={16} aria-hidden /> },
  { to: '/shortcuts', view: 'shortcuts', group: 'setup', icon: <Zap size={16} aria-hidden /> },
] as const;

// The views by group; a link marks its view as the current page, Home's only on its own path.
const Nav = (): ReactNode => (
  <nav className="nav" aria-label={text('ui.nav')}>
    {(['work', 'monitor', 'setup'] as const).map((group) => (
      <div key={group} className="nav-group" role="group" aria-labelledby={`nav-${group}`}>
        <span id={`nav-${group}`} className="nav-label">
          {text('ui.nav.group', { group })}
        </span>
        <ul>
          {VIEWS.filter((view) => view.group === group).map(({ to, view, icon }) => (
            <li key={to}>
              <Link to={to} activeOptions={{ exact: to === '/' }}>
                {icon}
                {text('ui.view', { view })}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    ))}
  </nav>
);

type Session = () => Promise<Answer<{ csrf: string }>>;

const ClientContext = createContext<Api | null>(null);
const useClient = (): Api => {
  const client = use(ClientContext);
  if (client === null) throw new Error('A view renders only in an open session.');
  return client;
};

const WatchedContext = createContext<WatchedRepos | null>(null);
const useWatched = (): WatchedRepos => {
  const watched = use(WatchedContext);
  if (watched === null) throw new Error('A view renders only in an open session.');
  return watched;
};

// The session, the client that reaches the server with its CSRF value once it opens, and the watched repositories and
// their names.
const useSession = (session: Session) => {
  const opened = useAnswer(['session'], session);
  const csrf = dataOf(opened.answered)?.csrf;
  const client = useMemo(() => (csrf === undefined ? null : api({ 'x-cedarloom-csrf': csrf })), [csrf]);
  const watched = useWatchedRepos(client);
  return { opened, client, watched, repos: dataOf(watched.answered)?.repos.map(({ repo }) => repo) ?? [] };
};

// The views of an open session, which share its client and the watched repositories, under the banner of ownerAsk bypass.
const Views = ({ opened, client, watched }: ReturnType<typeof useSession>): ReactNode => (
  <Shown {...opened}>
    {() => (
      <ClientContext value={client}>
        <WatchedContext value={watched}>
          {client !== null && <BypassBanner client={client} />}
          <Outlet />
        </WatchedContext>
      </ClientContext>
    )}
  </Shown>
);

// Whether the filter applies to the active view: one marked filtered, or its tab named so.
const useFiltered = (active: (typeof VIEWS)[number] | undefined): boolean => {
  const tab = useSearch({ strict: false, select: (search) => search.tab });
  return active !== undefined && 'filtered' in active && (active.filtered === true || active.filtered === tab);
};

// After a view change, the focus moves to the main content, where the next Tab starts. The filter offers the watched
// repositories on each view.
const Shell = (): ReactNode => {
  const opened = useSession(root.useRouteContext({ select: (context) => context.session }));
  const top = useLocation({ select: ({ pathname }) => `/${pathname.split('/')[1] ?? ''}` });
  const active = VIEWS.find(({ to }) => to === top);
  const filtered = useFiltered(active);
  // What the current view offers the filter; null where none offers anything.
  const [offer, setOffer] = useState<Offer | null>(null);
  const main = useRef<HTMLElement>(null);
  const shown = useRef(top);
  useEffect(() => {
    if (shown.current === top) return;
    shown.current = top;
    main.current?.focus();
  }, [top]);
  return (
    <div className="shell">
      <a
        className="skip"
        href="#main"
        onClick={(event) => {
          event.preventDefault();
          main.current?.focus();
        }}
      >
        {text('ui.skip')}
      </a>
      <header className="side">
        <Text className="brand">{text('ui.title')}</Text>
        <Nav />
        <RepoFilter
          offer={{ refs: offer?.refs ?? null, names: [...opened.repos, ...(offer?.names ?? [])] }}
          applies={filtered}
        />
        <ThemeSwitch className="theme" />
      </header>
      <main id="main" tabIndex={-1} ref={main}>
        {active !== undefined && (
          <Title order={1} size="h2" mb="lg">
            {text('ui.view', { view: active.view })}
          </Title>
        )}
        <Clock now={Date.now}>
          <OfferContext value={setOffer}>
            <Views {...opened} />
          </OfferContext>
        </Clock>
      </main>
    </div>
  );
};

// The filter's scope stays in the address from view to view, so a link to a view shares it.
const root = createRootRouteWithContext<{ session: Session }>()({
  component: Shell,
  validateSearch: (search: Record<string, unknown>): ScopeSearch => searchOf(scopeOf(search)),
  search: { middlewares: [retainSearchParams(['org', 'repo'])] },
});

// Each view's module loads as its own chunk the first time its route matches.
const routeTree = root.addChildren([
  createRoute({ getParentRoute: () => root, path: '/' }).lazy(() =>
    import('./home.tsx').then(({ Home }) => createLazyRoute('/')({ component: () => <Home client={useClient()} /> })),
  ),
  createRoute({
    getParentRoute: () => root,
    path: '/health',
    validateSearch: (search: Record<string, unknown>): { tab?: 'resources' | 'logs' | undefined } => ({
      tab: search['tab'] === 'resources' || search['tab'] === 'logs' ? search['tab'] : undefined,
    }),
  }).lazy(() =>
    import('./health-tabs.tsx').then(({ HealthTabs }) => {
      const route = createLazyRoute('/health')({
        component: () => <HealthTabs client={useClient()} tab={route.useSearch({ select: ({ tab }) => tab })} />,
      });
      return route;
    }),
  ),
  // The tab other than the first, as ?tab=mishaps.
  createRoute({
    getParentRoute: () => root,
    path: '/kaizen',
    validateSearch: (search: Record<string, unknown>): { tab?: 'mishaps' } =>
      search['tab'] === 'mishaps' ? { tab: 'mishaps' } : {},
  }).lazy(() =>
    import('./kaizen.tsx').then(({ Kaizen }) => {
      const route = createLazyRoute('/kaizen')({
        component: () => {
          const { tab = 'scores' } = route.useSearch();
          const navigate = useNavigate();
          return (
            <Kaizen
              client={useClient()}
              watched={useWatched()}
              tab={tab}
              choose={(next) =>
                void navigate({
                  to: '/kaizen',
                  search: (prev: ScopeSearch) => ({ ...prev, tab: next === 'mishaps' ? next : undefined }),
                })
              }
            />
          );
        },
      });
      return route;
    }),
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
  // A change keeps the clone it was picked from, so its way back returns to that clone's list.
  createRoute({ getParentRoute: () => root, path: '/changes/$id', validateSearch: changesSearch }).lazy(() =>
    import('./changes.tsx').then(({ Change }) => {
      const route = createLazyRoute('/changes/$id')({
        component: () => {
          const { id } = route.useParams();
          const { clone } = route.useSearch();
          return <Change key={`${clone ?? ''}/${id}`} client={useClient()} id={id} clone={clone} />;
        },
      });
      return route;
    }),
  ),
  // Its tabs but the first as ?tab=features, agents or config, where /features, /agents and /config lead.
  createRoute({
    getParentRoute: () => root,
    path: '/settings',
    validateSearch: (search: Record<string, unknown>): { tab?: SettingsTab } => ({
      tab: isSettingsTab(search['tab']) ? search['tab'] : undefined,
    }),
  }).lazy(() =>
    import('./settings.tsx').then(({ Settings }) => {
      const route = createLazyRoute('/settings')({
        component: () => <Settings client={useClient()} tab={route.useSearch({ select: ({ tab }) => tab })} />,
      });
      return route;
    }),
  ),
  ...(['features', 'agents', 'config'] as const).map((tab) =>
    createRoute({
      getParentRoute: () => root,
      path: `/${tab}`,
      beforeLoad: ({ search }) => {
        throw redirect({ to: '/settings', search: { ...search, tab }, hash: true, replace: true });
      },
    }),
  ),
  createRoute({ getParentRoute: () => root, path: '/steps' }).lazy(() =>
    import('./owner-steps.tsx').then(({ OwnerSteps }) =>
      createLazyRoute('/steps')({ component: () => <OwnerSteps client={useClient()} /> }),
    ),
  ),
  createRoute({ getParentRoute: () => root, path: '/shortcuts' }).lazy(() =>
    import('./shortcuts.tsx').then(({ Shortcuts }) =>
      createLazyRoute('/shortcuts')({ component: () => <Shortcuts client={useClient()} watched={useWatched()} /> }),
    ),
  ),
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
  createRoute({ getParentRoute: () => root, path: '/board' }).lazy(() =>
    import('./board.tsx').then(({ Board }) =>
      createLazyRoute('/board')({ component: () => <Board client={useClient()} /> }),
    ),
  ),
  createRoute({ getParentRoute: () => root, path: '/queue' }).lazy(() =>
    import('./queue.tsx').then(({ Queue }) =>
      createLazyRoute('/queue')({ component: () => <Queue client={useClient()} /> }),
    ),
  ),
  createRoute({ getParentRoute: () => root, path: '/tasks', validateSearch: tasksSearch }).lazy(() =>
    import('./tasks.tsx').then(({ Tasks }) =>
      createLazyRoute('/tasks')({ component: () => <Tasks client={useClient()} /> }),
    ),
  ),
  // A task's detail keeps the list's filters, so its way back returns to the list as it was.
  createRoute({ getParentRoute: () => root, path: '/tasks/$taskId', validateSearch: tasksSearch }).lazy(() =>
    import('./tasks.tsx').then(({ TaskView }) =>
      createLazyRoute('/tasks/$taskId')({ component: () => <TaskView client={useClient()} /> }),
    ),
  ),
  createRoute({ getParentRoute: () => root, path: '/cost', validateSearch: costSearch }).lazy(() =>
    import('./cost.tsx').then(({ Cost }) =>
      createLazyRoute('/cost')({ component: () => <Cost client={useClient()} /> }),
    ),
  ),
  createRoute({ getParentRoute: () => root, path: '/usage' }).lazy(() =>
    import('./usage.tsx').then(({ UsageView }) =>
      createLazyRoute('/usage')({ component: () => <UsageView client={useClient()} /> }),
    ),
  ),
  createRoute({ getParentRoute: () => root, path: '/flow', validateSearch: flowSearch }).lazy(() =>
    import('./flow.tsx').then(({ FlowView }) =>
      createLazyRoute('/flow')({ component: () => <FlowView client={useClient()} /> }),
    ),
  ),
  createRoute({ getParentRoute: () => root, path: '/choices', validateSearch: choicesSearch }).lazy(() =>
    import('./choices.tsx').then(({ ChoicesView }) =>
      createLazyRoute('/choices')({ component: () => <ChoicesView client={useClient()} /> }),
    ),
  ),
  createRoute({ getParentRoute: () => root, path: '/bench', validateSearch: benchSearch }).lazy(() =>
    import('./bench.tsx').then(({ Bench }) =>
      createLazyRoute('/bench')({ component: () => <Bench client={useClient()} /> }),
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

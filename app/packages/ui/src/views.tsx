import './views.css';
import { Text, Title } from '@mantine/core';
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Link,
  Outlet,
  redirect,
  retainSearchParams,
  useLocation,
} from '@tanstack/react-router';
import {
  Bot,
  ChartColumn,
  Coins,
  FlaskConical,
  Gauge,
  HeartPulse,
  History,
  House,
  SquareKanban,
  ListOrdered,
  ListTodo,
  SlidersHorizontal,
  Stethoscope,
  Wrench,
  Zap,
} from 'lucide-react';
import { createContext, type ReactNode, use, useEffect, useRef, useState } from 'react';
import { Agents } from './agents.tsx';
import { Board } from './board.tsx';
import { type Api, api } from './api.ts';
import { Bench } from './bench.tsx';
import { Config } from './config.tsx';
import { Cost } from './cost.tsx';
import { Doctor } from './doctor.tsx';
import { FlowView } from './flow.tsx';
import { Health } from './health.tsx';
import { Home } from './home.tsx';
import { type Answer, Load } from './load.tsx';
import { text } from './message.ts';
import { OwnerSteps } from './owner-steps.tsx';
import { Queue } from './queue.tsx';
import { type ScopeSearch, scopeOf, searchOf } from './repo-filter.ts';
import { OfferContext, RepoFilter, Unscoped } from './repo-scope.tsx';
import { Change, Changes } from './changes.tsx';
import { Setup } from './setup.tsx';
import { Shortcuts } from './shortcuts.tsx';
import { Tasks } from './tasks.tsx';
import { ThemeSwitch } from './theme-switch.tsx';
import { Clock } from './when.tsx';

// Each view's path, in its group of the navigation; a change's path falls under its view.
const VIEWS = [
  { to: '/', view: 'home', group: 'work', filtered: true, icon: <House size={16} aria-hidden /> },
  { to: '/board', view: 'board', group: 'work', filtered: true, icon: <SquareKanban size={16} aria-hidden /> },
  { to: '/queue', view: 'queue', group: 'work', filtered: true, icon: <ListOrdered size={16} aria-hidden /> },
  { to: '/changes', view: 'changes', group: 'work', icon: <History size={16} aria-hidden /> },
  { to: '/tasks', view: 'tasks', group: 'work', filtered: true, icon: <Gauge size={16} aria-hidden /> },
  { to: '/cost', view: 'cost', group: 'work', filtered: true, icon: <Coins size={16} aria-hidden /> },
  { to: '/flow', view: 'flow', group: 'work', filtered: true, icon: <ChartColumn size={16} aria-hidden /> },
  { to: '/bench', view: 'bench', group: 'work', icon: <FlaskConical size={16} aria-hidden /> },
  { to: '/steps', view: 'steps', group: 'work', filtered: true, icon: <ListTodo size={16} aria-hidden /> },
  { to: '/health', view: 'health', group: 'setup', icon: <HeartPulse size={16} aria-hidden /> },
  { to: '/doctor', view: 'doctor', group: 'setup', icon: <Stethoscope size={16} aria-hidden /> },
  { to: '/setup', view: 'setup', group: 'setup', icon: <Wrench size={16} aria-hidden /> },
  { to: '/config', view: 'config', group: 'setup', icon: <SlidersHorizontal size={16} aria-hidden /> },
  { to: '/agents', view: 'agents', group: 'setup', icon: <Bot size={16} aria-hidden /> },
  { to: '/shortcuts', view: 'shortcuts', group: 'setup', icon: <Zap size={16} aria-hidden /> },
] as const;

// The views by group; a link marks its view as the current page, Home's only on its own path.
const Nav = (): ReactNode => (
  <nav className="nav" aria-label={text('ui.nav')}>
    {(['work', 'setup'] as const).map((group) => (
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

// The views reach the server with the session's CSRF value.
const Opened = ({ csrf }: { csrf: string }): ReactNode => {
  const [client] = useState(() => api({ 'x-cedarloom-csrf': csrf }));
  return (
    <ClientContext value={client}>
      <Outlet />
    </ClientContext>
  );
};

// After a view change, the focus moves to the main content, where the next Tab starts.
const Shell = (): ReactNode => {
  const session: Session = root.useRouteContext({ select: (context) => context.session });
  const top = useLocation({ select: ({ pathname }) => `/${pathname.split('/')[1] ?? ''}` });
  const active = VIEWS.find(({ to }) => to === top);
  const filtered = active !== undefined && 'filtered' in active;
  // The references of the current view's items, which the filter offers; null where none offers them.
  const [refs, setRefs] = useState<readonly string[] | null>(null);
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
        <RepoFilter refs={refs} applies={filtered} />
        <ThemeSwitch className="theme" />
      </header>
      <main id="main" tabIndex={-1} ref={main}>
        {active !== undefined && (
          <Title order={1} size="h2" mb="lg">
            {text('ui.view', { view: active.view })}
          </Title>
        )}
        {active?.group === 'work' && !filtered && <Unscoped />}
        <Clock now={Date.now}>
          <OfferContext value={setRefs}>
            <Load request={session}>{({ csrf }) => <Opened csrf={csrf} />}</Load>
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

const changeRoute = createRoute({
  getParentRoute: () => root,
  path: '/changes/$id',
  component: () => {
    const { id } = changeRoute.useParams();
    return <Change key={id} client={useClient()} id={id} />;
  },
});

const routeTree = root.addChildren([
  createRoute({ getParentRoute: () => root, path: '/', component: () => <Home client={useClient()} /> }),
  createRoute({ getParentRoute: () => root, path: '/health', component: () => <Health client={useClient()} /> }),
  createRoute({ getParentRoute: () => root, path: '/doctor', component: () => <Doctor client={useClient()} /> }),
  createRoute({ getParentRoute: () => root, path: '/changes', component: () => <Changes client={useClient()} /> }),
  changeRoute,
  createRoute({ getParentRoute: () => root, path: '/config', component: () => <Config client={useClient()} /> }),
  createRoute({ getParentRoute: () => root, path: '/agents', component: () => <Agents client={useClient()} /> }),
  createRoute({ getParentRoute: () => root, path: '/steps', component: () => <OwnerSteps client={useClient()} /> }),
  createRoute({ getParentRoute: () => root, path: '/shortcuts', component: () => <Shortcuts client={useClient()} /> }),
  // The Overview's old address, in bookmarks and shared links, leads to Home, which holds it.
  createRoute({
    getParentRoute: () => root,
    path: '/overview',
    beforeLoad: ({ search }) => {
      throw redirect({ to: '/', search, hash: true, replace: true });
    },
  }),
  createRoute({ getParentRoute: () => root, path: '/board', component: () => <Board client={useClient()} /> }),
  createRoute({ getParentRoute: () => root, path: '/queue', component: () => <Queue client={useClient()} /> }),
  createRoute({ getParentRoute: () => root, path: '/setup', component: () => <Setup client={useClient()} /> }),
  createRoute({ getParentRoute: () => root, path: '/tasks', component: () => <Tasks client={useClient()} /> }),
  createRoute({ getParentRoute: () => root, path: '/cost', component: () => <Cost client={useClient()} /> }),
  createRoute({ getParentRoute: () => root, path: '/flow', component: () => <FlowView client={useClient()} /> }),
  createRoute({ getParentRoute: () => root, path: '/bench', component: () => <Bench client={useClient()} /> }),
]);

/** The views by URL, in the browser's history, once `session` opens; `cedarloom-app` answers each path with the UI. */
export const routerFor = (session: Session) => createRouter({ routeTree, context: { session } });

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof routerFor>;
  }
}

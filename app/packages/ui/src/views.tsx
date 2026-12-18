import './views.css';
import { Burger, Drawer, Text, Title } from '@mantine/core';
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
  useParams,
  useSearch,
} from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import {
  Bug,
  ChartColumn,
  Cog,
  Coins,
  FlaskConical,
  FolderGit2,
  Gauge,
  HeartPulse,
  History,
  House,
  Inbox,
  Puzzle,
  Sparkles,
  SquareKanban,
  TrendingUp,
  UsersRound,
  Workflow,
  Zap,
} from 'lucide-react';
import {
  createContext,
  type ReactNode,
  type RefObject,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { type Api, api, staleCsrf } from './api.ts';
import { useAttentionCount } from './attention.tsx';
import { CliCompatBanner } from './cli-compat.tsx';
import type { PaletteCommand } from './command-palette.ts';
import { CommandPalette } from './command-palette.tsx';
import { usePaletteActions } from './palette-actions.tsx';
import { usePaletteEntities } from './palette-entities.tsx';
import { CountBadge } from './count-badge.tsx';
import { ClientContext, useClient } from './client-context.ts';
import { APP_REPO_URL, bugReportInfo, bugReportUrl, detectOs, releaseNotesUrl } from './github-page.ts';
import { GitHubMark } from './github-mark.tsx';
import { type Answer, dataOf, Failed, Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { type Offer, type ScopeSearch, scopeOf, searchOf } from './repo-filter.ts';
import { OfferContext, RepoFilter } from './repo-scope.tsx';
import { isPluginsTab, type PluginsTab } from './plugins-tab.ts';
import { isSettingsTab, type SettingsTab } from './settings-tab.ts';
import { ThemeSwitch, useThemeToggle } from './theme-switch.tsx';
import { BrandMark } from './brand-mark.tsx';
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
import { AccountsToolbar } from './accounts-slot.tsx';
import { BoardToolbar } from './extension-slot.tsx';
import { TopBar, useWatcherState } from './top-bar.tsx';
import { useWatchedRepos, type WatchedRepos } from './watched-repos.ts';
import { WatcherEvents } from './watcher-events.tsx';
import { Clock } from './when.tsx';

// Each view's path, in its group of the navigation; a change's path falls under its view. The filter applies to a view
// marked filtered, or to its tabs named so.
const VIEWS = [
  { to: '/', view: 'home', group: 'work', filtered: true, icon: <House size={16} aria-hidden /> },
  { to: '/inbox', view: 'inbox', group: 'work', filtered: true, icon: <Inbox size={16} aria-hidden /> },
  { to: '/board', view: 'board', group: 'work', filtered: true, icon: <SquareKanban size={16} aria-hidden /> },
  { to: '/projects', view: 'projects', group: 'work', filtered: true, icon: <FolderGit2 size={16} aria-hidden /> },
  { to: '/changes', view: 'changes', group: 'work', filtered: true, icon: <History size={16} aria-hidden /> },
  { to: '/tasks', view: 'tasks', group: 'work', filtered: true, icon: <Gauge size={16} aria-hidden /> },
  { to: '/cost', view: 'cost', group: 'work', filtered: true, icon: <Coins size={16} aria-hidden /> },
  { to: '/flows', view: 'flows', group: 'work', icon: <Workflow size={16} aria-hidden /> },
  { to: '/triggers', view: 'triggers', group: 'work', icon: <Zap size={16} aria-hidden /> },
  { to: '/metrics', view: 'metrics', group: 'work', filtered: true, icon: <ChartColumn size={16} aria-hidden /> },
  { to: '/bench', view: 'bench', group: 'work', filtered: true, icon: <FlaskConical size={16} aria-hidden /> },
  { to: '/health', view: 'health', group: 'monitor', filtered: ['logs'], icon: <HeartPulse size={16} aria-hidden /> },
  {
    to: '/kaizen',
    view: 'kaizen',
    group: 'monitor',
    filtered: true,
    icon: <TrendingUp size={16} aria-hidden />,
  },
  { to: '/accounts', view: 'accounts', group: 'monitor', icon: <UsersRound size={16} aria-hidden /> },
  { to: '/plugins', view: 'plugins', group: 'setup', icon: <Puzzle size={16} aria-hidden /> },
  { to: '/settings', view: 'settings', group: 'setup', icon: <Cog size={16} aria-hidden /> },
] as const;

// The Inbox link with its count badge of fixed width.
const InboxLink = ({
  client,
  icon,
  picked,
}: {
  client: Api;
  icon: ReactNode;
  picked?: (() => void) | undefined;
}): ReactNode => {
  const { count } = useAttentionCount(client);
  return (
    <Link to="/inbox" onClick={picked}>
      {icon}
      {text('ui.view', { view: 'inbox' })} <CountBadge count={count} />
    </Link>
  );
};

/** A view of an approved extension, as the navigation links it. */
interface ExtensionLink {
  id: string;
  view: string;
}

// The views by group, the extensions' views in their own; a link marks its view as the current page, Home's only on its
// own path. `picked` runs on a click.
const Nav = ({
  client,
  extensions,
  picked,
}: {
  client: Api | null;
  extensions: readonly ExtensionLink[];
  picked?: (() => void) | undefined;
}): ReactNode => {
  const links = (group: 'work' | 'monitor' | 'setup' | 'extensions'): ReactNode =>
    group === 'extensions'
      ? extensions.map(({ id, view }) => (
          <li key={`${id}/${view}`}>
            <Link to="/x/$id/$view" params={{ id, view }} onClick={picked}>
              <Puzzle size={16} aria-hidden />
              {view} <span className="nav-extension">{id}</span>
            </Link>
          </li>
        ))
      : VIEWS.filter((view) => view.group === group).map(({ to, view, icon }) => (
          <li key={to}>
            {view === 'inbox' && client !== null ? (
              <InboxLink client={client} icon={icon} picked={picked} />
            ) : (
              <Link to={to} activeOptions={{ exact: to === '/' }} onClick={picked}>
                {icon}
                {text('ui.view', { view })}
              </Link>
            )}
          </li>
        ));
  const groups = (['work', 'monitor', 'extensions', 'setup'] as const).filter(
    (group) => group !== 'extensions' || extensions.length > 0,
  );
  return (
    <nav className="nav" aria-label={text('ui.nav')}>
      {groups.map((group) => (
        <div key={group} className="nav-group" role="group" aria-labelledby={`nav-${group}`}>
          <span id={`nav-${group}`} className="nav-label">
            {text('ui.nav.group', { group })}
          </span>
          <ul>{links(group)}</ul>
        </div>
      ))}
    </nav>
  );
};

// The views of the approved extensions without a slot. A list that fails, as with a CLI without `ext`, shows no group: the app reads
// CLIs without extensions too, and an extension's view by its address shows the refusal.
const useExtensionLinks = (client: Api | null): ExtensionLink[] => {
  const listed = dataOf(
    useAnswer(['extensions'], client === null ? null : () => client.GET('/api/extensions')).answered,
  );
  return (listed ?? [])
    .filter(({ approved }) => approved)
    .flatMap(({ id, views }) => views.filter(({ slot }) => slot === undefined).map(({ name }) => ({ id, view: name })));
};

// A phone's width, where the navigation and the filter move into a drawer.
const NARROW = '(max-width: 48em)';
const narrowChanges = (changed: () => void): (() => void) => {
  const query = window.matchMedia(NARROW);
  query.addEventListener('change', changed);
  return () => query.removeEventListener('change', changed);
};
const useNarrow = (): boolean => useSyncExternalStore(narrowChanges, () => window.matchMedia(NARROW).matches);

type Session = () => Promise<Answer<{ csrf: string }>>;

const WatchedContext = createContext<WatchedRepos | null>(null);
const useWatched = (): WatchedRepos => {
  const watched = use(WatchedContext);
  if (watched === null) throw new Error('A view renders only in an open session.');
  return watched;
};

// The session, the client that reaches the server with its CSRF value once it opens, and the watched repositories and
// their names.
const useSession = (session: Session) => {
  const queries = useQueryClient();
  // Set once the server refused the CSRF value: from then on the session is read again for the cookie, while the views
  // keep their state and the refused write can be sent again.
  const renewing = useRef(false);
  const opened = useAnswer(['session'], () => (renewing.current ? api().GET('/api/session') : session()));
  const csrf = dataOf(opened.answered)?.csrf;
  const renew = useCallback(() => {
    renewing.current = true;
    void queries.invalidateQueries({ queryKey: ['session'] });
  }, [queries]);
  const client = useMemo(() => {
    if (csrf === undefined) return null;
    const made = api({ 'x-cedarloom-csrf': csrf });
    made.use(staleCsrf(renew));
    return made;
  }, [csrf, renew]);
  const watched = useWatchedRepos(client);
  return { opened, client, watched, repos: dataOf(watched.answered)?.repos.map(({ repo }) => repo) ?? [] };
};

// The views of an open session, which share its client and the watched repositories.
const Views = ({ opened, client, watched }: ReturnType<typeof useSession>): ReactNode => (
  <Shown {...opened}>
    {() => (
      <ClientContext value={client}>
        <WatchedContext value={watched}>
          {client !== null && <CliCompatBanner client={client} />}
          <Outlet />
        </WatchedContext>
      </ClientContext>
    )}
  </Shown>
);

// The first stop of Tab, which moves the focus to `main`.
const Skip = ({ main }: { main: RefObject<HTMLElement | null> }): ReactNode => (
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
);

// On a phone, the button that opens `side` in a drawer, inside the shell so its styles hold. A pick moves the focus to
// `main`, a close back to the button.
const PhoneMenu = ({
  side,
  main,
}: {
  side: (picked: () => void) => ReactNode;
  main: RefObject<HTMLElement | null>;
}): ReactNode => {
  const [drawn, setDrawn] = useState(false);
  const menu = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Burger
        ref={menu}
        className="menu"
        opened={drawn}
        onClick={() => setDrawn(true)}
        aria-label={text('ui.nav.open')}
        aria-expanded={drawn}
      />
      <Drawer
        opened={drawn}
        onClose={() => {
          setDrawn(false);
          menu.current?.focus();
        }}
        title={text('ui.title')}
        size="xs"
        withinPortal={false}
        returnFocus={false}
        closeButtonProps={{ 'aria-label': text('ui.nav.close') }}
      >
        <div className="drawer-side">
          {side(() => {
            setDrawn(false);
            main.current?.focus();
          })}
        </div>
      </Drawer>
    </>
  );
};

// Whether the filter applies to the active view: one marked filtered, or its tab named so.
const useFiltered = (active: (typeof VIEWS)[number] | undefined): boolean => {
  const tab = useSearch({ strict: false, select: (search) => search.tab });
  if (active === undefined || !('filtered' in active)) return false;
  const { filtered } = active;
  return filtered === true || filtered.some((one) => one === tab);
};

// The mark and the name atop the navigation.
const Brand = (): ReactNode => (
  <Text className="brand">
    <BrandMark />
    {text('ui.title')}
  </Text>
);

// The toolbar slot of each view that has one, by its path.
const TOOLBARS: Partial<Record<string, (props: { client: Api }) => ReactNode>> = {
  '/board': BoardToolbar,
  '/accounts': AccountsToolbar,
};

// The view's heading, and the toolbar of the view where it has one.
const PageHeader = ({ title, toolbar }: { title: string | undefined; toolbar: ReactNode }): ReactNode =>
  title === undefined ? null : (
    <div className="page-header">
      <Title order={1} size="h2">
        {title}
      </Title>
      {toolbar}
    </div>
  );

// Sidebar footer links: single GitHub repo link, installed version next to What's new, and Report a bug.
const SideLinks = ({
  version,
  notesUrl,
  bugUrl,
}: {
  version: string | null;
  notesUrl: string;
  bugUrl: string;
}): ReactNode => (
  <nav className="side-links" aria-label={text('ui.nav.group', { group: 'links' })}>
    <a href={APP_REPO_URL} target="_blank" rel="noreferrer" className="side-link">
      <GitHubMark size={16} />
      {text('ui.sidebar.link', { link: 'repo' })}
    </a>
    <div className="side-version">
      <span className="side-version-num">{version === null ? '\u00a0' : `v${version.replace(/^v/, '')}`}</span>
      <a href={notesUrl} target="_blank" rel="noreferrer" className="side-whats-new">
        <Sparkles size={14} aria-hidden />
        {text('ui.sidebar.link', { link: 'releases' })}
      </a>
    </div>
    <a href={bugUrl} target="_blank" rel="noreferrer" className="side-action">
      <Bug size={16} aria-hidden />
      {text('ui.sidebar.link', { link: 'bug' })}
    </a>
  </nav>
);

// The views and repository filter shared by the desktop sidebar scroll area and the phone drawer.
const SideNavigation = ({
  client,
  extensions,
  offer,
  repos,
  filtered,
  picked,
}: {
  client: Api | null;
  extensions: readonly ExtensionLink[];
  offer: Offer | null;
  repos: readonly string[];
  filtered: boolean;
  picked?: (() => void) | undefined;
}): ReactNode => (
  <>
    <Nav client={client} extensions={extensions} picked={picked} />
    <RepoFilter offer={{ refs: offer?.refs ?? null, names: [...repos, ...(offer?.names ?? [])] }} applies={filtered} />
  </>
);

const isPaletteKey = (event: KeyboardEvent, mac: boolean): boolean => {
  if (event.isComposing || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'k') return false;
  return mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
};

// Global Cmd+K (macOS) / Ctrl+K (other) shortcut to toggle the command palette without stacking over open modals.
const usePaletteShortcut = (opened: boolean, toggle: () => void): void => {
  useEffect(() => {
    const mac = detectOs() === 'macOS';
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!isPaletteKey(event, mac)) return;
      if (!opened && document.querySelector('[aria-modal="true"]') !== null) return;
      event.preventDefault();
      toggle();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [opened, toggle]);
};

// After a view change, moves focus to the main landmark so the next Tab starts there.
const useMainFocus = (shownView: string): RefObject<HTMLElement | null> => {
  const main = useRef<HTMLElement>(null);
  const shown = useRef(shownView);
  useEffect(() => {
    if (shown.current === shownView) return;
    shown.current = shownView;
    main.current?.focus();
  }, [shownView]);
  return main;
};

const linkCommands = (bugUrl: string, notesUrl: string): PaletteCommand[] => {
  const group = text('ui.palette.group', { group: 'links' });
  return [
    {
      id: 'action:bug',
      label: text('ui.sidebar.link', { link: 'bug' }),
      group,
      kind: 'action',
      keywords: text('ui.palette.keywords', { link: 'bug' }),
      icon: <Bug size={16} aria-hidden />,
      href: bugUrl,
    },
    {
      id: 'action:releases',
      label: text('ui.sidebar.link', { link: 'releases' }),
      group,
      kind: 'view',
      keywords: text('ui.palette.keywords', { link: 'releases' }),
      icon: <Sparkles size={16} aria-hidden />,
      href: notesUrl,
    },
    {
      id: 'action:repo',
      label: text('ui.sidebar.link', { link: 'repo' }),
      group,
      kind: 'view',
      keywords: text('ui.palette.keywords', { link: 'repo' }),
      icon: <GitHubMark size={16} />,
      href: APP_REPO_URL,
    },
  ];
};

// Navigation, actions and external GitHub commands shown in the command palette.
const usePaletteCommands = (
  extensions: readonly ExtensionLink[],
  bugUrl: string,
  notesUrl: string,
): PaletteCommand[] => {
  const navigate = useNavigate();
  const theme = useThemeToggle();
  return useMemo(() => {
    const viewGroup = text('ui.palette.group', { group: 'views' });
    const extGroup = text('ui.nav.group', { group: 'extensions' });
    return [
      ...VIEWS.map(({ to, view, icon }) => ({
        id: `view:${to}`,
        label: text('ui.view', { view }),
        group: viewGroup,
        kind: 'view' as const,
        icon,
        navigates: true,
        run: () => void navigate({ to }),
      })),
      ...extensions.map(({ id, view }) => ({
        id: `ext:${id}/${view}`,
        label: `${view} (${id})`,
        group: extGroup,
        kind: 'view' as const,
        icon: <Puzzle size={16} aria-hidden />,
        navigates: true,
        run: () => void navigate({ to: '/x/$id/$view', params: { id, view } }),
      })),
      {
        id: 'action:theme',
        label: text('ui.theme', { scheme: theme.other }),
        group: text('ui.palette.group', { group: 'actions' }),
        kind: 'action',
        keywords: text('ui.palette.keywords', { link: 'theme' }),
        icon: theme.icon,
        shortcut: 't',
        run: theme.toggle,
      },
      ...linkCommands(bugUrl, notesUrl),
    ];
  }, [bugUrl, extensions, navigate, notesUrl, theme]);
};

const useFooterLinks = (watched: WatchedRepos): { version: string | null; notesUrl: string; bugUrl: string } => {
  const compat = dataOf(useAnswer<components['schemas']['CliCompat']>(['cli-compat'], null).answered);
  return {
    version: compat?.app ?? null,
    notesUrl: releaseNotesUrl(compat?.app),
    bugUrl: bugReportUrl(bugReportInfo(compat, useWatcherState(watched))),
  };
};

const useShellRoute = () => {
  const pathname = useLocation({ select: (location) => location.pathname });
  const top = `/${pathname.split('/')[1] ?? ''}`;
  const active = VIEWS.find(({ to }) => to === top);
  const extensionView = useParams({ strict: false, select: (params) => params.view });
  const filtered = useFiltered(active);
  const main = useMainFocus(extensionView === undefined ? top : pathname);
  const title = active === undefined ? extensionView : text('ui.view', { view: active.view });
  return { filtered, main, title, top };
};

const usePaletteControl = (extensions: readonly ExtensionLink[], footer: { bugUrl: string; notesUrl: string }) => {
  const [opened, setOpened] = useState(false);
  const toggle = useCallback(() => setOpened((current) => !current), []);
  usePaletteShortcut(opened, toggle);
  const commands = usePaletteCommands(extensions, footer.bugUrl, footer.notesUrl);
  return { opened, open: () => setOpened(true), close: () => setOpened(false), commands };
};

type PaletteControl = ReturnType<typeof usePaletteControl>;

// The palette with the actions and items of the open session; what needs the owner and what fits the view come first.
const SessionPalette = ({
  client,
  watched,
  palette,
}: {
  client: Api;
  watched: WatchedRepos;
  palette: PaletteControl;
}): ReactNode => {
  const pathname = useLocation({ select: (location) => location.pathname });
  const { actions, fitting } = usePaletteActions(client, watched, palette.opened, pathname);
  const { projects, entities, needed } = usePaletteEntities(client, watched, palette.opened);
  return (
    <CommandPalette
      opened={palette.opened}
      onClose={palette.close}
      // Projects precede actions so a repository query wins matchScore ties over "Pause <repo>"; each group caps at 4 rows.
      commands={[...palette.commands, ...projects, ...actions, ...entities]}
      fitting={[...needed, ...fitting]}
    />
  );
};

// The palette of views and links alone until a session opens.
const ShellPalette = ({
  client,
  ...session
}: {
  client: Api | null;
  watched: WatchedRepos;
  palette: PaletteControl;
}): ReactNode =>
  client === null ? (
    <CommandPalette
      opened={session.palette.opened}
      onClose={session.palette.close}
      commands={session.palette.commands}
      fitting={[]}
    />
  ) : (
    <SessionPalette client={client} {...session} />
  );

// The sidebar: desktop renders a pinned brand, scrollable nav/filter and pinned footer; a phone uses a top bar and drawer.
const Sidebar = ({
  narrow,
  nav,
  footer,
  main,
}: {
  narrow: boolean;
  nav: (picked?: () => void) => ReactNode;
  footer: { version: string | null; notesUrl: string; bugUrl: string };
  main: RefObject<HTMLElement | null>;
}): ReactNode => {
  const links = <SideLinks {...footer} />;
  return (
    <header className="side">
      <Brand />
      {narrow ? (
        <>
          <ThemeSwitch className="theme" />
          <PhoneMenu
            side={(picked) => (
              <>
                {nav(picked)}
                <div className="drawer-footer">{links}</div>
              </>
            )}
            main={main}
          />
        </>
      ) : (
        <>
          <div className="side-scroll">{nav()}</div>
          <div className="side-footer">
            {links}
            <ThemeSwitch className="theme" />
          </div>
        </>
      )}
    </header>
  );
};

// The shell: the sidebar with views, filter and GitHub footer, the top bar, command palette, and the active view.
const Shell = (): ReactNode => {
  const opened = useSession(root.useRouteContext({ select: (context) => context.session }));
  const { filtered, main, title, top } = useShellRoute();
  const Toolbar = TOOLBARS[top];
  const [offer, setOffer] = useState<Offer | null>(null);
  const narrow = useNarrow();
  const extensions = useExtensionLinks(opened.client);
  const footer = useFooterLinks(opened.watched);
  const palette = usePaletteControl(extensions, footer);
  const sideNav = (picked?: () => void): ReactNode => (
    <SideNavigation
      client={opened.client}
      extensions={extensions}
      offer={offer}
      repos={opened.repos}
      filtered={filtered}
      picked={picked}
    />
  );
  return (
    <Clock now={Date.now}>
      <div className="shell">
        <Skip main={main} />
        <Sidebar narrow={narrow} nav={sideNav} footer={footer} main={main} />
        <div className="column">
          {opened.client !== null && <WatcherEvents />}
          {opened.client !== null && (
            <TopBar
              client={opened.client}
              watched={opened.watched}
              paletteOpen={palette.opened}
              onOpenPalette={palette.open}
            />
          )}
          <main id="main" tabIndex={-1} ref={main}>
            <PageHeader
              title={title}
              toolbar={Toolbar !== undefined && opened.client !== null ? <Toolbar client={opened.client} /> : null}
            />
            <OfferContext value={setOffer}>
              <Views {...opened} />
            </OfferContext>
          </main>
        </div>
        <ShellPalette client={opened.client} watched={opened.watched} palette={palette} />
      </div>
    </Clock>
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
